# Windowed conversation scroll

Earlier-history variant: when the first rendered ordinal is greater than zero and the immediately older item is not loaded, show Load earlier at the top edge. It calls the existing `requestOlder` path, which uses the window reader and anchor preservation. Do not show it if older history is already loaded or the first ordinal is zero.

The numeric scroll-intent policy lives in `ui-core/src/scroll-intent.ts`. This
binding samples the scroller, applies a planned offset only when needed, and
records the actual post-write offset. Both native scroll and pre-layout
observations use the same policy. Heading and reading anchors, the single
current-view writer, and the Window demand channel retain their existing owners.
