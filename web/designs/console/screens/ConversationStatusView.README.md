# Conversation status

Render one `ConversationStatusView` in the Conversation surface's status slot,
outside the scrolling History window. It presents the current activity and Work
facts as a visible status and one polite live announcement. An informational
Stop settlement notice is not a Stop action.

Do not mount another instance in an accepted row, compose the announcement into
History, or infer Thread activity from the window's content. The screen binding
supplies the selected activity, reply and Work facts and the display clock.
