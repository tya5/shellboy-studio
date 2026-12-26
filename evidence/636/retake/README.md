# #636 retake - changed regions only

Japanese, light; original viewport pixels, no rescaling. Each row crops the same screen rectangle in the before and after. The desktop sheet has seven pairs; the phone sheet has ten. The previous full-screen evidence remains unchanged.

- [1280 px contact sheet](contact-1280.png)
- [390 px contact sheet](contact-390.png)
- [DOM measurements and crop coordinates](geometry.json)

| Region | What the after shows |
| --- | --- |
| Guide Browse | An ActionRow directly under the path field. The first glyph aligns with the field label (0 px delta at both widths). |
| Ranking, detailed usage, and rolling hour | The existing **Section continuation**: the Section-lane Notice and list-action ContinuationButton after the owning table. The glyph uses the first column's text inset, rather than the x-position of a right-aligned number or the stacked phone cell's value. All six deltas are 0 px. |
| Setup and Documents | `変更` / `追加` leave room for the full heading; the accessible names stay `アドレスや形式を変更` / `ガイドソースを追加`. The Documents change is shown at 390 px. |
| Expired connection | `Claude Code` replaces the placeholder connection. The Notice has 16 px clear separation above and below at both widths. `開き直す` starts on the Notice sentence's edge when it wraps to a new line at 390 px (0 px). Connection check is a Section with its action in the heading action lane. |
| Phone artifact | URI uses the Section property copy editor, as in Settings → Studio pairing. The Copy icon follows the URI on the same 28.5 px line and ends at the same x as the other values. `以前の版` uses the same minute-only date as `作成` / `更新`: it ends at x=338 in both states, 8 px before the reserved check lane. The cards retain a 12 px gap. Every rendered text box stays within its card in both [unselected](artifactopen-390-after.png) and [selected](artifactlatest-390-after.png) frames. |
| Fixture wording | The usage tables contain common Japanese Thread titles; startup diagnostics show a Japanese configuration-read failure. |

These are evidence-only proposals on the original `f820155d` base, not changed product code or user approval. Compared native crop rasters and DOM geometry; no installed-owner verification.
