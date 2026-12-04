# Stat

- **Use for:** Feature one measured number with its label and context in Analytics.
- **Do not use for:** Use DataTable for a set of exact comparisons and Chart for change over time.
- **Why:** A single prominent fact is readable without a scale; missing values are not measured zero.
- **Source:** 出典なし（この Studio で決めた）

One measured figure with its label. Use a row of these above charts only when the figures are the point. `note` carries the unit or coverage. The accessible group is named by its label. Pass `pending` while a read is outstanding: the group is busy and shows neither a number nor an unreported result. Once the read settles, pass `value`: a reported figure, or plain words if it was unreported. Never show 0 for unknown. If a note contains independent facts, show each when its own data is available: a reported count can appear during a pending multi-page walk, qualified as a lower bound, without implying that its related percentage is known.

Styles are colocated in `system/components/Stat/style.css`.

Styles: style.css in this directory
