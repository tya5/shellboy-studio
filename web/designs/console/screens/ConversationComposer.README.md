# Conversation Composer

Use `ConversationComposerView` in the admitted Conversation dock, through the
`ConversationComposer` binding. The view presents the message field and normal
model send/stop actions; supported callers can supply the existing attachment,
model and context controls. It keeps only local picker and focus behavior.

Do not mount it as a substitute for an admitted Thread or add a shell-routing,
send-timing or EOF control. The binding supplies the target, admission and draft
facts and issues the existing commands. The view does not own draft storage,
message receipts or accepted History reconciliation.
