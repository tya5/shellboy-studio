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

The catalogue owns its package, lockfile, and Vite configuration. It imports
components from the app, using the app's locked dependencies; the app does not
import the catalogue, and release notices still cover every app lockfile entry.
The catalogue-local `.npmrc` disables automatic peer installation so the
renderer uses the app-installed Preact. Its Vite config deduplicates Preact
for app and story imports. Install the app lock before the catalogue lock.


Run from `web/`:

```sh
npm ci
cd storybook
npm ci
npm run storybook:types               # also a step of the landing batch's Storybook job
npm run storybook                     # local browser catalogue
npm run storybook:build               # optional static catalogue
PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/studio-storybook-browsers" \
  ./node_modules/.bin/playwright install chromium --only-shell
npm run storybook:compare -- <before-commit> <after-commit> <new-output-directory> [--bootstrap <catalogue-commit>]
```

The runner archives each commit into scratch, builds its own archived catalogue
with the same installed lockfile tools, and serves the previews on loopback only.
For commits predating the catalogue, pass `--bootstrap <catalogue-commit>` to
supply archived fixtures from that revision. The report records the actual
catalogue SHA used on each side. Historical source must expose the APIs its
stories use. It discovers every story
from the generated Storybook index and captures each at 1280x900 and touch-
emulated 390x900 CSS pixels, in both themes, with a shared pinned headless
Chromium, DPR 1, reduced motion, hidden caret and overlay scrollbars, en-US
locale, and UTC. Use the same host fonts/OS for comparisons; the report records
browser and host facts. Off-origin requests and service workers are blocked.

The SectionListRow narrow-tracks story measures each status against its rendered text,
not another label's glyph advances. It checks that both statuses align to the trailing
edge and leave the remaining width to the title.

The output directory must be new and outside the checkout. It contains both sets
of full-page screenshot PNGs, per-side `geometry.json`, and `comparison.json`.
Open visible dialogs and popovers must fit in the viewport. Geometry records the
viewport `x`, `y`, `width`, and `height` of story elements, including every element
with a class. Boxes are matched by the tree path of element sibling positions
from the story root, not by class. The report includes selectors for diagnosis.

A capture blocks if it is added or removed, if any pixels differ, or if the
image dimensions change. Geometry is diagnostic only.

`Checks` enforces the report only on a manual dispatch of `land/batch`, using
`look_base` (the exact base main SHA). The first batch may use its exact tip as
the bootstrap catalogue for a base that predates the catalogue. The job uploads
`comparison.json` with `before`, `after`, and `blockingCaptureIds`, then fails if
that ID list is nonempty. Each ID includes the story, viewport, and theme. The
report includes changed boxes; the full per-side boxes are written alongside
the local captures. The job summary records elapsed time. No screenshots are
uploaded.

The landing owner, not this job, matches approved differences to exact task
SHAs and capture IDs as described in `docs/development/checks.md`. Capture errors
and wrong-cut reports are not visual differences and cannot be approved. The
standalone comparison command reports differences without enforcing a verdict.

The ThreadItem disclosure has a separate browser witness. With the local catalogue
running, use `PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/studio-storybook-browsers" node ThreadItem.witness.mjs http://127.0.0.1:6006` from `web/storybook/`.
It checks hit and focus containment and title navigation at both widths with fine
and coarse pointers. It does not affect the visual comparison report.
