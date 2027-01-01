//! Bounded fan-out of owner change hints to browser sessions.
//!
//! Bounds (all fixed, none a performance claim):
//! - at most `MAX_SESSIONS` sessions (an upgrade beyond that is refused);
//! - at most `MAX_WATCH` watched Thread IDs per session; a list tab holds at most
//!   `MAX_PENDING_THREADS` (256) changed IDs plus flags, then one `resync`; a slow tab
//!   gets one larger `changed` frame, never a growing backlog;
//! - no per-message queue: every update merges into the session's `Pending`.
//!
//! Owner of all state: the `Hub` (dropped with the server). No task is spawned here.
use crate::envelope::{OwnerEvent, OwnerInfo, OwnerState, ServerFrame, SummaryPage};
use crate::live::{self, Seen};
use crate::ws::MAX_SERVER_FRAME_BYTES;
use shellboy_protocol::event_reply::EventOpenCalls;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    sync::{Arc, Mutex},
};
use tokio::sync::{Notify, oneshot};

pub const MAX_SESSIONS: usize = 64;
pub const MAX_WATCH: usize = 64;
const MAX_PENDING_THREADS: usize = 256;
const MAX_PENDING_PLACEMENTS: usize = 256;
const MAX_PENDING_OUTPUT: usize = 256;
const MAX_ID_BYTES: usize = 128;

#[derive(Debug, Clone)]
struct HistoryBody {
    seq: u64,
    json: Arc<serde_json::value::RawValue>,
}

impl PartialEq for HistoryBody {
    fn eq(&self, other: &Self) -> bool {
        self.seq == other.seq && self.json.get() == other.json.get()
    }
}

/// What a session has not been told yet.
/// One pending changed Thread. Its facts live in the same entry, so they leave with it.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct PendingThread {
    /// Every coalesced change was a requested History key that left the selected path
    /// unmoved: no saved node changed (#538).
    pub history_unchanged: bool,
}

#[derive(Debug, Default, PartialEq)]
pub struct Pending {
    pub(crate) named: Option<crate::envelope::NamedOffer>,
    pub owner: Option<OwnerEvent>,
    pub locations: bool,
    pub resync: bool,
    pub threads: BTreeMap<String, PendingThread>,
    pub config_changed: bool,
    pub index_changed: bool,
    pub retention_changed: bool,
    pub summaries: Option<SummaryPage>,
    history: BTreeMap<String, HistoryBody>,
    pub(crate) pending_hold: Option<(String, Arc<str>)>,
    pub(crate) pending_hold_lost: BTreeSet<String>,
    /// The latest list as its frame; a resync alone replaces nothing of it.
    pub(crate) open_calls: Option<Arc<str>>,
    pub execution_selection: Option<(u64, bool)>,
    pub execution: Option<(u64, Option<shellboy_protocol::event_reply::ThreadExecution>)>,
    /// Keyed adoption shares the terminal bound but does not depend on row coverage.
    pub history_ends: Vec<shellboy_protocol::event_reply::EventAttemptEnd>,
    pub output: BTreeMap<(String, String), shellboy_protocol::event_reply::EventOutput>,
    pub attempt_ends: Vec<shellboy_protocol::event_reply::EventAttemptEnd>,
    pub shell_placements:
        BTreeMap<(String, String), shellboy_protocol::event_reply::EventShellPlacementChange>,
}

impl Pending {
    fn changed_frame(&self, history: Vec<Arc<serde_json::value::RawValue>>) -> ServerFrame {
        ServerFrame::Changed {
            thread_ids: self.threads.keys().cloned().collect(),
            list: false,
            config_changed: self.config_changed,
            index_changed: self.index_changed,
            retention_changed: self.retention_changed,
            summaries: self.summaries.clone(),
            history,
            history_ends: self.history_ends.clone(),
            history_unchanged: self
                .threads
                .iter()
                .filter(|(_, thread)| thread.history_unchanged)
                .map(|(id, _)| id.clone())
                .collect(),
        }
    }

    pub(crate) fn changed(&self) -> Option<ServerFrame> {
        if self.threads.is_empty()
            && self.summaries.is_none()
            && !self.config_changed
            && !self.index_changed
            && !self.retention_changed
        {
            return None;
        }
        let mut rows: Vec<_> = self.history.values().collect();
        rows.sort_unstable_by_key(|row| row.seq);
        Some(self.changed_frame(rows.into_iter().map(|row| row.json.clone()).collect()))
    }

    fn admit_history_bodies(&mut self) {
        if self.history.is_empty() {
            return;
        }
        // Measure mandatory metadata before optional bodies spend any bytes. Body
        // JSON is encoded once on arrival, shared across tabs, and emitted as-is.
        let Ok(base) = serde_json::to_vec(&self.changed_frame(Vec::new())) else {
            self.history.clear();
            return;
        };
        let mut remaining = MAX_SERVER_FRAME_BYTES.saturating_sub(base.len());
        let mut rows: Vec<_> = self
            .history
            .iter()
            .map(|(id, row)| (row.seq, id.clone(), row.json.get().len()))
            .collect();
        rows.sort_unstable_by_key(|&(seq, _, _)| seq);
        let mut first = true;
        for (_, id, size) in rows {
            let bytes = size + if first { r#","history":[]"#.len() } else { 1 };
            if bytes <= remaining {
                remaining -= bytes;
                first = false;
            } else {
                self.history.remove(&id);
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        *self == Pending::default()
    }
}

#[derive(Clone)]
pub struct NamedEvent {
    selected: Option<(u64, shellboy_protocol::command_args::NamedRequestFence)>,
    fence: Option<shellboy_protocol::event_reply::NamedRequestFenceResult>,
    unit_cursor: Option<String>,
    changes: Option<shellboy_protocol::event_reply::NamedRequestChanges>,
}

impl NamedEvent {
    pub(crate) fn from_reply(
        selected: Option<(u64, shellboy_protocol::command_args::NamedRequestFence)>,
        reply: &shellboy_protocol::event_reply::EventsWaitResult,
    ) -> Self {
        Self {
            selected,
            fence: reply.named_request_fence.clone(),
            unit_cursor: reply.named_request_unit_cursor.clone(),
            changes: reply.named_request_changes.clone(),
        }
    }
}

#[derive(Default)]
pub struct EventUpdate<'a> {
    pub output: Vec<shellboy_protocol::event_reply::EventOutput>,
    pub shell_placements: Vec<shellboy_protocol::event_reply::EventShellPlacementChange>,
    pub reset: bool,
    pub resync: bool,
    pub config_changed: bool,
    pub index_changed: bool,
    pub retention_changed: bool,
    pub summaries: Option<SummaryPage>,
    pub named: Option<NamedEvent>,
    pub history_changes: &'a [shellboy_protocol::event_reply::EventChange],
    /// Requested History keys whose changes in this page did not move the selected path.
    pub history_unchanged: BTreeSet<String>,
    /// The owner's list of open calls and whether it left a Thread out; `None` on a cut page.
    pub open_calls: Option<(Vec<EventOpenCalls>, bool)>,
    /// The events loop's wait: the count of reported losses it opened against. A wait opened before a
    /// newer report is retired, not published (Studio #645).
    pub losses_seen: Option<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct ExecutionDemand {
    session: u64,
    pub selection: u64,
    pub thread_id: String,
}

struct Session {
    named: Option<crate::envelope::NamedWatch>,
    /// The fence this tab gave up (`lose_named_fence`). Offered again unchanged, it does not join the
    /// shared wait; a new fence (a new baseline) does (Studio #604).
    lost_fence: Option<shellboy_protocol::command_args::NamedRequestFence>,
    watch: HashSet<String>,
    list: bool,
    pending: Pending,
    wake: Arc<Notify>,
    /// Live text: what this tab has been sent per watched Thread, and which Threads to look at.
    live_seen: HashMap<String, Seen>,
    live_dirty: BTreeSet<String>,
}

struct Inner {
    next: u64,
    owner: OwnerState,
    last_core: Option<String>,
    /// Validated waits published, with or without an owner transition (Studio #645).
    waits: u64,
    #[cfg(unix)]
    owner_observed: bool,
    desktop_readiness: Option<oneshot::Sender<()>>,
    sessions: HashMap<u64, Session>,
    live: live::Store,
    /// The latest list of the calls external agents run now, as its frame (#765).
    /// `None` until the connected owner has listed them. Bound: the owner bounds its list.
    open_calls: Option<Arc<str>>,
}

#[cfg(unix)]
#[derive(Clone, Copy)]
pub(crate) enum TeamReadiness {
    NotReady,
    Connected,
    Unreachable,
}

impl Inner {
    fn publish_desktop_ready(&mut self) {
        if matches!(self.owner, OwnerState::Connected { .. })
            && let Some(ready) = self.desktop_readiness.take()
        {
            let _ = ready.send(());
        }
    }
}

pub struct Hub {
    inner: Mutex<Inner>,
    execution_demand: tokio::sync::watch::Sender<Option<ExecutionDemand>>,
    history_demand: tokio::sync::watch::Sender<Vec<String>>,
    named_demand: tokio::sync::watch::Sender<()>,
    startup_stage: tokio::sync::watch::Sender<(
        Option<shellboy::shared::startup::StartupStage>,
        Option<serde_json::Value>,
    )>,
    /// Losses reported by relayed calls that no Core served; changed only under `inner` (Studio #645).
    losses: tokio::sync::watch::Sender<u64>,
    /// Told each Core that another one replaced, so it never touches what belongs to the new one.
    pub(crate) core_replaced: std::sync::OnceLock<Box<dyn Fn(String) + Send + Sync>>,
}

/// Removes the session when dropped.
pub struct SessionGuard {
    hub: Arc<Hub>,
    id: u64,
    pub wake: Arc<Notify>,
}

impl Drop for SessionGuard {
    fn drop(&mut self) {
        let mut inner = self.hub.lock();
        if inner
            .sessions
            .remove(&self.id)
            .is_some_and(|session| session.named.is_some())
        {
            self.hub.named_demand.send_replace(());
        }
        self.hub.execution_demand.send_if_modified(|current| {
            if current
                .as_ref()
                .is_some_and(|demand| demand.session == self.id)
            {
                *current = None;
                true
            } else {
                false
            }
        });
        self.hub.update_history_demand(&inner);
    }
}

impl Hub {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            startup_stage: tokio::sync::watch::channel((None, None)).0,
            history_demand: tokio::sync::watch::channel(Vec::new()).0,
            execution_demand: tokio::sync::watch::channel(None).0,
            named_demand: tokio::sync::watch::channel(()).0,
            losses: tokio::sync::watch::channel(0).0,
            core_replaced: std::sync::OnceLock::new(),
            inner: Mutex::new(Inner {
                next: 0,
                owner: OwnerState::Unreachable,
                last_core: None,
                waits: 0,
                #[cfg(unix)]
                owner_observed: false,
                desktop_readiness: None,
                sessions: HashMap::new(),
                live: live::Store::default(),
                open_calls: None,
            }),
        })
    }

