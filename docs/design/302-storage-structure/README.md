# Analytics > Storage: show what is inside the database

[Studio #302](https://github.com/tya5/shellboy-studio/issues/302), Step 1 only.
The before view renders the published Analytics > Storage screen (`8e25e774`).
The after view swaps only its populated storage breakdown in the preview server.
The shell, navigation, existing status, receipts, and maintenance guidance stay
in place. This branch changes no production files and uses no running owner.

| Language | 1440px | 390px |
| --- | --- | --- |
| English | [Before](shots/before-en-1440.png) / [After](shots/after-en-1440.png) | [Before](shots/before-en-390.png) / [After](shots/after-en-390.png) |
| Japanese | [Before](shots/before-ja-1440.png) / [After](shots/after-ja-1440.png) | [Before](shots/before-ja-390.png) / [After](shots/after-ja-390.png) |

## What the layout shows

- The full-width bar is the **12.4 GB database file**. Four contiguous coloured segments are **7.5 GB logical usage**: 6.9 GB History, 340 MB raw output, 220 MB index and 40 MB managed data. A bracket spans exactly the four logical segments. The hatched 4.9 GB segment is container overhead. The 1.1 GB of reusable space appears as a detail of overhead, not another part to add: [Core counts it as SQLite freelist pages times page size](https://github.com/tya5/shellboy/blob/29dd7cf87066dbba114eaf14c9810160fec2c562/src/gc/usage.rs#L60-L67), separately from the four logical counters.
- The separate logical-threshold text shows current usage (7.5 GB), warning (8 GB) and limit (15 GB), next to Storage settings. None of these limits is a mark on the file bar. The limit intentionally exceeds the 12.4 GB file to show the thresholds and file size are independent.
- Raw-output reclaimable bytes are a non-additive detail of Raw output. WAL, logs and attachments are separate files, not database segments. Free space and the minimum free-space floor come last in the breakdown. Existing destinations are represented by links to Settings > Storage (including raw-output retention) and Analytics > Index.
- All data is synthetic and comes from the same fixture in both views. The before view retains Studio's binary units, while the mock labels use the issue's decimal GB/MB values.

## References

- [Apple: See used and available storage space on your Mac](https://support.apple.com/guide/mac-help/see-used-and-available-storage-space-mchlp1548/mac): show how a whole is allocated with a bar and named categories.
- [Carbon Charts: horizontal stacked bar](https://charts.carbondesignsystem.com/?path=/story/bar-stacked--stacked-bar-horizontal) and [Carbon: axes and labels](https://www.carbondesignsystem.com/data-visualization/axes-and-labels/): use a shared baseline for proportional marks and pair the marks with human-readable labels.
- [Studio console design system](https://github.com/tya5/shellboy-studio/blob/8e25e77436e24dde7b6f97d47e86da689d2e78aa/web/designs/console/system/README.md): reuse App, Section/SectionBody, FactList and Button. The only new visual primitive is the preview-only containment chart without a second scale on the bar. The labelled facts, not the decorative SVG, carry the values for assistive technology.

## Reproduce the historical pair

Run these commands from a detached worktree at `646081fb7136960eb155a654889ac5b958b5380a`. That exact mock commit includes the `8e25e774` Storage screen; do not serve the historical pair from the implementation branch.

```sh
git worktree add --detach ../studio-302-mock 646081fb7136960eb155a654889ac5b958b5380a
cd ../studio-302-mock
```

After `npm ci` in `web/`, run from the repository root:

```sh
./web/node_modules/.bin/vite --config docs/design/302-storage-structure/vite.config.mjs --host 127.0.0.1 --port 49302 --strictPort
```

Open `http://127.0.0.1:49302/docs/design/302-storage-structure/?view=after&lang=ja`
(or choose `before`/`after` and `en`/`ja`). In another terminal, run
`CHROME=/path/to/chrome node docs/design/302-storage-structure/capture.mjs`.
The capture uses a disposable profile, `--use-mock-keychain` and
`--password-store=basic`. Headless desktop Chrome verified the eight layout
variants, including no horizontal overflow and visibility through disk headroom;
390px is browser emulation, not a physical phone test. The capture heights are
extended to show the complete breakdown without needing a second image.

## Capture the implementation separately

From the implementation checkout, run Vite with `vite-product.config.mjs` instead of `vite.config.mjs`, using the same host/port. This serves the current product without transforming Storage. Run `CHROME=/path/to/chrome SHOTS_DIR=/existing/output node docs/design/302-storage-structure/capture-product.mjs`. The Before images are only from the pinned historical pair.
