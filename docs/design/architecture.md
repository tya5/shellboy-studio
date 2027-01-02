# shellboy-studio architecture

Status: historical architecture baseline, partially implemented. Written 2026-11-06
against Shellboy `origin/main` `740a50f7df` (v0.9.0, protocol 2). The current
implementation and later design documents supersede forward-looking statements here;
see the README and `docs/first-release-verification.md` for current status and limits.
The decisions of 2026-11-06 in section 15 refine this document.

## 1. Goals and non-goals

User decisions (2026-11-06):

1. **UX better than the TUI** for reading and driving a conversation: rich
   Markdown and code rendering, collapsible tool output, live progress, Thread
   list, send and stop. Later: branch graph, search, compaction markers,
   attachments, several Threads side by side.
2. **Phone access**: responsive layout and installable PWA. Remote use goes
   through Tailscale or an SSH tunnel; the bridge binds to localhost by default,
   checks a token, and binds to a LAN address only when explicitly configured.
3. **Layered, swappable UI**: a heavily tested data layer is the UX boundary;
   presentation can be redesigned or replaced without touching it (§2.1).
4. **Non-server users**: a desktop app and a GUI first-run setup (§11, §12).

Non-goals:

- No agent logic, model calls, prompt building, tool execution or context
  policy. Shellboy's owner is the only place those exist.
- No direct access to Shellboy's SQLite database, `app_meta`, logs or files in
  the data directory other than `endpoint.json` (through Shellboy's own client
  code).
- No agent-protocol integrations (ACP, A2A, AG-UI, product-specific adapters).
  The browser speaks only this project's small WebSocket envelope.
- No multi-user accounts. One bridge serves one OS user's owner.
- No hosted service. The bridge runs on the machine that runs the owner.

## 2. Components

```
 browser tab(s) ──HTTPS/WS (tunnel)──┐
 phone (PWA)    ──────────────────────┤
                                      ▼
                         ┌─────────────────────────┐
                         │ shellboy-studio (bridge)    │  one process, user's machine
                         │  HTTP: static assets     │
                         │  WS:   envelope + proxy  │
                         │  1 events.wait long-poll │
                         └───────────┬─────────────┘
                                     │ local IPC (Unix socket / named pipe),
                                     │ one request per connection, protocol N
                                     ▼
                         ┌─────────────────────────┐
                         │ Shellboy owner           │  `shellboy` TUI or `shellboy serve`
                         └─────────────────────────┘
```

| Component | Language | Owns | Never does |
|---|---|---|---|
| Bridge (`shellboy-studio` binary) | Rust | HTTP listener, auth cookie, WebSocket sessions, the single `events.wait` loop and its fan-out, an operation allowlist, bounded concurrency toward the owner, embedded static assets | agent logic, DB reads, rendering decisions, caching saved facts beyond one in-flight read, starting or stopping the owner |
| Data layer (`web/data`) | TypeScript, framework-agnostic | normalized state, operations, the view-model API (§2.1) | DOM, layout, talking to the owner directly, inventing facts not returned by an RPC |
| Presentation (`web/ui-*`) | TypeScript + a UI library | layout, visual design, Markdown/code rendering, offline shell (PWA) | state derivation, protocol knowledge |
| Debug page (`web/debug`) | TypeScript | raw inspection (§2.2) | being enabled by default |
| Shellboy owner | Rust (separate repo) | all saved facts and their ordering, receipts, cancellation, change hints | knowing that a browser exists |

A stopping bridge gives the replies it has begun two seconds (`STOP_GRACE` in `src/server.rs`, for the bridge, the Team backend and the Team front), so a download that stands paused in a browser does not keep it.

### 2.1 Layers and the UX boundary

1. **Bridge (Rust)**: owner RPC, one multiplexed `events.wait` long-poll fanned
   out to all tabs, streaming, auth. No view logic.
