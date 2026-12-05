# Side panel lists

Use these Activity and reply views in the Conversation side panel. They follow
Console PanelSection, SectionRow, and ListRow patterns for section headings,
counts, notices, row actions, and selection. A bounded Work cut may show a
lower-bound count without claiming the list is empty. A failed refresh may
retain the previous accepted rows. Both Running and Pending may show a first
read refusal; only Running shows a failed refresh over a retained snapshot.

The views take accepted facts and action slots. Reply rows receive the already
classified speaker and the title resolved for that speaker. Conversation owns
visibility gates, observation lifetimes, exact command targets and refusal
feedback. SidePanelBinding owns list retention and focus return. Do not use these views as readers, for Analytics or artifacts,
or for the separate Inbox. Detail and Back keep the list mounted.
