# Browser fixture tooling

Browser checks use synthetic fixtures and a fresh, runner-owned profile. Every Chrome or Chromium launch must pass `--use-mock-keychain` and `--password-store=basic` so automation never prompts to access the user's macOS keychain. Never point a harness at the user's browser profile or attach it to an installed browser.

Screenshot files are generated evidence, not source artifacts; write them to a new temporary or explicitly supplied output directory and do not commit them. Each runner owns and stops the browser and any Vite server it starts, including on failure.

The drawer-popover regression check runs the integration fixture in headless Chrome at 390px and verifies each drawer popover family (Thread row menu, filters, and Thread list actions menu) by accessible name and element hit-testing at the menu item center:

```sh
node designs/console/test/browser/drawer-popovers-check.mjs
```
## Sidebar selection bar comparison (#209)

Use `integration-fixture.html?view=sidebar-selection-mock&option=A|B|C&theme=console|light` to show the real App sidebar and its current fixture Thread data with one selected row. The mock variant uses the existing SidebarThreadSelection, SelectionBar, Button, Icon, and Menu. It is capture-only and must be removed once the user chooses a bar.
