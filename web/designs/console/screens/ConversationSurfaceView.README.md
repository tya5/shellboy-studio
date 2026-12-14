# Conversation surface

Use `ConversationSurfaceView` as the screen-local Conversation layout. Supply
one status for the surface, outside the scrolling History slot. Supply History,
Composer and panel content for the admitted Thread only. Without admission, the
surface renders the no-selection action instead of mounting those slots.

Use `ConversationHistoryView` for the loading, unsupported, or bound window
placement. Before the owner handshake, use loading; unsupported requires a
connected owner that did not advertise positional History. In the window case, render the existing `WindowedScroll` binding;
do not create another reader. A handoff overflow note belongs to the qualified
accepted cut, not to the loading or unsupported state. Rejected cross-scope
inputs are not user-visible History rows.

Do not use the surface to admit a Thread, qualify a publication, bind viewport
or body observation, or own phone visibility. The screen binding supplies those
facts and callbacks, including return focus for the sheets.

With footer Apps, the surface declares one composite extent for the fixed
Conversation column: history placeholders, status and stop note, unconfirmed
send, composer and its recovery/outbox/queue, and the compact panel opener.
Put new in-flow neighbors of History in that block, not beside it. The bound
History viewport declares its own minimum; its rows and banners scroll inside
it. Out-of-flow announcements, diagnostics and inspector sheets are not part
of the composite extent.
