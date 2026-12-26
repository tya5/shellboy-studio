# CompositionBar

A part-to-whole graphic, following [Apple Storage](https://support.apple.com/guide/mac-help/see-used-and-available-storage-space-mchlp1548/mac) and [Carbon stacked bars](https://charts.carbondesignsystem.com/?path=/story/bar-stacked--stacked-bar-horizontal). Place the whole amount above it and the subtotal immediately below its upward-facing bracket. List the same parts and amounts in text, using `CompositionKey` for the matching swatches. The hatch marks the remainder, not an empty track. Use only when all parts and the whole are known and reconcile. Do not use for thresholds, unknown shares, or comparisons across unrelated totals.

Styles: style.css in this directory. It owns the chart, swatches, and wrapping `CompositionThresholdFacts` row. Place these threshold facts below the legend, never on the file bar.

The bracket sits below the track with a gap so the track edge cannot read as a top stroke. Only the bottom span and upward end ticks are drawn; they align to the logical portion, not the hatched overhead.

The keyed paint map in `index.tsx` supplies both swatches and segment colors. The overhead hatch is the track background and is visible only where the logical segments do not fill it.

In Storage Breakdown, a key hangs before its indented label and centers on the first line. Rows without a key keep their level’s text alignment; do not reserve swatch space in other cards.

Storage anchors the key to the containing title line box, not to the inline key fragment.

In a Storage row, the hanging swatch centers on the title’s first label-role line, including in custom themes.