    pub(crate) fn execution_demand(&self) -> tokio::sync::watch::Receiver<Option<ExecutionDemand>> {
        self.execution_demand.subscribe()
    }

    pub(crate) fn select_execution(
        &self,
        guard: &SessionGuard,
        selection: u64,
        thread_id: Option<String>,
    ) -> Result<(), String> {
        if thread_id
            .as_ref()
            .is_some_and(|id| id.is_empty() || id.len() > MAX_ID_BYTES)
        {
            return Err("execution Thread ID must be non-empty and short".into());
        }
        let mut inner = self.lock();
        let current = self.execution_demand.borrow().clone();
        let next = thread_id.map(|thread_id| ExecutionDemand {
            session: guard.id,
            selection,
            thread_id,
        });
        if current == next
            || (next.is_none() && current.as_ref().is_none_or(|d| d.session != guard.id))
        {
            return Ok(());
        }
        if let Some(previous) = current
            && let Some(session) = inner.sessions.get_mut(&previous.session)
        {
            session.pending.execution_selection = Some((previous.selection, false));
            session.pending.execution = None;
            session.wake.notify_one();
        }
        if let Some(demand) = &next
            && let Some(session) = inner.sessions.get_mut(&demand.session)
        {
            session.pending.execution_selection = Some((demand.selection, true));
            session.wake.notify_one();
        }
        self.execution_demand.send_replace(next);
        Ok(())
    }

    pub(crate) fn publish_execution(
        &self,
        demand: &ExecutionDemand,
        execution: Option<shellboy_protocol::event_reply::ThreadExecution>,
    ) {
        let mut inner = self.lock();
        if self.execution_demand.borrow().as_ref() == Some(demand)
            && let Some(session) = inner.sessions.get_mut(&demand.session)
        {
            session.pending.execution = Some((demand.selection, execution));
            session.wake.notify_one();
        }
    }

    pub fn history_demand(&self) -> tokio::sync::watch::Receiver<Vec<String>> {
        self.history_demand.subscribe()
    }

