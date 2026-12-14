# Conversation status

Render one `ConversationStatusView` in the Conversation surface's status slot,
outside the scrolling History window. It presents the current activity and Work
facts as a visible status and one polite live announcement. It is the only
owner of the Working cue (Turn progress); the History window renders none. An informational
Stop settlement notice is not a Stop action.

Do not mount another instance in an accepted row, compose the announcement into
History, or infer Thread activity from the window's content. The screen binding
supplies the same selected Thread status as the header, plus independent Work
facts and the display clock. The footer retains its detailed activity wording;
the header and list retain their short labels for the same state. Work labels
do not determine Thread status.
