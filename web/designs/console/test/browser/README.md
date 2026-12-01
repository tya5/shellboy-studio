# Browser fixture tooling
Browser checks use synthetic fixtures and a fresh, runner-owned profile. Every Chrome or Chromium launch must pass `--use-mock-keychain` and `--password-store=basic` so automation never prompts to access the user's macOS keychain. Never point a harness at the user's browser profile or attach it to an installed browser.

Screenshot files are generated evidence, not source artifacts; write them to a new temporary or explicitly supplied output directory and do not commit them. Each runner owns and stops the browser and any Vite server it starts, including on failure.

The drawer-popover regression check runs the integration fixture in headless Chrome at 390px and verifies each drawer popover family (Thread row menu, filters, and Thread list actions menu) by accessible name and element hit-testing at the menu item center:

```sh
node designs/console/test/browser/drawer-popovers-check.mjs
```

Thread ranking geometry: from `web/`, run `node designs/console/test/browser/thread-bar-ranking.mjs` (set `CHROME_BIN` if needed). An optional screenshot directory enables the matched light/dark desktop and narrow captures. The fixture checks the shared baseline and scale, the numeric edge, and full name on hover and keyboard focus.

The Apps stretched-link check runs the synthetic Apps fixture in headless Chrome at desktop and phone widths. It locates blank card and instance-row points from element geometry, verifies the title pseudo-link wins blank-space hit tests, and clicks the named-instance anchor independently. It also checks the phone Analytics disclosure trigger against `size-touch`:

```sh
node designs/console/test/browser/app-card-hit-test.mjs
```