    fn update_history_demand(&self, inner: &Inner) {
        let mut ids = BTreeSet::new();
        for id in inner.sessions.values().flat_map(|session| &session.watch) {
            ids.insert(id.clone());
            if ids.len() > shellboy::protocol::MAX_EVENT_THREAD_FILTER {
                ids.pop_last();
            }
        }
        let ids: Vec<_> = ids.into_iter().collect();
        self.history_demand.send_if_modified(|current| {
            if *current == ids {
                return false;
            }
            *current = ids;
            true
        });
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// New session plus the owner state it starts from. Taken under one lock, so no owner
    /// event can fall between the snapshot and the session's first `Pending`.
    pub fn register(self: &Arc<Self>) -> Option<(SessionGuard, OwnerState)> {
        let mut inner = self.lock();
        if inner.sessions.len() >= MAX_SESSIONS {
            return None;
        }
        inner.next += 1;
        let id = inner.next;
        let wake = Arc::new(Notify::new());
        let open_calls = inner.open_calls.clone();
        if open_calls.is_some() {
            wake.notify_one();
        }
        inner.sessions.insert(
            id,
            Session {
                named: None,
                lost_fence: None,
                watch: HashSet::new(),
                list: false,
                pending: Pending {
                    open_calls,
                    ..Pending::default()
                },
                wake: wake.clone(),
                live_seen: HashMap::new(),
                live_dirty: BTreeSet::new(),
            },
        );
        let owner = inner.owner.clone();
        Some((
            SessionGuard {
                hub: self.clone(),
                id,
                wake,
            },
            owner,
        ))
    }

    pub fn session_count(&self) -> usize {
        self.lock().sessions.len()
    }

    pub fn owner_state(&self) -> OwnerState {
        self.lock().owner.clone()
    }

    pub(crate) fn publish_locations(
        &self,
        instance: &str,
        epoch: &str,
        locations: crate::locations::Locations,
    ) -> bool {
        let mut inner = self.lock();
        let OwnerState::Connected { info } = &mut inner.owner else {
            return false;
        };
        if info.instance_id.as_deref() != Some(instance)
            || info.operation_epoch.as_deref() != Some(epoch)
        {
            return false;
        }
        info.locations = Some(locations);
        for session in inner.sessions.values_mut() {
            session.pending.locations = true;
            session.wake.notify_one();
        }
        true
    }

    /// Arm the one-time desktop startup notification before starting observation.
    #[doc(hidden)]
    pub fn desktop_ready(&self) -> oneshot::Receiver<()> {
        let (ready, receiver) = oneshot::channel();
        self.lock().desktop_readiness = Some(ready);
        receiver
    }

    /// Replace a session's subscription. Invalid input is refused whole.
    pub fn watch(
        &self,
        guard: &SessionGuard,
        thread_ids: Vec<String>,
        list: bool,
        named: Option<crate::envelope::NamedWatch>,
    ) -> Result<(), String> {
        let token_ok = |token: &str| !token.is_empty() && token.len() <= 1024;
        if named
            .as_ref()
            .and_then(|watch| watch.fence.as_ref())
            .is_some_and(|fence| {
                !token_ok(&fence.page_cursor)
                    || fence
                        .unit_cursor
                        .as_deref()
                        .is_some_and(|token| !token_ok(token))
            })
        {
            return Err("invalid named-request fence".into());
        }
        if thread_ids.len() > MAX_WATCH {
            return Err(format!("at most {MAX_WATCH} thread_ids can be watched"));
        }
        if thread_ids
            .iter()
            .any(|id| id.is_empty() || id.len() > MAX_ID_BYTES)
        {
            return Err("thread_ids must be non-empty and short".into());
        }
        let mut inner = self.lock();
        let Inner { sessions, live, .. } = &mut *inner;
        if let Some(session) = sessions.get_mut(&guard.id) {
            let mut named = named;
            match named.as_mut() {
                Some(watch) if watch.fence.is_some() && watch.fence == session.lost_fence => {
                    watch.fence = None;
                }
                Some(watch) if watch.fence.is_some() => session.lost_fence = None,
                Some(_) => {}
                None => session.lost_fence = None,
            }
            let changed = session.named.is_some() != named.is_some()
                || session
                    .named
                    .as_ref()
                    .and_then(|watch| watch.fence.as_ref())
                    != named.as_ref().and_then(|watch| watch.fence.as_ref());
            if changed {
                if named.is_none() {
                    session.pending.named = None;
                }
                session.named = named;
                self.named_demand.send_replace(());
            }
            session.watch = thread_ids.into_iter().collect();
            let list_continues = session.list && list;
            session.list = list;
            let watch = &session.watch;
            session.pending.history.retain(|id, _| watch.contains(id));
            if session
                .pending
                .pending_hold
                .as_ref()
                .is_some_and(|(id, _)| !watch.contains(id))
            {
                session.pending.pending_hold = None;
            }
            session
                .pending
                .pending_hold_lost
                .retain(|id| watch.contains(id));
            session
                .pending
                .history_ends
                .retain(|end| watch.contains(&end.thread_id));
            if !list_continues {
                session.pending.threads.retain(|id, _| watch.contains(id));
                session.pending.summaries = None;
            }
            session
                .pending
                .attempt_ends
                .retain(|end| watch.contains(&end.thread_id));
            session
                .pending
                .shell_placements
                .retain(|(thread, _), _| watch.contains(thread));
            session.live_seen.retain(|id, _| watch.contains(id));
            session.live_dirty.retain(|id| watch.contains(id));
            // A tab that starts watching a Thread mid-attempt is sent what is held.
            for id in watch {
                if live.holds(id)
                    && !session.live_seen.contains_key(id)
                    && session.live_dirty.insert(id.clone())
                {
                    session.wake.notify_one();
                }
            }
            session
                .pending
                .output
                .retain(|(thread, _), _| watch.contains(thread));
        }
        self.update_history_demand(&inner);
        Ok(())
    }

    pub(crate) fn named_watch_changed(&self) -> tokio::sync::watch::Receiver<()> {
        self.named_demand.subscribe()
    }

    pub(crate) fn named_watch(
        &self,
        after: u64,
    ) -> (
        bool,
        Option<(u64, shellboy_protocol::command_args::NamedRequestFence)>,
    ) {
        let inner = self.lock();
        let mut enabled = false;
        let mut next = None;
        let mut first = None;
        for (&id, session) in &inner.sessions {
            let Some(watch) = &session.named else {
                continue;
            };
            enabled = true;
            let Some(fence) = &watch.fence else { continue };
            if first.as_ref().is_none_or(|(prior, _)| id < *prior) {
                first = Some((id, fence));
            }
            if id > after && next.as_ref().is_none_or(|(prior, _)| id < *prior) {
                next = Some((id, fence));
            }
        }
        (
            enabled,
            next.or(first).map(|(id, fence)| (id, fence.clone())),
        )
    }

    /// This tab's fence cannot join the shared wait: it gives up the fence and
    /// takes a new baseline through the existing `lost` offer.
    pub(crate) fn lose_named_fence(
        &self,
        id: u64,
        fence: &shellboy_protocol::command_args::NamedRequestFence,
    ) {
        let mut inner = self.lock();
        if let Some(session) = inner.sessions.get_mut(&id)
            && let Some(watch) = &mut session.named
            && watch.fence.as_ref() == Some(fence)
        {
            watch.fence = None;
            session.lost_fence = Some(fence.clone());
            session.pending.named = Some(crate::envelope::NamedOffer {
                request: None,
                fence: None,
                unit_cursor: None,
                changes: None,
                reset: true,
            });
            session.wake.notify_one();
        }
    }

    fn apply_named(id: u64, session: &mut Session, event: &NamedEvent, reset: bool) -> bool {
        let Some(watch) = &mut session.named else {
            return false;
        };
        let request = event
            .selected
            .as_ref()
            .filter(|(selected, fence)| *selected == id && watch.fence.as_ref() == Some(fence))
            .map(|(_, fence)| fence.clone());
        if !reset && request.is_none() && event.changes.is_none() {
            return false;
        }
        let fence = request.as_ref().and_then(|_| event.fence.clone());
        // A slow tab gets a gap, not a queue of unconsumed units.
        let lost = reset || session.pending.named.is_some();
        if lost
            || fence.as_ref().is_some_and(|result| {
                result.coverage != shellboy_protocol::event_reply::NamedFenceCoverage::NotReached
            })
        {
            watch.fence = None;
        }
        session.pending.named = Some(crate::envelope::NamedOffer {
            request,
            fence: if lost { None } else { fence },
            unit_cursor: if lost {
                None
            } else {
                event.unit_cursor.clone()
            },
            changes: if lost { None } else { event.changes.clone() },
            reset: lost,
        });
        true
    }

    fn supersede_with_resync(session: &mut Session) {
        session.pending.resync = true;
        session.pending.threads.clear();
        session.pending.output.clear();
        session.pending.summaries = None;
        session.pending.history.clear();
        session.pending.pending_hold = None;
        session.pending.pending_hold_lost.clear();
        session.pending.history_ends.clear();
        session.pending.attempt_ends.clear();
        session.pending.shell_placements.clear();
    }

    fn mark_thread_dirty(session: &mut Session, id: &str) -> bool {
        if session.pending.resync || session.pending.threads.contains_key(id) {
            return false;
        }
        if session.pending.threads.len() >= MAX_PENDING_THREADS {
            Self::supersede_with_resync(session);
            return true;
        }
        session
            .pending
            .threads
            .insert(id.to_owned(), PendingThread::default())
            .is_none()
    }

    /// Hints from the long-poll: mark dirty for sessions that watch the Thread or show the list.
    pub fn hint<'a>(&self, thread_ids: impl IntoIterator<Item = &'a str> + Clone) {
        let mut inner = self.lock();
        for session in inner.sessions.values_mut() {
            if session.pending.resync {
                continue;
            }
            let mut touched = false;
            for id in thread_ids.clone() {
                if session.watch.contains(id) || session.list {
                    touched |= session.pending.history.remove(id).is_some();
                    if let Some(thread) = session.pending.threads.get_mut(id) {
                        thread.history_unchanged = false;
                    }
                    touched |= Self::mark_thread_dirty(session, id);
                }
            }
            if touched
                || (session.pending.summaries.is_some()
                    && thread_ids
                        .clone()
                        .into_iter()
                        .any(|id| session.watch.contains(id) || session.list))
            {
                session.pending.summaries = None;
                session.wake.notify_one();
            }
        }
    }

    pub(crate) fn startup_stages(
        &self,
    ) -> tokio::sync::watch::Receiver<(
        Option<shellboy::shared::startup::StartupStage>,
        Option<serde_json::Value>,
    )> {
        self.startup_stage.subscribe()
    }

    #[cfg(unix)]
    pub(crate) fn team_readiness(&self) -> TeamReadiness {
        let inner = self.lock();
        match inner.owner {
            OwnerState::Connected { .. } => TeamReadiness::Connected,
            OwnerState::Unreachable | OwnerState::ProtocolRefused { .. }
                if !inner.owner_observed || self.startup_stage.borrow().0.is_some() =>
            {
                TeamReadiness::NotReady
            }
            OwnerState::Unreachable | OwnerState::ProtocolRefused { .. } => {
                TeamReadiness::Unreachable
            }
        }
    }

    pub(crate) fn startup_progress(&self, value: Option<serde_json::Value>) {
        self.startup_stage.send_if_modified(|observation| {
            if observation.1 == value {
                return false;
            }
            observation.1 = value;
            true
        });
    }

    /// The count of validated waits, taken right before each relayed IPC attempt (Studio #645).
    pub(crate) fn waits(&self) -> u64 {
        self.lock().waits
    }

    /// The reported losses; the events loop retires its open wait when this moves (Studio #645).
    pub(crate) fn losses(&self) -> tokio::sync::watch::Receiver<u64> {
        self.losses.subscribe()
    }

    /// A relayed call that no Core served (`owner::no_core_served`, Studio #645). It counts only while the
    /// hub says Connected, no wait was validated since `waits` was taken before the attempt, and an attempt
    /// that selected an instance selected the connected one. Then every tab gets the owner event at once,
    /// before any later call result (`ws::publish_pending`), and the events loop retires its open wait and
    /// takes its failure path, which writes the startup stage and the observed bit. Only the loop announces
    /// `Connected` and `Restarted`.
    pub(crate) fn report_no_core(&self, waits: u64, selected: Option<&str>) -> bool {
        let mut inner = self.lock();
        let OwnerState::Connected { info } = &inner.owner else {
            return false;
        };
        if inner.waits != waits
            || selected.is_some_and(|id| info.instance_id.as_deref() != Some(id))
        {
            return false;
        }
        inner.owner = OwnerState::Unreachable;
        Self::retire_open_calls(&mut inner);
        for session in inner.sessions.values_mut() {
            Self::supersede_with_resync(session);
            session.pending.owner = Some(OwnerEvent::Unreachable);
            session.wake.notify_one();
        }
        self.losses.send_modify(|losses| *losses += 1);
        true
    }

