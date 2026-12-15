# Console component catalogue

This development-only catalogue exercises the real Button, ModelPicker,
ThreadItem and PanelTabs from `designs/console/system/components`. Their READMEs
own the visual contracts. The stories use fictional model labels, Thread rows,
and owner states; they do not open a Studio or Core connection.

| Exact dev dependency | Reason and scope |
| --- | --- |
| `storybook@11.0.6` and `@storybook/preact-vite@11.0.6` | Story indexing, local preview and static build with Studio's Preact and Vite 8; no React compatibility shim in the production UI. |
| `playwright@1.66.0` | A versioned Chromium headless shell for rendering both revisions in the same process. Install only Chromium for this step. |
| `pngjs@7.0.0` | Decode PNGs locally for exact RGBA comparisons without an image service or native image dependency. |

Run from `web/`:

```sh
npm ci
npm run storybook:types
npm run storybook                     # local browser catalogue
npm run storybook:build               # optional static catalogue
PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/studio-storybook-browsers" \
  ./node_modules/.bin/playwright install chromium --only-shell
npm run storybook:compare -- <before-commit> <after-commit> <new-output-directory>
```

The runner uses the current checkout's catalogue and installed lockfile tools on
both revisions. It archives each commit into scratch, builds each independently,
and serves the previews on loopback only. This supports revisions predating the
catalogue, provided they expose the APIs its stories use. It does not compare
historical versions of the stories or dependencies. It discovers every story
from the generated Storybook index and captures each at 1280x900 and touch-
emulated 390x900 CSS pixels, in both themes, with a shared pinned headless
Chromium, DPR 1, reduced motion, hidden caret and overlay scrollbars, en-US
locale, and UTC. Use the same host fonts/OS for comparisons; the report records
browser and host facts. Off-origin requests and service workers are blocked.

The output directory must be new and outside the checkout. It contains both sets
of screenshot PNGs and `comparison.json`, which records differing pixel counts
(or differing dimensions) and selected ModelPicker row widths. Differences are
printed and reported, not treated as command failures; rendering/build errors
fail the command. No screenshots are uploaded and no landing-batch or CI hook
is installed in this slice.
