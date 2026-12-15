# #505 conditional rows, reconciled with Studio main `344c69f1`

Scope is the blocked-only **text Button wrapper**, not every visual change caused by disabling a control. Source inventory: `.local/look505/inventory.tsv` (conditional rows). The second column names the production owner, not just the shared renderer.

| Conditional call site | Production owner / applicable controls | Evidence |
| --- | --- | --- |
| `Section.tsx:254` continuation | Conversation inspector: Attachments, Context commands, Artifacts, Reply needed, Awaiting reply; Artifact detail: Versions; Awaiting: local and enrolled-owner paging share `AwaitingSection`; owner switch: remote Thread list | `paging` (reply sections use their same Section renderer and synthetic continuation descriptors; other entries mount their exported views). Busy is shown; unreadable uses the same wrapper with different copy. |
| `Section.tsx:265` heading action | Settings > Instructions: Add instruction | `instruction-heading`. Other text heading-action owners either provide no reason or use links. The Instructions row switch already owns a slot. |
| `Section.tsx:187` value trigger | Thread Settings: editable working directory, max output tokens, auto-compact threshold, target percent, summary max characters and spill. Title/connection/model/effort route to owner actions with no reason prop. | `settings`, representative working-directory value through the actual Section renderer. |
| `Section.tsx:195` Browse | Thread Settings: local editable working directory draft only. | `settings`, working-directory draft. |
| `Section.tsx:198` Reset | Thread Settings: own, defaultable max tokens, auto-compact threshold/target percent, summary max characters, spill. | `settings`, max output tokens draft. |
| `Section.tsx:199` Cancel and `:200` Save | Each inline Thread Settings draft listed above, including the spill choice variant. | `settings`, working-directory and max output tokens drafts. |
| `Section.tsx:280` Undo | Thread Settings on the same inline rows after a save; Settings default model/connection, default effort, language, storage warning threshold and Core scalar rows via `settingFeedbackSpec`; Connection detail per-field Undo via `SettingsConfig`. | `settings`, Section receipt fixtures for the three owner families; not separate captures of every property. |
| `SetupEmbedding.tsx:107` Turn on embeddings | Setup > Embeddings. No model, blocked connection, unsupported provider and pending can supply a reason. | `embedding`, model missing. Hit target does not move in the captured state, but the wrapper grows and the neighboring Skip link changes alignment. |
| `Instructions.tsx:110` Remove; `:135` Save (Add/Edit) | Settings > Instructions alert sheet and editor. | **Not reachable as buttons on this main.** Both supply `footerActions` while omitting `close.placement`; `WorkSheet` defaults to header placement, where it does not render `footerActions`. `instruction-save` and `instruction-remove` capture the actual assertion surface (only Cancel, no Save/Remove). Do not patch the sheet as part of this mock. |

## Excluded after tracing owners

- `BranchLanes` Run and Section Connection Inherit now declare `reasonSlot` on landed #505. No blocked-only wrapper.
- `QuestionCard` free-text Submit in local Inbox and Conversation inspector declares `reasonSlot`; enrolled Inbox passes neither reason nor empty reason. Typed Answer reserves its slot separately.
- `CopyButton` text treatment is Thread Trim only: it is rendered only with nonempty source IDs and does not pass `emptyReason`. Icon Copy is a tooltip path.
- `MonitorPopover` has a conditional reason API but the real parent model trigger is not blocked; the connection chooser uses `blockedTriggerName` and the existing outer notice instead of the Button reason wrapper.
- Icon tooltips, native disabled without a caption, unrelated Field/Chip/AppCard cases and changes within permanently reserved wrappers are outside this transition inventory.
