# Data layer (foundation, part 2)

Status: implemented (2026-11-07), local only. Code in `web/data/src`, tests in
`web/data/test`. Refines `architecture.md` §2.1; it contains no DOM, CSS, layout, markup or
glyphs and no browser-only types (`tsc` runs with `lib: ES2022` only). The WebSocket is the
only browser API, behind the `Transport` interface (`transport.ts`).

## Modules

| File | Role |
|---|---|
| `protocol.ts` | `/ws` envelope types, strict frame parser, owner record types (hand-written until Shellboy publishes JSON Schema, #244 D) |
| `transport.ts` | `Transport` interface; `WebSocketTransport` (reconnect with doubling delay 1 s to 10 s, injectable socket and timers) |
| `link.ts` | one shared connection: call ids, bounded call scheduler, `watch`, event fan-out, connection signals |
| `operations.ts` | typed operations (the request side of the UX boundary) |
| `refresher.ts` | per-target read coalescing |
| `store.ts` | `ShellboyData`: signals (view model), tracking handles, hint and resync handling |
| `schedules.ts` | validates complete per-Thread schedule and service lists, keyed by definition ID |
| `live.ts` | `LiveText`: one Thread's live text preview (attempt, offsets, incomplete, ending), published once per scheduled tick |
| `errors.ts` | `OpError` kinds and `Outcome<T>` |

The Activity panel observes the open Thread through `store.ts`. One coalesced reader per list (`schedule.list`, `service.list`) reads the complete response on observation and existing Thread change/resync hints. Core caps schedules and services at 64 combined per Thread; there is no client paging or polling. Mutations use `operations.ts` and the existing receipt path.

A Thread change unindexes an in-flight definition read without discarding its same-owner reply. The reply can fill the display, but is stale for actions until the coalesced follow-up settles. Ending demand or changing owner still retires the reply, and local cancellation is not a refresh failure.

## Rules

- **One shared subscription.** The store sends one `watch` frame (union of open Threads, list
  flag) after every change of the tracked set, coalesced per microtask, and again on every
  socket open (the bridge session starts empty).
- **Hints are not data.** `changed`, `resync` and `owner` only cause re-reads
  (`thread.list`, `thread.get`, `history.list`). Hints for Threads nobody opened are ignored.
  Nothing is optimistic: a mutation changes state only when its hint arrives and the Thread
  is re-read.
- **Coalescing.** Per target (`list`, `thread:ID`, `history:ID`) at most one read runs. Requests
  made before it is written to the socket merge into it; requests made while it is on the
  wire schedule exactly one trailing read (the running read may predate the change). A queued
  read revoked by an owner change or resync runs once more.
- **Resync.** `resync`, `owner: restarted`, and `hello` (every socket open, with the owner
  connected) re-read everything tracked, including the open Threads' rows by ID.
  `restarted` followed by `resync` costs at most one trailing read per target.
  Socket close and `owner: unreachable` keep values, set `stale`, and discard
  live previews; the next `hello`/`resync` re-reads.
- **Reads wait for the owner**: nothing is read until `hello` shows the owner connected.
- **Wire bounds**: 4 calls in flight, 256 outstanding calls, and 64 simultaneously
  watched Threads. These bounds are independent of retained payload accounting.
- **History reads by position** through `history.window`; an unsupported owner fails
  closed. `ThreadHandle.historyTick` signals owner changes without carrying History
  data. The conversation window consumes qualified buckets from the shared read cache.
- **Mutations**: an own send (`message.send` or `draft.submit`, plain, files or path) carries the
  operation ID the page makes in the owner's `operation_epoch` before its first dispatch, and its one
  record keeps that ID and the exact arguments (#618). For any other mutation the bridge asks Core to
  mint a fresh ID and announces it for that call before the write. Link owns the call's ID and never
  substitutes an ID from a response or error payload. A known-ID uncertain result allows
  only read-only `operation.get` checks decoded by the original command; an inconclusive lookup
  leaves the attempt unchanged. Send acceptance uses the same escrow publication and History
  retirement whether it comes from a normal reply or a receipt in the current conversation.
  Fork and rewind normalize request text once at submission; the attempt takes it
  only when Link writes the branch request to the socket. A definite branch refusal or authoritative failed
  receipt leaves the text in Branch not sent, with Send again and Discard. The
  attempt never repopulates the draft, including after the form has unmounted.
  A confirmed branch holds its unsent text until explicit Send or Discard. A
  refused follow-up or proof of no commit makes Send available again without
  repeating the branch. A restart that did not dispatch leaves the original
  uncertainty intact. An ordinary new branch request never takes another attempt's
  held text. Nonempty drafts and attempts are pinned without an admission limit.
  Discard is local, including after an owner change or when a question leaves the Inbox list.
  A new attempt without a known ID requires explicit action and write eligibility.
  Studio never retries automatically or promises deduplication. `human` and
  `sender_label` are set by the bridge, not by the data layer.

## Scale

Studio injects one retained-data budget per tab (64 MiB by default) at the
composition root. The shared read cache keys opt-in reads by command and arguments,
within an owner scope. Owner hints invalidate resident results and in-flight fills;
owner and publication fences prevent late replies from replacing newer facts.
Qualified entries can remain cached after a view leaves. Pressure evicts only
unpinned entries, least recently used first. Display pins count toward usage and
are always admitted, even over budget. These numbers account for retained Studio
payloads, not browser or Core memory.

| Data | Display lifetime and continuation |
|---|---|
| Sidebar pages and summary rows | Pin rendered pages and in-use summaries. Owner cursors govern Show more. The applied main-list filter enables or retires the Archive and Pinned bands; Needs you shows neither. |
| Active and Inbox summaries | Select membership pins before publishing summary payloads. A successful empty Inbox page clears the previous membership. |
| History buckets | Pin the viewport and existing render margin. Scrolling back rereads evicted buckets. |
| Bodies, output, detail and related metadata | Hold while in use; eligible cold results can be reused. Follow owner continuations, not a budget-limited prefix. |
| Live preview and send handoff | Use the same accounting for live and write state, not as cached read results. |

The sidebar renders its loaded pages without viewport tracking. History uses a
window; its display lifetime does not include distant buckets or other Threads.

Historical baseline (before the positional reader and retained cache):

Measured (2026-11-07, one run, facts and not bounds): macOS arm64, headless Chrome, debug bridge, `shellboy` 0.10.0, temp owner seeded by SQL with 5,002 Threads and a 100,000-node Thread cloned from real rows, 1440x900.

| Scenario | First paint | Ready | JS heap after GC | DOM nodes | Long tasks | Frames while scrolling |
|---|---|---|---|---|---|---|
| By Thread (no usage in this seed) | 40 ms | 79 ms | 1.5 MiB | 450 | 0 | 17 ms |
| 100,000-node Thread | | 30.8 s, 1,002 `history.list` calls | 3.1 MiB | 2,205 | 0 | 17 ms over 140 messages |
| Four tabs on it at once | | 150 s each | about 3 MiB each | | | |

Five list hints with 1000 rows expanded: 5 `thread.list` calls, no long task, no rows lost. With 5,000 Threads, one page of the list costs what it costs with 50. These frames come from a scripted scroll in headless Chrome, which paints nothing to a screen, so they say the main thread kept up, not how it looks. The seed's Threads are idle: a real owner with many running Threads wasn't tried, nor was a phone, nor Safari or Firefox.

What needs core: the only remaining thing that scales with the data is opening a long Thread, which walks the whole path and takes 30 s for 100,000 nodes, though the page stays responsive and only 400 items are kept. That is Shellboy #268, and `long-threads.md` is the plan. By-Thread usage has the same shape in `usage.get` (`analytics-settings.md`), and needs a seek by date.

## Cancelling what nobody needs

User requirement (2026-11-07): requests made unnecessary are cancelled. `Cancel` (`operations.ts`) goes with a read. A call still queued in the Link is dropped and never sent; a call on the wire gets a `cancel` frame. At the bridge that aborts the task, whether waiting on a semaphore or running, which closes its owner connection. A cancelled read resolves with kind `cancelled`, which no screen shows as an error, and nothing is left marked as loading.

| Event | What stops |
|---|---|
| Another Thread opens | Its reads, its walk, step lists, output, full bodies, branch marks |
| The Conversation is left | The same, and its Thread leaves the bridge's watch, so no hints and no re-reads arrive. What's held stays. On return, a read asks only for what's new, and a first walk that didn't finish starts over |
| A step's row closes | Its output read |
| A search changes | The list read for the old one; a read for the new one always follows |
| An Analytics section is left | Walks not shown pause: their call is cancelled, what's read stays, and they carry on from the same cursor when shown again. Compaction and resource reads are cancelled, and read again on return |
| Stop or a new period | The walk's call |
| Branches or Threads is left, or their Thread, filter or mode changes | The read in progress, including later pages |
| An app's tab closes or reloads | Its calls, including long polls |
| The socket closes | Everything |

Mutations are never cancelled.

**What can't be stopped at the owner, read from the v0.10.0 source and not measured.** Every cancel closes the owner connection, and what that does depends on the command (`runtime_cancellable`, `protocol/command.rs`):

- Stops being waited for: `status --memory`, `model.list`, `history.search`, `shell.get`, `shell.read`, `events.wait`, `storage.status`, `index.preview` and index work. The owner drops the future at once. `history.search` also interrupts SQLite (`index/search/reader.rs`). For the others, cleanup is the reader's own, and whether a blocking step already running ends early wasn't checked.
- Runs to its end, and the reply is discarded: `thread.list`, `thread.get`, `thread.branches`, `history.list`, `history.read`, `history.relations`, `usage.get`, `compact.list`, `shell.list`, `index.status`, and the other commands the same match lists as false. Each also holds one of the owner's 24 work slots until it finishes (`MAX_IPC_WORK`, and the test `disconnected_accepted_work_keeps_all_slots_until_consumer_completion`).

Seen once in Chrome on the 5,002-Thread, 100,000-node temp seed, with 400 ms of emulated latency so reads were still in flight: leaving a long Thread 50 ms after opening it sent 3 `cancel` frames, and nothing more in the next 3 seconds. Four keystrokes in one go sent one `thread.list`. `usage.get` and `thread.branches` answered within about 11 ms there, before the view was left, so a cancel of those on a real owner, and a multi-page walk stopping, are covered only by unit tests.

So a cancelled walk costs at most the one page in progress, and later pages never start. Mutations are outside this: they aren't cancelled by design.

Core would need, for the second group: a check of the caller's token (`Invocation.disconnected`, which already exists) before a queued read starts, and an `interrupt` or SQLite progress handler tied to it for one already running, as search has. Positional reads (#268) make the pages small enough that this matters less.

## Public API (short)

Each `ShellboyData` owns one enrolled `OwnerContext`, a link, session epochs,
and read/cache namespaces. A `ThreadContext` combines this owner reference with
an exact Thread ID. Bind per-owner reads to the store and do not share its
cache entries with another store; local keys are not globally unique. The
store passes the enrolled endpoint to the transport factory (and derives the
existing rescue path from it). A Thread-scoped typed read requires one `ThreadContext` and derives any wire
Thread selector from it. Owner-wide reads use the enrolled store (with an
explicit `undefined` scope on dual-mode reads). Each admitted read captures one
`source` containing the binding, availability and generation. The same receipt
guards cache admission and final settlement, including retained hits. Thread
pagers bind once and expose the scope of the accepted page cut rather than
stamping rows individually. The store grants an admitted Thread to scoped
adapters through one binding. Artifact and export effects also require the
same-origin capability supplied by the page; rescue receives no file capability.
A Thread context does not route HTTP. A Thread handle exposes its context and only
accepts detail receipts qualified
against that owner and the current read epoch. Connection availability is
separate from an empty result. `AppModel` owns selection for its bound store;
the browser hash still names a Thread within the page's one enrolled owner.

A read generation ends with every session lifecycle event (hello, owner, resync,
stop, close). The store publishes this to readers as one qualified lifecycle
(`observePageTransport`):

- `unavailable`: the connection is lost.
- `returned`: a new generation of the same instance, with or without a seen
  disconnect.
- `owner-replaced`: a new instance with the same owner key.
- `owner-moved`: a different owner key, even if the new Core is not yet reachable.
  The key is the data directory for a personal bridge; a team bridge also
  qualifies it by the backend place from that socket's hello.
- `available`: readable with no new generation.

`followTransport` in `read-lifecycle.ts` is the one mapping from these events to
a reader's `ReadLifecycle`. `PageRun` uses it, and so can any composite reader
(Studio #668):

- A move drops the cut before anything is asked.
- A return retires the open read, so its late reply settles nothing, and asks
  that read again once. With no read open, a return asks nothing. A ready after
  a seen disconnect asks as before.
- A new instance keeps a kept run's cut, unconfirmed.
- A `cancelled` reply starts nothing. Before a first cut it keeps the read
  wanted, so the first Reading stays.
- A refusal is not asked again by itself.
- A run its caller binds again (`rebinds`, the Inbox) follows only `unavailable`
  and `owner-moved`; the caller binds it on every announcement and every resync,
  and that binding is the one read.
- An unconfirmed cut can be shown but gives no authority: More and the index's
  extend are refused by the lifecycle until the current instance confirms the
  cut. One predicate, `continuationRefused`, gives that answer to the request
  and to its control: `pageContinuationBlock` shows it as unavailable, and a
  child list's lane in the index shows it as offline. The section's Retry is the
  way out.

The Core record (`ownerRecord`, read through `recordInfo`) holds the facts of the
last connected owner: instance, capabilities, and the hello's `desktop` and
`core_management`. A lost connection keeps it; the next connected owner replaces
it (Studio issue 603). What a screen shows reads the record. Whether an action may
run now reads the connection, so a control keeps its place and only the
connection blocks it. Readers that are not `PageRun`s follow the same events: the
Thread's usage keeps its value over a loss and over a new instance of the same
directory until that instance answers, and drops it on a move. The message bodies
already read for Work rows stay over a loss; a move drops them.

Large Threads (`LargeThreadReview`, Studio #670) reads its list on a kept
`PageRun`. Its rows, sizes and selection stay over a loss and a new instance;
another data directory starts empty, its sizes, selection and messages too. A size stays
with its Thread ID over a restart of the same data directory; only a complete,
unchanged list proves a row gone and drops its size, and a row beyond the pages
read keeps it, hidden. A size authorises nothing. Retry and Refresh read the
loaded depth again (`refreshPrefix`); a failed read leaves rows, sizes and count
as they are. Measure, export, archive, delete, trim and Consult ask one proof at
the press, `confirmed`: the shown cut is the current instance's and Core
management is live. While it is false their controls keep their place and focus
and are blocked, an open review closes, and a Measure all walk ended by a loss is
started again only by the person.

The instruction layers (`InstructionLayers`, Studio #678) read one scope (a
Thread, or none for Core and Project) on one `ReadLifecycle`, as Settings does.
The checked walk of every page is one read, accepted only as a whole. Its layers
stay over a loss, a new instance and a refused read, unconfirmed; another data
directory drops them, its open sheet and the text typed there, before anything
is asked. Another scope starts on its own first read. A toggle, add, edit or
remove asks `confirmed` (the live instance has read the cut, no refusal after it)
in the owner and again at send, and goes to the instance that read it. While it
is false the controls keep their place, held, and an open removal ends. A
changed write is done only when a walk started after its receipt is accepted.

The owner-wide Apps catalogue (`AppsModel`, Studio #679) is one kept `PageRun`
for the page's life, under the `followTransport` rules above. A refused read is
the section's failure with Retry over the kept cards. A Thread's Apps keep
following that Thread's owner instance and are never kept. A card opens only a
row the current instance has confirmed (`admits`). The open detail reads the
App's launch spec on one `ReadLifecycle` per route by the same rules, and a loss
already leaves it unconfirmed. The draft
and the Open action stay outside the read; a move drops the draft with the cut.
Open starts the App only on a spec the current instance has confirmed (the #676
predicate), and its own pending state is its only busy. A refused spec read is
the sheet's `outcome` with Retry, which demands the same read again while the
refusal and the draft stay; a refused Open has no Retry. A route with launch
values opens its App directly, and again for each owner lifetime, since open App
tabs stay per owner lifetime; it reads the spec only when that Open is refused,
so a spec read never says anything over an open App.

```ts
const ownerContext = Object.freeze({ endpoint: defaultBridgeUrl() });
const data = new ShellboyData({ ownerContext, connect: endpoint => new WebSocketTransport({ url: endpoint, askWhy: askPairing }), retainedBudget });
data.start(); data.stop();
// signals
data.ownerContext; data.availability // endpoint provenance and owner availability
                                     // 'token' | 'signedOut' only on Studio's own 401 words from GET /pairing (`askWhy`, the page's own connection only) after an attempt did not open; only an open clears them (#762)
data.connection  // 'connecting' | 'open' | 'closed'
data.owner       // {state:'unknown'} | {state:'connected', info} | {state:'unreachable'}
data.capabilities, data.bridgeVersion, data.invalidFrames, data.bridgeError
data.threadList  // PagedState<ThreadSummary>              data.listFilter
data.archivedList   // the sidebar's Archive band (archived: "only", same filter)
data.trackThreadList(): Handle; data.setListFilter({query?, archived?, awaiting?, tags?, cwd?}); Needs-you is exclusive with query, tags and cwd: enabling it clears them, and changing any of them clears Needs-you. data.readThreadListAction(band, action)   // a band's More, Retry or Refresh: "main" | "archive" with "more" | "retry" | "refresh", "pinned" with "retry"
const result = data.openThread(data.threadContext(id), nextOrdinal);
if (result.ok) {
  const h = result.value;  // qualified ThreadHandle: context, detail, work, preview
  await h.refresh(); h.close();
}
// operations (data.operations), each returns Outcome<T> = {ok,value}|{ok:false,error:OpError}
threadList(args) threadGet(id) historyList(args) historyGet(args) shellList(args) shellRead(args) operationGet(opId)
usageGet(args) compactList(args) storageStatus() indexStatus() memoryStatus() statusSummary() modelList(args)
threadCreate(args, opId?) messageSend({thread_id,text,deliver?}, opId?) runStop(runId, opId?) runRetry(runId, opId?)
threadArchive(ids, {descendants?}, opId?)
```

A change hint never replaces an in-flight Thread list read for the same filter.
The reply is accepted with its own receipt, then one coalesced read follows if
another hint arrived. A changed filter, owner generation, or ended list lease
still retires the old read.

## Live text (E3)

Behind the capability `live.text` (`ui-core/src/livetext.ts`), which the bridge advertises only
when built with the Cargo feature `next-shellboy` (`bridge.md`). Without it no `live` frame ever
arrives and the Conversation shows saved messages only, as on v0.10.0.

`open_calls` (`bridge.md`) is not part of the preview and not of the history: `ShellboyData.openCalls(threadId)` is one
Thread's part of the latest frame. Only `threadWork` reads it, together with the running shells: the status row, the
Work tab and their counts. It is kept over a lost connection, a resync and a restart until the next frame replaces it.

Frames: `live {thread_id, attempt_id, gap, deltas:[{offset, reasoning, text}]}` carries only what
this tab has not been sent; `live_end {thread_id}` says no text is held for the Thread. They follow
the client rule of `events-and-external-protocol` 2.5 (Shellboy):

- A new `attempt_id` or `gap: true` discards the preview, then deltas are appended. After a gap the
  preview is marked `incomplete`, and the Conversation says the text is not saved and a part was
  missed.
- Offsets count Unicode scalar values of the attempt, reasoning included. Reasoning text advances
  the offset and is not shown. A delta already held is skipped, one that overlaps is trimmed, and
  one that starts past what is held (or a preview that starts partway, as after a resync or for a tab
  that opens mid-attempt) marks the preview `incomplete`. Nothing is patched over.
- `live_end` keeps the text on screen (`ending`) until the saved message is there: the newest
  `assistant_response` of the loaded history differs from what it was when the attempt began. The
  core drops its text before the message is committed, so discarding at once would blank the answer
  and then show it. If the end arrives after the message was read, the text goes at once. If no
  message comes (Stop, a failure), the first `changed` read after the end drops the text (`ended`).
  The `live_end` itself also asks for one read of the Thread.
- Resync, `owner: restarted` or `unreachable` and socket close discard the preview. The bridge sends
  what it holds again after a `resync` (`bridge.md`), as the baseline rule says.
- Applying a frame updates the preview state at once; the signal is published once per `schedule`
  tick (`DataOptions.schedule`; the app passes `requestAnimationFrame`, tests a manual queue), so a
  burst of frames is one render. The accepted display plan places the preview as live tail rows,
  and the plan's `announcement` is the only source of the reply live region
  (`web/ui-core/src/conversation-display-plan.ts`).
- The preview shows Markdown while it is written. Only the live handoff or overlay row uses incremental stable-block rendering; saved messages render whole. Uncertain paragraph/list/reference boundaries remain in the tail.

## Decisions

| Decision | Reason | Revisit when |
|---|---|---|
| Vitest 5.0.4, TypeScript 6.0.3, `@preact/signals-core` 1.14.4 (exact, all older than two weeks on 2026-11-07) | design names Vitest; TS 7 (native) not adopted yet | a new TS major is stable |
| `package.json` lives in `web/`, covering `web/data` now and the app and debug bundles later | one lockfile, one toolchain | the app bundle is added |
| Debug page stays plain JS and is not connected to the data layer | it has no build step; connecting it needs the bundle | the app bundle and Vite exist |
| `run.retry` and `thread.archive` added to the bridge allowlist | requested data-layer operations | — |
| The first data-layer version assumed newest-first history pages; replaced by the window above (2026-11-07) | checking a real owner showed oldest-first pages, so a Thread over 50 nodes showed only its beginning | the owner offers a reverse read |
| The `stream` frame (cursor, text) is replaced by `live` / `live_end` (2026-11-07) | the owner's wire is known now: attempts, offsets, gaps and reasoning need to reach the tab | — |
| Live text is kept past the bound by dropping the oldest, marked incomplete (was: discard the whole preview) | with attempt boundaries a long answer can stay visible and honest | measured use shows otherwise |

## Conversation work observations

The visible conversation opts its Thread handle into one `status` page per hint,
with a 200-item limit, filtered to active shell and undelivered message states.
A continuation is not walked: the displayed counts are lower bounds. `status`
contains other work kinds too, so a page can omit matching rows even when the
visible count is zero. It is not an atomic TUI live-work snapshot. The handle
owns the page and at most eight pending-message previews, each one `history.read`
of at most 1024 bytes. Original bodies are immutable; the cache is replaced on
refresh and discarded with the handle. Work subscriptions are reference-counted;
closing or pausing the handle cancels its reads. The existing Link scheduler
bounds concurrent and outstanding calls. Ticks never issue reads.

The public status page does not expose ordinary `wait` operations. `run.get`
exposes owned IDs but does not specify a paginated or bounded owned-ID list;
therefore this view does not enumerate children through it. The bounded shell
page can omit the command for an active execution; in that case its ID is shown.
A source original that cannot be read is shown as unavailable, not invented.
These limitations must be revisited when a bounded external live-work projection
and its invalidation semantics are adopted in Shellboy; this project does not
add one to core. Pending cancellation uses a single receipt-backed `message.cancel`
and checks its per-ID outcome. An unconfirmed result is shown as an error and is
not automatically retried.

The reply-wait adapter is deliberately inert until #262 W6 publishes its wire and
capability. Its eventual implementation owns bounded observations, subscriptions,
cancellation and cleanup; no capability or wire shape is guessed here. The
conversation projection caps the adapter's visible results at 128 and separates
human recipients from Thread recipients. The existing global human-answer adapter
remains independent and human-only.

### Compacted tool output linkage

The public history projection does not expose a reliable association between a
spill node and its original execution. Until the owner provides that association
(and a way to read the original when available), Studio retains the existing row
and describes it as compacted output rather than guessing which tool it belongs to.
### Conversation status timing

The existing bounded `thread.get` and work projections expose running shell
`started_at`, but do not expose when the current model request began. The
conversation must not derive that time from `updated_at` or pretend an observed
client-side transition is the owner's start time. Model-wait duration is unknown
until an adopted public owner projection provides the corresponding timestamp.
### Directional reply pages (#62 / Core #317)

Core owns pending receipts and the per-direction `thread.get.pending_replies`
counts. `ReplyPages` binds one shared `PageRun` per direction for the selected
Thread (`PageRun` takes a Thread ID for its hints, or a caller-owned hint source), at 16 rows per request and at most 128 retained rows per direction.
On a Core hint, each run re-reads its loaded page count. A failed read keeps
its previous rows and its typed error. Only `cursor_expired` clears the continuation on failure;
other failures leave More available for retry. A cancelled read is not a failure: the rows and state stay as they were. A Thread or owner change cancels the reads. Only `owed_by` senders use the sender-title
lookup budget; `asked_by` rows display the recipient.
An `owed_by` row whose message ID appears in Core's typed
`pending_replies.awaiting_own_ask` list (protocol 43, at most 16 pairs, omitted
when empty) is captioned Asked back. The Thread-detail decoder rejects a
`thread.get` result whose list is not an array of nonempty ID pairs, as it does
for a malformed `last_end_message`; the row stays in the list because Core
counts and lists both open states. The untyped `reply` object on `message.list`
items is not read, and the state of a duty another Thread owes (`asked_by` rows)
is not shown.
The You group in Requests by recipient uses HumanInbox, which binds one `PageRun` to `message.list` with
`to: "human"`, 16 rows per request and at most 128 retained rows. Its hint
source is the list hint (`listHint`), not one Thread's hints: on a list change
it re-reads its loaded page count. A new owner value, or a resync, starts a
new scope, and binding the run again is its one read (Studio #668). It never fans out to Thread details; titles come from the by-ID
summary read of the retained questions' Threads. AppModel owns panel
selection; existing `history.read` and `message.reply` provide the full text
and reply operation.
