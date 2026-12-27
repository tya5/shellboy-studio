# DataTable

- **Use for:** Compare exact facts down columns; align numbers right in mono and stack label/value pairs on phones unless a `flat` table fits.
- **Do not use for:** Use typed Property rows for one subject's facts or Chart to emphasize a trend.
- **Why:** Stacking keeps labels and values available without sideways page scrolling; owner text is passed as children, not markup.
- **Source:** 出典なし（この Studio で決めた）

Rows of facts that compare down a column. Numeric columns align right in the mono face. At phone width each row stacks into label and value pairs, so no column is hidden and the page never scrolls sideways; `flat` keeps columns for a narrow table known to fit, such as a chart's values. Text that came from the owner goes in as children, so it is never parsed as markup.

`centerRows` opts into vertical centering for rows with taller content, such as a compact chart and its numeric values. Standard fact tables remain top-aligned. `compact` gives a flat comparison table intrinsically sized, nonwrapping numeric columns and a full-width action cell; use only for a small number of columns.

Styles are colocated in `system/components/DataTable/style.css`.

Styles: style.css in this directory

Compact flat rankings may dedicate a non-numeric column to a decorative bar. The table owns the shared column bounds. A tooltip-wrapped row button can truncate its visible label while keeping the full name on focus and hover.

Picker may provide sortable column headers and named tracks shared by headers and cells. Do not add sort controls for a fixed-order result.

Pass `contained` when a bounded parent (such as the Picker table viewport) already owns scrolling. The table wrapper then does not create a second scrollport; the containing layout may keep the native header sticky.

`tableLayout` declares the shared cell inset for flat, compact, and stacked tables. A Section that hosts a table uses the same layout token for its continuation; it does not inspect the table chrome.

For an embedded Section table, the adapter resolves the mode once and passes it to the table through `EmbeddedTableLayout`. Standalone tables resolve their own mode; only the Section host shares its inset with the continuation.

A subject-name column takes its natural single-line width up to 16em, retaining its full title on the name link or span. Wide tables with a name column scroll in the existing table wrapper. On phones, the label and name share one line within the stacked pair; notes may follow below.
