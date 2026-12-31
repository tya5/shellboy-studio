# Studio #734 cut 4: real screen at 3af3b9ea

Studio `3af3b9ea1a212eded174c18e351c00e98393495c` (debug build), a temporary `shellboy serve` with a mock provider, synthetic Threads and Apps, headless Chrome with its own profile, Japanese, light. Input is CDP pointer, touch (390) and keys only. The approved look is `.local/looks/714/step2` (Studio `08316dec`, 1280×900); its pictures are in `approved/`.

## Boxes (CSS px, x, y, width, height)

| Picture | Approved (1280) | Product 1280 | Product 1440 |
|---|---|---|---|
| conversation | composer 285,748,919,59 (panel folded) | 285,748,630,59 (panel open in this run) | 285,748,1079,59 (panel folded) |
| tab | App 260,80,1020,784; strip 260,48,1020,32 | App 260,80,1020,784; strip 260,48,988,32 + list button | App 260,80,1180,784 |
| pane | conversation 260,48,484,816; App 745,80,484,784; composer 285,748,434,59; rail 1229,48,51,816 | 260,48,484,816; App 745,80,484,784; composer 285,748,434,59; rail 1230,48,50 | 260,48,564,816; App 825,80,564,784; composer 285,748,514,59 |
| menu | list 1100,80,168,98; items 1100,178,158,192 | list 1092,80,176,98; items 1100,178,158,251 | list 1252,80,176,98; items 1260,178,158,251 |
| archived | items 1053,178,205,228 | items 1011,310,247,283 (row 5 of 5) | items 1171,310,247,283 |
| catalog-a | first card 284,112,316,112 | 284,112,316,112 | 284,112,369,112 |

Differences: the menu has more rows than the look (placement, move, Reload, Open standalone, Close tab), so it is taller; the list is 8 px wider. In `archived` the App is the fifth document, so its row menu opens lower. The look's App header is 「会話」; so is the product's while an App is drawn alone.

390: `conversation-390`, `tab-390` (App 0,92,390,650 under the interim strip 0,48,338,44), `menu-390`, `errors-menu-390`, `refused-390`.

Extra: `refused-*` (an address the owner refused: reason, 再試行, タブを閉じる in its pane), `errors-menu-*` (state row with count and last error, Send, Clear errors).

## Tab walk (log-walk.txt, split: Thread left, App right)

Forward from the App tab: close → list → App (its start) → App's input → edge of the App's pane → the inspector's separator → inspector tabs.
Backward: inspector tabs → separator → App (its start) → App's input → edge → list → close → App tab → the Thread pane's Send.
After a click in the App: forward → edge → separator → …; backward → edge → list → close → tab → Thread pane.

## Survive (log-survive4.txt)

Text 「前列は車いす席に」 and a counter in the App, through open beside, move to the other pane, open beside again, a separator drag across the App, panel unfold and fold, Inbox and back (this data directory has no Home): same page load id, text kept, counter rising, 1 iframe, 1 window, 1 frame load, no apps.* call after the first open.
Separator drag: panes 564 → 684; mid-drag the point over the App hits the slot, not the frame; the frame follows to 945,80,444,784.

Not shown: a physical phone, a screen reader.
