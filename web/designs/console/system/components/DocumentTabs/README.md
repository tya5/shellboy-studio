# DocumentTabs

Use above one desktop local Conversation when there is more than one open
document, or one App. Do not use for inspector choices (`PanelTabs`), phone navigation, or
another Conversation reader. A phone has no strip: the header's menu opens the same list, `DocumentTabList`, at that
menu's button (Studio #734). The caller owns selection, the address, and the
one active tab panel. In the local Conversation, the strip reads the current pane of the Arrangement; it does not keep its own tab order or selection. Status and deletion are inputs, never inferred by the
component. Use the [APG Tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
and the approved [connected C2 faces](https://github.com/tya5/shellboy-studio/issues/560#issuecomment-8167156440).

The strip uses `stage`, idle faces `inset` (or `stage` in Console dark), and
selected faces `bg`. The selected face covers the strip's lower edge and joins
the Conversation. One end slot holds the owner-supplied mark; idle and unknown
leave it blank. An App tab shows the Apps grid there, or the error mark while it has errors; the count is in its name. Width uses the heavier label in both states, shrinks to the
112 px minimum, then scrolls. A partial unselected tab at either edge is a
scroll cue; a change of selection, tab order, or strip geometry reveals the
whole selected tab. Drag paint alone never moves the strip. Titles,
marks, close glyphs, and the list chevron share the face center line. The 112–200 px
width bounds are fixed, independently of theme spacing. Show a Tooltip only for a
truncated name. Theme `size-document-tab` defaults to 32 px and admits 28–40 px;
coarse pointers use at least `size-touch`.

The visible-focus or hovered end-slot close is a sibling of the tab button.
Left/Right/Home/End select and focus, skipping deleted tabs; Delete closes the
focused tab. Deletion is written at the start of the visible label, not only
in its accessible description. While composing text no tab shortcut is handled. The list button
opens every tab, including overflow; each row has the shared row menu for
Close tab, including on touch. After close, focus the selected tab or the
Conversation heading when the strip goes away; on an App's phone page, its Back.

The coarse list trigger is inset from the dock separator's hit area; neither
control changes the other one's target size.

Styles: style.css in this directory.

A tab panel can remain mounted without tab semantics when the strip is absent.

In local Conversation, the existing row menu can offer placement in a tab
or opening to the right without changing the strip. Return to one column belongs to the page header.

When several strips are visible, mark the current tab list with `aria-current`.
The selected title in every other strip stays bold but uses `muted`. This does
not change the selected face or the strip in a one-column view.

The local Conversation page owns one mouse/pen drag across all visible strips.
The dragged Thread ID marks its face in the current projection, even when
folding remounts it. A drag hides the end-slot contents without changing the
tab width. A retained deleted tab may mark a destination. A line spans
the tab face up to the strip rule; it marks the middle of a gap or half a gap
past the last face. Touch scrolls the strip instead. On desktop the open-tabs row menu
provides Move left, Move right, and Move to the next pane, alongside the
existing placement actions and neutral Close tab. It uses the same move act
as drag; folded strips use the neighbours as shown, not hidden pane order.

Tab navigation and Delete defer while an overlay is open under the [OverlayHost keyboard policy](../OverlayHost/README.md).
