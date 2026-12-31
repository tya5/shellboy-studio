# Windowed conversation scroll

Earlier-history variant: when the first rendered ordinal is greater than zero and the immediately older item is not loaded, show Load earlier at the top edge. It calls the existing `requestOlder` path, which uses the window reader and anchor preservation. Do not show it if older history is already loaded or the first ordinal is zero.

The numeric scroll-intent policy lives in `ui-core/src/scroll-intent.ts`. This
binding samples the scroller, applies a planned offset only when needed, and
records the actual post-write offset as the native observation baseline. A
correction within one device pixel is already satisfied; repeated receipts of
the achieved position do not change follow intent or the reading anchor.
Explicit reveal of a mounted queued History row enters the same transaction. Both native scroll and pre-layout
observations use the same policy. Heading and reading anchors, the single
current-view writer, and the Window demand channel retain their existing owners.

For the accepted keyed surface, `ui-core/src/viewport-planner.ts` owns the
live measurement index and computed range, correction, and follow. Console
passes the accepted slot sequence and current DOM facts, and applies the plan
through the existing transaction. Window supplies tail evidence and keeps
semantic read demand; it does not measure the same keyed slots. Focus pins
and exact paragraph/heading qualification remain at the DOM boundary.
The planner alone writes follow; Window submits Jump/restore/tail-unavailable
intents. Before projecting a replacement slice, the adapter walks the
current cut in display order and chooses the first mounted row whose native
rectangle intersects the scrollport, including overscan rows. It measures
the signed offset from those rectangles. A keyed mount gap supplies no row
measurements. All accepted History uses one keyed planner and one native writer.
A qualified reveal supersedes competing corrections for that commit. It only
changes follow when an actual scroll correction is needed.

While a person holds a pointer down inside the scrollport (primary button, touch
or pen contact), the writer's pass waits: Studio does not move the Conversation,
so a press on a link or a text selection stays where it went down. The person's
own native scroll is observed as usual. The pass runs once at the release, from
the state the person left; pointer cancel, lost capture and the window losing
focus are releases too, so the wait can never stay held. A reveal asked during
the hold waits with the pass (the latest one) and is applied at the release
through the same priority if its row is still in History; otherwise the
ordinary pass runs. Both belong to the reader shown in the scrollport: when it
is retired (Thread switch, reader replaced, unmount) they are dropped and
nothing runs, so the next reader follows from its first pass. No timer and nothing on
the screen (Studio issue 752).

The selected Thread, not the live owner session, owns the mounted window.
Owner loss cancels read admission without replacing the displayed cut. On
return, the existing bounded selection read replaces the cut atomically;
matching node keys and the existing viewport anchor remain in use. Do not
warm-start the replacement from the disconnected owner's receipts.

Reply slots in the tail have one owner, `planReplyRows` in
`ui-core/src/viewport-planner.ts`, and the tail is append / replaceInPlace
only. A Writing row enters when Core places a reply whose text has been
published; it leaves only when the same node is in an accepted History cut
with the body its row will show, and that node's row takes the same key in
the same place. A prose-only saved prefix (`text_complete: false`) counts only
once the same-ID body hydration holds the complete text; the replacement and
the handoff release use that one test (`replyCommitted`). A Writing row's
successor is Core's reserved node, which holds only the published prose, so
this prose-only rule covers every Writing row. The planner names
every held reply that waits for its body (`replyBodies`), and that demand
starts and qualifies the existing body read, wherever the reply sits. A node whose body is
unavailable never replaces painted text. Membership does
not depend on the selected range; the keyed viewport decides what is mounted.
The planner runs on every accepted cut and on every published-text change. The publish-time
handoff release in `ui-core/src/window.ts` uses the same test
(`replyCommitted`); it is the only release. Newer placements, attempt-end
receipts and the reader's scroll position never remove or hide a Writing row.
Owner loss is not an exit either: the paused reader keeps its displayed cut
and held Writing rows, the handoff ledger keeps the published text of every
keyed reply (`Handoff.discard`), and the new owner's cut carries each held
slot until the same node is committed in it. Only the last view releasing the
ledger (`Handoff.close`) drops that text. Turn
progress belongs to `ConversationStatusView` and the tool-group summary, never
to a row in the scroll content.
