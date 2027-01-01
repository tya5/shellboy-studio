# StatusMark

- **Use for:** Show a Thread's attention category from `activityStatus` (the data-layer activity mapping), plus the existing pending-reply projection. An open App with errors shows the Error mark too: on its desktop tab, and with their count in its phone header (Studio #734). For shell execution use the shell variant and `statusOfShell`.
- **Do not use for:** Use unread title emphasis for new results and ContextRing for context use. Do not infer Stop or Retry from the mark (an open question shows Awaiting over a running or recovering Run): they come from `threadControls` (Studio 558): the Thread's execution image, then `thread.get`, then its summary only. The selected Thread's sidebar menu reads the same projection as its status row and Work tab. Do not infer shell outcomes from Thread marks.
- **Why:** Five shapes make active work and attention distinct at a glance without treating every way a Run ends as a new visual category.
- **Source:** [Approved Studio #83 decision](https://github.com/tya5/shellboy-studio/issues/83), [Conductor](https://www.conductor.build/), [Material circular indeterminate](https://mui.com/material-ui/react-progress/#circular-indeterminate), and [shadcn Spinner](https://ui.shadcn.com/docs/components/spinner).

| Thread mark | Meaning and shape |
| --- | --- |
| Running | Work in progress; accent arc rotates in a same-size HTML wrapper; it is static but still gapped under reduced motion. |
| Awaiting | A person needs to answer; `wait` ring and question mark. |
| Error | Recovery or failed, or an open App with errors; `bad` ring and exclamation. Retry remains a separate owner-qualified action. |
| Waiting | The Run is inside its own `shellboy wait`; muted ring and center point. |
| No activity | Completed, stopped, or idle; empty muted ring with no visible status text. The name is for accessibility and tooltips. |

Use a 15 px box. Static ring shapes use a 1.5 px non-scaling stroke. The running arc uses 2.4 in its 24-unit viewBox so the gap survives and the stroke resolves to 1.5 px in the 15 px box. In the sidebar H1 layout (user approved 2026-12-15), place the row StatusMark in its fixed slot between pending and age. The leading ChildrenChip conveys descendant urgency via its branch glyph and tooltip, not a second inline StatusMark. Its initial-loading spinner does not change the row status. Running shells share the same arc; shell completed and failed remain distinct; the conversation footer uses the same textless idle mark.

The running arc transform targets the existing same-size `.mark` HTML span rather than the SVG root (Studio #144; compositor-friendly transform pattern from the web.dev Animations guide). It adds no wrapper or layout box; `will-change` is present only while running and only under no-preference motion.

Styles: style.css in this directory

Use `idleWord` alongside the usual status words in summaries where idle has its own labelled row.

A visible status word follows [Icon alignment](../Icon/README.md); mark-only displays have no label to align.

Beside a larger title the mark is centred on the title's capital height and the word shares the title baseline when the container is a `data-cap-lane` (ConversationHeader); see [Icon alignment](../Icon/README.md).

`OwnerStateMark` is an owner's state in the fixed slot of its own heading (#608: the enrolled Inbox band and the enrolled Studio's sidebar row). The slot is one icon wide whether or not it holds a mark. Unreachable is the feedback `recovery` mark, the status bar's lost connection; sign-in needed is the `awaiting` needs-action mark. Both are mark-only: the word (`owners.unavailable` / `owners.signIn`) is the name and tooltip. `markId` lets a blocked action name the mark as its blocker.