    /// A lost owner's list goes with the state that says so: no later tab and no undelivered frame gets it.
    /// A tab keeps the calls it was told, as it keeps its running shells (#603).
    fn retire_open_calls(inner: &mut Inner) {
        inner.open_calls = None;
        for session in inner.sessions.values_mut() {
            session.pending.open_calls = None;
        }
    }

    pub(crate) fn owner_unreachable(
        &self,
        stage: Option<shellboy::shared::startup::StartupStage>,
        refusal: Option<crate::owner::ProtocolRefusal>,
        announce: bool,
    ) {
        let mut inner = self.lock();
        let next = refusal.map_or(OwnerState::Unreachable, |refusal| {
            OwnerState::ProtocolRefused { refusal }
        });
        let announce = announce || inner.owner != next;
        inner.owner = next;
        Self::retire_open_calls(&mut inner);
        #[cfg(unix)]
        {
            inner.owner_observed = true;
        }
        self.startup_stage.send_if_modified(|previous| {
            if previous.0 == stage {
                return false;
            }
            previous.0 = stage;
            true
        });
        if announce {
            for session in inner.sessions.values_mut() {
                Self::supersede_with_resync(session);
                session.pending.owner = Some(OwnerEvent::Unreachable);
                session.wake.notify_one();
            }
        }
    }

    fn coalesce_summaries(
        pending: &Pending,
        incoming: Option<&SummaryPage>,
    ) -> Option<SummaryPage> {
        let incoming = incoming?;
        let lost = |from: &str| {
            Some(SummaryPage {
                from: from.to_owned(),
                to: incoming.to.clone(),
                changes: Vec::new(),
                coverage_lost: true,
            })
        };
        let (from, previous) = match &pending.summaries {
            Some(page)
                if !incoming.coverage_lost && !page.coverage_lost && page.to == incoming.from =>
            {
                (&page.from, page.changes.as_slice())
            }
            Some(page) => return lost(&page.from),
            None if pending.threads.is_empty() && incoming.coverage_lost => {
                return lost(&incoming.from);
            }
            None if pending.threads.is_empty() => (&incoming.from, &[][..]),
            // A keyed hint without a fence cannot be ordered by this page.
            None => return None,
        };
        let mut by_thread = BTreeMap::new();
        for change in previous.iter().chain(&incoming.changes) {
            if let Some(prior) = by_thread.insert(&change.thread_id, change)
                && change.active_unchanged
                && !prior.active_unchanged
            {
                // The newer notice does not repeat the earlier fact. Do not
                // replace that fact with a claim that the whole span preserved it.
                return lost(from);
            }
            if by_thread.len() > shellboy::protocol::MAX_EVENT_CHANGES {
                return lost(from);
            }
        }
        let mut changes: Vec<_> = by_thread.into_values().cloned().collect();
        changes.sort_unstable_by_key(|change| change.seq);
        Some(SummaryPage {
            from: from.clone(),
            to: incoming.to.clone(),
            changes,
            coverage_lost: false,
        })
    }

