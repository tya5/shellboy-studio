# Conversation surface

Use `ConversationSurfaceView` as the screen-local Conversation layout. Supply
one status for the surface, outside the scrolling History slot. Supply History,
Composer and panel content for the admitted Thread only. Without admission, the
surface renders the no-selection action instead of mounting those slots.

Use `ConversationHistoryView` for the loading, unsupported, or bound window
placement. In the window case, render the existing `WindowedScroll` binding;
do not create another reader. `AcceptedHistoryNotes` belongs to the qualified
accepted cut, not to the loading or unsupported state.

Do not use the surface to admit a Thread, qualify a publication, bind viewport
or body observation, or own phone visibility. The screen binding supplies those
facts and callbacks, including return focus for the sheets.
