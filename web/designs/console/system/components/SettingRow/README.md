# SettingRow

- **Use for:** Use always-editable rows in left owner Settings, where changing values is the purpose. Use the read view and visible Change action in right Thread Settings, where reading is the common case. Swap only that row to its editor; Cancel and Escape return to Change.
- **Do not use for:** Use FactList for read-only facts, DataTable for repeated records, and Field for a standalone input.
- **Why:** Keep names and controls consistent while prioritizing readable values on the Thread surface and ready-to-use inputs on the owner surface.
- **Source:** [Studio Settings pattern (Orca, VS Code, macOS)](../../patterns/settings.md); [Studio #80 row decision (Atlassian Inline edit, GOV.UK Summary list, Open WebUI Chat Controls)](https://github.com/tya5/shellboy-studio/issues/80#issuecomment-7092835723).

A search jump can apply a static highlight. Use a Core key or namespaced preference ID as `settingId`, not a translated label.

Styles: style.css in this directory

For Guide registrations (#318), use the saved source name as the label and the path in the wrapping read slot. A Core-configured source has a read-only note and no action; a saved registration has a separate Remove action that opens confirmation.

## Value-as-trigger rule (#369)

When the current value is itself the control that opens a choice picker, use the shared frame-free value-button treatment: value text immediately followed by a persistent trailing down chevron, on one native button. Reuse the ghost Button hover and visible keyboard focus treatments, give enabled controls a pointer cursor and the shared touch target, and retain the picker trigger's accessible name, expanded state and keyboard behavior. The icon is decorative; keep it with the value, not at the far edge as a navigation arrow. Put the treatment in the shared chooser/Button path used by SettingRow; do not recreate it in screens.

Read-only values have no chevron or interactive styling. Keep the explicit Change action for read-mode Thread Settings; inputs, switches, segmented choices, and named actions already signal their operation and do not get the value-button chevron. Do not add a decorative frame or depend on hover, focus, or color alone to signal that the value can be changed.

Connection detail uses one list for the Default model link (default connection only), the API key source reported by Core, and the Connection check. Keep Check progress and results in that row, with error treatment for failed or unavailable checks. Put destructive entry points in the detail title menu; saved-key confirmation stays in the API key row.
For instruction rows (#372), use `layout="actions"`: the name and wrapping source stay together at the start, with the independent switch and overflow aligned at the end. Do not use it for wide inputs or editors.

Use a description with the Appearance external-image switch (#385) to explain that the browser contacts the hosting site directly. The row belongs after Language in full Settings, not in Quick Settings.

Connections uses ConfigEditor admission for its Check and write controls. Keep current availability or refusal in the owning row; the saved-key confirmation shows expiry beside Close rather than retargeting a different owner. The connection-removal dialog carries its own expiry.

A saved-key confirmation names its original connection when it expires. If that detail retires, the Connections binding keeps the notice and Close with the surviving selection surface. Dispatch refusal keeps the confirmation available rather than reporting that its target changed.

A sent but unconfirmed secret write consumes the draft and displays uncertainty; a pre-send refusal preserves the draft. An expired saved-key confirmation remains until Close, even if its earlier request settles.
