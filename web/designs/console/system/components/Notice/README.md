# Notice

- **Use for:** State a view-level problem or in-progress condition and give a next action when available; the `banner` variant for an application-wide condition, such as running without authentication, in one row above the header.
- **Do not use for:** Use typed Property editor or ListRow for row-local errors, EmptyState for a successful empty view, and a toast or dialog for something that needs a decision now.
- **Why:** A notice gives screen-wide conditions one clear location without misattributing them to a row. The banner is part of the layout grid, so drawers and panels start below it instead of being covered.
- **Source:** [VS Code Workspace Trust (Restricted Mode banner)](https://code.visualstudio.com/docs/editor/workspace-trust), [WAI-ARIA APG Alert](https://www.w3.org/WAI/ARIA/apg/patterns/alert/), [shadcn/ui Alert](https://ui.shadcn.com/docs/components/alert)

A borderless, tinted line for a message that belongs to the screen, not to one row: connection trouble, a failed action. For a Thread in recovery wait, place the Notice above the composer with the saved reason and recovery actions (#252). Keep the status line informational. `bad` for failures, `wait` for things in progress, plain otherwise. Say what happened and what to do; put the action in it. Use ghost buttons or text links for ordinary follow-ups; keep the established treatment for explicit confirmation and forms. An optional semantic `icon` leads the text at `size-icon-small`.

## Banner

Do not insert a banner into the mounted Console for a managed Core outage. Keep connection status in the existing App footer and startup stage details in Core Settings.

`banner` renders the application banner: a full-bleed row with no corners, `wait-bg` ground (the `wait` tone unless another is given), `space-4` × `space-12` padding, `type-caption` in `font-sans` and `fg`, the icon in `wait`. Place it as the first child of `.app`, above `.shell`, so the layout reserves its height; never overlay it. It holds one sentence in the UI language and at most one text link to the setting or guide that explains it, and no bordered button. It is `role="status"` (a static condition). The bridge supplies the fact; the design draws it.

## Placement

Place a nonblocking update status below the main column header, before page content. Use the `advisory` tone for a quiet accent tint, with a text link and a ghost dismiss action. Other notices retain their existing tone and wrapping.

Styles: style.css in this directory

For a rejected Console layout (#435), show the bounded rejection reason above
all configurable regions. This client-owned banner can offer a single ghost
Button for **Use default design** because clearing the layout is an in-place
recovery action, not navigation. Do not use it to edit or preview a layout.

Inside a CompactApp slot (#439), use an ordinary status notice for a failed App
launch. Do not escalate a valid layout with an unavailable App to a shell-wide
rejection banner.

For a title containing a count, pass CountPhrase as title content; the Notice still owns the strong title and live-region role.

## Blocked actions

Use the shared `BlockedActionNotice` owner inside the approved surface, around its controls. It uses the existing wait tone and waiting icon, shows each distinct existing reason once, and takes no space when no action is blocked. The controls share its accessible description. For paging, keep the existing Reading announcement visually hidden and retain the pending control's busy state. Do not add a second Notice, reserve space, or opt unrelated Composer, dialog, menu, or toolbar owners into this design (#510).
