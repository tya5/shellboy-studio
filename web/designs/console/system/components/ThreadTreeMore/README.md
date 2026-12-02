# ThreadTreeMore

- **Use for:** Continue one expanded Thread branch when its accepted child page has a Core cursor.
- **Do not use for:** List-level pagination, a generic retry, or continuation outside a tree.
- **Placement:** Render once at the visible branch boundary, after that branch's last visible descendant. It is a `treeitem` at the direct-child level and follows SidebarTree arrow-key navigation; native button Enter/Space activation continues the parent page and moves focus to the first newly accepted child only while this occurrence retains focus.
- **Source:** WAI-ARIA APG Treeview pattern; VS Code Tree lazy “Load more” row as approved for Studio #259.
- **Sizing:** Uses the shared Button control height and spacing tokens for indentation.

- Styles: style.css in this directory contains this component's token-based tree indentation rules.
