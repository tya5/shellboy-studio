# Measured conversation scrolling

Status: implemented for independent review, 2026-11-08. The acceptance contract is
S7's user request (Thread `4168907e-f803-4950-9d16-028069a736f0`, message
`98278592-dbac-48a6-8527-faebfefff799`). This supersedes the S1 investigation in
`00d9529`; it is not release or push approval. See `long-threads.md` for the wire
and `../development/scroll-verification.md` for reproducible evidence and limits.

## Scroll space and ownership

- The scrollbar describes **one contiguous loaded run**, never the whole path.
  Unloaded edges have the existing loading indicator, not estimated blank space.
  The complete node count is numerical metadata, not a pixel coordinate.
- Every position calculation uses actual measured row heights. Unknown positions
  have no height. Measurements live in a sparse map and are discarded together
  with their history bucket. Neither allocation nor append work scales with the
  full Thread total.
- `ConversationWindow` owns reads, retained positions and model anchor recovery.
  `WindowedScroll` owns every DOM scroll write, including live text. Its row-space
  origin is measured relative to the scroll box; captions, notices, padding and
  edge indicators are not mistaken for conversation row heights. Row-space
  scrollTop can be negative when the first row is below a caption.
- Native scroll anchoring stays disabled. The keyed planner owns position,
  anchor and follow, including while its rows have not mounted. Its
  `WindowedScroll` transaction is the only native History writer. It clamps the
  target and skips writes within one device pixel, then records the browser's
  achieved position as the native observation baseline. A repeated notification
  of that position is not user intent. Explicit reveal owns its transaction
  even when already visible. `check-viewport-writer.mjs` enforces the writer
  boundary across the view source trees.
