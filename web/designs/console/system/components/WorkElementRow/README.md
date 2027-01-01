# WorkElementRow

- **Use for:** Render an issued Work member for a tool, reasoning, notification or problem; use the caller's authorized detail body when present.
- **Do not use for:** Use StepRow for ordinary conversation tool rows and ListDivider for category headings; never infer a body or execution status.
- **Why:** Shared member chrome keeps kind metadata out of visible text and reuses only the issuer's actual status.
- **Source:** [Studio issued Work member contract](https://github.com/tya5/shellboy-studio/commit/20a911ad66068d0bc15ecc3965eb689447b0f6f9)

Shared Work member chrome for tools, reasoning, notifications and problems.

## Shared execution line

History and Inspector Work bind the same `ExecutionLine`. It owns the leading kind icon, one-line title, localized status mark, right-aligned elapsed or completed duration, and a second line for the monospace command and the background placement glyph (foreground is accessible without a glyph). Timing and placement are optional accepted facts; omit them when unknown. Only shorten a command for display when its publisher has an owner-qualified absolute home path. Details keep the raw command. Do not use a working directory, browser setting, or unrelated picker result as home evidence.

Inspector shell labels come from the description and command excerpt issued on
its Work item; neither appearance nor refresh waits for `shell.list`. Absent
label facts show the localized shell summary. Placement and timing are independent.

In Inspector Work, the accepted shell description is the title and a distinct
command is the secondary caption. If there is no description, the command is
the title and is not repeated. Keep the last accepted shell facts through a
refresh. When neither fact has been accepted, use the existing shell summary;
never use an execution ID as visible content. See [Studio #84](https://github.com/tya5/shellboy-studio/issues/84).

- **History disclosure:** `HistoryWork` uses the line as the disclosure summary with the localized status word. Use it when an already-admitted History execution owns a detail body; keep disclosure state, output and focus return with the History binding.
- **Inspector row:** Publish the typed `execution` List mark via Section. ListRow gives the whole line the available trigger width; the line owns the status mark and title tracks. The status mark leads with an accessible label and no visible word; the title uses body text. Time aligns at the end of line two beside the command and placement badge. The row itself opens details; if it has overflow, the trailing lane contains only that menu. The binding owns open and stop actions, not display formatting.

Pass a formally issued WorkElementDisplay through formatWorkElementDisplay. The issuer provides wording keys alongside verbatim saved content. The formatter uses the current language for keys and never translates saved text. Formatting retains the source and context references, exact state reason, wire/client provenance and exit code. Only issued description and time context values are selected for visible/accessible presentation; kind and identity metadata never become visible prefixes. Missing content must be stated honestly by the issuer, not replaced with a type label. Type labels appear in aria and native title only; touch tooltip behavior is not qualified.

The native details element is controlled and owned only by this component. none/unavailable policies are noninteractive; actual detail policies require caller-owned open state and an already-authorized bounded body adapter. Keep output watch, execution association, stable keys and lifecycle in the caller. Empty arrays/fragments are not proof of body availability.

Reuse Studio code/caption typography, space-4/8/12, size-icon, raised hover, global focus and app-container touch sizing. `size-tool-row-min` owns the 40px minimum, shared with `.step summary` in `shared/work.css`. The `SummaryStrip` header uses its own 38px `size-tool-group-summary-min`. Work list children receive a common space-12 inset. Parent headers/counts/chevrons are caller owned. The canonical member wrapper is the only separator owner; this row has no border. No category-specific spacing or palette is introduced.

The component alone is not a qualified runtime consumer or proof of perceived centering, mobile layout or USER acceptance.

Execution status uses only the issuer's optional typed executionStatus, passed directly to the existing StatusMark primitive. Running uses the shared arc; completed, failed, and stopped keep their distinct shell marks and palette at every viewport. The raw machine state and exit code remain unchanged; wire/client reasons without an issued executionStatus stay plain text. No status is inferred from labels, unknown states or a parent group's members. The parent summary is independently owned and unchanged.

A shell-end notice carries the same issued status as its command (#722). An
exited notice without an exit code stays plain text. With a typed status the
notice uses ExecutionLine's wide status lane, leaving timing and placement
empty. At narrow History widths it keeps its mark at the inline end of the
same line as the notice label. The row and leading icon do not move.

Styles are colocated in `system/components/WorkElementRow/style.css`.

Styles: style.css in this directory

The toggle callback can receive its disclosure summary as the focus return target.

The leading icon and content label follow [Icon alignment](../Icon/README.md).

The accepted Conversation group publishes heading facts; Console formats them. A Conversation Work heading counts only admitted detail rows and shows `N+` when the group may continue above the accepted cut, without a separate History read. A saved notification without a supported descriptor does not contribute a row or a count. Live Run and Turn status does not create a Work row; `ConversationStatusView` owns the separate Working cue, outside the scroll content.

The status word and elapsed use reserved lanes in History, and the Inspector line-two elapsed uses a fixed trailing lane. An absent value does not change the command or title box.

At narrow History widths (#665), the title gets the full content line before the optional command and execution facts. The Inspector leading-status form is unchanged.

The Work display formatter localizes the existing settings notification (#710)
when the issued fact says the change ended agent background work. Do not infer it from
the changed fields or add a second row.

Conversation tool disclosures use one tooltip on the existing summary: only cut lines contribute, description first and command second. Owner-confirmed cutoffs show `…` even if the excerpt fits. Hovering an open tool row colors only its summary. For a closed row, the highlight reaches the foot: the conversation wrapper paints its own spacing below the last execution without changing measured height or highlighting sibling executions. The status aligns with the title in wide rows; in narrow rows the title still wraps in full, and status aligns with the command and time on the line below. On open the second line is absent; on touch the disclosure is the path to the full command. StepView owns the shared command read for both rest and open; an owner epoch change retires the old command read, invalidates a held tooltip even when its row text is unchanged, and reads again for the open row. An explicitly opened delegated call keeps its choice while the reader still holds it. The Inspector list is unchanged.

The saved reply recovery-wait notice (#711) uses one noninteractive notification
row, the same as Recovery resumed. Its optional title is supplied by Conversation
from the existing sender-title read. For unavailable titles use the generic label,
never an ID. Do not use the row to indicate current recovery state or offer Retry.

The start of an agent session (#768) uses the same notification row. Its words
tell a first session, a session started over, and an older record that does not
say which.
