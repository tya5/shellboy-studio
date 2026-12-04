# AppTabs

- **Use for:** Navigate from an open app to the library and switch among open apps. Show unread errors with a recovery diamond; keep the strip scrollable on phones.
- **Do not use for:** Use PanelTabs for fixed inspector sections and NavItem for routes.
- **Why:** Switching preserves the mounted page; closing ends it. Explicit Reload remounts that app page without touching app data.
- **Source:** [Studio Apps design](../../../../../../docs/design/apps.md)

The tab strip is shown only while an app page is open; the app library itself has no tabs. The strip is mounted only for an active open app. “All apps” remains a plain navigation link; the library is not represented as a current tab. An app with unread errors shows the recovery diamond beside its name. Each app tab has a manual reload action that remounts its page without touching app data. Closing a tab ends that app's page; moving to another tab or view doesn't. The strip scrolls in its own frame on a phone.

The strip is `size-header` high, and the current tab has a `space-2` accent edge. Inset Close by `space-4` from the tab divider on desktop; keep it flush on phones. The named-instance Open is ghost.

Close and add use shared `IconButton` for ghost styling and same-name tooltips. Close opts into `compactIcon`; see [Button](../Button/README.md) for target sizes.

Styles are colocated in `system/components/AppTabs/style.css`.

Styles: style.css in this directory

Place the name-validation reason with the Open action in the named-app form. The blocked action stays focusable. Do not attach this reason to navigation tabs or use it as the field label.
