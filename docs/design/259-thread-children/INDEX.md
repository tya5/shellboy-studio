# Studio #259: Thread children sidebar mock

Design preview only; all Thread names, counts, states, and relationships are synthetic. `mock.html` is a static fixture and does not call Core or implement paging. It embeds the actual Studio Console light/terminal tokens and Button, ThreadGroup, ThreadItem, ChildrenChip, and ThreadTreeMore component styles. See `build-mock.mjs` and `capture.mjs` for reproducibility.

## Pattern and sources

- Lazy tree: [WAI-ARIA APG Treeview Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/) — expandable parent only; leaf rows keep a reserved leading slot so their labels align; loading is announced on the tree and represented by a child row.
- Continuation: [VS Code Tree](https://code.visualstudio.com/api/extension-guides/tree-view) load-more item and [Primer TreeView](https://primer.style/product/components/tree-view/) loading/Load more item. Both support continuation within the branch rather than a separate note below the whole tree. Studio's approved rule puts Show more at the last child-level treeitem in that parent group, at child indentation and keyboard reachable; activation loads the next page and focuses its first new child. Primer presents loading as a row inside the group, so the mock follows that placement.
- Existing component references and styles are linked from the `web/designs/console/system/components/{ThreadGroup,ThreadItem,ChildrenChip,ThreadTreeMore}/README.md` files. The existing `ChildrenChip` is the sole disclosure affordance in today's Studio: it is the right-side chip/button rendered by `ThreadItem`; there is no left triangle disclosure. The mock removes the extra left triangle from the first capture, reserves its blank slot for aligned leaf labels, and retains the existing right-side ChildrenChip. No new visual component or icon is proposed.

## State matrix

Each image is a 1440x900 desktop or 390x844 phone viewport, DPR 1, captured from synthetic local fixture data. `dark` uses the existing terminal theme tokens. These are browser fixture captures, not installed Studio or device evidence.

| State | Meaning | Desktop light | Desktop dark | Phone light | Phone dark |
|---|---|---|---|---|---|
| Collapsed | Core `has_children` enables the disclosure before child rows load | ![collapsed desktop light](shots/collapsed-desktop-light.png) | ![collapsed desktop dark](shots/collapsed-desktop-dark.png) | ![collapsed phone light](shots/collapsed-phone-light.png) | ![collapsed phone dark](shots/collapsed-phone-dark.png) |
| Loading | Immediately after expansion, parent group is busy | ![loading desktop light](shots/loading-desktop-light.png) | ![loading desktop dark](shots/loading-desktop-dark.png) | ![loading phone light](shots/loading-phone-light.png) | ![loading phone dark](shots/loading-phone-dark.png) |
| Continuation | Expanded accepted children; Show more is last child treeitem | ![more desktop light](shots/more-desktop-light.png) | ![more desktop dark](shots/more-desktop-dark.png) | ![more phone light](shots/more-phone-light.png) | ![more phone dark](shots/more-phone-dark.png) |
| After Show more | Newly loaded children follow the prior accepted prefix | ![after desktop light](shots/after-desktop-light.png) | ![after desktop dark](shots/after-desktop-dark.png) | ![after phone light](shots/after-phone-light.png) | ![after phone dark](shots/after-phone-dark.png) |
| Leaf | No `has_children`, so no fold affordance | ![leaf desktop light](shots/leaf-desktop-light.png) | ![leaf desktop dark](shots/leaf-desktop-dark.png) | ![leaf phone light](shots/leaf-phone-light.png) | ![leaf phone dark](shots/leaf-phone-dark.png) |
| Pins / Archive | Both bands use the same child disclosure and per-parent continuation rule; their read scopes remain independent. | The pinned and archived parent examples are visible in every capture. | Same existing theme tokens. | Same touch-size control treatment. | Same touch-size control treatment. |

## Original (needs user approval)

None. The tree continuation and loading treatment are reference-backed; this mock proposes no new icon, color, or interaction beyond the approved #259 behavior.
