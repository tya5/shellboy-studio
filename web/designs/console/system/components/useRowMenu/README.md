# useRowMenu

- **Use for:** Give each actionable row its own Menu state, trigger and pointer or keyboard anchor.
- **Do not use for:** Use the shared popover pattern for toolbar controls and ThreadDeleteDialog for confirmation; don't introduce a shared row-menu registry.
- **Why:** Local ownership keeps placement and focus return tied to the row and routes dismissal through one Popover layer.
- **Source:** [Studio row actions (shadcn/ui, Radix, APG)](../../patterns/row-actions.md)

`useRowMenu` returns data and handlers only: `open`, `rowHandlers` for the row element, and the menu's control data. Render `<RowMenuTrigger menu={menu} />` where the trigger belongs and `<RowMenu menu={menu} />` once in the row; both render nothing when the row has no menu. Never store their elements on the hook result or in a callback ([Render lifetime](../../patterns/render-lifetime.md)).

Each row keeps local open and placement-anchor state; no shared registry or
ref-based placement anchor is used. A pointer button click opens at its trigger; native keyboard activation (click
`detail === 0`, including Enter/Space) uses keyboard-open focus. Right-click
opens at the pointer coordinates, with side-right/align-start placement and collision
flipping, while ArrowDown opens at the row and focuses the
first menu item. Pointer opening focuses the menu panel. The trigger and menu are
linked by `aria-controls` and `aria-labelledby`. Another control can open the same menu by
passing the trigger to `toggle`: the menu hangs from the trigger and returns the focus to it
(ConversationHeader's error count).

Selecting an entry closes the menu and returns focus to the opening button. Escape
returns focus to the element captured when opening; Tab closes and lets focus move.
ArrowUp/ArrowDown stop at the ends; Home/PageUp and End/PageDown jump to the ends;
printable characters perform typeahead. Outside pointerdown is consumed by the
modal Popover layer, and the following click/auxclick/contextmenu dismisses the menu
without activating the underlying row. A long-press opens only on browsers that
produce `contextmenu` for it.

References: Radix `dropdown-menu`/`menu` and `context-menu` source, shadcn/ui
`SidebarMenuAction`, and WAI-ARIA APG Menu Button/Menu patterns.

Styles: style.css in this directory

Use captureIntent for scoped Settings menu destinations. Live labels and disabled reasons still come from the current owner.

An action owner can withdraw the menu while it is open. This discards its open state so a later menu must be opened again; the surviving owner decides where to move focus.

Conversation commands can capture an item at open time. Recheck admission on
selection; a stale anchor closes without moving the Thread.