    /// Publish a single owner reply, including its slot replacement, before any tab can drain it.
    pub fn apply_events<'a>(
        &self,
        owner: Option<(OwnerState, OwnerEvent)>,
        thread_ids: impl IntoIterator<Item = &'a str> + Clone,
        text: Option<Vec<live::Entry>>,
        ends: Vec<shellboy_protocol::event_reply::EventAttemptEnd>,
        EventUpdate {
            reset,
            resync,
            output,
            config_changed,
            index_changed,
            retention_changed,
            summaries,
            history_changes,
            history_unchanged,
            shell_placements,
            named,
            open_calls,
            losses_seen,
        }: EventUpdate<'_>,
    ) -> bool {
        const MAX_PENDING_ENDS: usize = 256;
        use shellboy_protocol::event_reply::{EventAttemptOutcome, EventChange};
        // Core marks the Thread after settling its reply. Classify terminal
        // facts against this cut, whether or not it offers a canonical row.
        let history_marks: BTreeMap<_, _> = history_changes
            .iter()
            .map(|change| (change.thread_id.as_str(), change.seq))
            .collect();
        let history = history_changes.iter().find_map(|change| {
            let body = change.history.as_ref()?;
            let json = serde_json::value::to_raw_value(&EventChange {
                thread_id: change.thread_id.clone(),
                seq: change.seq,
                summary: None,
                active: None,
                active_unchanged: false,
                history_revision: None,
                outputs: change.outputs.clone(),
                history_coverage_lost: false,
                pending_hold: None,
                thread_facts_seq: change.thread_facts_seq,
                history: Some(body.clone()),
            })
            .ok()?;
            Some((
                change.thread_id.as_str(),
                HistoryBody {
                    seq: change.seq,
                    json: Arc::from(json),
                },
            ))
        });
        use shellboy_protocol::event_reply::PendingHoldUpdate;
        let holds: Vec<_> = history_changes
            .iter()
            .filter_map(|change| {
                let update = change.pending_hold.as_ref()?;
                let body = if matches!(update, PendingHoldUpdate::Complete { .. }) {
                    serde_json::to_string(&ServerFrame::PendingHold {
                        thread_id: change.thread_id.clone(),
                        update: update.clone(),
                    })
                    .ok()
                    .filter(|frame| frame.len() <= MAX_SERVER_FRAME_BYTES)
                    .map(Arc::<str>::from)
                } else {
                    None
                };
                Some((&change.thread_id, body))
            })
            .collect();
        let mut inner = self.lock();
        // A report accepted while this wait was open retires it: the loop takes its failure path (Studio #645).
        if losses_seen.is_some_and(|seen| seen != *self.losses.borrow()) {
            return false;
        }
        inner.waits += 1;
        let changed = if reset || text.is_some() {
            inner.live.apply(text.unwrap_or_default(), reset)
        } else {
            Vec::new()
        };
        let open_calls = open_calls.and_then(|(threads, incomplete)| {
            let frame: Arc<str> = serde_json::to_string(&ServerFrame::OpenCalls {
                threads,
                incomplete,
            })
            .expect("open calls are plain data")
            .into();
            let before = inner.open_calls.replace(frame.clone());
            (before.as_ref() != Some(&frame)).then_some(frame)
        });
        let mut replaced = None;
        if let Some((state, _)) = &owner {
            inner.owner = state.clone();
            if let OwnerState::Connected { info } = state
                && let Some(core) = &info.instance_id
            {
                replaced = (inner.last_core.replace(core.clone())).filter(|old| old != core);
            }
            #[cfg(unix)]
            {
                inner.owner_observed = true;
            }
            self.startup_stage
                .send_if_modified(|observation| observation.0.take().is_some());
            inner.publish_desktop_ready();
        }
        for (&id, session) in &mut inner.sessions {
            let mut touched = false;
            if let Some(frame) = &open_calls {
                session.pending.open_calls = Some(frame.clone());
                touched = true;
            }
            if retention_changed && !session.pending.retention_changed {
                session.pending.retention_changed = true;
                touched = true;
            }
            if index_changed && !session.pending.index_changed {
                session.pending.index_changed = true;
                touched = true;
            }
            if config_changed && !session.pending.config_changed {
                session.pending.config_changed = true;
                touched = true;
            }
            if let Some((_, event)) = &owner {
                session.pending.owner = Some(*event);
                touched = true;
            }
            if !resync && !session.pending.resync {
                for (id, body) in &holds {
                    if !session.watch.contains(*id) {
                        continue;
                    }
                    if (body.is_some()
                        || session
                            .pending
                            .pending_hold
                            .as_ref()
                            .is_some_and(|(key, _)| key == *id))
                        && let Some((key, _)) = session.pending.pending_hold.take()
                    {
                        session.pending.pending_hold_lost.insert(key);
                    }
                    if let Some(body) = body {
                        session.pending.pending_hold_lost.remove(*id);
                        session.pending.pending_hold = Some(((*id).clone(), body.clone()));
                    } else {
                        session.pending.pending_hold_lost.insert((*id).clone());
                    }
                    touched = true;
                }
                if session.list
                    && (summaries.is_some() || thread_ids.clone().into_iter().next().is_some())
                {
                    let merged = Self::coalesce_summaries(&session.pending, summaries.as_ref());
                    // A contiguous page that changed nothing stays coalesced
                    // without waking the tab; the next frame carries its span.
                    let quiet = thread_ids.clone().into_iter().next().is_none()
                        && summaries
                            .as_ref()
                            .is_some_and(|page| page.changes.is_empty() && !page.coverage_lost)
                        && merged.as_ref().is_some_and(|page| !page.coverage_lost);
                    session.pending.summaries = merged;
                    touched |= !quiet;
                }
                // If an earlier change for this key is still pending, the tab
                // can only requalify from the hint, not skip a change.
                for id in thread_ids.clone() {
                    let fresh = !session.pending.threads.contains_key(id);
                    session.pending.history.remove(id);
                    if let Some((_, body)) = history.as_ref().filter(|(key, _)| {
                        *key == id
                            && session.watch.contains(id)
                            && !session.pending.threads.contains_key(id)
                    }) {
                        session.pending.history.insert(id.to_owned(), body.clone());
                    }
                    if session.watch.contains(id) || session.list {
                        touched |= Self::mark_thread_dirty(session, id);
                    }
                    if let Some(thread) = session.pending.threads.get_mut(id) {
                        thread.history_unchanged = history_unchanged.contains(id)
                            && session.watch.contains(id)
                            && (fresh || thread.history_unchanged);
                    }
                }
                for end in ends
                    .iter()
                    .filter(|end| session.watch.contains(&end.thread_id))
                {
                    touched = true;
                    if session.pending.attempt_ends.len() + session.pending.history_ends.len()
                        == MAX_PENDING_ENDS
                    {
                        Self::supersede_with_resync(session);
                        touched = true;
                        break;
                    }
                    if end.outcome == EventAttemptOutcome::Adopted
                        && end.reply_id.is_some()
                        && history_marks
                            .get(end.thread_id.as_str())
                            .is_some_and(|seq| end.seq < *seq)
                        && session.pending.threads.contains_key(&end.thread_id)
                    {
                        session.pending.history_ends.push(end.clone());
                    } else {
                        session.pending.attempt_ends.push(end.clone());
                    }
                }
            }
            if !resync && !session.pending.resync {
                for placement in shell_placements
                    .iter()
                    .filter(|fact| session.watch.contains(&fact.thread_id))
                {
                    let key = (placement.thread_id.clone(), placement.execution_id.clone());
                    if !session.pending.shell_placements.contains_key(&key)
                        && session.pending.shell_placements.len() == MAX_PENDING_PLACEMENTS
                    {
                        Self::supersede_with_resync(session);
                        touched = true;
                        break;
                    }
                    session
                        .pending
                        .shell_placements
                        .insert(key, placement.clone());
                    touched = true;
                }
            }
            if !resync && !session.pending.resync {
                for fact in output
                    .iter()
                    .filter(|fact| session.watch.contains(&fact.thread_id))
                {
                    let key = (fact.thread_id.clone(), fact.execution_id.clone());
                    if !session.pending.output.contains_key(&key)
                        && session.pending.output.len() == MAX_PENDING_OUTPUT
                    {
                        Self::supersede_with_resync(session);
                        touched = true;
                        break;
                    }
                    let newest = session
                        .pending
                        .output
                        .entry(key)
                        .or_insert_with(|| fact.clone());
                    if fact.seq > newest.seq {
                        *newest = fact.clone();
                    }
                    touched = true;
                }
            }
            if resync || session.pending.resync {
                Self::supersede_with_resync(session);
                touched |= resync;
            }
            if let Some(named) = &named {
                touched |= Self::apply_named(
                    id,
                    session,
                    named,
                    reset || owner.is_some() || session.pending.resync,
                );
            }
            if touched {
                session.pending.admit_history_bodies();
            }
            for id in &changed {
                if session.watch.contains(id) {
                    touched |= session.live_dirty.insert(id.clone());
                }
            }
            if touched {
                session.wake.notify_one();
            }
        }
        drop(inner);
        if let (Some(replaced), Some(clean)) = (replaced, self.core_replaced.get()) {
            clean(replaced);
        }
        true
    }

    /// Slot-only input for scripted bridge fixtures.
    pub fn live_apply(&self, entries: Vec<live::Entry>, reset: bool) {
        self.apply_events(
            None,
            [],
            Some(entries),
            Vec::new(),
            EventUpdate {
                reset,
                ..EventUpdate::default()
            },
        );
    }

    /// The owner is gone: nothing it held can be trusted. Tabs discard on the `owner` frame.
    pub fn live_clear(&self) {
        let mut inner = self.lock();
        inner.live.clear();
        for session in inner.sessions.values_mut() {
            session.pending.attempt_ends.clear();
            session.pending.history.clear();
            for thread in session.pending.threads.values_mut() {
                thread.history_unchanged = false;
            }
            session.pending.pending_hold = None;
            session.pending.pending_hold_lost.clear();
            session.pending.history_ends.clear();
            session.pending.shell_placements.clear();
            session.pending.output.clear();
            session.live_seen.clear();
            session.live_dirty.clear();
        }
    }

    /// Frames for the Threads whose live text changed since the session was last told.
    pub fn take_live(&self, guard: &SessionGuard) -> Vec<live::Out> {
        let mut inner = self.lock();
        let Inner { sessions, live, .. } = &mut *inner;
        sessions
            .get_mut(&guard.id)
            .map_or_else(Vec::new, |session| Self::drain_live(session, live, false))
    }

    fn drain_live(session: &mut Session, live: &live::Store, replacement: bool) -> Vec<live::Out> {
        if replacement {
            session.live_seen.clear();
            session.live_dirty = session
                .watch
                .iter()
                .filter(|id| live.holds(id))
                .cloned()
                .collect();
        }
        std::mem::take(&mut session.live_dirty)
            .into_iter()
            .filter_map(|id| {
                let mut seen = session.live_seen.get(&id).copied();
                let out = live.out(&id, &mut seen);
                match seen {
                    Some(s) => session.live_seen.insert(id, s),
                    None => session.live_seen.remove(&id),
                };
                out
            })
            .collect()
    }

    /// Drain the pending reply and its live replay from the same hub cut.
    pub fn take_delivery(&self, guard: &SessionGuard) -> (Pending, OwnerState, Vec<live::Out>) {
        let mut inner = self.lock();
        let Inner {
            sessions,
            live,
            owner,
            ..
        } = &mut *inner;
        let (pending, frames) = sessions.get_mut(&guard.id).map_or_else(
            || (Pending::default(), Vec::new()),
            |session| {
                let pending = std::mem::take(&mut session.pending);
                let frames = Self::drain_live(session, live, pending.resync);
                (pending, frames)
            },
        );
        (pending, owner.clone(), frames)
    }

    /// Take (and clear) what the session has not been told, with the owner state to send.
    pub fn take(&self, guard: &SessionGuard) -> (Pending, OwnerState) {
        let mut inner = self.lock();
        let owner = inner.owner.clone();
        let pending = inner
            .sessions
            .get_mut(&guard.id)
            .map(|s| std::mem::take(&mut s.pending))
            .unwrap_or_default();
        (pending, owner)
    }
}

