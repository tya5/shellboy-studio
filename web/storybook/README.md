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

The output directory must be new and outside the checkout. It contains both sets
of full-page screenshot PNGs, per-side `geometry.json`, and `comparison.json`.
Open visible dialogs and popovers must fit in the viewport. Geometry records the
viewport `x`, `y`, `width`, and `height` of story elements, including every element
with a class. Boxes are matched by the tree path of element sibling positions
from the story root, not by class. The report includes selectors for diagnosis.

A story blocks if it is added or removed, if any visible pixels or image
dimensions change, or if a rendered box changes by at least one device pixel on
any axis. A rendered box has nonzero width and height and is not hidden; its
appearance or disappearance also blocks. Class-only changes, hidden boxes and
subpixel deltas remain in `comparison.json` as diagnostics, not blockers.

`Checks` enforces the report only on a manual dispatch of `land/batch`, using
`look_base` (the exact base main SHA) and `look_issues` (the complete batch's
comma-separated Issue numbers). The first batch may use its exact tip as the
bootstrap catalogue for a base that predates the catalogue. The job uploads
`comparison.json` as a GitHub Actions artifact, logs the used approvals, and
records measured elapsed time in the job summary. No screenshots are uploaded.

With blockers, every Issue in the batch must have a line in the committed
`look-changes.txt` at the batch tip, formatted `123 reason`. The landing owner
copies the Issue's reason from `user_ok.txt`; the job does not infer attribution
from a mixed batch. Capture errors and wrong-cut reports cannot be approved.
The standalone comparison command reports differences without enforcing the
landing decision.
