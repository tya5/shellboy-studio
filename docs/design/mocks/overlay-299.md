## Step 1 — Overlay inventory

Source cut: `2d1d0652c` (Studio v0.9.1 source). Paths below are under `web/designs/console/` unless noted. Grouping by shared renderer, including surfaces called “popups” that are actually inline.

| Surface / callers | Render and mount | Stacking / presentation |
|---|---|---|
| Header overflow, sidebar Thread row/context menus and selection controls, conversation work/run/shell/reply actions, schedules, and sidebar filters | `ConversationHeader`, `SidebarThreadSelection`, `ListRow`, and direct `useRowMenu` calls in `Conversation`; `FilterMenu` in `App`. All use `Menu` → `Popover`. | Fixed panel and dismiss layer at `--z-popover` (35), portaled to nearest `dialog:modal` or otherwise `document.body`. Trigger-anchored or pointer-anchored menu; filters are checkable menu commands. |
| Rename and phone working-directory inspector | `ThreadHeader` → `HeaderEditor` → `WorkSheet` beside the header, in `.main`. | Native `showModal()` top layer; rename is a modal editor, directory a read-only dialog. |
| Edit tags and Set parent | `App` mounts `ThreadTagEditor` and `ThreadMovePicker` in `.main > .alerts`. Same handoff from sidebar Thread menus; parent preview/refusal/receipt stays in the inline surface. Bulk tag/organization controls are inline, not menus or dialogs. | Normal flow; both single-Thread editors render `display: contents` around a `Section` (or receipt `Notice`). No portal, modal or overlay stacking. |
| Thread delete (single and selection) | `ThreadDeleteDialog` at the `App` action slot, including the `SidebarThreadSelection.dialog` call. | `WorkSheet`, native top-layer alert dialog. |
| Stop Everything and explicit shell stop | `Conversation` stop confirmation and `shellStopTarget` branches. | `WorkSheet`, native top-layer alert dialogs. |
| Schedule removal; connection removal; desktop Exit/Restart; Studio storage group removal | `SchedulePanel`, `SettingsConfig`, `CoreSettings`, `StudioStorage`; mounted at their respective caller. | `WorkSheet`, native top-layer alert dialogs. |
| Phone Thread list and phone conversation panel | `App` sidebar uses `useWorkSheetDialog` on its narrow dialog; `Conversation` mounts a phone `WorkSheet`. | Native modal top layer; wide variants are layout panels, not overlays. Phone detail routes drill into the same sheet (compact `PanelDetail` uses fixed inset and `--z-popover` within its layer); desktop detail swaps in the side panel. |
| Model/effort and searchable model list | Composer `ModelPicker`, settings `ConnectionModelList` → `MonitorPopover` under each trigger. | Local `.model-picker` at `z-index:20`; absolute above the trigger on wide layouts, fixed to viewport side insets and above the bottom controls at app width ≤899px (`ModelPicker/style.css`). Model is outside #299 and keeps this placement. Currently nonmodal, not a top-layer dialog. |
| Phone More | `MoreMenu` in `App` tab bar; link panel inside `.more-tab`. | Local absolute `.more-panel`, `z-index:30`; navigation disclosure, not ARIA command menu. |
| Quick settings | `Settings` aside below header in `App`, `.main > .panel`. | Local absolute, `z-index:20`; nonmodal settings panel, distinct from routed `SettingsView`. |
| Shared hints | `Tooltip` used by `IconButton`, composer send/file controls, ChildrenChip, sidebar controls, artifact reveal, analytics labels, status description and nonrail `PanelTabs`. | Manual HTML popover beside trigger in DOM, promoted to native top layer; noninteractive tooltip, not a work surface. |
| Rail labels and chart detail | Rail `PanelTabs` tips inside tab wrapper; `Chart` data tip inside plot. | Local absolute CSS; rail uses `--z-popover`, chart `z-index:5`. Text hint and chart data readout, not dialogs. |

Boundary: browser-owned file choosers, native selects and `title` hints do not have a Studio mount. Ordinary disclosures (`details`, conversation steps/work rows, guide copy, summaries), inline notices/auth, route views, and app iframe contents are not shared Studio overlay surfaces.

**Cause:** `App.tsx:502`–503 opens ordinary in-flow sections across the right-panel boundary; `Conversation.tsx:1276` mounts the right `LayoutSeparator`. Its stylesheet positions an inset-block handle with `z-index:5` and a 1px line inside it; the containing layout lets that handle overlap the alerts. The line is the positioned separator painting above the sections, not a child of the editors or a failure of `Popover`'s z token. At 1440 in Chrome, both sections span x=284–1416 and hit-testing at the line (x=1099.5, midway down the section) resolves to the separator span. Rename already calls `showModal()`, above the separator. At 390 the desktop separator is absent, but the presentation still differs.

## Step 2 — One rule, one owner (proposal)

**A menu selects a command; the task determines the surface.** Rename Thread and Edit tags edit the current Thread. Close the menu and hand off to the existing modal `WorkSheet` at both widths, keeping feature-owned drafts and explicit Apply. Initial focus goes to a meaningful control; Tab stays inside the modal. Dismissal does not save. Keep failure and pending state in the editor.

**A choose-one task uses Picker**, the same design-system layout specified in #298. It names what is chosen, provides optional places and navigation/scope where useful, offers search or typed input with completion, shows candidates as shared `ListRow` rows, and puts the current choice and Cancel / Choose in the footer. On phones it is a full-screen sheet; both sizes mount through the overlay owner. Use it for the #298 file/folder chooser, and Set parent. The existing Model chooser is unchanged and outside #299. Set parent has Thread search and rows, not filesystem places or a path bar. Choosing a candidate advances to the existing parent preview; it does not move the Thread until explicit confirmation. A model choice still follows its owning flow; its effort control is not a Picker variant. No other Studio-owned choose-one overlay was found at this cut: sidebar filters toggle independent predicates, More navigates, confirmation dialogs approve a known action, and native selects/file choosers and inline setup choices are not Studio overlays. Do not use Picker to edit a form or wrap an immediate command menu.

