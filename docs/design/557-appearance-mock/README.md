# #557 Appearance: theme files and layout files as Sections (mock, no product code)

Mock only. The "after" captures render the proposal through the real `Section` / `ListRow` components on the real Console
Appearance screen in the fixture runner (runner-only override of `Appearance.tsx`; the product tree is unchanged). Images:
branch `evidence/shellboy-studio-557` (before/after × Console (dark) and Light × 1280 and 390, ja). Fixture: `paper` selectable,
`neon` rejected (`contrast:fg/bg`), layouts `usage-pinned` (selected) plus the built-in default. Needs the user's OK; it changes
a binding README (below).

## Proposal

| Part | Variant used (existing) | README |
| --- | --- | --- |
| Theme files and Layout: one `Section` each, peers, no nesting | `Section` with exactly one homogeneous family, `family: "list"` | Section README:3 (one named subject, one family; never a Section inside another), :9 (List = repeated named entities) |
| File name | List row `title` | Section README:5 (leading mark, title, typed secondary facts, one optional action) |
| Leading mark | `mark: { kind: "icon" }`: `artifact.text` (file), `status.failed` (rejected), `settings.appearance` (built-in default) | Section README:5; precedent `ArtifactPanel.tsx:317-327` (versions list: `artifact.unknown`, `selected`, `target: open`) |
| Select action | row `target: { kind: "open" }` (row is the button), `selected: true` on the confirmed choice | ListRow README:12 (explicit `target`); same as the Artifact versions list |
| Reason for a rejected file | row `feedback: { kind: "error", message }`, `target: { kind: "none" }`; the reason is the existing i18n text | ListRow README:14-16 (per-target error / feedback on its own line after the row) |
| Reload themes | heading action, `kind: "icon"`, `action.refresh`, label = existing `settings.themeReload` | Section README:21 (compact icon heading action, accessible name) |
| Use default design | heading action `kind: "action"` (unchanged) plus the built-in default as an ordinary first row | NamedFileChoices README:6-7 (built-in default is an ordinary choice; keep the typed reset available) |
| Empty / loading / failed catalogue | Section `state` `empty` / `loading` / `failed` | Section README:17 |

Strings: no new text. Every label, reason and title is an existing i18n key (`settings.themeFiles`, `settings.themeReload`,
`layout.setting`, `layout.reset`, `layout.defaultChoice`, the reason keys). The "Current theme/layout: name" status line and the
`layout.files` group label go away.

## Rules checked

1. Nothing appears then disappears: rows come from the owner catalogue and are replaced in place by the next catalogue; the
   Section state must be `loading` only when there are no rows (the mock maps it simply; the product code must keep rows while a
   refresh is in flight, Section README:17 and #202). The empty Layout card disappears.
2. Typed slots: name = title, state = `selected` + mark, reason = `feedback` line, action = row target. No joined strings.
3. Existing variants only: no new look. The Section card frame replaces the unframed lists.
4. READMEs read: Section, NamedFileChoices, ListRow.

## What needs the user's OK or a decision

- **Binding README change.** NamedFileChoices README:3-9 prescribes ghost buttons, a status row per unreadable file and a
  pressed state, and tells dynamic catalogues to use that component. This proposal replaces it with the Section list, so that
  README (and its use for the Theme and Layout files) changes. If NamedFileChoices is to stay as the owner, the alternative is to
  wrap *it* in the Section card frame (one `embedded view`), which Section README:12 does not list as a view.
- **Chevron.** An `open` row shows the disclosure chevron, which suggests navigating to a destination, not selecting. The
  Artifact versions list does the same, but it does select. An alternative is `target: none` plus an icon `control` with a
  checked mark; it needs an accessible-name string that does not exist today.
- **Reason slot.** `ListRowSpec.line2.left` has no typed "reason" fact (Code, Path, Party, Scope, Excerpt, connection, revision,
  delivery), so the reason is a `feedback` line flush left under the row, not a slot beside the name. A typed reason slot is a
  Section change.
- **Icons.** `artifact.text` for a file and `status.failed` for rejected are reused; `settings.appearance` marks the built-in
  default. A dedicated file icon would be a new IconRole.
- **Redundancy.** The Layout heading action ("Use default design") and the built-in default row do the same thing, because
  NamedFileChoices README:6-7 keeps both. Dropping the heading action needs that README line changed.
- **Applied but absent.** When the confirmed file has no actionable row (deleted, rejected), NamedFileChoices README:4-6 asks for
  an applied-status row. In the Section this is a `selected` row with `target: none` for that name; not captured.

## Draft: user guide, "Use a layout file" (English)

Place after "Use a theme file" in `docs/guides/user-guide.md`.

> ### Use a layout file
>
> A Thread can write a version 1 JSON layout to `studio/layouts/<name>.json` inside the Core data directory. A layout arranges
> Studio's parts (the route content and header, the Thread lists, the Decisions, Activity, Outputs and Thread panels, the
> connection status) in fixed regions and can place a registered App. It does not set colors or sizes. See the
> [layout authoring guide](agent-guide.md#write-a-studio-layout) for the path, parts and limits (`shellboy-studio guide agent`
> prints the bundled copy). In global **Settings > Appearance**, find **Layout** and choose the file's name. Writing a file never
> applies it, and the list is read when you open **Appearance**, so reopen it to find new or changed files. If an entry shows a
> reason instead of being selectable, ask the Thread to correct it. If the chosen file later fails validation or is removed,
> Studio shows the built-in design. Choose **Built-in default** or **Use default design** to go back; neither changes your theme.

Also in the same file: "Use a theme file" lists three built-in themes; the screen offers four. Change the last sentence to "...or
choose a built-in theme such as **Console**, **Light**, **Terminal** or **Auto**."
