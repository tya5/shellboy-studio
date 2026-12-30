# Message

- **Use for:** Render a saved conversation message with sender, time, Markdown and copyable code blocks.
- **Do not use for:** Use LogBlock for machine output and QuestionCard for a pending question with an answer action.
- **Why:** The message can preserve readable formatting without rendering raw HTML or allowing arbitrary link schemes.
- **Source:** [Studio Console decisions](../../../../../../docs/design/design-system.md#the-console-design)

One saved message: who, when, and the text rendered from Markdown. A message body has one rendering: the Markdown renderer is part of the Message module, so the first committed frame is final. Do not load a renderer lazily or show a provisional plain body; a row must not change size after load without the person acting, and the tail planner plans from the first frame (Studio 579). Raw HTML in the text is not rendered. One destination classifier serves Markdown-it admission and both renderers. Web and mail links remain anchors; an explicit `shellboy-app:` link supplies a Conversation action with no native URL to open. Web images retain Markdown-it rendering; an app or mail image displays its formatted alt content without controls or an image request. Explicit file destinations in saved Conversation messages activate the selected owner's file-link bridge; relative paths use saved cwd when available, otherwise the selected Thread cwd. File images render alt text only. Code blocks use the shared CopyButton. The existing message action row offers Copy message when the complete saved Markdown is available, not for provisional or partial text. For a multipart prose message, Show the full message reads the complete saved source before Copy message is offered. Saved messages, artifacts, and completed answers always use the normal whole-message renderer. Only explicitly live streaming text may retain stable Markdown blocks and reparse its open tail; boundaries are withheld when continuation, reference, or list structure could change interpretation.

Styles are colocated in `system/components/Message/style.css`.

Styles: style.css in this directory

A saved request caption starts with the History-provided Request marker. Append
an admitted reply state when the exact receipt supplies it; a failed or unknown
receipt does not imply a state. Bind receipt demand to the visible viewport, not
to offscreen overscan or unloaded messages. The caption does not change the message body.
A question to a person and the person's answer state no relation, also when History returns one:
no caption and no receipt read (#727).

A saved message's Branch or Rewind link is a ghost icon button (`branch.rewindFromMessage`) beside Copy message in the action row under the body, at every width (#675, replacing #354's phone menu in the sender line): the shared Tooltip shows its label, it has the same link target, and Copy message keeps its admission rules. A Branch mark stands before it in the same row. The sender line holds only who and when, so it has one height for every message: a message that becomes saved gains the row under its body and its text does not move. The first action's glyph stands on the text's left edge; the box reaches back only into the column gap (`system/shared/message.css`). Each box is `size-touch` at phone width and on touch.

Conversation can render portable app destinations through `MessageAppLinks`. The Markdown renderer emits an inert placeholder, not an anchor; other surfaces render just its label. The Conversation binding uses the system Button and the WAI-ARIA APG button pattern (https://www.w3.org/WAI/ARIA/apg/patterns/button/) for an action that resolves only after activation. Ordinary web and mail links remain anchors.

Only accepted Markdown links with a portable href become app buttons. Images keep ordinary Markdown image behavior; bare text and hash destinations in angle brackets do not become controls. While lookup is pending the app button is disabled without removing its focus target. Keep resolved choices mounted while an action is pending or refused. If a focused choice retires, return focus to the surviving app button; leave surviving choices and unrelated focus untouched.

The file label opens the file; its separate trailing **Show in folder** action reveals the file. The folder button appears on hover or keyboard focus within the pair, and stays visible on touch. It reserves the same space when hidden; the primary target does not move. Successful open, reveal and download show no notice. Ordinary open refusals stay beside the link. Conversation owns one failure notice for reveal (even if the row retires) and a failed native open that falls back to download. Close dismisses it, and so does Escape while focus is inside that file action (link, folder button, or the notice); there is no global Escape listener, the next file action clears or replaces it, and there is no timer. If dismissal removes focused Close, return focus to the surviving source; otherwise leave focus alone. Escape used for IME is not a notice dismissal. Ordinary file links remain active in streaming and not-yet-saved Markdown, using the selected Thread's current working directory when there is no saved message cwd. See [#523](https://github.com/tya5/shellboy-studio/issues/523) for the approved mock and references.

Markdown images use native browser `<img>` and link behavior (#385): HTTPS images are lazy, no-referrer, and fall back to alt text and a link when disabled. Local raster images use the selected local Core and Thread to serve a native lazy image from the same-origin bridge URL. Conversation binds one absolute target for the image and its fallback using the ordinary file-link resolver (saved message cwd, otherwise current Thread cwd, including while a reply streams). The bridge decides format and size; a load error displays a fixed line and the path through the ordinary Markdown file-link action. Do not make a diagnostic read. An image in a Markdown link opens the image itself, while surrounding link text keeps its destination. In remote contexts, show formatted alt text and the path, without issuing a read. Do not add a custom image context menu or use this for uploads.

Local Markdown previews use `RetainedImage`, the same read and decoded-image owner as saved attachment items. Its decoded source is independent of the link destination: the link uses the current authorized bridge URL and is inert while no destination is eligible. The image and load-error fallback retain their existing presentation.

### Inline image box (#582)

Outside a grid, every Markdown image owns a fixed 16:9 box before it loads, so a row's first committed frame is its final size. The width is `min(100%, size-image-inline)` (480px, a theme token with the other `size-*` tokens, capped at the container); the image is `object-fit: scale-down`, so one smaller than the box is never enlarged and a larger one is shrunk to fit, on the `stage` background with a `line` border and the grid's radius. A plain click on it opens the shared ImageViewer like any image link. A failed external image is replaced by the same box with its alt text, muted and centred, and no native broken-image glyph (`WebMarkdownImage`); the box size does not change. Every state of a local inline image (inert, pending, loaded, failed) is drawn in the same box (`message-image-box` for the text states), so a state change never changes the height. The grid thumbnails keep their own fixed box (`size-image-thumb`). No placeholder height is used: the box is the image's size, not a guess of it. Witnesses: `message-inline-image.test.tsx` (states) and `design-system.test.ts` (the box on the stylesheet). See the [mock and decision](https://github.com/tya5/shellboy-studio/issues/582).

### Image grid and viewer (#522)

Consecutive image-only lines in one Markdown (also when separated by blank lines) render as one thumbnail grid when the run has at least two images; a lone image, or an image sharing its line with text, keeps the inline form. Each thumbnail has the fixed `size-image-thumb` width and a 16:9 contained image with its alt text as caption, and the rows wrap. The grid belongs to this Markdown image owner, so local and HTTPS images use the same markup; local thumbnails still go through `RetainedImage` and the file-link resolver.

Inside a screen that provides `ImageViewerHost`, a plain primary click (or Enter) on any image link opens the shared [ImageViewer](../ImageViewer/README.md) at that image, with every linked image of the same Markdown as the set. Modified clicks keep the native link. A local image link carries the path as the message wrote it (without a leading `./`) for area notes. See the [approved mock](https://github.com/tya5/shellboy-studio/issues/522#issuecomment-7772471435) and [grid rule](https://github.com/tya5/shellboy-studio/issues/522#issuecomment-7771393426).

Read-only Compare (#665) supplies saved text without message actions or their slot. Paragraph spacing is the same as in Conversation. It does not use the selected Conversation body or actions.

A retained own send puts its failure Notice in the `notice` slot, at the message text edge and one `space-8` below the body. The short delivery state stays beside the sender. The composer explains only failures returned to its draft, not failures of a retained Message.

Plain-send Notices stay at the attempt’s dispatch-time History or Pending slot. Retrying a proved refusal replaces the operation without changing that visual slot. The Pending region may contain more than one local attempt; attachment draft feedback remains in the composer region.
A plain send restored from the reload copy always starts at the History tail, keyed by its operation ID; the copy does not preserve its previous slot.

Message actions stand below the body because a person uses them after reading a long message to its end.