References: [WAI-ARIA APG Menu Button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/) for the trigger/menu keyboard contract; [APG Modal Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) for accessible name, initial/contained focus, dismissal and return; [Material 3 Menus](https://m3.material.io/components/menus/guidelines) for command choices; [Material 3 Dialogs](https://m3.material.io/components/dialogs/guidelines) for focused tasks requiring input/decision, not for every menu action. These inform the handoff; Studio retains its existing tokens and WorkSheet visuals.

**Shared owner:** one design-system overlay host at App scope controls every Studio floating presentation's layer, scope and dismissal ordering. Native dialog is the modal layer; nonmodal overlays outside it mount in the shared root above pane chrome; a subordinate overlay anchors within its owning modal's host slot so it remains interactive in the modal's native focus scope. The owner, not screens, picks the slot; geometry comes from the anchor or the surface's compact placement rule, not DOM proximity. Inline disclosures remain inline; browser-owned UI is excluded.

- **Child dismissal:** With a menu open in a modal, the active menu consumes Escape, prevents the native dialog cancel for that keystroke, and closes only itself. Once removed, the host returns focus to the surviving menu trigger inside the modal (or a logical target inside that modal if the trigger disappeared).
- **Parent dismissal:** With no active child to consume Escape, let the native modal cancel request reach the WorkSheet's close policy. If accepted, the host retires any attached children before closing the parent, suppresses their focus restoration, then restores focus once to the parent's live return target or logical fallback. Native modal focus containment stays in force until close; the feature still owns draft/discard policy.
- **Menu-to-editor or Picker handoff:** The host retains the invoking menu button or its logical fallback as the new surface's eventual return target. Close the menu without performing its dismissal focus restore; after the new surface opens, it takes initial focus. Only when that flow closes does the host restore focus to that return target, never to the removed menu item.

Step 3 must enforce host membership and exercise nested menu, Escape and focus handoff, plus editor- and Picker-over-separator behavior. No visual redesign, per-screen z-index fixes, new table/state/dependency/product command, or implementation in this branch.

### Presentation preview

Rename already uses WorkSheet. The Edit tags proposal uses WorkSheet; Set parent uses the shared #298 Picker. The old inline picker and preview do not render behind the modal. In the Japanese after sequence, choosing the synthetic Thread **Inspect storage** advances to the existing preview inside the same modal. The shared modal uses content height for the preview at both widths, capped by the viewport, rather than reserving the Picker results height. The preview names **Inspect storage** and offers Ghost Cancel and a separate filled Primary Move action with no contrasting border. Nothing is moved. The Model picker is unchanged.

### Focus clipping inventory

The proposal gives the shared WorkSheet scrollport room for the full outward outline (2 px stroke + 2 px offset) on each side. Add to list and Picker Cancel use the shared Ghost treatment; Outline, Warn and Stop are unchanged. No per-editor focus fixes.

| Clipping owner | Focusable contents / focus check boundary |
| --- | --- |
| WorkSheet body and Picker results/places | Editor fields and actions, picker rows, places and controls. Verify the tag input's visible outline envelope against the client box of every clipping ancestor up to the modal. |
| App/body, Sidebar (`side`, `side-middle`), Conversation (`scroll`), Details (`details`, `panel-pages`, tabs, list and detail) | Navigation, work rows, links, and pane actions; scroll regions and outer pane masks both matter. |
| Settings (`subview`, `subview-nav`, `subview-main`), Inbox (`inbox`, `qlist`, `qdetail`), Apps (`apps-list`, `apps-section-content`), `mon`, `branches-main`, startup progress/troubleshooting | Navigation, forms, lists and actions. Narrow layout moves scrolling to a common ancestor in Settings/Inbox. |
| ChoiceList, ModelPicker, Popover, ThreadMovePicker, DataTable, Composer thumbnail strip, HelpChat | Scrollable choices/menus, table actions, attachment controls and help content. |
| Conversation work group and Markdown table, artifact preview, virtual/log regions | Summary and nested work controls; Markdown links; logs and virtual spacers contain no interactive children. |

Text truncation, measurement nodes, and visually-hidden labels are not scrollports for focusable descendants. This inventory identifies inspection points, not WCAG conformance. References: [WCAG 2.4.11 Focus Not Obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) and [WCAG 2.4.13 Focus Appearance](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html).

The before images show the unmodified product at `8e25e774`; the after images show the proposal with synthetic data. This branch carries only the design note; product component changes and capture automation are not included.

[Japanese before/after and named parent preview captures at 1440 and 390 CSS px](https://github.com/tya5/shellboy-studio/tree/37b33f2c444dec0a6b70dbab0302d4c3af07960e).

## Step 3 — Implementation boundary

WorkSheets use the App overlay root and native modal top layer; shared command menus use the root or the invoking modal's child slot. The responsive Thread drawer keeps its layout node and shares the native dialog and child-slot policy. Rename, Edit tags and Set parent hand off without restoring menu focus first. The parent chooser and confirmation are two stages of the same Picker dialog, and only the final Move action calls the existing command. The shared WorkSheet body and Picker results/places reserve the full outward Field outline; the layout-wide inventory above is not a claim that every surface meets WCAG. Model and noninteractive hints stay unchanged. More and quick Settings keep their existing placement unless a user-visible defect is demonstrated.