2. **Data layer (TypeScript, framework-agnostic)**: builds normalized state
   from RPC results and events (Threads, Turns, nodes, tool runs, deliveries,
   in-progress streamed text) and exposes a **view-model API** (read-only
   signals) plus **operations**: send, stop, open Thread, rewind (including the
   one-key rewind/confirm/undo of Shellboy #246), create Thread, connection and
   folder setup (§12). This API is the UX boundary and is tested heavily
   (Vitest against recorded owner payloads and a real owner in integration).
   State is reactive: signals updated by WebSocket push; no page reload, no
   client polling. Transport sits behind an adapter interface (WebSocket now,
   Tauri IPC later, §11); the layer has no browser-only assumptions (URL
   routing, cookie auth live in the adapter or presentation).
3. **Presentation**: swappable. Several layouts/designs may coexist and be
   selected by setting or URL. Rebuilding it must not touch layers 1 and 2.
   Layout and visual design start only after the foundation works end to end;
   at that point stop and brainstorm the look with the user.

### 2.2 Current conversation publication (Studio #24)

The adopted conversation contract, including the reasons for rejected alternatives,
now lives in [conversation-publication.md](conversation-publication.md). It
supersedes this historical baseline for canonical body ownership, live overlays,
currentness, immutable input construction, atomic publication, and bounded failure.
Source and CI qualification are not evidence of deployment or incident closure.

Conversation display invariants (Studio #24/#29): Preserve the accepted current
Window plus matching saved assistant attempt retirement (16 KiB excerpts), saved
ordinal prefix, scoped unmatched unsaved suffix, own-send, identity, no-loss and
multiplicity. No full-body gate. Do not restore the retired anchor, slot or
conflict machinery without an authorized change.

An accepted local message that is waiting for a foreground shell stays in place
through unrelated History updates (#241). Its caption joins the current receipt,
the last exact `message.get` hold for that ID, and the accepted History plan:
saved membership replaces the local row. Read unresolved holds on owner hints;
recheck a qualified hold when the exact shell is observed in the background or
terminal. Each message consumes the evidence for that execution once while it
is retained and the read returns a qualified reply. A refusal or unqualified
reply leaves the caption in place and waits for the next owner hint. A replacement
holder can have different evidence on the same page. A missing shell does not invalidate a hold. Consumed evidence is bounded by the
accepted shell page and current holder, and retires with the receipt or owner scope.

前面のシェルを待つ送信済みメッセージは、無関係な履歴更新で表示位置や待機表示が変わりません。
待機表示は対象メッセージの確認結果に従い、履歴に保存された行があればその行に置き換わります。

Only the live tail read (up to 128 requested positions) requests the existing
History observation. Its accepted terminal IDs clear Working for the exact
Turn (Core #511). The rewrite anchor probe is ordinary, even if it reaches the
end. Ordinary reads and warm cuts carry the tail's accepted state; they neither
request observation nor replace the latest proof. The tail keeps
only the latest observed reply (at most 128 IDs), even before Work loads.
Whenever either side arrives, the join holds proven ends only for Turns still
listed as active in Work. A later tail cut cannot revoke a held end, but a Work
page that drops the active Turn retires it. A warm restore preserves held ends
while Work is unloaded. Both parts retire with the owner epoch. The projection
does not infer completion from assistant text or subscribe to Thread detail.

受理した履歴が同じ Turn の終了を示すと、会話の「処理中」見出しが消えます。
応答文から終了を推測したり、別の更新を待ったりはしません。

### 2.3 Debug page

A separate entry and bundle, shipped in production builds but enabled only by
an explicit debug startup option (off by default; the route is not registered
otherwise). Same token check as the app. It shows raw events, data-layer state,
RPC round trips with timings, and buttons for send, stop and create Thread.

The bridge is a thin client in the same sense as `shellboy chat`
(`src/chat_client.rs`): it calls the public RPC through `shellboy::ipc::call`
with typed `shellboy::protocol::Command` values and no Origin (sender kind
`external_cli`, or `human` with `human: true`, see §4.4).

### 2.4 Memory bounds

Name the owner and enforce a row, byte, or time bound for every retained structure. Retention must not grow with session age, Thread length, or Threads visited. Keep rendered and parsed conversation content only for visible rows plus bounded overscan; release it on eviction or view disposal. Test the bound and cleanup with a fixture that exceeds the budget.

## 3. Data flow

### 3.1 Bridge ↔ owner

- Transport is Shellboy's existing one: discover the endpoint from
  `<data-dir>/endpoint.json`, Hello/Welcome, exactly one request and one
  response per connection, 8 MiB frame limit. The bridge uses
  `shellboy::ipc::call`, so discovery, peer-uid checks (Unix) and version
  checks are Shellboy's code, not a reimplementation.
- A definite Core pre-admission refusal with a positive `retry_after_ms` keeps
  the original WebSocket call and exact owner/operation ID. The wait occupies
  its existing outstanding-call slot but no IPC execution permit. Each resend
  acquires the existing permits and rechecks owner binding; no retries on
  ambiguous transport failure or under a replacement owner.
- Each session owns at most one `thread.size` call. `bridge.thread_size.stop`
  names that session's selected instance and measurement ID. Stop drops the
  call's own IPC connection if present, or retires the pending retry without
  resending. The bridge returns `measurement_retired { id }` for both calls;
  this releases the client slot without confirming Core settlement. Core
  bounds overlap through IPC work admission and the inspection lane. A
  stopped call does not publish measurement bytes. WebSocket
  cancellation or closure also releases the call; no separate Core
  `operation.cancel` is sent.
- **One long-poll for all tabs.** The bridge runs exactly one
  `events.wait{change_cursor, thread_ids: [], timeout_ms: 30000}` loop with an empty
  filter (all Threads), because the Thread list needs hints for every Thread
  anyway. It keeps the opaque cursor in memory only. Results:
  - `baseline`: remember cursor; tabs read current state on connect anyway.
  - `changed`: for each `thread_id`, mark it dirty for every WebSocket session
    whose subscription includes it (or that shows the Thread list); continue
    with `change_cursor` immediately (also when `more = true`).
  - `timeout`: continue.
  - `resync_required` (owner restart or cursor below floor): send `resync` to
    every session; tabs re-read everything they show.
  - transport error / owner unreachable: tell sessions `owner: unreachable`,
    retry with capped exponential backoff, restart from `change_cursor: None`, then
    send `resync`.
  Long-polls share the owner's 24 ordinary slots; the bridge keeps ONE for all
  tabs (the study requires multiplexing), so it holds one permit permanently.
  There is no durable change log for now: after `resync` clients re-read saved
  facts, and conversation content is fully persisted as today.
- **Live text streaming (option A).** Shellboy core returns model text written
  since a cursor through the same long-poll (no persistence; core stage E, A
  part). The bridge forwards it as `live` frames (§3.2) and keeps no history
  of it; the saved result replaces it when the Turn settles. Option B (a
  streaming response) is considered only if A is not smooth enough.
- **Reads after a hint are issued by the data layer**, through the proxy (§3.2).
  The bridge does not decide which RPCs a view needs; that keeps view logic in
  one place (the data layer) and the bridge free of projection code.
- **Concurrency bound toward the owner:** one global semaphore for proxied
  calls (initial bound 8, plus the long-poll) and a per-session in-flight bound
  (initial bound 4). Both are limits, not performance claims; revisit after
  measuring with several tabs. When a session is at its bound, further calls
  wait in that session's bounded queue (initial 32); beyond that the bridge
  replies `busy` and the tab retries on user action. No unbounded queue.

Until #243 stage B lands, there is no `events.wait`. The bridge must not
emulate it with a polling loop of `thread.list`/`wait` calls (that is the cost
#243 removes, and `wait` writes receipts and `app_meta` rows). M1 therefore
depends on #243 stage B (§8).

#### Active membership

The local list consumer starts with one selected-owner `thread.active` read.
Only complete coverage establishes membership, including an empty set. Keyed
changes from the existing owner-wide wait update membership from Core's
`active` fact (full image or membership only); a preserving notice leaves it
unchanged. An inactive fact does not delete the Thread or change the ordinary
list's authority. A membership-only entrant reuses an accepted display row;
without one it loses coverage rather than starting an exact hydration read.
A transition qualifies all candidate rows and charges them as one group with
their membership keys before publishing either. Admission credits pins retired
by that cut, but not rows another projection still holds. Denial leaves the last cut.
Exact row reads prompted by a notice cover the keys the page did not apply: any
such key while the lists stay current (it can change their membership), otherwise
only a key that a displayed index, open Thread or Inbox needs. Shared admission compares row
proofs in the Core instance, independent of browser read epochs; a stream
fence advance does not give an older row a new proof. Active row admission
never arms an ordinary summary join, and a join-only receipt does not write a
row. The bridge envelope is qualified once for both consumers.

The bridge forwards the existing page's facts, including a fence advance with
no keyed changes. Lossy coalescing preserves the from/to frontier and keyed
hints, marks lost coverage, and drops summary bodies. The Active baseline decoder
passes its qualified position and decoded display rows to the Store. The browser
qualifies advances against the selected instance and the accepted fence; at most
64 entries of in-flight
evidence can race a baseline, charged to the existing retained budget. A page
that cannot be retained leaves only its high-water mark. Studio publishes a complete reply and its proved
contiguous extension before one bounded recovery for unmatched evidence. A
second racing loss leaves the coverage mark without another automatic read. An
incomplete reply retains the previously accepted display without a new fence. There is
no Active status scan, list walk, or periodic read.

## 3.2 Bridge ↔ browser

One WebSocket per tab at `/ws`, JSON text frames, a small bridge-defined
envelope. Owner payloads pass through unchanged.

Browser → bridge:

| `t` | Fields | Meaning |
|---|---|---|
| `call` | `id` (tab-local integer), `command`, `args`, optional `operation_id` | proxy one owner RPC. The bridge decodes `{command, args}` into `shellboy::protocol::Command` (strict, rejects unknown fields before the owner sees them), checks the allowlist, calls the owner, returns the owner `Response` verbatim |
| `watch` | `thread_ids` (≤ 64), `list: bool` | replace this tab's subscription |
| `cancel` | `id` | drop the pending call; closing the IPC connection cancels a read on the owner side (`Invocation.disconnected`); for mutations the result may still apply (see below) |

Bridge → browser:

| `t` | Fields | Meaning |
|---|---|---|
| `hello` | bridge version, the owner's data directory, owner `{protocol_version, instance_id, capabilities}` or `unreachable`, `enrolled_owner` (the enrolled Studio's origin for a live session, else `null`; #600) | first frame; frontend enables features by capability; the sidebar's owner levels follow `enrolled_owner` |
| `result` | `id`, owner `Response` or bridge error `{code, message}` | reply to `call` |
| `changed` | `thread_ids`, `list`, optional `history_unchanged` | coalesced changed IDs: all owner-listed IDs for list tabs, watched IDs only for other tabs; overflow resyncs. `history_unchanged` lists the watched IDs whose every coalesced change left the selected-path revision unmoved (Core omits `history_revision` for a requested History key) and whose page also carried the reply's declared position: that reservation commit changed no saved node and its placement arrived with it, so the tab reads no History (#538). A change without a declaration (an accepted input, an attempt end) moves placement facts only a read delivers, so it is never listed. The same fact keeps a `history.window` cut in flight current: a change retires an in-flight cut only together with the History read it wakes, so a listed Thread's cut is still presented when it lands (#554) |
| `live` | `thread_id`, `attempt_id`, `gap`, `deltas[{offset, reasoning, text}]`, optional `reply_id`, `position{revision, ordinal}`, `position_superseded` | unsaved model text this tab has not been sent; bounded, lossy with an explicit gap (the tab discards first). Capability `live.text`. `position` is Core's reply placement from the reservation commit, valid only at its revision; a moved placement is resent with no text; `position_superseded` asks for the one bounded History re-read (#538) |
| `live_end` | `thread_id` | no text is held for the Thread any more; saved output follows |
| `open_calls` | `threads[{thread_id, attempt_id, calls[{id, name, display?, received_at}], omitted?}]`, optional `incomplete` | the calls external agents run now, for every Thread; replaces the earlier frame as a whole ([bridge](bridge.md#open-calls)) |
| `resync` | — | re-read everything shown |
| `owner` | `connected` / `unreachable` / `restarted` | owner reachability |

**Every call settles (#392).** A `call` the browser sent ends in exactly one of: its
`result`; the socket's close, which the Link turns into `connection_lost` and the store
re-reads on the replacement socket where the read is still wanted; or a typed refusal
under its own `id`. The bridge answers a `call` frame it cannot decode with a `result`
error (`invalid_call`) when the frame names a numeric `id`, and a call task that ends
without publishing (panic or early exit) with `call_lost`; the Link settles `call_lost`
for a sent mutation as unconfirmed, like a close, and for a read as a failure with Retry. The browser settles a
`result` it cannot read as `invalid_response` for the call its `id` names. No timer
or retry stands in for settlement; a Core reply that never arrives on a healthy socket
is Core's to settle.

Bridge decode failures use fixed messages without quoting the input or decoder text.
A frame error includes only the decoder's numeric line and column when available.
A call decoded from a JSON value identifies the `command`/`args` section, not an
input-derived field path. The bridge does not redact or rewrite owner responses.

Hints and live text are not queued per message (live text is one bounded copy shared by tabs, at most 16 attempts of 64 KiB, with a sent position per watched Thread per tab; a tab that falls behind the bound is told with `gap`). A list tab holds at most 256 (private `MAX_PENDING_THREADS` constant in `hub.rs`) changed IDs plus flags, then one `resync`; watched-only tabs hold only IDs they watch, up to `hub::MAX_WATCH` (64). A slow tab gets one larger `changed` frame, never a growing backlog. This mirrors the owner's own coalescing and needs no extra buffer.

**Mutations and lost replies.** The frontend generates `operation_id` (UUID v4)
for every mutation and reuses it on retry. Shellboy's receipts make a retried
`message.send` with the same ID idempotent; after a WebSocket drop the tab
shows "result unconfirmed" and offers `operation.get`, exactly like the CLI's
"uncertain mutation" guidance. The bridge never retries mutations by itself.

**Allowlist (M1).** Reads: `status`, `model.list`, `thread.list`, `thread.get`,
`run.get`, `turn.get`, `message.get`, `shell.list`, `shell.get`, `shell.read`,
`history.list`, `history.read`, `operation.get`. Reads added for Analytics and Settings: `usage.get`, `compact.list`,
`storage.status`, `index.status` (`analytics-settings.md`). Mutations: `thread.create`,
`message.send`, `run.stop`, `run.retry`, `thread.archive`, `message.cancel`, plus the
rewind operations of Shellboy #246 once available. `thread.set` is restricted to either parent changes or model/connection/effort changes for one Thread; model catalog reads are explicit and late responses are discarded. `events.wait` is bridge-internal.
`owner.shutdown` is restricted to an authenticated, instance-bound Settings › Core request for an external owner, with an operation receipt. Managed Stop and Restart go through the launcher.
Activity (#131) allows Thread-scoped `schedule.list` and `service.list` reads, and `schedule.enable`, `schedule.disable`, `schedule.remove`, `service.start`, and `service.stop` through the mutation receipt path.
Everything else (deletion, prune, `storage.collect`, index and
compaction mutations) is rejected with a bridge error until a milestone adds a UI for it. The list
is the set of operations the UI implements, so the browser cannot be used as a
generic remote shell into the RPC; it is one exhaustive `match` in the bridge,
not a registry.

### 3.3 HTTP routes

| Route | Purpose |
|---|---|
| `GET /` and asset paths | embedded frontend (immutable hashed asset names, `index.html` no-cache) |
| `GET /manifest.webmanifest`, `/sw.js` | PWA |
| `POST /auth` | exchange the token for a session cookie (§5) |
| `GET /ws` | WebSocket upgrade (cookie + Origin + Host checks) |
| `GET /healthz` | unauthenticated `ok` only, no owner data |

## 4. UI behaviour (M1)

Views below are data-layer view models; their layout belongs to presentation.

### 4.1 Views

- **Thread list and status surfaces (#94/#96, #593)**: list pages supply membership and
  ordering when read; afterwards a change's committed row is applied, not reread.
  Three rules decide which version of a row stands:

  1. **One question.** A held row is *current* only if its fence is of this epoch,
     generation and instance and lies inside the current summary chain; no chain, no
     current row. A list page brings a row: a current held row stands, otherwise the
     page's row. The baseline reads by ID every row the new cut did not take as a
     current held row. An image: compared by position with a current held row; a held
     row that is not current is read by ID; a row never held takes the image. A read by
     ID: compared by position with the held row and with each list's copy (an equal
     position is applied to a copy without one); it is dropped and read again when its
     position is before the chain's start or it was sent inside a chain that is gone.
     A key a page names always goes to every list, with the newer of the image and the
     held row (or the held absence), and the list's predicate decides; a list that
     cannot place it is read again, and the key counts as applied only after that. A
     held row and its position are written together: a row taken without a receipt has
     no position, and a receipt moves only with its own row.
  2. **The chain holds only what was applied.** A keyed page that is not applied, lost
     coverage or a page that does not follow the chain is a gap: the chain starts again
     at that page's end, and the lists, child totals, awaiting read and the rows open
     Threads and screens hold are read again. A page without keys extends the chain. A
     failed read by ID for a page's keys restarts the chain at its present end.
  3. **Counts are decided where a page names a key, never by a read by ID.** When the
     held row is current, its position is at or before the page's start and the page
     has its image, the two rows decide which parents' totals and whether the awaiting
     read are read; otherwise every tracked total and the awaiting read, once per frame.
     A read this asks for (child totals, the awaiting read, open rows, held rows) is
     owed until its answer is accepted: a failed one keeps the shown value, and the next
     page that names any key asks for everything still owed and still demanded. When
     nothing is owed, a commit costs no read.

  Within one unfiltered tree band and archive scope (#662), a Thread occupies at
  most one accepted place. A newly accepted page can replace an occurrence on
  older evidence, not change its words or the source cut's cursor, count or retry
  state. Compare Core positions when both answers have them; otherwise compare
  the owner's dispatch order. Equal evidence keeps the incumbent. A cached page
  keeps the dispatch stamp it originally carried, and an append does not renew
  the prefix. Exact rows and images use the cut's existing membership predicate;
  an admitted destination takes its retention charge before the source is removed.
  If the destination is not covered, no row is inserted; only a Core roots reply
  proves a new root. When a transfer becomes visible during a list round, the
  source's held occurrence is removed in that same publication, even if the source
  cut was already trimmed. Pins and filtered occurrences are independent.

  Each admitted row goes to every accepted list by the fields its request decides:

  | Request field | Row field | Applied |
  |---|---|---|
  | `archived` | `archived_at` | membership |
  | `tags` | `tags` (all) | membership |
  | `cwd` | `cwd` | membership |
  | `parent` | `parent_thread_id` | membership |
  | `order: created` | `created_at`, ID | position in the loaded prefix; past the read's last row it stays behind the cursor |
  | `archived` other than `exclude` | `has_children` | relative: Core's committed row counts children that are not archived, so such a list keeps its own value and is read again when a row enters, leaves or moves in it |

  A row that cannot be placed reads that list. A key without an image is read by ID
  and applied the same way. A keyed frame without a page ends the chain and reads the
  lists once. Lists with full text, the awaiting probe or a derived state, and owners
  read without images, reconcile on each change. Pending request rows reconcile
  independently. Each list
  publishes its membership (ID, parent, children, archive, pin tag and awaiting facts, plus
  read state) as a value that keeps its object while only row content changes; the
  sidebar surface reads membership only, and each row node reads its own row by key
  from the list that placed it, so a content commit renders that row alone.
  The sidebar pin band uses its own `tags:["pin"]` list, walked to its end; All
  and Archive read their top-level rows with `roots: true` (Studio #587), and
  their counts (top-level rows) carry `+` while Core reports more. No row decides
  a roots list: one read goes through Core's cursors until it has a page of rows
  or reaches the last shown row, is accepted in one step and is not replaced by a
  change (one read follows); a change that moves no Thread (held current rows with
  the same parent and archive state) replaces its rows in place without a read
  (`patterns/thread-list.md`). The lists one change rereads are one round, one
  Refresher job; while it runs the membership projections keep their places (row
  content stays live, a held row that left its list shows the store's row), and
  they move together when the round's last read ends (Studio #614). open-Thread
  status, pinned tiles, and Inbox titles/counts use exact owner summaries. Activity
  and state words come from the owner's fields, not recomputed. Resync and owner
  transitions use the existing resync path; there are no timed refreshes.
- **Conversation**: `history.list` pages (cursor-based, newest page first) with
  Markdown rendering of model and user text, code blocks with highlighting and
  a copy button. Tool calls render as collapsible rows (collapsed by default
  once settled, expanded while running); body from `shell.get`/`shell.read`. A
  cut description or command is disclosed in one shared Tooltip on hover rest
  or keyboard focus. The command uses the same in-flight read and result as
  the opened row (`shell.get`, or the saved call outline from `history.read`);
  no partial bubble is shown while it is pending. Touch opens the row.
- **Live progress**: streamed model text (§3.1) while a Turn runs, then the saved output; Run/Turn state from the open Thread's `status` work rows (one bounded page; a stopping Run row carries `stop_settlement_failure`) and the history reads (`history.window`, `history.read`), with `thread.get` naming the current Run and Turn; no `run.get`/`turn.get`,
  current-Run shell membership and action eligibility from the same Work rows.
  `shell.list` supplies metadata and saved outcomes when accepted Work or visible
  History execution IDs/states change. Watched output refresh is independent.
  A watched `shell_placement` hint dirties that execution and reads `shell.get` without
  waiting for Work or History. One exact read is active per Conversation; duplicate
  hints coalesce and an in-flight hint leaves one trailing dirty level. Resync
  dirties current Work shell and delivery-hold demand through the same reader.
  A listing started before an accepted exact read updates ordinary row fields
  without overwriting the exact placement and terminal fields. A placement hint or
  action acknowledgment is not saved state. Elapsed time ticks
  client-side from saved `started_at`; it is a display tick, not a data poll.
- **Selected Thread execution (#486)**: the latest tab selection owns the one
  exact execution demand on the existing shared `events.wait`. Other tabs keep
  the existing selected-Thread detail refresh until they make a new selection
  and acquire the demand. The selected owner takes one exact `thread.get`
  execution baseline, correlated with the already-armed wait. Only a scoped
  execution gap, ordinary resync, or owner change permits one exact repair;
  ordinary Thread hints never trigger an execution reread. The shared wait
  cursor is never replaced by the Thread baseline cursor. Stop, recovery, and
  Inspector use the admitted execution image; saved Settings continue to use
  the ordinary detail reply and its existing revision admission.
- **Composer**: Send uses `message.send` with default delivery. The status row shows the accepted recovery state, saved reason and applicable actions. A new human instruction in recovery wait sets `resume_recovery` on that send; Stop model uses `turn.interrupt` for the current Turn and never stops shells. Stop everything (`run.stop`) requires confirmation, whether opened from the Activity panel or through Stop in the recovery row.
  Held/queued input shows the owner's delivery state from `message.get`.

### 4.2 Vocabulary (no text glyphs)

The Web UI does not use the TUI's text glyph marks. It expresses state with
richer, clearer means: colour, icons, shape and motion. It does keep Shellboy's
state *meanings and words* consistent (same names for the same states, from the
owner's fields); the glyph vocabulary is a TUI concern only.

### 4.3 Live shell output in M1

`events.wait` deliberately excludes shell output bytes (study §2.3). M1 shows
"running, last output at …" from `shell.get` and reads the output so far with
`shell.read` when a row is expanded and on change hints. Live tail of a running
shell is M2; the bridge will not poll `shell.read` on a timer.

### 4.4 Sender identity

The bridge sends `message.send` with `human: true` and `sender_label: "web"`.
Shellboy records `human` as an unverified client claim, which is accurate: the
person behind the authenticated browser session typed it.

## 5. Security model

Artifact folder reveal is a separate HTTP action. It requires a local IPC owner, a direct loopback peer and authority, and an exact same-origin POST. Reveal also requires the exact listening authority and no configured extra hosts, in both token modes. Requests through an extra host or proxy do not qualify. The browser submits only Thread, artifact, and version IDs. The bridge re-resolves that exact artifact with Core, accepts only an existing canonical local regular-file path, and uses fixed file-manager arguments without a shell. It never opens the file as a program or grants access to an arbitrary browser path.

Threat model: the bridge exposes control of a coding agent that can run shell
commands as the user. Anyone who can drive the bridge can run commands. The
defaults must be safe on a shared machine and in a browser that visits other
sites, while staying one command to use.

Defaults (convenient):

1. **Bind `127.0.0.1:<port>`** (fixed default port, configurable). IPv6
   loopback optionally. No LAN listener unless `--listen <addr>` or the config
   names a non-loopback address; then the bridge prints a warning that traffic
   is plain HTTP unless a TLS-terminating tunnel is in front.
2. **Token.** On first start the bridge creates a 256-bit random token in its
   own config directory (file mode 0600 on Unix; per-user directory on
   Windows). On a terminal the CLI prints `http://127.0.0.1:<port>/#token=<token>`;
   captured stdout omits the fragment. The desktop launcher passes the URL to
   the browser without printing it to `studio.log`. The token is in
   the fragment so it is not sent in requests or logged by proxies. The page
   posts it once to `/auth`, receives an `HttpOnly; SameSite=Strict` session
   cookie (`Secure` when served over HTTPS), and removes the fragment. A token
   is required even on loopback: other local users and DNS-rebinding pages can
   reach loopback ports.
3. **Origin and Host checks** on `/auth` and `/ws`: `Host` must be a loopback
   name, the configured listen address, or an explicitly configured external
   name (e.g. the Tailscale MagicDNS name); `Origin` must match `Host`. This
   blocks cross-site WebSocket hijacking and DNS rebinding.
4. **Operation allowlist** (§3.2) limits the surface to what the UI offers.
5. The debug page (§2.2) is not routed unless the debug option is given.
6. The bridge never logs message text, tokens or cookies; logs contain
   operation names, durations and error codes only.

Remote and phone access (recommended path):

- **Tailscale**: `tailscale serve` in front of the loopback port gives HTTPS
  with a valid certificate inside the tailnet; add the MagicDNS name to the
  bridge's allowed hosts. HTTPS is also what makes the PWA installable and the
  service worker work on a phone (secure context).
- **SSH tunnel**: `ssh -L <port>:127.0.0.1:<port> host`; the phone or laptop
  then opens its own `http://127.0.0.1:<port>`, which is a secure context.
- **LAN binding**: only by explicit configuration; documented as plain HTTP,
  token still required, PWA not installable without TLS.

Stricter opt-outs (off by default, settings, not prompts): `read_only = true`
(allowlist reduced to reads), shorter cookie lifetime, rotating the token
(`shellboy-studio token rotate` invalidates all sessions). Built-in TLS is not in
M1; a tunnel provides it.

## 6. Version skew with the owner

- The bridge links the Shellboy crate at a git tag; it speaks exactly that
  tag's `PROTOCOL_VERSION`. Shellboy's owner accepts exactly one version
  (current-only, protocol.md Issue #33).
- Current source pairing: Studio preparation branch with unreleased Core main `3ab5ada40910e727553d85d271c1d84ec5db2c41`, protocol 34; this is not a release pairing. Version mismatches fail closed;
  there is no downgrade, alias or payload rewrite. Handshake capabilities do not
  override an exact protocol-version mismatch. Validate the exact Core commit and
  lockfile pairing separately before release.
- Run ownership and duplicate Thread-get reply lists are removed. Shell ownership
  and organizational Thread parents remain. The current client reads directional
  pending pages and separate owner counts using the pinned Core protocol.
- The bridge and bundled frontend are released together. The frontend observes
  the bridge's connected-owner facts; the Core IPC handshake enforces the wire
  version before that owner is published as connected.
- Owner restart: Hello gives a new `instance_id`, `events.wait` reports
  `resync_required`; the bridge sends `owner: restarted` + `resync`.

## 7. Stack (recommendation)

Principle: few, mature dependencies, exact versions pinned, each recorded with
reason, bound and validation (same rule as Shellboy's AGENTS.md).

### 7.1 Bridge (Rust)

| Choice | Reason |
|---|---|
| Rust toolchain and edition pinned to the same versions as the pinned Shellboy tag (`rust-toolchain.toml`) | the Shellboy crate must build; one toolchain to reason about |
| `shellboy` (git dependency, exact tag) | typed `Command`/`Response`, `ipc::call` endpoint discovery and handshake; no protocol duplication (user decision) |
| `tokio` (same version as Shellboy) | already in the dependency tree; one runtime |
| `axum` (with `ws` feature) | thin layer over `hyper`/`tower`, WebSocket support built in, widely used, maintained by the Tokio project; avoids hand-rolling HTTP upgrade and header handling on raw `hyper` |
| `serde`, `serde_json`, `uuid` (versions unified with Shellboy) | already in the tree |
| `clap` (same as Shellboy) | CLI flags (`--listen`, `--data-dir`, `token rotate`) |
| static assets embedded by a `build.rs` that generates an `include_bytes!` table from `web/dist` | no extra crate; one binary; hashed names give cache safety |
| No TLS crate, no templating, no database, no tracing stack in M1 | not needed; tunnels terminate TLS; `eprintln!` style structured lines suffice until a need is shown |

Types come from the git dependency on the `shellboy` crate; the frontend gets
them via JSON Schema (§7.2). Cost of the git dependency: building the bridge compiles Shellboy's full
dependency tree (Ratatui, bundled SQLite, sqlite-vec, reqwest, …) although the
bridge only uses `protocol` and `ipc`. Measure clean build time and binary
size once and record them; split a protocol crate in Shellboy only if the cost is large. The bridge must not copy protocol types to avoid it.

### 7.2 Frontend (TypeScript)

The data layer (§2.1) uses only `@preact/signals-core` (framework-agnostic
signals). The table below is the presentation stack of the first design; it is
replaceable.

| Choice | Reason | Rejected |
|---|---|---|
| **Preact** (+ `@preact/signals`) | ≈4 KB runtime, React's component model (familiar to most contributors and to coding agents), JSX compiled by TypeScript/esbuild with no extra language; signals give fine-grained updates needed for M2 token streaming without re-rendering the whole transcript | React (larger, no benefit at this size); Svelte/Solid (good, but own compiler/language or smaller ecosystem; less familiar); vanilla DOM (state handling for list + transcript + streaming becomes the framework we would write) |
| **Vite** | frontend-only dev server, production build with hashed assets, and TypeScript support; live testing uses `tools/isolated-owner.py` | webpack (heavier); plain esbuild (no dev server/HMR, would need scripts) |
| **npm** with committed `package-lock.json`, exact versions, `npm ci` | no extra package manager to install | pnpm/yarn (another tool) |
| **TypeScript strict** (`tsc --noEmit`) | type gate in CI | — |
| **markdown-it** with `html: false` | mature CommonMark + GFM tables; raw HTML disabled, so model output cannot inject markup and no sanitizer dependency is needed; link rendering limited to `http(s)`/`mailto` | marked (needs DOMPurify for safety); remark/unified (many packages) |
| **highlight.js** (core + a fixed set of languages, others loaded on demand) | synchronous, no WASM, small per language | Shiki (best fidelity, but large grammar/WASM payload; revisit if quality matters more than size on phones) |
| `json-schema-to-typescript` (dev only) | generates `web/src/protocol.gen.ts` from Shellboy's committed `docs/reference/protocol.schema.json` at the pinned tag; a check fails if the generated file drifts | hand-written owner types |
| **Vitest** | unit tests for rendering, envelope handling, reducers; Vite-native | Jest (separate transform setup) |
| **Playwright** (Chromium, WebKit, Firefox; mobile viewport emulation) | end-to-end against a real bridge + real owner | — |

Formatting/linting: TypeScript strict plus `prettier` only; no ESLint plugin
tree in M1.

### 7.3 Tests

- Bridge unit tests: envelope decode, allowlist, auth (token, cookie, Origin,
  Host), session dirty-set coalescing, bounds and `busy` replies.
- Integration: start the pinned Shellboy release's owner (`shellboy serve`)
  with a temporary data directory and a local mock provider endpoint, run the
  bridge against it, drive with Playwright. No real API calls, no user data.
  A hand-written mock owner is avoided: it would duplicate the protocol and
  drift.
- Record environment, command and result separately; browser emulation of a
  phone viewport is not a phone test. Real-device checks (iOS Safari, Android
  Chrome) are recorded only when actually performed.

## 8. What the bridge needs from Shellboy core

| Need | Shellboy issue / stage | Blocks |
|---|---|---|
| Typed reply instead of connection close for unknown command/field | #244 stage A1 | correct "owner does not support X" errors (M1) |
| `events.wait` long-poll with resumable cursor, `resync_required` | #243 stage B | M1 (no polling fallback) |
| Tolerant result records, tolerant `Welcome`/`Endpoint`, `Welcome.capabilities`, protocol 3 | #244 stage A2 | M1 release (bridge must survive owner field additions) |
| `shellboy protocol schema` + committed `protocol.schema.json` + drift test | #244 stage D | frontend type generation (M1) |
| Typed results for operations still returning `json!`/`Value` (`thread.get`, `history.*`, `shell.*`, …), ordered by what the Web reads | follow-ups to #244 D, one issue per family | type quality; M1 can start with opaque fields |
| Text written since a cursor, returned through `events.wait` (option A; no persistence; bounded, lossy with explicit gap) | #243 core stage E, A part (to be filed) | M1 streaming |
| Streaming response (option B) | only if A is not smooth enough | nothing now |
| Rewind operations (one-key rewind/confirm/undo) | #246 | M1 rewind UI when available |
| Possibly a per-Thread digest in `changes` | stage E1, only if measurement shows follow-up reads dominate | nothing; optimisation |
| Possibly a shell-output hint or receipt-free output wait | not filed | M2 live shell tail |
| Connection config write, working-folder selection and related setup operations, model/provider validation, in-app update trigger | future core needs (§12) | first-run GUI |
| `serve` startup exposed as a library function; owner location accepting an in-process owner | future core needs (§11) | desktop app |

The bridge does not ask core for Web-specific behaviour; each item is a
general external-client surface also usable by `shellboy chat` and scripts.

## 9. Milestones

**M1 — conversation view with live streaming (desktop first, responsive).**
Thread list; conversation with Markdown/code rendering and collapsible tool
rows; live Run/Turn/tool state via hints; live model text streaming (option A);
send, stop, new Thread (and rewind when #246 is available); owner
unreachable/restart handling; token auth; localhost default; responsive layout
baseline; debug page. Depends on Shellboy #244 A1 (typed errors), #243 B
(`events.wait`), the streaming-text addition (core stage E, A part), and the
protocol 3 / schema items in §8. Visual design is deferred until the
foundation works end to end (§2.1). Done when the integration suite passes on
macOS, Linux and Windows CI and the acceptance record lists what was tested
where.

**M2 — phone polish and live shell tail.** Live shell output tail; PWA install,
offline shell page, touch-sized controls, safe-area layout; reconnect-on-resume
for mobile browsers; Tailscale/SSH setup guide verified on a real phone.

**M3 — beyond the TUI.** Branch graph (`thread.branches`), search
(`history.search`), compaction markers (`compact.list`), attachments
(`attachment.*`), several Threads side by side, usage view (`usage.get`).
Each adds its operations to the allowlist and its own tests.

## 10. Packaging and release

- Separate repository and release cadence. A shellboy-studio release states the
  Shellboy release (tag) it was built against and therefore the protocol
  version it speaks.
- Release binaries are the supported install. Node is required at build time;
  built assets are not committed.
- One binary `shellboy-studio` per OS/CPU, frontend embedded. Release assets and
  installer follow Shellboy's pattern (archives with SHA-256, `install.sh` /
  `install.ps1`, no sudo, `~/.local/bin`) so users install both the same way.
- The desktop bridge owns one optional HTTPS request for GitHub’s latest release per launch,
  with a five-second timeout and a 1 MiB body limit. It does not retry, follow
  redirects, or request another page. Bridge shutdown cancels the check. Studio
  settings persist the startup opt-out. The authenticated bridge publishes the
  preference independently of the lookup result. The browser keeps a write
  pending until its own socket call gets a persistence result or the connection
  closes. Only the coalescing watch updates the displayed preference. The browser
  remembers a dismissed version in its existing viewer preferences. The check
  never downloads release assets.
- Until the first binary release: `cargo install --locked --git
  https://github.com/tya5/shellboy-studio --tag <tag>` (documents the Node
  requirement; `build.rs` builds the frontend).
- The v0.1.0 candidate requires the exact validated protocol-5 Core release pair.
  No compatibility with protocol-4 or older owners is claimed.
- Desktop bundles include the matching macOS or Windows binaries and recipes from
  the release in `tools/services-pin.toml`. Package builds validate the upstream
  manifest against `tools/services-SHA256SUMS`; Checks also validates the upstream
  Linux payload, without creating a Linux desktop package. Binaries sit beside
  Core on the supervised owner's existing PATH. The `recipes` source points to
  the bundle folder and is registered once; removing the source is respected.
  Replacing the bundle at the same path updates its recipes. If the bundle is
  moved, update the docs source path explicitly. No runtime download or auto-start.
- Tags, published releases and binaries need the user's explicit approval, as
  in Shellboy.

## 10.1 Release target: one binary, one command (user decision 2026-11-06)

M1 is developed with two separately started processes (owner via `shellboy serve`, then the bridge). The release target is a single `shellboy-studio` binary: connect to a running owner if one holds the data dir; otherwise start the owner in-process through Shellboy's headless `serve` exposed as a library function; act as the `shellboy` CLI when invoked with arguments (multicall) and put itself on model shells' PATH as `shellboy`; open the browser (setting to disable). This is the desktop form B (§11) without the Tauri window, so the core prerequisites are shared. Constraint: while shellboy-studio or `serve` owns the data dir, the TUI cannot run on it, because the TUI is itself an owner today; attaching the TUI to an existing owner is a future Shellboy feature (study issue).

## 11. Desktop app (future)

Order: Web UI, then PWA install (near-zero work), then Tauri when OS
integration is needed.

Preferred form B: ONE binary that runs the owner in-process (Shellboy core
exposes the headless `serve` startup as a library function) plus the bridge
library and the frontend. The same executable acts as the `shellboy` CLI when
invoked with arguments (multicall), and the owner puts it on the PATH of model
shells as `shellboy`, so the agent's shells call the CLI. One owner per data
dir stays: the TUI and CLI connect to the app's owner over IPC.

- Window close keeps the app running in the tray while work is live (decide
  later).
- A UI crash takes the owner down; owner recovery is interruption-safe.
- No version skew inside the app.
- Needs macOS signing/notarization, Windows signing and auto-update.
- Fallback form A: sidecar (app launches a separate owner process).

Design-now constraints: the bridge is a library crate plus a thin HTTP binary;
the data-layer transport is behind an adapter interface (WebSocket vs Tauri
IPC); no browser-only assumptions in the data layer; the bridge library accepts
the owner location (external IPC owner or in-process owner).

## 12. First-run experience (desktop and web)

For people who don't know servers: GUI connection setup (pick provider or
LiteLLM endpoint and model, enter the key; the key is stored in the OS
keychain), a folder picker for the working directory, a clear explanation that
the agent runs shell commands locally (convenient default plus a stricter
opt-in setting), and in-app updates. Connection and folder setup are
data-layer operations usable by both web and desktop. Future core needs: write
connection config, set the working folder, validate provider/model, keychain
access for the key, trigger an update (§8).

Connection setup for the Web is built: see `connection-setup.md` (Shellboy #269
operations; the key is stored by the owner in a plain owner-only file, not the OS
keychain, which #269 leaves out).

## 13. Risks

- **Core prerequisites slip** (#243 B, #244 A2/D): M1 cannot ship. Mitigation:
  build the bridge skeleton, auth and frontend rendering against a pinned
  development revision; no polling stand-in.
- **Hint completeness**: a Shellboy producer that forgets `changed()` leaves a
  stale Web view (the TUI's 500 ms tick masks it today). Mitigation: Shellboy's
  per-mutation-family test (#243 B); the Web offers a manual refresh and
  reports reproducible staleness as a core bug.
- **Permit pressure**: the long-poll holds one ordinary permit; proxied reads
  share the remaining 23 with `chat`, `wait` and model CLI calls. Mitigation:
  bridge-side global bound; measure.
- **Remote exposure**: misconfigured LAN binding or tunnel exposes a command
  runner. Mitigation: loopback default, mandatory token, Host/Origin checks,
  explicit warning, read-only opt-out.
- **Heavy git dependency**: long builds and a large binary for a thin client.
  Mitigation: measure, then propose a protocol crate split in Shellboy.
- **`Value` fields**: generated types are only as precise as the Rust types;
  opaque fields need careful frontend handling until typed.
- **Streaming smoothness**: option A (long-poll text since cursor) may not be
  smooth enough; fall back to option B only after measuring.
- **Phone browsers** suspend background tabs and drop WebSockets; reconnect
  must resync, which is the same path as owner restart.

## 14. Open questions

None. The first design brainstorm with the user is the look of the UI, once
the foundation works end to end (§2.1).

## 15. Decisions recorded here

| Decision | Reason | Revisit when |
|---|---|---|
| Browser issues reads; bridge only proxies and fans out hints | no projection logic in the bridge; one place for view logic | measurement shows many tabs duplicate the same reads |
| Empty `thread_ids` filter on the single long-poll | Thread list gets changed IDs even for unwatched Threads; bridge fan-out is capped at 256 (private `MAX_PENDING_THREADS` constant in `hub.rs`) per list tab, then resync | owner load from hints for unwatched Threads is measured as significant |
| No polling stand-in before `events.wait` | avoids the cost #243 removes and receipt writes from `wait` | never for M1; a development-only stand-in may exist behind a dev flag |
| Preact + Vite + markdown-it; highlight.js deferred (`design-system.md`) | smallest familiar stack that covers M1–M2 | streaming or rendering measured too slow on phones |
| Token in URL fragment + HttpOnly cookie | not sent to servers/proxies; scripts on the page cannot read the cookie | a tunnel or browser breaks fragment handling |
| No text glyph marks in the Web UI; state words stay consistent (2026-11-06, user decision) | richer, clearer visual expression; meanings matter, not TUI glyphs | never without approval |
| Layers: bridge / data layer (UX boundary) / swappable presentation / debug page; layout deferred, brainstorm with user after end-to-end works (2026-11-06, user decision) | redesign without touching tested logic | the data-layer API proves wrong |
| Debug page: separate bundle, shipped, enabled only by explicit startup option (2026-11-06, user decision) | inspectability without default exposure | — |
| Streaming in M1 via option A (text since cursor in `events.wait`); option B only if not smooth (2026-11-06, user decision) | reuses the one long-poll; no persistence | measured smoothness |
| Shellboy side: long-polls share 24 slots, one bridge long-poll; no durable change log; one protocol version with capabilities (protocol 3); models may use `events.wait`; name `events.wait`; types via git dependency, frontend via JSON Schema (2026-11-06, user decision) | smallest owner surface | measured permit pressure |
| Port 8751; config/token in OS config dir; bridge connects to a running owner only (except the desktop app) (2026-11-06, user decision) | simple, predictable | — |
| M1 writes: `thread.create`, `message.send`, `run.stop`, `message.cancel` (+ #246 rewind); shell output read on expand/change, live tail M2 (2026-11-06, user decision) | scope | UI for deletion exists |
| Web sends recorded as human, `sender_label: "web"`; Studio offers the same UI languages as Shellboy (En/Ja); Studio's selection is local to Appearance (2026-11-06, user decision) | accurate and consistent | — |
| Release binaries are the supported install; Node at build time; built assets not committed; measure the whole-crate dependency first, split a protocol crate only if large (2026-11-06, user decision) | simple release path | measured cost |
| Reactive state via signals with WebSocket push; responsive baseline in M1, PWA/phone polish in M2 verified on a real phone (2026-11-06, user decision) | no reload or polling | — |
| Desktop app future: Web, then PWA, then Tauri form B (single binary, in-process owner, multicall CLI); sidecar A fallback; design-now constraints in §11 (2026-11-06, user decision) | non-server users | OS integration needed |
| First-run GUI setup for connection, folder, security explanation, in-app updates; needs new core operations (§12) (2026-11-06, user decision) | non-server users | — |
| `usage.get`, `compact.list`, `storage.status` and `index.status` join the allowlist as reads for Analytics and Settings (2026-11-07) | saved facts only, no provider request and no receipt; every related mutation stays denied (`analytics-settings.md`) | a UI offers a mutation with a preview |
| `run.retry` and `thread.archive` join the allowlist with the data layer's operations (2026-11-07) | the data layer exposes them as typed operations (`docs/design/data-layer.md`); `thread.unarchive` stays denied until a UI offers it | a UI for unarchive exists |
| Activity (#131): `schedule.list`, `service.list`; `schedule.enable`, `schedule.disable`, `schedule.remove`, `service.start`, `service.stop` | explicit Thread-scoped reads; existing mutation receipts; no definition creation, editing, or service removal | — |
| First-run connection setup screen behind capability `connection.setup`, Cargo feature `next-connection-setup`; `connection.test` is a read, `credentials.set` and `credentials.clear` are mutations (2026-11-07) | #269's operations are on a branch; one screen from nothing to a first message (`connection-setup.md`) | the operations are in a Shellboy release |


### Managed Core restart policy (#32)

For the existing macOS/Windows desktop path, each Studio launch or manual Start has a budget of one immediate automatic restart after an unsuccessful exit following the authoritative `ready` event. One restart can recover from a transient failure without a person intervening; stopping after that attempt prevents a crash loop and preserves the failure for diagnosis. Readiness and elapsed time never replenish that budget. If the restarted child exits again, whether before or after ready, Studio gives up automatic restarts, keeps the last failure visible, and waits for a manual Start. A clean exit or an initial startup failure is shown without an automatic retry. Readiness itself has no new deadline: slow startup is not killed by this policy. A manual Start or Restart resets the budget. An explicit Stop or Restart bypasses automatic exit classification and never spends an automatic retry. The authenticated bridge forwards launcher-owned lifecycle facts as `launcher_state` and the bounded Core startup-stage read as `startup_stage`; neither frame is a progress estimate. This portable supervisor has no Linux end-to-end caller in #32.

### Desktop logs (#171)

`owner.log` and `studio.log` each keep at most 8 MiB, plus one older copy (`owner.log.1`, `studio.log.1`), so a Studio that runs for weeks doesn't fill the disk. `owner.log` has one writer in the server: Core's stdout and stderr (from `serve`) are piped into it a whole line at a time per stream (an unfinished line is held up to 8 KiB; a longer one is cut into 8 KiB records, each ending in a newline), so one stream never splits a record of the other, and a write that would pass the cap first moves the file to `.1`, replacing the older copy. The startup-failure reader's start offset moves to the new file with it. `studio.log` has one writer too: the desktop server itself. The launcher checks the file can be written, then starts the server with no stdout or stderr; the server opens `studio.log` first thing and writes its diagnostic lines and panic messages through the same capped writer (`src/diagnostics.rs`), so it rotates to `studio.log.1` during a run that lasts weeks. A server started from a terminal (`shellboy-studio` without the desktop launcher) keeps writing to stderr. A log already over the cap when it is opened (from an older Studio) keeps only its newest 8 MiB, as `.1`, rather than being moved aside whole.

### Conversation work observation decision (2026-11-07)

| Decision | Reason and impact | Revisit when |
|---|---|---|
| Use one bounded Thread-scoped `status` page and at most eight bounded original previews; do not walk continuation pages or enumerate unbounded Run-owned IDs | The public RPC has no bounded equivalent of the TUI live-work/held-input snapshot. Counts are lower bounds when truncated; ordinary waits can be missing; protocol 5 has no Run-owned child Runs. | Shellboy adopts a bounded, hint-invalidated external live-work and pending-input projection. |
| Leave the #262 reply-wait wire adapter inert | W6 capability and protocol are not yet finalized. The UI can exercise an injected adapter, but production shows no reply-wait rows. | W6 reports the adopted capability, bounded read and answer contract. |

### Studio guide and app request decision (2026-11-07)

| Decision | Reason and impact | Revisit when |
|---|---|---|
| Bundle guides in Studio and overwrite the installed guides (`studio/docs/`, via `generated_outputs`) at startup | The guide describes Studio rather than core; no user AGENTS.md is changed. Apps are Thread artifacts, so there is no apps directory to show (#169). | — |
| Remove the exact retired file `studio/agent-guide.md` at install, and nothing else (#578) | Studio before #573 wrote it and nothing updates it now; a long-lived Thread whose context still names that path would read a frozen guide. A one-off cleanup of one known path is debt under the pre-1.0 policy, accepted over a general retired-outputs list until a second retired output appears. | 1.0: delete the cleanup step; earlier if a second generated output is retired (then a list owned by `docs_source`). |
| Require a typed working folder and review of the exact request before creating a Thread | The browser cannot safely browse the host filesystem through the current RPC; typing gives explicit choice without adding bridge filesystem access. An uncertain create/send is not retried automatically. | Shellboy adopts a bounded, authorized folder-selection surface. |

### Settings editing decision (2026-11-08)

| Decision | Reason and impact | Revisit when |
|---|---|---|
| Configuration editing uses the owner's file hash and reports the owner's per-change application flags | Concurrent edits must be refused rather than overwritten; connection generations may apply without a restart while other changes do not. | The owner changes its config-edit contract. |
| Keep the Shellboy release pin unchanged while validating against a temporary origin/main pairing | The pinned tag does not include the new operations; a local patch is not a release pairing. | A suitable Shellboy tag is published and the pairing is approved. |

### Owner version information (2026-11-08)

| Decision | Reason and impact | Revisit when |
|---|---|---|
| Show the running owner software version as unavailable; propose a general version field on the external-client handshake or status RPC | The public owner contract reports a protocol version, not the running binary's software version. Neither the local executable nor startup logs reliably identifies the owner, and direct log access is outside the bridge boundary. | Shellboy adopts and releases a documented owner software-version surface. |

### Branch comparison reads

Conversation asks for marks for the accepted History cut through `thread.branches` with one inclusive viewport ordinal range qualified by the selection revision. It keeps no family or off-page mark cache and cancels outdated reads. Only the Branches route reads the whole family.

When `history.window` is advertised, visible branch rows may request two bounded windows (split and tip), sequentially; the row owns cancellation on exit. Old owners retain the existing branch view. Missing excerpts are not guessed. Graph excerpts are shown only for user, assistant, assistant_response, and summary nodes; other kinds show only a muted kind label (Tool output for `tool_result`, Record otherwise). Compare claims an empty side only when no page remains. Compare asks for typed items on the same bounded after-split page reads, not the split check or the graph. It projects each accepted side as one saved Conversation sequence (including across page overlaps), with no selected-Conversation lease or detail reads.

### Explicit no-auth mode (Studio #4)

Only the explicit CLI `--no-auth` bypasses bridge token/session checks. It creates
no token file. Host allowlisting applies to all routes; same-authority Origin checks protect
authenticated HTTP endpoints and WebSocket requests, including the public one-bit `/auth-mode` bootstrap.
Absent Origin retains the existing non-browser-client behaviour; local processes
and permitted tailnet clients can therefore use the bridge without signing in,
including path browsing when Core uses local IPC and the session is not a rescue
session. The Hello `path_browse` value reports `available`, `remote_owner`, or
`rescue_session`; authentication mode is not a browse permission. The bridge calls the path-picker from its exact Services pin, beside
the Studio executable or at `Contents/Resources/bin` in a macOS app. No PATH
search or in-process walker is used; a missing/incompatible helper is an I/O
failure, not an empty listing. It receives only the version, path and hidden
flag (32 KiB stdin, 8 MiB stdout), has a five-second deadline, and its worker
keeps the global call permit through reaping, including on cancellation. Studio
classifies attachment kinds and keeps the existing browser result shape. No wildcard
Host/Origin, proxy-header trust, new owner RPC or queue is added.
Allowed remote browsers use the same Markdown image and Thread export routes as
signed-in browsers, with the same Host, Origin, and Fetch Metadata checks. Local
Reveal remains local-only. Auth exchange returns 204 without issuing a cookie in
this mode; pairing keeps its existing one-use exchange. Existing app capability URLs
and their sandbox checks remain independent and are not relaxed. Guide preference
reads/writes use the same guarded no-auth/session decision. The UI configuration
bit is no-store, contains no owner data and adds a persistent desktop/mobile badge.
Default token/session authentication and restart behaviour remain unchanged.

### Human Inbox Bound (#37, #105)

Requests by recipient reads `message.recipients` for group membership and the named groups' counts. The You group's count is the accepted human page cut it shows (`AppModel.pendingCount`, from `countFromCut`): a lower bound while more pages exist, exact only when the read is complete. The nav badge shows the same fact (#308, #558 step 4). The You group reads `message.list --awaiting --to human` in keyset pages of 16
(`REPLY_PAGE_SIZE`) through the shared `PageRun` owner, the same one that
serves reply directions, attachments and artifacts. It retains at most 128
questions (`HUMAN_RETAINED`, = `REPLY_RETENTION`). There are no per-Thread
detail reads or sidebar loading prerequisite. Thread titles and per-Thread
counts come from the by-ID summary read (`trackThreadRows`, `thread.list
thread_ids`) of the retained questions' Threads, so a Thread outside the
sidebar's page or search still shows its title; counts are absent without a
summary, and an inexact count is displayed with `+`.

Show more appends the next page using its opaque cursor and keeps the earlier
questions. Once the first page is accepted, the named units
(`events.named_request_fence`) carry every change of a question, so a list hint
reads nothing (Studio #620). A gap in those units reads again from the first
page; the displayed rows stay until that read succeeds, so the selected question
and its half-written answer survive it. A failed first page is read again by
Retry or a new connection. A failed read keeps the rows and reports the error; only `cursor_expired`
drops the continuation. At the retention bound Show more stops and the screen
says so. A new owner value of the same data directory (other instance,
same-instance restart, reconnect) ends the request in flight and revokes every
answer and cancel at once. The rows, the names held for them, the other
recipients' sections, the selected question and its half-written answer stay;
the Answer and Cancel controls are disabled as for an unreachable owner until
the new owner's first page replaces rows and count in one step. A question
answered meanwhile leaves then. A kept page is rows only: it is no fence for
named changes and no proof for an action. Another data directory (the last
connected owner's `data_dir` differs, also when the bridge said hello before
its owner connected) is a new scope: rows, names and the selection clear.
Closing the inbox owner cancels its read and removes its subscriptions.

The free-text Answer button explains an empty draft in its shared tooltip, not
a line below the button, so the card and button stay in place while the person
types.

The navigation badge and the Questions heading show the retained count. It is
exact only when the last read reached the end of Core's list within the bound
(`complete`); otherwise it is shown as `N+`. Core has no cross-Thread total of
human duties, so no larger number is claimed.

A Decisions handoff keeps one exact request while it is on the Inbox screen.
HumanInbox projects the accepted human question from its page or the asking
Thread's accepted sent-request row. If the Inbox prefix does not contain it,
an exact `message.get` must confirm the same asking Thread and request ID,
the saved `human` recipient, and a pending reply before the editor can open.
This does not append a row, change coverage, or advance a cursor. A bare route
carries no handoff and can only resolve against the ordinary accepted page.
One exact read per question, owned by the question, not by the screen (Studio
issue 602, decisions 8028744707 and 8028885890): HumanInbox holds a question's
item and its running read by ID while it is on screen, being sent, or waiting
after a reply, and one function starts the read. It runs when the question is
not closed, no accepted row lists it, and it waits or is on screen without the
current owner's confirmation; a running read is kept. Retry, coming back, an
owner change and a reply's partial page all call it. Pending: its
item is current and its wait ends, keeping the failure of the last press. Any
other definite answer, or not found: the question closes with its draft, and on
screen says it is unavailable. Any other failure keeps item, draft and wait; on
screen with that failure and Retry after its card, blocked; off screen the next
accepted page, reconnect or coming back asks again. A late result (another
scope, or a read the reply, a close or a listing cancelled) is dropped, so a
pending answer after the owner's terminal fact reopens nothing. Leaving the
screen stops showing the question and cancels its read only when it is not
being sent and does not wait; any Inbox route with its ID (link, Back) shows a
held question again. The first opening shows Reading; once shown, or after its
first read failed, a question keeps its item on screen. A disconnect or a new
owner instance of the same data directory cancels the reads and marks the shown
question unconfirmed (`questionActable`: the list's `canAct` and the question's
own confirmation) until the new owner confirms it again; another data directory
retires everything. There is no timer and no own retry. The question's Thread
is held with the rows of the loaded pages, so its name stays.
An answer is the draft of its question (Studio issue 602, decisions 8019942866
and 8027030980). Core saves a reply and delivers it in one transaction, so
pressing Answer again can never deliver twice; withdraw is the same. A refusal
does not say the question is closed: `invalid_state` is also Core's "not now"
(shutting down, or work capacity at `details.phase: "admission"`), next to a
terminal `reply_state`. HumanInbox holds one draft per question (the text, or
the typed fields as the form holds them) and nothing else of an answer: no
attempt ledger, no receipt check, no held answer. A draft leaves only when the
owner says the question is closed, when the person clears it, or with another
data directory. An unsent draft is the person's work and is never evicted; at
`HUMAN_RETAINED` (128) an edit that would start a new draft is refused, the
editor stays as it was before it, and the card shows `inbox.draftCapacity`
until an edit is accepted.
No reply closes a question or frees it. Each question has at most one send in
flight; after its reply, whatever came back, the question waits: blocked with
its draft kept and editable, and nothing said about that press, because whether
an unconfirmed press was applied is not known yet. The reply starts a read with the page run's `replace` (the
depth-keeping `rereadKept`), which cancels any read that began before it, so
the next accepted read began after the reply, and it decides. A read proves
only the rows it brought (`AcceptedRead.brought`): one that brings the question
frees it, and its card then says the press was not accepted (Core holds no
reply for an open question): one sentence for an answer or a Withdraw, whatever
the failure was, never Core's or the link's message; only Core's `input_limit`
shows `inbox.answerTooLong`, and a typed answer's field error stays at its field
(#625). Only an accepted complete first page closes a
question by absence, and the question's own exact read proving it gone or the
owner's terminal named fact closes it with its draft, also while it is being
sent (the reply then finds nothing to wait for). Absence says nothing about a
question being sent. A partial first page without it proves nothing: its exact
read decides. A question opened from the cut kept over a restart shows that row,
unconfirmed (its actions held), so the card, draft and focus stay through that
read; only a question never shown with a row is "Reading" (#628). A pending fact frees nothing. While the list's read has failed,
Show more is blocked and names that failure, so neither its old rows nor its
success can stand in for Retry. A failed read, a lost connection, a restart, or
leaving the list and coming back leave the question waiting; coming back reads
again if a question waits. The card names "current action" only while the
press or the read that decides runs; otherwise the connection status, the
list's failure, or the question's own failure. There is no counter and no timer.
The enrolled Inbox keeps one draft per question in the open page (#602, #627).
A failed read or an outage keeps the last shown question blocked and does not
end its wait. Sign-in needed or Read only still hides the question (#608).
A refusal or an observed new grant or store ends its send and wait, not its
text. A restart under the same grant and store preserves an active send or
wait; the new instance qualifies its own rows. Send requires the live scope
and an accepted cut containing the question, including a row added to that
cut by its qualified named watch. A partial page that omits it proves nothing.
A complete first page that omits it or a terminal fact ends it, except that
page absence does not end an active send. The read after its reply decides the
wait. Clearing the text, removing or changing the enrollment (even while folded),
or closing the page drops the draft. No extra read or retry is introduced.

The tab's reload copy of these drafts (#650) follows page memory under the
grant whose first page confirmed it. A sign-in denial, Read only or a changed
grant removes that copy, because the remote answer cannot tell an expired
sign-in from a revoked one: after such a denial the text survives in the open
page, not over a reload. When the same grant is confirmed again, the copy is
bound again and takes what page memory holds; a restored copy never replaces a
draft page memory kept.

An answer uses the grant and session that admitted it, including across a
same-grant, same-store restart. When the page observes that the attempt has
ended, it cancels the request before a late reply can change either the card or
the enrolled owner's reachability. This does not undo an answer that already
reached Core. The bridge answers `not_applied` only for a proven refusal of this
submission (#647): it releases Send with the draft and refusal message, without
starting a read. `answered`, legacy `not_answered`, and unknown outcomes keep the
existing wait for the next qualifying read (#625), as above. Text over the
remote's size is kept; Send is blocked with `inbox.answerTooLong`. A blocked card
points at the group's state mark in its heading (#608).
A newer accepted complete human list that excludes the request also retires
it; pending, failed, or partial list reads cannot establish absence.

Answer and Cancel target only accepted human message IDs in the current scope:
ordinary retained rows or the one verified handoff question.
A second press while a send on the same question is in flight sends nothing.
Neither reply nor cancel results remove rows; the confirmed page does. The right
panel's request cards have no read after their press: an outcome they cannot
read (`unconfirmed`, `invalid_response`) says it cannot be confirmed, without an
operation ID, and any other failure says it was not accepted (#625). Thread-directed duties remain in
their per-Thread surface.

### Branch Excerpt Admission

Branches (#138) shows saved excerpts only for lane rows on screen: a branch's
first message after its split, split nodes, tips, and positions opened with
Show. Missing or failed reads remain unknown; nothing is inferred from them.

One LaneReader belongs to the Branches model (`web/ui-core/src/branch-lanes.ts`).
Rows report visibility through one IntersectionObserver; only visible rows ask
for reads, at most 48 wait (the oldest waiting one is dropped first) and at most
two run at once. A lazy refusal marks the row failed until reset; only a path
disagreement requests a bounded family reread. A lazy read uses one bounded
`history.window` plus a guarded tip read when needed: a branch head is its split node plus one (`after: 1`), a root
head is position 0, a split or tip is one node, all `excerpt_chars` 160. Show
reads at most 24 positions after the node before the run (`ordinal` +
`expect_node_id`), at most 480 opened positions per view. Excerpts are kept by
node ID (node text is immutable), at most 2048, oldest out first, so a family
re-read does not bulk reload or clear them. An owner change clears everything and
cancels reads in flight; leaving the view drops queued reads and positions;
late results never publish. A shorter path or a non-growing new tip drops that
lane's positions. Branches stages the family, shown positional heads, disclosed
ranges and selected point before publication. Each participating lane's windows
must agree with the family row's `selection_revision` as well as the reported
tip and size. A divergence's `parent_selection_revision` must match the parent
row when present in the same family. This binds the geometry and the window to
the selected path even when a rewrite preserves tip and length ([Core #418](https://github.com/tya5/shellboy/issues/418)).
A disagreement discards the round; bounded re-reads keep the prior cut, row
keys and focus intact. Lazy reads cannot revise an accepted path or decide the
selection. LaneReader projects only admitted positions and caches immutable
excerpts. At publication, Branches updates the action key or withdraws the
selection; a newer revision withdraws an unused preview. Mutation receipts
survive these projection changes. The
two-line comparison keeps its own bounded reads
(`branch-compare.ts`: one anchor read and one 50-row page per side, four pages
held, one page per explicit Show more).

Family reads are separate: at most four pages of 200 per attempt and three
cursor-expired restarts, hence sixteen RPCs per family invocation (stable valid
families of at most 256 normally need two), with at most one family RPC and two
lane excerpt RPCs in flight. Repeated notifications re-read the family only;
lane excerpts already kept are not read again. Existing WS4/global8 execution limits do not replace this
admission bound. Shutdown cancels both owned reads. Limits describe work, not
latency. No full-path scan or history-list fallback is used.

### Fork Chain Extension (ADR-F1)

The AppModel owns drafts per branch point and independent fork/rewind attempts.
Submission normalizes the request once; dispatch transfers it to its attempt. Definite branch refusal
or authoritative proof of no commit leaves the attempt in Branch not sent;
only explicit Send again or Discard acts on that text. It never reenters the draft. A confirmed branch with text waits for explicit
Send or Discard. Follow-up writes use the stored destination and never repeat
the branch write. Known IDs allow read-only checks; unknown IDs require an
explicit new dispatch, without losing the previous state if dispatch aborts.
Owner-generation and view guards fence dispatch and publication; local Discard
remains available for a settled attempt even if the owner changes. Draft and
attempt text is pinned in the shared per-tab ledger without an admission limit.
No reload recovery of a branch attempt (the reload copy of #650 holds composer text and plain sends only) or real-owner exactly-once guarantee is asserted.
The existing B12 eight-row/serial-excerpt and bounded-family budgets do not change.

### Conversation Handoff (ADR-C1, Supported Final Projection)

Each watched Thread owns a live handoff ledger charged to Studio's shared
per-tab retained budget. A ledger record is one reply: Core's `reply_id`, else the unkeyed attempt. A delegated attempt streams several replies in turn, so records, their terminal facts and accepted release use that key, never the bare attempt (#529). A record keeps the latest frame `position`; the window owner places the streaming reply from it when its revision equals the accepted cut's revision, so a reservation needs no `history.window` read. Resync, revision change, `position_superseded` and the attempt end keep the one bounded re-read (#538). Live preview and send escrow are not cached read results.
If live text cannot be retained, keep previously visible material and mark the
preview incomplete without stopping Core's stream. Saved History uses separately
qualified request-cache entries, with the viewport and render margin pinned even
under pressure. There is no disk spill, poller, worker or persistent body cache.
A paused view invalidates reads; last-handle close and owner/session changes
invalidate its handoff. One aggregate resolver is admitted; other watched entries have one
coalesced rerun bit each under the existing 64-Thread bound. At most eight RPC
starts occur per explicitly opened/resumed/retried reconciliation generation.
Hints consume that budget and cannot refill it. No status cursor walk is used;
absence from the first 200 work rows remains unknown.

A live_end/tool/new attempt is not proof of saving. Neither newest-node changes,
text similarity, time nor Turn end_message_node_id identify an intermediate
response. Complete #279 refs must identify the exact Thread/attempt/Turn and one
explicit message/final_answer without competing eligible messages. This permits
only the approved history.read end_message_only body projection, not arbitrary
item readback. Exact selected-path anchors before/after body read must match node,
ordinal and revision. Empty projected text, partial cursor, wrong identity,
ambiguous phase, missing refs, malformed refs or truncation do not prove a ready
answer. Read failures retain text and expose explicit retry. Commentary/multiple
message body disambiguation remains the unimplemented Core #290 contract gap.

An exact identity reservation suppresses only its ordinary message projection while
the retained body owns display; readiness and final transfer still require safe
body verification. Tools on
the same node remain independently projected; node-level suppression must not
remove steps. A stable logical key AND component parent/list keep the existing
Message DOM across replacement and subsequent generations. WindowedScroll's live
slot is always in its one keyed vspace list, including when its boundary is past
the held range. No scroll-intent algorithm, compensation or debounce is changed.

Window handoff receive is a non-reading, non-scrolling API validating immutable
scope/node/kind/ordinal/revision proof. A bucket owns the same immutable body
attachment that the ledger view lease references; quota counts it once and never
resets on transfer. Off-window/revision mismatch declines transfer, retaining the
ledger. Automatic eviction/revision reset returns the lease to the ledger;
actual close ends it. Maps detach before invoking callbacks, and only the exact
attachment/lifetime callback can release a lease. Explicit retry's read generation
is separate from the attachment's owner lifetime. Reentrant receivers cannot
reserve twice or install a result after owner teardown.

Changed hints reconcile the displayed attempt before refreshing history. If a
read failed, that history hint stays coalesced until retry/recovery so an incoming
raw row cannot race the failed visible body. Unrelated history is not hidden. An exact anchored node reserved by a retained
record is suppressed even while its body is unverified, preventing two copies. This delays history updates during a
failed handoff; it is an explicit candidate tradeoff for review, not a timer or a
claim that all unsupported mixed cases are solved. No-metadata tool first arrival
without a live record remains outside the supported final-answer subset.

The failed-handoff gate applies only to history for that Thread. Detail and active
work/status refresh immediately; lightweight hint observers and list consumers
are not gated. History is marked stale while held, with an explicit failed-row
notice; pause/navigation or owner/session reset clears the old gate. A regression
checks these independent consumers during a failed body lookup.

### Received Ask Reply State (#244)

Conversation shows saved reply state for received asks identified by admitted
History provenance. One keyed store shares the retained-data LRU byte budget
and pins facts for the accepted window. For an open ask, one exact
`message.get` is admitted initially and then only when the current
`ThreadHandle.historyTick` advances, with one read in flight across the window.
Hints received while busy request one trailing pass without restarting the
current pass. A refused read leaves the accepted caption in place; a
terminal fact stops reads for the row. Row departure or view retirement
releases pins and cancels the observation; qualified facts remain evictable
until owner retirement. There is no timer or terminal list query.

**View reply** opens the saved node by exact ID using the existing bounded
History body reader and shared disclosure. It does not infer a destination
Thread from the sender. With Core v0.20.0, History can omit the relationship
when an already-answered ask first appears and its reply is in another Thread.
Studio does not probe unmarked rows. That cold-load case needs a release with
[Core #522](https://github.com/tya5/shellboy/issues/522).

### Local Conversation Tab Moves (Studio #698)

The page commits a move against a target Thread tab and a side. The visible
projection supplies the gap neighbours, including across folded panes. The
next-pane menu action follows projected strip order and wraps. Preview is
paint only; release rechecks the live arrangement, owner and targets. Edge
drops use the existing split admission. The arrangement commit selects the
moved Thread and retains its binding and draft; it sends no move command to Core.

### Sender Identity And Current Titles (#285, ADR-A285)

Studio displays existing owner NodeProvenance.sender facts; it does not parse
model notification text or reconstruct identity from labels, origin_thread_id,
selected Thread, title or body. The data-layer guard accepts an object (not
null/array), explicit kind=model and a nonempty opaque string thread_id. The
unchanged full ID is identity and link destination. Missing/malformed model IDs
remain unknown-model, never human/You; absent/unsupported sender kinds are unknown.
Only explicit human provenance is You. A self-asserted label is separate text,
never automatically populated or treated as a verified name/title. Title/label
rendering is escaped text. No owner DTO, persisted field, wire or bridge change.

The page's SenderTitles retains one title per Thread ID in the shared retained
budget. Titles survive navigation, hiding and a same-store Core restart; changing
stores or ending the page discards them. Existing nonstale owner-list rows are
preferred without a lookup, including renames while a read is in flight.

Demand is the union of sender IDs in the held rows of mounted Conversations,
the inspector's owed replies and its open reply card. The page reads one missing
name at a time, newest wanted first within each pane, alternating panes. It
remembers concluded attempts (including facts it could not retain) only while
that ID is wanted, until a different Core instance or a reconnect. The last
borrower leaving cancels the read; a late answer cannot publish. There is no
separate allowance, refresh action, or timer. The same store's held rows may
name Threads across a Core restart.

There is no persistent/global cache, new subscription, queue worker,
poller, body parsing, network adapter or new dependency. Sidebar rows display
recorded sender ID/label and unknown states without starting a second resolver.

### Tracked Assistant Publication (ADR-T8)

Initial committed unreferenced legacy history is a baseline, not proof of safe
item bodies. Existing history is not globally hidden. Within that watched view,
new assistant nodes are qualified before their first Message publication; explicit
older paging is not a fresh append. An already-known exact non-message ref also
gates an initial row. Positional history applies the same gate before returning
a read. Its initial ordinal watermark is a local safety boundary, not an
attempt/body identity: it survives an owner/capability ABA so a previously tracked
node cannot be laundered through the legacy first-read fallback. Proof caches are
cleared on that owner change. A genuinely new view starts a new baseline.

A client-only qualification accompanies the bounded history row. It is stripped
from incoming owner DTOs and never serialized in an RPC. Missing, failed,
truncated, cursor-incomplete, malformed, ambiguous, competing-attempt or unknown
phase refs remain unknown with explicit retry. Exact function_call refs expose
identity only (attempt and output ordinal); they do not create command, execution
ID, state, success or body spans. A mixed tool/message node does not expose its
aggregate as prose. The existing C1 safe final projection remains separate.

Ordinary excerpt publication requires one terminal exact Thread/attempt/Turn
association, a complete bounded status page, complete well-formed refs with no
competing attribution, and exactly one relevant final_answer message ref for the
node. Commentary/null/unknown phase and multi-message nodes stay unknown; no
JSON shape, text/time/order similarity or item-span inference is used. Plain
message JSON stays ordinary message JSON when that qualification is proved.

C1 owns the shared candidate and additional-lookup allowance: at most eight
combined live attachments/publication candidates and eight RPC starts per
explicit reconciliation generation; retained preview bodies keep their existing
one-MiB UTF-8 budget. Publication proofs have no retained body copy. Candidate
identity maps have an independent eight-entry hard bound even when multiple
nodes refer to a live attempt. One aggregate additional lookup is admitted across
C1 and publication qualification, with no per-client unbounded wait queue or
polling. Existing active-work reads remain their existing user-selected reader;
the gate does not launch another work subscription. Hints consume but never
refill the shared budget. On exhaustion new rows remain unknown in the bounded
history window while existing safe content remains. Explicit retry resets only
publication priority and the explicit read generation, not safe live text.

The legacy retained history and positional proof caches have their existing
window bounds; the latter holds at most eight proof entries, no global node map.
Each read captures generation/cancel/owner lifetime before any publication,
rechecks after status callbacks and rejects late owner/pause/cancel/close results.
Actual unresolved status calls occupy the shared slot until they settle. There
is no new queue, worker, persistent cache, wire/API or Core #290 implementation.
Arbitrary unreferenced legacy aggregate classification remains unsupported;
normal legacy display is not advertised as universally tool-safe.

### Exact identity reservation during C1 body readback

Once the existing bounded resolver has verified a unique exact Thread/attempt
final-answer reference and its assistant-response anchor, the retained record may
reserve that node identity before a safe final body is available. This reservation
is not readiness or a window transfer proof. Ordinary history must not paint a
second message for that exact node while the retained logical message owns display.
Partial pages, mismatched response nodes, unsupported bodies and failures keep the
retained text and confirming/retry (or failure) chrome; they never promote a body
by inference. All existing owner epoch/cancellation invalidation and eight-record,
UTF-8 one-MiB, eight-start read budget and single-resolver bounds remain unchanged.
No new read, queue, guessed span, or public protocol is introduced.

### Canonical successor CAS across derived publications

A fresh canonical window read owns the canonical history input captured by its
accepted snapshot. A derived-only publication may replace that snapshot for
presentation facts, but it must not invalidate the in-flight canonical read when
`canonicalInput` identity and the captured `ConversationIdentity` semantic input
are unchanged, with revision, epoch, and capability unchanged. The read may
perform one strict successor CAS against those exact authorities;
any canonical-input, revision, epoch, capability, lifetime, or ownership change
still rejects the response. Retained derived bumps reuse the accepted
`terminalPresence` and `assistantOwnership` references; fresh canonical rows
construct new facts, so reference identity represents the authoritative fact
producer rather than incidental recomputation churn. This is not a loose capability check, unconditional
rebase, retry loop, new registry, or new state bit. Tests retain the selected
read count, typed refs/scope/lifetime negatives, and late body positive control.


### History wake ordering

`syncWindow` records a history tick but wakes the existing reader only after
attempt presentations, terminal ownership/read admission, conversation input,
and display composition have committed for that tick. The wake therefore owns
one reader instance and sees the semantic facts it is meant to refresh. No
scheduler delay, duplicate notification, new reader, retry loop, or new state
is introduced; disposal, scope, capability, and reentrant negative controls
remain strict.


### Typed handoff demand ownership

The existing entry-owned demand is typed as `none`, `reconcile`, or `canonical`.
Changed notifications set only `canonical`; live-end, retry, terminal resolver,
and busy coalescing set or merge only `reconcile`, without downgrading an
already canonical demand. The resolver consumes one local demand, and only a
successful current entry pass may emit its canonical wake. Same-entry dirty demand
remains for the next pass; another entry's demand is scheduled independently.
Cancellation, owner failure, revoke, and decoder reentry produce no fabricated
wake.

### Right panel attachments (Studio #60)

The Possessions tab requires the paged attachment capability. Its attachment
section loads only while active and expanded, using the open Thread and a
single cancellable page read at a time. Thread change and resync hints rewalk
the pages the user loaded and publish them together; Show more uses the opaque
continuation. The section shares the Thread list retention bound and drops its
state on close or owner change. Paths and
metadata are display-only; reading attachment bodies is outside this section.
The pinned Core includes #327. The bridge only accepts Thread-scoped bounded
reads; the legacy bare-array response is not accepted.

### Saved image preview (Studio #521, #623)

A saved image in History carries its attachment ID (Core protocol 87). The
bridge's `/attachment-image/{instance}/{epoch}/{thread}/{attachment}` reads
Core's exact `attachment.list` row for that Thread and attachment ID and serves
the file at the row's `path`, whoever attached it: an image the person sent is
a managed file, one a model attached with `shellboy attachment add --path` is a
file where it was. The page names only the attachment ID; the path comes from
Core, never from the page. A row that is not an image, has an unavailable
reason, or is absent gives no image. The file is then read by the same bounded
read as a local Markdown image (one format table, suffix and signature, the
same size limit, a regular file only), under the same rule for where it is
allowed: a local owner, `local_browser` admission, and the selected owner
instance and operation epoch before and after the read. So a paired phone on an
allowed host sees what the desktop sees. The file is read as it is now; it may
have changed since the model saw it.

A draft attachment is different: a browser `draft.submit` carries the managed
attachment ID Core's upload returned, and no path (Core shellboy#718, Studio
#533). Core resolves and refuses the ID. The bridge enforces the shape: any
entry that carries a `path` is refused as `not_allowed`, including Core's own
clipboard path. A draft with attachments and no text can be sent.

### Sidebar Archive band (Studio #126)

| Decision | Reason and impact | Revisit when |
|---|---|---|
| The sidebar's Include archived filter is removed; archived Threads are reached through the Archive band, which applies the same query, tag and directory filters | The user asked that All never show archived Threads; keeping the filter would put them back into All | Someone needs archived and listed results merged in one band |
| An archived Thread, pinned or not, shows only in Archive; the sidebar model's one row rule drops it from Pinned and All (#174) | The user's rule: archived means Archive only; one rule from Core's `archived_at` for every band (`patterns/thread-list.md`) | Someone needs archived pins visible in Pinned |

Instructions (#372) publishes an ordered global or exact-Thread list for the selected owner. Core pages are staged under the shared retained budget and publish as a whole; visible cuts are pinned and released cuts are evictable. Owner config hints refresh the demanded scope, and accepted Thread Turn identity refreshes snapshot membership. A changed local mutation supersedes an earlier hint read with one post-receipt list read; unchanged results do not schedule a read. Receipts never supply displayed rows. File previews use the exact owner, declaration registration and accepted path.

### Awaiting you across enrolled owners

The Console sidebar places an Awaiting you disclosure next to the owner picker. The combined part composes explicitly bound owner sections; neither the combined part nor a section selects a transport or keeps a separate copy of rows. Each owner store has one shared, reference-counted pager for `thread.list(awaiting: human, archived: include)` in creation order, with existing 50-row pages, the retained-data budget and a named continuation: archived Threads that ask are included, as in Core's Inbox, which has no archive filter. The App always holds the local owner's pager, because the sidebar's folded-parent marks read it (Studio #587). For an enrolled owner, closing the last view cools that prefix; reopening warms the retained pages and revalidates their depth. Budget eviction or owner retirement drops the cut. Local invalidation uses the existing list hint. An enrolled owner qualifies each request through the existing typed relay and grant; its fixed changes read carries proven Thread keys or a scoped reconciliation indication. A failed active wait makes the owner unavailable (not denied). The transport keeps the latest watch demand even while down. As long as it is nonempty, the same reconnect scheduler as the local WebSocket reopens the generic watch (1, 2, 4, 8, then 10 seconds, capped); the operation deadline bounds a single wait. Empty demand, retirement, and sign-in denial stop reconnect. The first qualified generic cursor opens the link and re-enters demanded reads once; later changes use that cursor, not a polling read. An interrupted cut remains blocked until its own replacement, not merely until the watch opens. An unavailable section retains its last accepted rows alongside the notice and blocks their actions. Denial retires the cut and clears its rows. Independent sections never sum owner counts or treat a failed read as empty.

A row opens only the exact Thread in its bound owner. B can open History from an accepted awaiting row without first walking its ordinary list. The navigation target records which list admitted it, and its title follows only that publication; the Conversation remains read-only and exposes no remote answering action.

### Enrolled ordinary Thread tree

The enrolled read grant admits one fixed `thread-tree` route for nonarchived roots, direct children and exact direct-child totals. The issuer projects only the requested scope, and the relay checks the current browser grant again after the bounded upstream call, without holding its session lock across that call. The opening generic watch carries one allowlisted HTTP response header from issuer through relay. The browser takes that capability only on a qualified opening watch, before re-entering reads. An older peer opens flat; a change of mode keeps the previous cut blocked until its replacement and never reuses its cursor. A tree read refusal does not change the mode or the owner's watch state.

Roots, expanded branches and demanded totals use the same store and accepted cuts as local reads. Later watch changes owe those cuts once more through the shared round; an empty keepalive does not. An enrolled Studio issues one background tree page or total at a time; a person opening a branch or requesting More or Retry starts a read at once. A stale More starts its own reread first and waits for its accepted boundary. Each browser tree read has the watch attempt's deadline. Fold, owner retirement and read-scope change remove the associated demand. Failed pages keep shown rows; failed counts keep the last accepted number, if any. This wire does not change placement or rendering.

### Named human Inbox and Decisions

The human pending pager owns the local Inbox and Decisions membership cut. The enrolled Inbox owns the corresponding cut for its exact answer grant and owner epoch. A bounded first page supplies an opaque fence. On the existing owner `events.wait`, scoped demand requests only the human named extension; the enrolled browser switches that same follow loop to the fixed answer-grant route. The ordinary cursor still advances independently.

The local App holds the pending cut while its Inbox navigation badge is mounted, including when Inbox or Decisions is open. The enrolled Inbox holds demand while it observes its owner. Selecting a remote owner releases local badge demand without disconnecting the local owner. On release, the pager closes named demand and cools the cut and held unit. It requalifies an unproven join once only if the cut survives cooling; after eviction, renewed demand requalifies it instead.

Every accepted first page starts a join, including a repair or reconnect page that returns the same fence token: Core relates the page to the next request's cursor, not to an earlier join. A continuation page never starts one. The pager holds the latest complete unit since the previous baseline, applied or not, so Core can prove a crossing or an already applied unit with `apply_unit`. It applies proven units by exact message ID to the accepted rows, without turning ordinary list hints into named rereads. A terminal fact for the selected exact Inbox question retires that question in the same owner, whether or not its row is in the accepted prefix. A gap or lost eviction coverage repairs from a bounded first page. Continuation remains an explicit read: until Core #657 supplies a comparable continuation fence, a committed unit retires only an overlapping unfinished Show more read and keeps the continuation control and surviving accepted rows. Retiring the scope discards the join and its held unit.

The local bridge stages the named offer, owner transition and resync under one Hub lock and wakes each affected tab once. The socket still delivers Owner first, so a named reset cannot repair the retiring scope.

A committed edit updates the accepted cut even while a first-page replacement is in flight. Failure leaves the edited cut visible; only a successful replacement swaps the baseline. Mounted cuts and the in-flight named unit use the existing non-refusing display pin. Once released, only the rebuildable copy participates in LRU eviction. Budget pressure cannot refuse a committed fact or cause a mounted reread.

The pager keeps paged rows, the continuation position and coverage separate from exact edits. A committed ask is admitted whether or not a continuation remains; when its key lies past the paged rows it stays after them until a continuation page reaches it, and that page's row takes its place. The read cap of 128 bounds the rows admitted through paging, not the lifetime size of the accepted cut. A proven unit can add a row beyond that cap without dropping a visible row, changing coverage or continuation, or reading another page; capped coverage stays partial, so its count stays a lower bound. The next authorized rebaseline starts with a normal bounded read.
