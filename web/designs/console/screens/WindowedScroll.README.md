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

The selected Thread, not the live owner session, owns the mounted window.
Owner loss cancels read admission without replacing the displayed cut. On
return, the existing bounded selection read replaces the cut atomically;
matching node keys and the existing viewport anchor remain in use. Do not
warm-start the replacement from the disconnected owner's receipts.

The selected tail admits a Writing row only after Core supplies both its
position and nonempty text for the reserved node. The committed prose uses
the same row key for commentary and final replies. An attempt-end receipt
alone cannot clear the handoff or replace its text; only the same node in an
accepted History cut can do that. Activity with no text stays outside the
scroll content. The existing keyed viewport owns any detached correction.
