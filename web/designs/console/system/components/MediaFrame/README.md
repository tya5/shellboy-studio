# MediaFrame

- **Use for:** A file wherever Studio shows one: a local file a message shows with `![name](path)`, and the file of an artifact version on its page.
- **Do not use for:** A web image (Message keeps its inline box: there is no file of ours to save), a thumbnail in a run of images (Message's grid), a choice's picture ([#743](https://github.com/tya5/shellboy-studio/issues/743) has its own failure form), a saved attachment in the Composer's strip, or a file link in text (Message's file action).
- **Why:** One look and one place for the file's name, its actions and its failure. Before, a video in an answer was an empty box, and an artifact could be seen but not saved on another device.
- **Source:** [Studio #769](https://github.com/tya5/shellboy-studio/issues/769), form A and the pictures of round 3; [Obsidian embeds](https://obsidian.md/help/embeds) for one syntax whose file type decides.

Styles: style.css in this directory

- **Kind:** `mediaByName` (a message's path) and `mediaByType` (an artifact's MIME type) in `kind.ts` are the only readers of a file's type. The kind is known before anything loads, so the first frame has its final height: an image and a video have the 16:9 body of [#582](https://github.com/tya5/shellboy-studio/issues/582), a sound has one bar low enough that three of them and a line of text stand on a phone screen, any other file has no body. The types of `kind.ts` are those the bridge answers for the page (`src/shown_file.rs`).
- **Foot:** one row in every state. Left the name: its head gives way with an ellipsis, its last letters and the extension stay whole, and the full path is its tooltip. Right the actions, icons with tooltips: Download, and the file manager on this computer. A failure is said between them, as an alert; the name gives way before its words. The words stay whole. They are the `fileLink.*` words that the list row and the file link use too, and each is short enough for the two lines the foot has room for at 320 px with both actions: one fact, and the next step only where there is one. So the height is the same in every state; only enlarged text makes the foot higher.
- **States:** loading, a lost connection and a file that is gone keep the same frame, the same height and the same buttons. A lost connection blocks the buttons through the status bar's connection status. Without a file to reach (a Core on another computer, no folder to resolve against, Compare) there are no buttons.
- **Width:** the inline image width in a conversation. Directly in a `.stack` page of cards it is as wide as they are and has their corners.

- **Film and sound:** the browser's own controls (`screens/FilePlayer.tsx`), without its own download: the foot has Download. Nothing plays by itself. One plays at a time on the whole page: `system/playback.ts` owns that, a start anywhere pauses the one before, and the conversation keeps the row that plays mounted. The file keeps its latest playback place while its Thread is open. Native pause, seek and end update it; removing a paused occurrence does not. What stands or plays keeps its address over a lost connection and a restarted Core. While an answer is being written the frame stands at its height with the name, and the player comes with the saved answer.

The component only draws. `screens/FileFrame.tsx` binds it to one file, for the conversation and the artifact page: the bridge's address, one question after a picture, a film or a sound failed, and the actions through `screens/file-actions.ts`, which the artifact list and the image viewer share.

Do not add a player of our own, a second place for a file's actions, explanatory text, or a height of its own in a caller.

In Conversation, Download and Show in Folder belong to the open Thread and the file. Scrolling its row out of the mounted window does not stop the handoff. When the frame returns, only the most recent press can supply its action result.
