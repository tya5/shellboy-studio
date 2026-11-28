# Browser fixture tooling

Browser checks use synthetic fixtures and a fresh, runner-owned profile. Every Chrome or Chromium launch must pass `--use-mock-keychain` and `--password-store=basic` so automation never prompts to access the user's macOS keychain. Never point a harness at the user's browser profile or attach it to an installed browser.

Screenshot files are generated evidence, not source artifacts; write them to a new temporary or explicitly supplied output directory and do not commit them. Each runner owns and stops the browser and any Vite server it starts, including on failure.

### Context commands review mock (#182)

Run `npx --no-install vite . --host 127.0.0.1` from `web/` and open
`/designs/console/test/browser/activity-context-mock.html`. Use `?state=empty`
for a confirmed empty list and `?theme=light` for the light theme. Otherwise the
fixture shows two saved definitions in dark mode. Select Workspace summary to
see its read-only detail. Use a desktop viewport or a phone-width viewport to
review the dock and sheet. This isolated fixture does not start or contact Core
or the bridge.