- A pass that changes nothing publishes nothing (#592). The planner's published
  frame holds state only: cut, geometry, sample, origin, observation and
  anchor, and it is replaced only when one of them differs. A correction is the
  argument of one write pass and comes back as that pass's target; it is never
  part of the frame. Rows, and a Work group's frame, heading and members,
  register through refs with one lifetime per slot set, so a render that
  keeps the slots does not observe them again: a new ResizeObserver
  observation always delivers once and would start another pass. The slot set
  is rebuilt when one of its inputs changes, and Conversation passes a new
  `isItemAbsent` on every render of its saved items (for example a new
  `model.shells` map with the same content). Then every row and Work group
  registers again and the cut is published with the same keys: one more pass,
  then quiet. The trailing content is outside the slots and not observed; its
  size changes are measured through this registration, so a stable predicate
  needs another way to observe the trailing content first.

## Opt-in viewport trace (#467)

Reload the Studio page with `?trace-scroll` before the route fragment (for
example, `/?trace-scroll#/conversation/...`). Reproduce the motion, then run
`studioScrollTrace()` in the browser console to get JSON. The trace retains the
last 4,096 entries and reports how many were overwritten. Share only the JSON
from the affected session; it includes row identifiers and geometry, but not
conversation text. Remove the URL marker and reload to stop tracing.

`write` is the native setter with its actual before and after offsets and
correction path. `native-scroll` is a browser observation and does not imply a
Studio write. Input, measured row heights, spacer changes, and commit/resize
snapshots share the same monotonic clock. Snapshots include the loaded range,
row origin, older-edge control and computed native scroll-anchoring policy.
The visible row and captured reading anchor are separate because they can differ.
The recorder neither schedules work nor participates in scroll decisions.

## Reading and following

While detached, retain the first visible rendered node (or inner tool execution)
and its viewport offset. `ReadingAnchor` retains identifiers and measured offsets,
not DOM subtrees. It resolves the same execution after a prepend joins two tool
groups; a collapsed group's shared execution identifiers identify its replacement
heading. A newer accepted revision can preserve the offset only if the same
saved node and item key qualify in the current rendered cut, within the same
epoch and capability. Live and local wrappers do not disqualify saved anchors.
A live preview can hand its row offset to a unique saved assistant successor
only when committed attempt provenance and visible text continuity both match.
Model height compensation and path recovery are fallbacks, not preservation of
the original rendered anchor. Inside a saved prose item, the anchor prefers the
first visible top-level paragraph when its rendered text is unique in that body.
If no paragraph qualifies at capture time, keep the item-level anchor.
Reapply its offset only if the same qualified item still renders one exact
match. Missing, changed, or ambiguous text uses model/origin fallback, not the
item top as a substitute for the lost paragraph. This does not track individual
lines within a paragraph or assign anchors to code blocks.
A clicked tool heading takes priority during its own open/close operation.
Following takes priority over heading anchoring, so opening a tool at the tail
keeps the actual end in view.

A Work group's expansion choice lives as long as its Conversation binding: only
the person's next press on that group changes it. It is kept under what the
group holds, so regrouping, a Turn that goes on or ends, and history that leaves
the held range and comes back show the group as the person left it; when groups
join, the latest press among them wins. Inner-step expansion choices survive
regrouping while their history remains held. They are pruned when the
corresponding steps leave retention, and on a Thread change; they do not become
a record of every tool ever visited.

An upward wheel, touch or key event alone does **not** detach. Actual upward
scroll movement does, including a scrollbar move. Programmatic corrections and
layout-driven browser clamping do not detach. Actual downward movement to the
real tail resumes follow. Ready content that fits the viewport is also at the
end. An empty intermediate loading frame during rewind is not ready content and
must not resume follow. Reaching an older loaded run's bottom is not reaching
the Thread's tail.

At the upper/lower edge, a gesture cannot traverse unread history. After an
80 ms pause, a detached view prefetches one adjacent bucket within a viewport of
that edge. A fitting followed run must **not** automatically walk older pages
(e.g. 100 hidden nodes, or one collapsed group). An upward gesture against that
fitting upper edge may request one older bucket without detaching follow. This
keeps reading possible without treating an ineffective gesture as movement.

## Mutation and recovery

- Prepend and eviction restore the measured DOM anchor before paint. A
  below-anchor measurement requests no correction. Above-anchor measurements
  compensate only the measured change.
- A detached append hint offers the return-to-newest control and reads nothing.
  While following, read from the checked last-known node. A large append skips
  the intervening history with a bounded tail read rather than walking pages.
- Return to newest cancels old edge timers/reads. Keep the old run and reading
  position until the target tail window has arrived; then select it, publish a
  redraw, and follow its end. Upward movement during that wait cancels the
  navigation. A failed navigation exposes the existing load-error/retry control.
- A different revision is not proof of rewrite: verify the last-known node with
  `expect_node_id`. A successful check preserves the old prefix. If the checked
  tail has been evicted, the verification item is evidence, not a new rendered
  island. A second revision change during a far-tail read is checked again.
- On `cursor_expired`, cancel and discard old windows/measurements. A detached
  reader tries the anchor node (including a changed ordinal), then its ordinal,
  then the new tail if the ordinal is gone. Preserve the node's old offset when
  it survives; otherwise use the nearest available position and show the
  existing path-changed notice. Re-reading the tail does not itself reattach a
  detached reader. A followed reader recovers at the end.
- Responses are checked against their epoch and request identity. Cancellation,
  navigation and recovery invalidate late replies even when a transport still
  delivers them. There is one shared tail/verification lane; hints coalesce into
  one boolean, not a queue.

## Bounds and disposal

| State/work | Bound and owner | Release |
|---|---|---|
| History | 100 slots per bucket, shared retained-data budget | Unpin and cancel reads on leave; keep qualified buckets until eviction or owner invalidation |
| Heights | At most one sparse measurement per retained slot | Drop measurements with their bucket or reader |
| DOM | One contiguous loaded run of positional wrappers; projected group contents are bounded by those items | Preact unmount on eviction/navigation |
| Height/offset work | Scans retained measurements/positions only; no loop or typed array indexed by full total | No persisted index |
| Reads | At most 2 bucket reads plus one tail **or** verification/recovery read; each reply <= 200 nodes | Cancel on departure/reset/disposal; identity check on arrival |
| Requested/failed buckets | Current run plus adjacent edge | Prune on view change/eviction/reset |
| Pause | One timer per reader; unchanged layout reports do not postpone an armed timer | Cancel on navigation/disposal |
| Anchors | One model anchor, one reading anchor and one temporary clicked-heading anchor | Replace on view/measurement; component unmount |
| Expansion choices | Work group presses of this binding; inner choices for held executions only | Groups: end with the binding; steps: prune with retention and Thread change |

History buckets live in the shared request cache. The window keeps bucket references, pins the viewport and its existing margin, and reads evicted buckets again on demand. Sidebar pages stay pinned while rendered; there is no Sidebar viewport tracking. Display pins count toward the budget and are admitted even if they exceed it. Pressure evicts only unpinned cached reads, in LRU order. Bodies, output and History buckets share the retained-data budget. The synthetic
scroll suite needs no owner database, real conversation or provider API. The
budget is not a browser-memory or frame-time guarantee.
