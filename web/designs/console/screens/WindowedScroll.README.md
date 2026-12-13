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
measurements; ordinal measurements only run on the ordinal surface. The
transaction uses one native writer and the keyed planner for all accepted History. The older ordinal-only path
is selected explicitly, never as a fallback during a keyed mount gap.
