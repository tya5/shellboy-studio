# Studio #420: right-panel comparisons (do not land)

Round 2 applies the [shared scannable-panel rule](https://github.com/tya5/shellboy-studio/issues/420#issuecomment-7643860013). These stills follow the [approved structure](https://github.com/tya5/shellboy-studio/issues/420#issuecomment-7643630223). The before stills mount the real six-tab Console at `1c4469c8dde9e1d0a65fc116f15d7c87e19ca191`, with Activity selected. The after stills replace only the panel contents in the same mounted dock or phone sheet. All captures use the same synthetic selected Thread, two direct children (one failed), one human-addressed request from the waiting child, one foreground shell, and one held message. No owner, installed Studio, private data, or hardware phone is involved.

| Still | What to compare |
| --- | --- |
| Before | The current six-tab adaptive strip; Activity mixes running/queued work and automation. The child's request is not a selected-Thread Sent item. |
| Decisions | One human request, explicitly scoped to this Thread and direct children, pointing to its existing Inbox action. No second copy in Thread requests. |
| Activity | Running shell, one jump to the held Conversation message, and two direct child rows. The waiting child refers to Decisions without repeating the question. |
| Thread | Separately labeled registered artifact and input attachment, Usage, and Automation opened under Settings. No Changes tab. |

Pattern references: [APG Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/), [APG Modal Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), and Studio's existing PanelTabs and WorkSheet contracts. The after captures reuse the real PanelTabs and StatusMark components, the direct-child count chip, and the shared text-link treatment. Flat rows, a short source token, and collapsed detail replace explanatory chrome. The markup stages visible states only: the proposed jumps, tab behavior, focus, and editing are not implemented or qualified by these images.

To reproduce, install the locked web dependencies, run `npm exec -- vite --host 127.0.0.1 --port 4420 --strictPort` from this directory, then run `PLAYWRIGHT_ROOT=/path/to/disposable node capture.mjs` with Chrome and `playwright-core` installed in that disposable directory. Captured viewports are 1440 x 900 and 390 x 844 CSS pixels.
