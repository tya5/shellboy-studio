# Conversation side panel binding

Use this screen-local binding for the docked Conversation panel and its phone
sheet. It uses Console PanelTabs and PanelPage (WAI-ARIA APG tabs) and keeps each
Activity or reply list mounted while its detail is open. Back and Escape share
one close intent and restore focus to the opener, the matching phone row, or
the active tab if the opener is gone.

The binding receives the existing tab and detail signals and renders the slots
supplied by Conversation. It owns DOM focus and visibility of mounted pages,
not owner observations, commands, or data. Do not use it to load data or to
replace the sheet, tab controls, or the detail's content.

A multi-column Conversation can keep this dock or rail in place while the
current slot has no admitted Thread. Show loading rows only while opening;
for a deleted or refused Thread, leave the body empty. Keep tabs usable and
do not retain the previous Thread's actions, details or reads.

Only built-in pages receive the selected Thread key. The Region and its App
leaves keep their placement identity during selection and compact sheet closure.
