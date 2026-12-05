# Side panel lists

Use these Activity and reply views in the Conversation side panel. They follow
Console PanelSection, SectionRow, and ListRow patterns for section headings,
counts, notices, row actions, and selection. A bounded Work cut may show a
lower-bound count without claiming the list is empty. A failed refresh may
retain the previous accepted rows.

The views take accepted facts and action slots. The Conversation binding still
owns visibility, observation lifetimes, exact command targets, refusal feedback,
and focus return. Do not use these views as readers, for Analytics or artifacts,
or for the separate Inbox. Detail and Back keep the list mounted.
