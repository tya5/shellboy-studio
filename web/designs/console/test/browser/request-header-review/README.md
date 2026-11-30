# Studio #222: Request detail header

**Recommend A: keep the existing named back button by itself.** “Received” or “Sent” names the destination; the shared From / To row and the question identify the request. No new visible wording or small-screen wrapping is needed. Before implementation, verify that the detail retains a useful accessible name when the redundant visible heading goes away.

**B: keep the named back button and title the view “Request details.”** This keeps a visible and semantic heading but uses more space and introduces generic text. Both options also omit the repeated label inside the Received answer card. Neither changes the two party links or request actions.

Mock only, using the actual Console right panel and the matched synthetic Thread data from #213. Base `3381cb2f41cb0e5d7138da32f6efe930487cbe52`, tree `1e94d03b2673047e6a48d6f3900326234e16ee66`, stacked on #207. Core pin `ee82d3d31df90cdb39ea3e80c4f59b761cf84f8d`; no native Core runtime. Captured in isolated Chrome at 1440×900 and 390×844; not a physical phone or assistive-technology test. Checked the screenshots using OCR and browser checks for the headings, back names, party links, and viewport bounds.

| Scene | View | Current | A: Back only | B: Request details |
|---|---|---|---|---|
| Received | 1440 px light | [PNG](captures/received-1440-light-current.png) | [PNG](captures/received-1440-light-A.png) | [PNG](captures/received-1440-light-B.png) |
| Received | 1440 px dark | [PNG](captures/received-1440-dark-current.png) | [PNG](captures/received-1440-dark-A.png) | [PNG](captures/received-1440-dark-B.png) |
| Received | 390 px light | [PNG](captures/received-390-light-current.png) | [PNG](captures/received-390-light-A.png) | [PNG](captures/received-390-light-B.png) |
| Received | 390 px dark | [PNG](captures/received-390-dark-current.png) | [PNG](captures/received-390-dark-A.png) | [PNG](captures/received-390-dark-B.png) |
| Sent | 1440 px light | [PNG](captures/sent-1440-light-current.png) | [PNG](captures/sent-1440-light-A.png) | [PNG](captures/sent-1440-light-B.png) |
| Sent | 1440 px dark | [PNG](captures/sent-1440-dark-current.png) | [PNG](captures/sent-1440-dark-A.png) | [PNG](captures/sent-1440-dark-B.png) |
| Sent | 390 px light | [PNG](captures/sent-390-light-current.png) | [PNG](captures/sent-390-light-A.png) | [PNG](captures/sent-390-light-B.png) |
| Sent | 390 px dark | [PNG](captures/sent-390-dark-current.png) | [PNG](captures/sent-390-dark-A.png) | [PNG](captures/sent-390-dark-B.png) |
