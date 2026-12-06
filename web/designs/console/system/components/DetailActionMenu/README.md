# DetailActionMenu

Use for actions scoped to one detail item. The neutral trigger stays visible and uses `size-touch`; it is not a page-wide command. Keep the frequent safe control visible and put infrequent destructive commands in this menu. A destructive command opens its existing confirmation; it does not commit removal from the menu. Return focus to the opener or a surviving list target.

Follows [row actions](../../patterns/row-actions.md), [Apple HIG Menus](https://developer.apple.com/design/human-interface-guidelines/menus), and the [APG Menu Button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/). Do not use it to hide emergency Stop or to duplicate a tool already owned by a child row.

Styles: style.css in this directory.

When all detail actions retire while the menu is open, provide the surviving navigation control as `getRetiredFocusTarget`. A menu that closes this way does not reopen when actions return.
