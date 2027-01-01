# WorkSheet

- **Use for:** Show the conversation right panel in a native modal sheet below 1180px, where it does not fit beside the conversation, and other modal flows; let the caller own open state and supply a dismissal-time focus target.
- **Do not use for:** Use PanelTabs for the desktop inspector, Popover for anchored controls and ThreadDeleteDialog for destructive confirmation.
- **Why:** Native modality confines focus and input; a scrollable body and explicit outside/Escape handling give the sheet one close path.
- **Source:** [WAI-ARIA APG Modal Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/); [Radix Dialog](https://www.radix-ui.com/primitives/docs/components/dialog); [shadcn/ui Sheet](https://ui.shadcn.com/docs/components/sheet)

A native modal sheet, opened for the conversation right panel by the right-panel toggle
under 1180px. `open` alone drives
`showModal()` and `close()` through `useWorkSheetDialog`. The narrow Thread drawer
uses the same hook with its own layout; it consumes the app container query
result to choose between the modal drawer and the desktop sidebar. The sheet is the single owner of dialog focus return. The caller supplies the
focus-target getter and does not focus a target from `onClose` or effect cleanup.
Use `committedReturn` when dismissal can remove or replace the invoking control
in the same commit (for example, Thread deletion or owner replacement). The
sheet resolves the getter once against the committed UI, only if the dismissed
sheet had focus and focus has not already moved elsewhere. The caller supplies
the visible fallback; the sheet does not infer one. When used with a detail surface that can retire in the same commit, the sheet and detail submit their focus origins and fallbacks to the same committed focus scope. After commit, the scope restores the surviving sheet opener if only the sheet closed, or the list fallback if the detail also retired. If the sheet owned focus at close, synchronous native restoration is part of that handoff. Focus already outside the sheet or moved elsewhere after close is preserved.
`showModal()` contains modal focus. The single `html:has(dialog:modal)` rule locks
document scrolling while the top-layer modal backdrop prevents input from reaching
the app panes; `.work-sheet-body` remains scrollable and [contains overscroll](https://developer.mozilla.org/en-US/docs/Web/CSS/overscroll-behavior) so scroll gestures stop at the sheet boundary.

Only a primary pointer click whose coordinates are outside the dialog bounds dismisses
the sheet. Clicks on its padding, Ctrl+primary context clicks, and right-click do not.
Escape invokes the caller close path. Closing is always the system `settings.close` icon
(`IconButton`) at the inline end of the heading row, in every phase and placement. WorkSheet names it with the Close
word from the caller's `t` (`common.close`); no caller can name the icon otherwise. It always closes (#640). The title and body are referenced through
`aria-labelledby`/`aria-describedby`.

References from the Reviewer audit: Radix `dialog:342,348` (outside pointer,
excluding right-click), `dialog:257` (scroll lock), shadcn/ui Sheet, and WAI-ARIA
APG Dialog (Modal) focus return.

Styles: style.css in this directory

Long-content variant: keep the title and close icon in the fixed header and constrain scrolling to the single body. Do not put a second independently scrolling list inside the dialog body.

Conversation panel placement: when the sheet body directly contains the Conversation right panel (`data-phone-panel`), the sheet can use the full viewport width and owns the `space-12` inline perimeter. The embedded panel drops its dock inset and divider so the six touch tabs fit in one row without shrinking their targets. Do not use this placement for unrelated modal flows or change their default perimeter. The panel sheet uses the shared `80dvh` height regardless of the active tab: anchored to the bottom with the safe area inside that height under 900px, centered on compact desktop. The existing body is the only scrollport. An action failure in Work or execution details takes room from that body; the outcome follows it at `space-12` with Dismiss and does not move the header or tabs. Other sheets are unchanged.

The footer holds `close.cancel` (the sheet's Cancel), then the main action of the phase in front of
the person, at the inline end. The main action is `confirmation`, and the footer follows from it in one place:
its `reason` (while it is not running) stands at the start of the footer row (above it in the narrow app,
under 900px) and is the action's described reason, the action being unavailable by it; while it runs the reason
goes and the action is `running`, with no line coming and going under the action row (#629). It is
`stop-confirm` unless the act is a plain go-ahead (`variant: "primary"`, App launch's Open), and it is either
`activate` or the native submit of a `form`. `footerActions` holds other main actions (Rename's Use automatic title). Every sheet with a main action has it here, never in the body (#660): Restart, Shell stop, Archive, Export (its action changes with the phase: export, then Go to deletion, the export's result standing above the footer), Rename and Tags (their fields stay in the body), clearing a saved key. Cancel is the focus target
when `close.focus` requests it. The footer stands outside the scrolling body with the same end in every sheet.
With no action left (no Cancel, no visible action) the footer goes, in every layout, and the icon closes the
sheet; a failure keeps Cancel. Only the Picker layout has a `footerNote` (its choice).

The close icon, Escape and an allowed outside press always close the sheet (#635); the icon takes no
running state and no caller guards its close. Cancel never changes its word (#640, replacing #635's
"reads Close"): it is `running` in place while a sent action cannot be stopped, and ready where it
still stops the work (nothing sent yet, an export, an app launch, an Ask). While the sheet is open, its
result shows in it: a refusal as the sheet's `outcome`, one bad Notice directly above the footer. A failure's next action
follows its message inside that Notice, as in every failure Notice (Notice README, #659), always in the Retry
form and uses the same Retry label as a page (Trim keeps プレビューを取り直す: a new preview, nothing released). It is never a footer action. A refusal keeps the Retry control and its focus. When a successful retry removes the focused control, the sheet gives focus to its first available field, then its visible main action, Cancel, or the close icon, in that order. A focus move made meanwhile is preserved.
A change that asks the person to look again (Trim's stale preview, a connection that changed under its sheet) stands in the same slot as the `wait` Notice
with the same action (`kind: "changed"`). Once it closed, a success shows
only in the changed row or list, and a failure goes to the operation's owner outside the sheet: the bottom
band (`AppModel.bandFeedback`, claimed when the action was pressed) or the page's own existing place for
that operation. A late result never reopens a sheet, moves focus or closes a newer sheet.

A result belongs to the sheet it was sent from, not to whichever sheet is open when it arrives: closed and
then opened again for another target (or the same one) is a different sheet. That sheet's owner compares
the identity it sent from (the draft, the editor, the selection, the move attempt, the mount) and treats any
other sheet as closed. Running, the blocked Cancel and the in-sheet error read only the open sheet's own action; while an
action sent from an earlier sheet still runs, a newer sheet's action is `unavailable` until it ends.

`footerActions` and `confirmation` render only in the footer, so the props type admits them only with `close.placement` `footer` or `compact-footer` (and `footerNote`, `pickerLayout`, `previewLayout` only with the Picker layout). A sheet with the default header placement cannot be given them: the compiler refuses the call instead of the sheet dropping the action (#537). A sheet with a main action uses a footer placement and puts the action there, after Cancel.

The `close` control describes the placement, the focus and the footer Cancel.
Use `compact-footer` when confirmation and refusal share the compact title,
body and footer spacing. Pass the main action as `confirmation`, `visible` while it can be confirmed. Use `focus: { transition }` to refocus Cancel on a change of interaction phase
without reopening the modal or depending on its label. Without `close.focus`, the body's first tab stop
(`tabStops`: never a hidden or retired control) takes the focus, and the icon only when the body has none;
focus the body already holds stays. Use `focus: "sheet"` for a sheet that no press opened (the App that Studio's
start opens): where the body has no field, the sheet itself takes the focus instead of the icon, and Tab goes to
its first control. The sheet is not a control and draws no ring of its own.

`WorkSheetRetiringRegion` holds content that retires with its source (a preview's options). On retirement it hands
off only the focus it owned, to Cancel (else the icon), then drops what it showed; it never keeps a retired
preview as a second display source.

In Settings > Core, use the existing alert-dialog confirmation before deleting
one aggregate group of rescue exports or leftover folders (#273). Show file operation results in
the Settings section, not as confirmation that a rescue process stopped.

Use an alert dialog with initial Cancel focus for removing an attachment reference or asking Core to reclaim stored bytes. The confirmation describes the affected scope; the owner decides whether to perform the operation.

Use the Picker-owned layout variant only for the shared Picker. WorkSheet retains modal hosting, dismissal, and focus return.

Settings > Guides uses the existing form and confirmation variants (WAI-ARIA APG dialog / alert dialog patterns) to add or remove one source. Use the Picker sheet only to fill the path field; it does not commit the form. Return focus to the opener, or the section Add action when a removed row no longer exists.

Only the native open dialog has a flex layout. A closed mounted sheet is hidden from layout, hit testing and focus; callers do not need a visibility rule.

The App overlay host mounts WorkSheet dialogs. The modal slot keeps child menus within native focus scope; the standard body and Picker scrollports reserve the full Field outline. Use the shared content-sized preview only after an explicit Picker selection.

The outline uses the same stroke and offset tokens as Field. For the native clipping invariant, start Vite from `web/` with `npx vite .` and open `/designs/console/test/browser/overlay-focus.html` at desktop/phone width. The test reports PASS only after checking the actual focused Field outline against each clipping ancestor. Use `?mode=picker` for the Picker results scrollport and `?theme=light` or `?theme=terminal` to vary the theme (combine parameters with `&`). This is a browser geometry test, not a screenshot driver.

A caller may pass a dialog-scoped `onKeyDown` with the matching `keyShortcuts` advertisement for an action owned by that dialog (for example, path parent navigation). Do not intercept Escape, IME composition, or keys its children already handled; focus and dismissal remain with WorkSheet.

For the Trim alert dialog, the shared confirmation control holds its node and focus while the action is pending. When the accepted preview retires, it hands focus to Cancel before hiding only if the confirmation control still owns focus.

The extraction disclosure is opened and closed by the Extract option, which stays in place (`expanded`); focus moves
to the Docs picker only when the option owns focus. The disclosure has no close of its own (#660). When dispatch or an external change retires the preview, the sheet moves owned focus from anywhere in the extraction disclosure to Cancel before hiding the region. Focus elsewhere stays put. A retained Docs row cannot authorize dispatch; the qualified catalogue must still contain the chosen writable name and path.

In the Thread Trim sheet (#379), keep **Export to a file first** as a secondary action beside the accepted preview. It does not schedule Trim or Delete. Keep the action in a retiring region so loss of the preview hands off only focus it owned. Show Saved only after a chosen browser writable closes; ordinary download confirms only browser handoff, not its destination. See the [approved #379 design](https://github.com/tya5/shellboy-studio/issues/379) and the [Storage alternatives pattern](https://support.apple.com/en-us/108429).
The export disclosure explains the retained-history and import limits before activation. Trim confirmation remains independent, and the review owner blocks it during an active export. Browser handoff uses the shared file-link attachment path and does not assert a completed download.

Use the Trim review owner's published confirmation decision for both display and activation. An owner/epoch change retires the export and invalidates an unused preview. On a same-owner epoch roll, queued Trim requires a fresh review; a Trim already sent stays pending until its existing receipt settles. The sheet renderer takes typed review states; it does not settle or retire operations.

Image viewer placement (#522): when the sheet body directly contains the viewer root (`data-image-viewer`), the sheet is centered at up to `size-image-viewer` wide with a `space-12` viewport margin. Only [ImageViewer](../ImageViewer/README.md) uses this placement; modality, dismissal and focus return stay with WorkSheet.

Sheet parts (#640, #655): the inside of a sheet is `SheetParts`, typed parts in one order, each only
if it has content: choice (single-choice rows), facts (Property rows, each fact in its own row; a
Thread is its name and its short ID, the one `threadFact` row every sheet uses), what happens (one paragraph, at most two sentences, breaking at
phrases; a sentence that cannot be undone says so), options (described rows with a trailing action at
one x), steps (numbered, a command in one boxed row with copy). The outcome and the footer belong to
WorkSheet. A sheet's title says the act; its first fact says on what. A screen passes no free
paragraphs. Every sheet's width follows the viewport the same way (`space-12` on each side), and the
heading, body, outcome and footer stand `space-12` apart.
WorkSheet owns the space between sheet regions and does not reset spacing inside Message Markdown (Decisions, Outputs, and Instruction Preview).

A sole stop-in-progress action uses `confirmation.variant: "ghost"` to share footer focus retirement without taking a filled primary look. A refused outcome can show the caller’s existing owner diagnostic after the refusal sentence, within the same Notice.

The sheet's choices provide the sheet ListRow layout; the row selects that class instead of its card-choice layout.
