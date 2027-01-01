# Notice

- **Use for:** State a view-level problem or in-progress condition and give a next action when available; the `banner` variant for an application-wide condition, such as running without authentication, in one row above the header.
- **Do not use for:** Use typed Property editor or ListRow for row-local errors, EmptyState for a successful empty view, and a toast or dialog for something that needs a decision now.
- **Why:** A notice gives screen-wide conditions one clear location without misattributing them to a row. The banner is part of the layout grid, so drawers and panels start below it instead of being covered.
- **Source:** [VS Code Workspace Trust (Restricted Mode banner)](https://code.visualstudio.com/docs/editor/workspace-trust), [WAI-ARIA APG Alert](https://www.w3.org/WAI/ARIA/apg/patterns/alert/), [shadcn/ui Alert](https://ui.shadcn.com/docs/components/alert)

A borderless, tinted line for a message in the region that owns it: connection trouble in its band, a failed retained send in its Message. Recovery state, saved reason and actions belong to the conversation status row, not a Notice above the composer. A list action failure belongs to the existing Thread list footer. A failure from the open Work panel sheet belongs to its outcome. `bad` for failures, `wait` for things in progress, `advisory` for a quiet accent tint, plain otherwise. Say what happened and what to do; put the action in it. Use ghost buttons or text links for ordinary follow-ups; keep the established treatment for explicit confirmation and forms. An optional semantic `icon` leads the text at `size-icon-small`.

## Banner

Do not insert a banner into the mounted Console for a managed Core outage. Keep connection status in the existing App footer and startup stage details in Core Settings.

`banner` renders the application banner: a full-bleed row with no corners, `wait-bg` ground (the `wait` tone unless another is given), `space-4` × `space-12` padding, `type-caption` in `font-sans` and `fg`, the icon in `wait`. Place it as the first child of `.app`, above `.shell`, so the layout reserves its height; never overlay it. It holds one sentence in the UI language and at most one text link to the setting or guide that explains it, and no bordered button. The link or action keeps the width of its label; a long sentence wraps beside it. It is `role="status"` (a static condition). The bridge supplies the fact; the design draws it.

## Placement

Never mount a notice strip between the main column header and the view (#552). The Studio release notice, the setup warning, the desktop diagnostic and App action errors without a nearer owner are not Notices: they share the bottom band's AppConnection slot (see [AppConnection](../../../screens/AppConnection.README.md)). The token prompt or the sign-in view is the view content while Studio answers that this browser has no session or is signed out (#762), and a refused Thread open fills the conversation body. A Thread list action failure is one bad Notice at the foot of the list, with Dismiss (Studio 653/685). A failed Work action in an open panel sheet uses that sheet's outcome; the bottom band takes a late or undismissed failure after close. Other notices retain their existing tone and wrapping inside their own region.

A trailing Dismiss icon sits at the inline end of the message's first line, its box centered on that line.

Styles: style.css in this directory

For a rejected Console layout (#435), show the bounded rejection reason above
all configurable regions; a refused entry is named by its path and field (#732). This client-owned banner can offer a single ghost
Button for **Use default design** because clearing the layout is an in-place
recovery action, not navigation. Do not use it to edit or preview a layout.

Inside a CompactApp slot (#439), use an ordinary status notice for a failed App
launch. Do not escalate a valid layout with an unavailable App to a shell-wide
rejection banner.

For a title containing a count, pass CountPhrase as title content; the Notice still owns the strong title and live-region role.

Home choice recovery occupies the shell banner slot after the layout banner. It offers Retry and, when the broken revision is known, Restore default in one end-aligned ActionRow. Neither action navigates.

## Blocked actions

The approved owner supplies one standing blocker and its Notice ID. Render `BlockedActionNotice` after its controls and pass the ID only to participating blocked Buttons. It uses the existing wait tone and waiting icon and takes no space when enabled. A running action is never its reason: the action's controls are `running` and no line comes and goes (#629). Do not collect reasons from descendants, merge distinct reasons, or enroll unrelated owners (#510).

An inline-formatted reason is passed as already rendered content. The Notice does not parse Markdown. Setup Embeddings renders the same code slot in the connection diagnostic and the Turn on blocker (#511).

A resolved branch Check can use the existing success Notice in the Branches page even when its source point is not selected. Keep the child link (for a rewind, the branch holding the removed messages) and Discard together in that Notice; do not put an unresolved receipt there as a success.
Opening or discarding that result dismisses only the Notice. Any unsent follow-up remains in its own Send row, where it can be explicitly discarded.

A failed read or operation uses the same bad Notice in the owning column. Retry follows its message; when wrapped, the first icon or text aligns with the message with the ordinary visual gap and equal top and bottom padding. The same alignment applies to the warning tone. Keep the full touch target. An operation refusal does not acquire a read Retry.

For a tree continuation, use `treeAction` to announce the message without placing the actionable treeitem inside an alert. Keep the intervening wrappers presentational.

`shared/notice-actions.css` composes the Notice with Button’s Retry and standalone text treatments; boxed decision buttons retain their own style and layout.

A continuation lane keeps its outer element and action mounted in both healthy and failed states; only a settled refusal adds the Notice presentation.

Use `NoticeActions` to keep related compact Retry and Text actions together when they wrap below the message. Grouped controls use the same centering and inset as direct controls; a leading Retry aligns by its icon box, not the glyph artwork. Do not add a second notice or a separate reason below a disabled Retry.

An expired Agent command draft offers Reopen in the Notice action slot, not as a separate page action (#636).

Use `NoticeBetweenBlocks` only between adjacent page blocks whose parent does not already provide block spacing. It preserves one page gap on either side without changing the Notice itself (#636).

A Conversation tab whose admission failed gives this body Notice one Retry
for the same Thread (#696). A confirmed deleted Thread offers no Retry.
