# Studio #372: Instructions layout proposal

This is a design preview, not an implementation. The Before frames mount the real Console from Studio `0b79e525` using synthetic owner facts. The After frames retain the same shell, viewport and facts, with a mock-only Instructions outlet. No production components, owner data, protocol, or writes change. Mock switches are illustrative; Add, Edit and Remove do not write anything. Implementation needs both visual approval and landed Core #597.

## Settings > Instructions

Replace the existing Guide registration/Agent destination with **Instructions / 指示** in the same Settings group. The page leads with Add instruction, then one ordered list of global layers. Keep disabled layers in place. A row shows the file basename or first nonempty inline line, the wrapping file path or Inline text label, an On/Off switch, and the shared overflow menu. The name is a frame-free text action with a trailing detail chevron; the switch and overflow are separate focus targets. The menu repeats View content, then Edit, then a separate destructive Remove with named confirmation. Where the owner disallows editing/removing a layer, do not present an enabled action. The Add/Edit flow distinguishes a saved file path from inline text; it does not change list order.

Retire the guide-install routes on this page: copying an AGENTS.md instruction line, copying a serve command, and the bundled-guide toggle (including its duplicate setup entry); the existing Studio pointer is a global layer, not a special toggle. Source registration serves Docs search, not prompt composition (see the [Studio guide](https://github.com/tya5/shellboy-studio/blob/0b79e525bb6777dcacb1d6aa64b5814823ddefc1/docs/guides/user-guide.md)). Keep that operation under Docs, not Instructions. Do not move or delete registered source data. Do not claim that a global setting has already reached every Thread: this page shows the owner-enabled switch, not a per-Thread applied badge.

## Thread settings > Instructions

Place Instructions first in the existing Thread Settings panel; remove the standalone AGENTS.md location row from General so there is one place to inspect that layer. Leave the rest of Thread Settings unchanged. Show one sequence in Core's reported application order: global, discovered working-folder AGENTS.md, and Thread layers as reported. Source/scope labels are secondary text, never new sortable groups. A Global row has an **Open Settings** link in place of a local switch; route to the global instruction row by stable identity and focus it when possible. For the working-folder and Thread layers show the same switch, per Thread, independently of whether the content is editable.

| Core facts | Thread row status (EN / JA) |
| --- | --- |
| Enabled and included in the latest accepted Turn snapshot | Applied / 適用済み |
| Enabled but not included in the latest snapshot, or owner confirms no Turn snapshot yet | From the next reply / 次の返信から |
| Disabled | Off / オフ |

Applied means the latest Turn's captured instructions, not that content was reread. Off means excluded from future Turns; it does not rewrite a running Turn. If Core says an Off layer was in the latest snapshot, keep Off and surface that distinction as row detail, not as a contradictory switch or a second status. Unknown/missing facts are not Off or proof of application. Wait for owner-qualified receipts and accepted refreshed facts; failures stay with the row and do not claim the change applied. Do not compute composition order or read file paths from the browser.

## Preview, responsive layout, and non-goals

Selecting a name opens the read-only #319 preview pattern: heading and source, existing WorkSheet and Markdown, loading/refusal/ready states, exact owner-bound layer content only, no partial document, Escape/Close and focus return. Off layers still open; the preview is not an editor. Switches are labeled by layer name and paired with visible state text; status is readable without color. Follow #369 for frame-free text controls and #370 for destructive overflow placement; no decorative control frames. On desktop, identity/status sit at the start and actions at the end. On phone the existing Settings pane and Thread settings sheet use the same order; paths wrap, status wraps with the identity, and controls retain shared touch sizing. No new component in the product is part of this proposal.

No per-Thread override of Global, no drag/reorder, no new layer kinds, no automatic rules, no duplication of the Studio guide, and no release or migration work.

## Reproduce

From this directory, `npm exec -- vite --host 127.0.0.1 --port 4372 --strictPort`.
Open `http://127.0.0.1:4372/?surface=settings&variant=before&lang=en`.
Use `surface=thread`, `variant=after`, and `lang=ja` for the other variants.
The After view also accepts `preview=yes` to open a sample read-only preview.
The captures are Chromium at 1440x900 and 390x844 CSS px, not installed or physical-device evidence.
