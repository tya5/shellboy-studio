# Composer

- **Use for:** Compose a text message to the model, choose the model in the action row, and send; keep Stop model present, enabling it only when the current Turn can be stopped.
- **Do not use for:** Shell stdin input and delivery-mode controls are not part of the Studio composer. Use the Thread panel for shell background and stop actions.
- **Why:** Drafts contain text only and remain scoped to their Thread. Every Send uses the model's default next-safe-boundary delivery; the owner-confirmed reservation and acceptance path controls when text clears.
- **Source:** Studio #160 stop-controls decision, based on the established Composer action-row contract (#66).

The composer contains a two-row text area and one action row: model picker and concise pending or admission feedback at the start; context, Stop model, and Send at the end. Stop takes the same space while idle and running. When disabled, its shared Button tooltip explains why on hover or keyboard focus; if a Turn ends while Stop has focus, focus stays there. Do not add a destination row, delivery-timing row, shell placeholder, or EOF action. Keep the model picker in the composer, not the conversation header. Enter sends, Shift+Enter inserts a newline, and IME conversion never sends. The shared Send tooltip describes the shortcut on pointer hover or keyboard focus while preserving the Send action name; the shortcut is not a permanent status hint. The draft is the page's one store (`PageDrafts`), keyed by Thread, on every screen and in Rescue; the Composer keeps no copy (Studio issue 618). Typing stays open while a send is open; only a draft whose files or path are being sent is read-only. Every send requests default (`next`) delivery.

**Footer rhythm (#572).** In the Conversation column the composer box is the reference for the footer band above it: the ConversationRow band's inline edges equal the composer's, and the gap band to composer equals the gap composer to bottom bar (the dock's bottom token, space-16, space-12 on phone). The composer adds no margin of its own for this; the dock's top padding in `layout.css` carries it, and the composer top keeps its y in every state. See [ConversationRow](../ConversationRow/README.md).

Styles are colocated in `style.css`.

Styles: style.css in this directory.

#273 uses the same Conversation composer and receipt controls in the startup
rescue panel without the Console dock spacing. The startup facts are sent as
the Thread's initial message, never prefixed to the person's draft.

### Square image thumbnails (#292)

Use the thumbnail strip inside the existing composer, above the text field, for a local image draft. The draft owns text and images together; the Composer does not store a second copy. Attachments show whenever the draft has them; only adding them depends on the desktop launcher, so nothing hidden is ever sent (Studio issue 618). Do not use this variant for generic files, document previews, names, or as a substitute for the Activity attachment list. The square image is the surface: no chip or decorative frame. File names are accessible and in tooltips, not captions; upload outcomes are shown on the thumbnail. The native picker follows [ChatGPT image inputs](https://help.openai.com/en/articles/8400551-chatgpt-image-inputs-faq) and [Claude attachments](https://support.claude.com/en/articles/8241126-uploading-files-to-claude); removal uses the shared ghost button (no custom fill or outline). Restore focus to the next removable thumbnail, the previous removable thumbnail, or the picker, in that order. Read-only accepted and unconfirmed images offer no remove action.

### Saved History thumbnails (#293)

Reuse `ImageThumbnail` in the Conversation History at the exact accepted `attachment` item. Conversation supplies the existing owner-instance, Thread, and single-ID preview URL from that item. History does not use draft controls, upload status, or removal, and does not look up attachments through Activity. The shared `RetainedImage` owner supplies the decoded image. The existing localized caption is reserved for a native load error before any image has been shown.

No notice mounts above the composer for its own outcomes (#547). A failed
send has no row: the start-slot text names it, and its diagnostic (message,
code, next action, operation ID) opens in the shared Tooltip of that text; the
connection-setup links sit beside it only for a configuration failure.
Uploading shows on the thumbnail and on the busy Send. A refused or lost
image's reason opens in the shared Tooltip of its thumbnail status; the
lost-upload guidance stays in Send's disabled reason.

Place a disabled Send or image-picker reason in the shared icon Button tooltip; it replaces the enabled shortcut or action hint and keeps the trigger focusable. Send takes one `send` control (state and reason, [Button](../Button/README.md)). Over a lost connection Send and the image picker keep their place with no reason: they are `unavailable` by the status bar's connection status (Studio #603); the connection wins over any other reason. Use the current draft or admission blocker, not this tooltip for message delivery errors or recovery guidance.

### Browser draft files (#293)

The From this device entry of the Attach menu stages PNG, JPEG, GIF, WebP, and files through the same draft transfer. The Core-machine entry keeps its existing availability reason and registers the chosen path without copying it. At selection, device files use their browser media type (clipboard admission is image-only); Core-machine paths carry the bridge's Core extension hint. Core validates the uploaded bytes and owns the commit. A selected Core-machine image uses the unavailable thumbnail without reading it before Send. Both sources use the same file chip showing only the name and the size when known. Existing removal, focus return, and settlement still belong to the shared draft. There is no file preview or second draft.

### Enrolled read-only owner (#427)

Use the same dock and action row, with the selected owner label in the context
slot. Disable the textarea, omit the send callback and attachment/model controls,
and disable Send and Stop. No draft or write target is admitted for that owner.

### Area notes (#522)

An area note from the [ImageViewer](../ImageViewer/README.md) is one draft image with its note line. Pending notes are listed above the text field in note order, under the count heading (`2 area notes`): crop thumbnail, the exact line that will be sent (path, area as percentages of the full image, note), and the shared ghost remove action. They are not repeated in the thumbnail strip. Notes or other draft attachments alone can be sent (#525). Send appends each note line to the typed text, separated by blank lines, and uploads the crops through the same draft transfer as ordinary images, so History shows plain text and ordinary image attachments. The draft, notes included, clears when Core accepts the message. There is no new attachment or History kind. See the approved [mock v2 frames 4 and 5](https://github.com/tya5/shellboy-studio/issues/522#issuecomment-7773275859).

Saved History thumbnails open the shared viewer through `ImageViewerOpener`; previous and next move through the images saved with the same message.

The Conversation host supplies its textarea ID (its Preact ID plus `-composer`);
standalone Composers use their own `useId()`. Focus returns to the originating
host's textarea through its DOM root or ref, never a document-wide ID lookup.

In Conversation, `Escape` moves focus from the input to that pane’s History without changing the draft. IME keydowns and open menus, popovers, and sheets take precedence.