pub fn connected(
    instance_id: Option<String>,
    protocol_version: u32,
    owner_version: Option<String>,
) -> OwnerState {
    OwnerState::Connected {
        info: OwnerInfo {
            protocol_version,
            owner_version,
            instance_id,
            operation_epoch: None,
            capabilities: crate::seam::owner_capabilities(),
            locations: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    impl Hub {
        pub(crate) fn connect(&self, core: &str) {
            let state = connected(
                Some(core.into()),
                shellboy::protocol::PROTOCOL_VERSION,
                None,
            );
            let owner = Some((state, OwnerEvent::Connected));
            self.apply_events(owner, [], None, vec![], EventUpdate::default());
        }
    }

    fn ids(pending: Pending) -> Vec<String> {
        pending.threads.into_keys().collect()
    }

    #[test]
    fn an_unmoved_history_revision_reaches_the_tab_only_while_every_coalesced_change_left_it() {
        use shellboy_protocol::event_reply::EventChange;
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false, None).unwrap();
        hub.take(&tab);
        let apply = |seq: u64, moved: bool| {
            let change: EventChange = serde_json::from_value(serde_json::json!({
                "thread_id": "t1", "seq": seq, "history_revision": moved.then_some(seq),
            }))
            .unwrap();
            hub.apply_events(
                None,
                ["t1"],
                None,
                Vec::new(),
                EventUpdate {
                    history_changes: &[change],
                    history_unchanged: if moved {
                        BTreeSet::new()
                    } else {
                        BTreeSet::from(["t1".to_owned()])
                    },
                    ..EventUpdate::default()
                },
            );
        };
        let delivered = || {
            let frame = hub.take(&tab).0.changed().unwrap();
            serde_json::to_value(frame).unwrap()["history_unchanged"].clone()
        };
        apply(1, false);
        assert_eq!(delivered(), serde_json::json!(["t1"]));
        apply(2, true);
        apply(3, false);
        assert!(
            delivered().is_null(),
            "a moved revision coalesced before it"
        );
        apply(4, false);
        apply(5, false);
        assert_eq!(delivered(), serde_json::json!(["t1"]));
        apply(6, false);
        hub.hint(["t1"]);
        assert!(
            delivered().is_null(),
            "an unqualified hint coalesced after it"
        );
    }

    #[test]
    fn a_watch_switch_takes_the_unmoved_revision_with_its_thread_and_keeps_the_next_change() {
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["a".into(), "b".into()], false, None)
            .unwrap();
        hub.take(&tab);
        let reservation: shellboy_protocol::event_reply::EventChange =
            serde_json::from_value(serde_json::json!({"thread_id": "a", "seq": 1})).unwrap();
        hub.apply_events(
            None,
            ["a"],
            None,
            Vec::new(),
            EventUpdate {
                history_changes: &[reservation],
                history_unchanged: BTreeSet::from(["a".to_owned()]),
                ..EventUpdate::default()
            },
        );
        hub.watch(&tab, vec!["b".into()], false, None).unwrap();
        hub.apply_events(None, ["b"], None, Vec::new(), EventUpdate::default());
        let frame = hub.take(&tab).0.changed().unwrap();
        let wire = serde_json::to_string(&frame).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&wire).unwrap(),
            serde_json::json!({"t": "changed", "thread_ids": ["b"], "list": false,
                "config_changed": false, "index_changed": false, "retention_changed": false}),
            "the frame names only B, with no fact left over from A"
        );
    }

    #[test]
    fn newest_exact_execution_selection_does_not_replace_ordinary_watches() {
        let hub = Hub::new();
        let (first, _) = hub.register().unwrap();
        let (second, _) = hub.register().unwrap();
        let demand = hub.execution_demand();
        hub.watch(&first, vec!["first".into()], false, None)
            .unwrap();
        hub.watch(&second, vec!["second".into()], false, None)
            .unwrap();
        hub.select_execution(&first, 1, Some("first".into()))
            .unwrap();
        assert_eq!(hub.take(&first).0.execution_selection, Some((1, true)));
        hub.select_execution(&second, 1, Some("second".into()))
            .unwrap();
        assert_eq!(hub.take(&first).0.execution_selection, Some((1, false)));
        assert_eq!(hub.take(&second).0.execution_selection, Some((1, true)));
        assert_eq!(demand.borrow().as_ref().unwrap().thread_id, "second");
        hub.select_execution(&first, 2, None).unwrap();
        assert_eq!(demand.borrow().as_ref().unwrap().thread_id, "second");
        hub.hint(["first", "second"]);
        assert_eq!(ids(hub.take(&first).0), ["first"]);
        assert_eq!(ids(hub.take(&second).0), ["second"]);
        drop(second);
        assert!(demand.borrow().is_none());
    }

    #[test]
    fn hints_coalesce_and_follow_the_subscription() {
        let hub = Hub::new();
        let (a, _) = hub.register().unwrap();
        let (b, _) = hub.register().unwrap();
        hub.watch(&a, vec!["t1".into()], false, None).unwrap();
        hub.watch(&b, vec![], true, None).unwrap();
        for _ in 0..1000 {
            hub.hint(["t1", "t2"]);
        }
        let (pa, _) = hub.take(&a);
        assert_eq!(ids(pa), ["t1"]);
        let (pb, _) = hub.take(&b);
        assert_eq!(ids(pb), ["t1", "t2"]);
        assert!(hub.take(&a).0.is_empty());
    }

    #[test]
    fn list_watchers_receive_changed_ids_even_when_thread_is_unwatched() {
        let hub = Hub::new();
        let (list_tab, _) = hub.register().unwrap();
        hub.watch(&list_tab, vec![], true, None).unwrap();
        hub.apply_events(
            None,
            ["unwatched"],
            None,
            Vec::new(),
            EventUpdate::default(),
        );
        let pending = hub.take(&list_tab).0;
        assert_eq!(ids(pending), ["unwatched"]);
    }

    #[test]
    fn contiguous_summary_pages_keep_latest_fact_for_each_thread() {
        use shellboy_protocol::event_reply::EventChange;
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec![], true, None).unwrap();
        let image = |id: &str, seq: u64| -> EventChange {
            serde_json::from_value(serde_json::json!({"thread_id":id,"seq":seq,"summary":{
                "thread_id":id,"detail_revision":1,"title":"Committed","state":"running","activity":"running",
                "cwd":"/","excerpt":"","updated_at":"now","has_children":false,
                "awaiting_replies":0,"awaiting_named_count":0,"awaiting_thread_count":0,
                "awaiting_replies_count_exact":true,"awaiting_named_count_exact":true,
                "awaiting_thread_count_exact":true,"active":true
            }}))
            .unwrap()
        };
        let offer = |from: &str, to: &str, changes: Vec<EventChange>| {
            let ids: Vec<_> = changes.iter().map(|c| c.thread_id.clone()).collect();
            hub.apply_events(
                None,
                ids.iter().map(String::as_str),
                None,
                vec![],
                EventUpdate {
                    summaries: Some(SummaryPage {
                        from: from.into(),
                        to: to.into(),
                        changes,
                        coverage_lost: false,
                    }),
                    ..EventUpdate::default()
                },
            );
        };
        offer("before", "middle", vec![image("a", 1), image("b", 2)]);
        let mut hint = image("a", 3);
        hint.summary = None;
        offer("middle", "after", vec![hint.clone(), image("c", 4)]);
        let pending = hub.take(&tab).0;
        let page = pending.summaries.unwrap();
        assert_eq!((page.from.as_str(), page.to.as_str()), ("before", "after"));
        assert_eq!(page.changes, vec![image("b", 2), hint, image("c", 4)]);
        let fact: EventChange = serde_json::from_value(serde_json::json!({
            "thread_id": "a", "seq": 5, "active": false
        }))
        .unwrap();
        offer("after", "fact", vec![fact.clone()]);
        offer("fact", "quiet", vec![]);
        let page = hub.take(&tab).0.changed().unwrap();
        let wire = serde_json::to_value(page).unwrap();
        assert_eq!(wire["summaries"]["to"], "quiet");
        assert_eq!(wire["summaries"]["changes"][0]["active"], false);

        offer("quiet", "committed", vec![image("a", 6)]);
        let preserving: EventChange = serde_json::from_value(serde_json::json!({
            "thread_id": "a", "seq": 7, "active_unchanged": true
        }))
        .unwrap();
        offer("committed", "notice", vec![preserving]);
        let wire = serde_json::to_value(hub.take(&tab).0.changed().unwrap()).unwrap();
        assert_eq!(wire["summaries"]["from"], "quiet");
        assert_eq!(wire["summaries"]["to"], "notice");
        assert_eq!(wire["summaries"]["coverage_lost"], true);
        assert_eq!(wire["summaries"]["changes"], serde_json::json!([]));
        assert_eq!(wire["thread_ids"], serde_json::json!(["a"]));

        offer("first", "second", vec![image("a", 5)]);
        offer("gap", "last", vec![image("b", 6)]);
        let pending = hub.take(&tab).0;
        let gap = pending.summaries.unwrap();
        assert!(gap.coverage_lost);
        assert_eq!((gap.from.as_str(), gap.to.as_str()), ("first", "last"));
        assert!(gap.changes.is_empty());
        assert_eq!(pending.threads.keys().collect::<Vec<_>>(), ["a", "b"]);
    }

    #[test]
    fn empty_summary_page_stays_coalesced_without_waking_the_list_tab() {
        use futures_util::FutureExt;
        use shellboy_protocol::event_reply::EventChange;
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec![], true, None).unwrap();
        while tab.wake.notified().now_or_never().is_some() {}
        let offer = |from: &str, to: &str, changes: Vec<EventChange>, lost: bool| {
            let ids: Vec<_> = changes.iter().map(|c| c.thread_id.clone()).collect();
            hub.apply_events(
                None,
                ids.iter().map(String::as_str),
                None,
                vec![],
                EventUpdate {
                    summaries: Some(SummaryPage {
                        from: from.into(),
                        to: to.into(),
                        changes,
                        coverage_lost: lost,
                    }),
                    ..EventUpdate::default()
                },
            );
        };
        let woken = || tab.wake.notified().now_or_never().is_some();
        offer("start", "quiet", vec![], false);
        offer("quiet", "still", vec![], false);
        assert!(!woken());

        let change: EventChange =
            serde_json::from_value(serde_json::json!({"thread_id": "a", "seq": 3})).unwrap();
        offer("still", "changed", vec![change.clone()], false);
        assert!(woken());
        let wire = serde_json::to_value(hub.take(&tab).0.changed().unwrap()).unwrap();
        assert_eq!(wire["summaries"]["from"], "start");
        assert_eq!(wire["summaries"]["to"], "changed");
        assert_eq!(wire["summaries"]["changes"], serde_json::json!([change]));

        // A page that loses coverage, alone or by a gap, is news and wakes the tab.
        offer("changed", "lost", vec![], true);
        assert!(woken());
        hub.take(&tab);
        offer("next", "quiet", vec![], false);
        assert!(!woken());
        offer("elsewhere", "gap", vec![], false);
        assert!(woken());
        let page = hub.take(&tab).0.summaries.unwrap();
        assert!(page.coverage_lost);
        assert_eq!((page.from.as_str(), page.to.as_str()), ("next", "gap"));
    }

    #[test]
    fn changed_id_overflow_supersedes_with_resync() {
        let hub = Hub::new();
        let (list_tab, _) = hub.register().unwrap();
        hub.watch(&list_tab, vec![], true, None).unwrap();
        let ids = (0..=MAX_PENDING_THREADS)
            .map(|i| format!("t{i}"))
            .collect::<Vec<_>>();
        hub.apply_events(
            None,
            ids.iter().map(String::as_str),
            None,
            Vec::new(),
            EventUpdate::default(),
        );
        let pending = hub.take(&list_tab).0;
        assert!(pending.resync);
        assert!(pending.threads.is_empty());
    }

    #[test]
    fn resync_supersedes_dirty_marks_and_owner_latest_wins() {
        let hub = Hub::new();
        let (a, start) = hub.register().unwrap();
        assert_eq!(start, OwnerState::Unreachable);
        hub.watch(&a, vec!["t1".into()], true, None).unwrap();
        hub.hint(["t1"]);
        hub.apply_events(
            Some((
                connected(Some("i".into()), shellboy::protocol::PROTOCOL_VERSION, None),
                OwnerEvent::Connected,
            )),
            std::iter::empty(),
            None,
            vec![],
            EventUpdate::default(),
        );
        hub.owner_unreachable(None, None, true);
        hub.apply_events(
            None,
            [],
            None,
            Vec::new(),
            EventUpdate {
                resync: true,
                ..EventUpdate::default()
            },
        );
        let (p, owner) = hub.take(&a);
        assert!(p.resync && p.threads.is_empty());
        assert_eq!(p.owner, Some(OwnerEvent::Unreachable));
        assert_eq!(owner, OwnerState::Unreachable);
    }

    #[test]
    fn end_overflow_cannot_replay_the_attempt_ended_in_the_same_reply() {
        use crate::live::{Delta, Entry, Out};
        use shellboy_protocol::event_reply::{EventAttemptEnd, EventAttemptOutcome};
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false, None).unwrap();
        let entry = |id: &str| Entry {
            thread_id: "t1".into(),
            attempt_id: id.into(),
            reply_id: None,
            input_through_node_id: None,
            input_operation_id: None,
            position: None,
            position_superseded: false,
            gap: false,
            deltas: vec![Delta {
                offset: 0,
                reasoning: false,
                text: id.into(),
            }],
        };
        let end = |id: String, seq| EventAttemptEnd {
            thread_id: "t1".into(),
            attempt_id: id,
            reply_id: None,
            outcome: EventAttemptOutcome::NotAdopted,
            output_limit: None,
            agent_failure_reason: None,
            seq,
        };
        hub.live_apply(vec![entry("ended")], false);
        assert!(
            matches!(&hub.take_delivery(&tab).2[..], [Out::Text { attempt_id, .. }] if attempt_id == "ended")
        );
        hub.apply_events(
            None,
            [],
            None,
            (0..256)
                .map(|seq| end(format!("older-{seq}"), seq))
                .collect(),
            EventUpdate::default(),
        );
        hub.apply_events(
            None,
            [],
            Some(vec![entry("successor")]),
            vec![end("ended".into(), 256)],
            EventUpdate::default(),
        );
        let (pending, _, replay) = hub.take_delivery(&tab);
        assert!(pending.resync && pending.attempt_ends.is_empty());
        assert!(matches!(&replay[..], [Out::Text { attempt_id, .. }] if attempt_id == "successor"));
    }

    #[test]
    fn named_offer_is_demand_scoped_and_lag_is_a_gap() {
        use crate::envelope::NamedWatch;
        use shellboy_protocol::{command_args::NamedRequestFence, event_reply::EventsWaitResult};
        let hub = Hub::new();
        let (inbox, _) = hub.register().unwrap();
        let (ordinary, _) = hub.register().unwrap();
        let requested = NamedRequestFence {
            page_cursor: "page-fence".into(),
            unit_cursor: None,
        };
        hub.watch(
            &inbox,
            vec![],
            false,
            Some(NamedWatch {
                fence: Some(requested.clone()),
            }),
        )
        .unwrap();
        hub.watch(&ordinary, vec![], true, None).unwrap();
        let reply: EventsWaitResult = serde_json::from_value(serde_json::json!({
            "status": "changed", "change_cursor":"ordinary-end", "changes":[], "more":false,
            "config_changed":false, "index_changed":false, "retention_changed":false,
            "named_request_fence":{"position":"at","coverage":"covered"},
            "named_request_unit_cursor":"unit-fence",
            "named_request_changes":{"gap":false,"facts":[{"recipient":"human","message_id":"request-1","disposition":"replied"}]}
        })).unwrap();
        let (enabled, selected) = hub.named_watch(0);
        assert!(enabled);
        let publish = |selected, owner, resync| {
            hub.apply_events(
                owner,
                [],
                None,
                vec![],
                EventUpdate {
                    named: Some(NamedEvent::from_reply(selected, &reply)),
                    resync,
                    ..EventUpdate::default()
                },
            )
        };
        publish(selected, None, false);
        let offer = hub.take(&inbox).0.named.unwrap();
        assert_eq!(offer.request, Some(requested));
        assert_eq!(offer.changes.unwrap().facts[0].message_id, "request-1");
        assert!(hub.take(&ordinary).0.named.is_none());
        assert!(hub.named_watch(0).1.is_none());
        publish(None, None, false);
        publish(None, None, false);
        let gap = hub.take(&inbox).0.named.unwrap();
        assert!(gap.reset && gap.changes.is_none() && gap.unit_cursor.is_none());

        // One owner wait may carry both a transition and the named reset. The
        // first drain must already have the replacement owner (sent first).
        publish(
            None,
            Some((
                connected(Some("replacement".into()), 117, None),
                OwnerEvent::Restarted,
            )),
            true,
        );
        let (pending, owner, _) = hub.take_delivery(&inbox);
        assert!(
            matches!(owner, OwnerState::Connected { info } if info.instance_id.as_deref() == Some("replacement"))
        );
        assert!(matches!(pending.owner, Some(OwnerEvent::Restarted)));
        assert!(pending.resync);
        assert!(
            pending
                .named
                .is_some_and(|offer| offer.reset && offer.changes.is_none())
        );
        assert!(hub.take(&inbox).0.is_empty());
    }

    #[test]
    fn sessions_and_watch_are_bounded_and_release_on_drop() {
        let hub = Hub::new();
        let mut guards = Vec::new();
        for _ in 0..MAX_SESSIONS {
            guards.push(hub.register().unwrap().0);
        }
        assert!(hub.register().is_none());
        assert!(
            hub.watch(
                &guards[0],
                (0..=MAX_WATCH).map(|i| format!("t{i}")).collect(),
                false,
                None
            )
            .is_err()
        );
        assert!(
            hub.watch(&guards[0], vec![String::new()], false, None)
                .is_err()
        );
        guards.pop();
        assert_eq!(hub.session_count(), MAX_SESSIONS - 1);
        assert!(hub.register().is_some());
    }

    #[test]
    fn narrowing_the_watch_drops_stale_dirty_marks() {
        let hub = Hub::new();
        let (a, _) = hub.register().unwrap();
        hub.watch(&a, vec!["t1".into(), "t2".into()], true, None)
            .unwrap();
        hub.hint(["t1", "t2"]);
        hub.watch(&a, vec!["t2".into()], false, None).unwrap();
        let (pending, _) = hub.take(&a);
        let frame = serde_json::to_value(pending.changed().unwrap()).unwrap();
        assert_eq!(frame["thread_ids"], serde_json::json!(["t2"]));
    }

    #[test]
    fn live_text_follows_the_subscription_and_a_late_tab_gets_what_is_held() {
        use crate::live::{Delta, Entry, Out};
        let entry = |text: &str, offset: u64| Entry {
            thread_id: "t1".into(),
            attempt_id: "a".into(),
            reply_id: None,
            input_through_node_id: None,
            input_operation_id: None,
            position: None,
            position_superseded: false,
            gap: false,
            deltas: vec![Delta {
                offset,
                reasoning: false,
                text: text.into(),
            }],
        };
        let hub = Hub::new();
        let (a, _) = hub.register().unwrap();
        let (b, _) = hub.register().unwrap();
        hub.watch(&a, vec!["t1".into()], false, None).unwrap();
        hub.watch(&b, vec!["t2".into()], false, None).unwrap();
        for i in 0..1000 {
            hub.live_apply(vec![entry("x", i)], i == 0);
        }
        let frames = hub.take_live(&a);
        assert_eq!(frames.len(), 1, "1000 deltas are one frame");
        let Out::Text { deltas, .. } = &frames[0] else {
            panic!()
        };
        assert_eq!(deltas.len(), 1000);
        assert!(hub.take_live(&b).is_empty(), "not watching t1");
        hub.watch(&b, vec!["t1".into()], false, None).unwrap();
        assert_eq!(hub.take_live(&b).len(), 1, "late tab: what is held");
        hub.live_apply(vec![], false);
        assert_eq!(
            hub.take_live(&a),
            vec![Out::End {
                thread_id: "t1".into()
            }]
        );
        hub.live_apply(vec![entry("y", 0)], false);
        hub.live_clear();
        assert!(hub.take_live(&a).is_empty());
    }

    #[test]
    fn the_list_of_open_calls_is_replaced_whole_also_when_a_thread_was_left_out() {
        let calls = |thread: &str, ids: &[&str]| -> EventOpenCalls {
            serde_json::from_value(serde_json::json!({
                "thread_id": thread, "attempt_id": "a",
                "calls": ids.iter().map(|id| serde_json::json!({
                    "id": id, "name": "Bash", "received_at": "2027-01-01T00:00:00Z",
                })).collect::<Vec<_>>(),
            }))
            .unwrap()
        };
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        let apply = |owner: Option<(&str, OwnerEvent)>,
                     open_calls: Option<(Vec<EventOpenCalls>, bool)>| {
            hub.apply_events(
                owner.map(|(id, event)| (connected(Some(id.into()), 1, None), event)),
                [],
                None,
                Vec::new(),
                EventUpdate {
                    resync: owner.is_some(),
                    open_calls,
                    ..EventUpdate::default()
                },
            );
        };
        // The calls by Thread in the frame the tab is sent, if any, and whether a Thread was left out.
        let told = |guard: &SessionGuard| {
            let frame: serde_json::Value =
                serde_json::from_str(&hub.take(guard).0.open_calls?).unwrap();
            assert_eq!(frame["t"], "open_calls");
            let threads = frame["threads"]
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| {
                    let ids = entry["calls"].as_array().unwrap().iter();
                    let ids: Vec<_> = ids.map(|call| call["id"].as_str().unwrap()).collect();
                    format!("{}:{}", entry["thread_id"].as_str().unwrap(), ids.join(","))
                })
                .collect::<Vec<_>>()
                .join(" ");
            Some((threads, frame["incomplete"] == true))
        };
        let whole = |threads: &str| Some((threads.to_owned(), false));
        let capped = |threads: &str| Some((threads.to_owned(), true));

        let connect = Some(("one", OwnerEvent::Connected));
        apply(
            connect,
            Some((vec![calls("x", &["1", "2"]), calls("y", &["3"])], false)),
        );
        assert_eq!(told(&tab), whole("x:1,2 y:3"));
        apply(None, None);
        assert_eq!(told(&tab), None, "a cut page says nothing of the list");
        apply(
            None,
            Some((vec![calls("x", &["1", "2"]), calls("y", &["3"])], false)),
        );
        assert_eq!(told(&tab), None, "the same list again is not news");
        apply(None, Some((vec![calls("x", &["1"])], true)));
        assert_eq!(told(&tab), capped("x:1"), "nothing of the left-out y stays");
        let (late, _) = hub.register().unwrap();
        assert_eq!(told(&late), capped("x:1"), "a late tab");
        apply(None, Some((vec![], false)));
        assert_eq!(told(&tab), whole(""), "the last call left");

        apply(None, Some((vec![calls("x", &["4"])], false)));
        told(&tab);
        let restart = Some(("two", OwnerEvent::Restarted));
        apply(restart, Some((vec![calls("z", &["5"])], true)));
        assert_eq!(
            told(&tab),
            capped("z:5"),
            "a capped first list of another Core"
        );
        // Either way a loss is found, it retires the held list and a frame no tab was sent yet.
        for found_by_a_call in [true, false] {
            apply(None, Some((vec![calls("z", &["6"])], false)));
            if found_by_a_call {
                assert!(hub.report_no_core(hub.waits(), Some("two")));
            } else {
                hub.owner_unreachable(None, None, true);
            }
            let (late, _) = hub.register().unwrap();
            for tab in [&tab, &late] {
                assert_eq!(told(tab), None);
            }
            apply(
                Some(("two", OwnerEvent::Connected)),
                Some((vec![calls("z", &["7"])], false)),
            );
            assert_eq!(told(&tab), whole("z:7"));
        }
        apply(connect, Some((vec![], false)));
        assert_eq!(told(&tab), whole(""));
    }

    #[test]
    fn a_report_counts_only_for_the_connected_owner_with_no_wait_since_the_attempt() {
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        assert!(
            !hub.report_no_core(hub.waits(), None),
            "cold start: nothing to lose"
        );
        hub.apply_events(
            Some((connected(Some("a".into()), 1, None), OwnerEvent::Connected)),
            [],
            None,
            Vec::new(),
            EventUpdate::default(),
        );
        hub.take(&tab);
        let waits = hub.waits();
        assert!(
            !hub.report_no_core(waits, Some("b")),
            "another instance's absence"
        );
        assert!(
            !hub.report_no_core(waits - 1, None),
            "a wait succeeded since the attempt"
        );
        assert_eq!(hub.take(&tab).0.owner, None);
        assert!(hub.report_no_core(waits, Some("a")));
        let (pending, owner) = hub.take(&tab);
        assert_eq!(pending.owner, Some(OwnerEvent::Unreachable));
        assert!(pending.resync);
        assert_eq!(owner, OwnerState::Unreachable);
        assert_eq!(*hub.losses().borrow(), 1);
        assert!(!hub.report_no_core(waits, None), "once");
        // A wait opened before the report is retired, not published.
        assert!(!hub.apply_events(
            Some((connected(Some("a".into()), 1, None), OwnerEvent::Connected)),
            [],
            None,
            Vec::new(),
            EventUpdate {
                losses_seen: Some(0),
                ..EventUpdate::default()
            },
        ));
        assert_eq!(hub.owner_state(), OwnerState::Unreachable);
        assert_eq!(hub.waits(), waits);
        assert_eq!(hub.take(&tab).0.owner, None);
    }
}

#[cfg(test)]
mod desktop_readiness_tests {
    use super::*;
    use tokio::sync::oneshot::error::TryRecvError;

    #[test]
    fn readiness_follows_published_owner() {
        let hub = Hub::new();
        let mut ready = hub.desktop_ready();
        hub.owner_unreachable(None, None, true);
        assert_eq!(ready.try_recv(), Err(TryRecvError::Empty));
        hub.apply_events(
            Some((
                connected(
                    Some("instance".into()),
                    shellboy::protocol::PROTOCOL_VERSION,
                    None,
                ),
                OwnerEvent::Connected,
            )),
            [],
            None,
            vec![],
            EventUpdate::default(),
        );
        assert_eq!(ready.try_recv(), Ok(()));
    }
}
