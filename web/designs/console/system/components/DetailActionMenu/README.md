# DetailActionMenu

Use for actions scoped to one detail item. The neutral trigger stays visible and uses `size-touch`; it is not a page-wide command. Keep the frequent safe control visible and put infrequent destructive commands in this menu. A destructive command opens its existing confirmation; it does not commit removal from the menu. Return focus to the opener or a surviving list target.

Follows [row actions](../../patterns/row-actions.md), [Apple HIG Menus](https://developer.apple.com/design/human-interface-guidelines/menus), and the [APG Menu Button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/). Do not use it to hide emergency Stop or to duplicate a tool already owned by a child row.

Styles: style.css in this directory.

Scoped Settings menus retain the action intent captured when opened. Reopening captures the next qualified target.

When a Settings action hands off to an existing confirmation, the confirmation owner must accept the captured intent before the menu relinquishes focus. Do not replace a presented confirmation from the menu; the person closes the original surface first.
