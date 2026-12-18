# ConversationRow

- **Use for:** The two permanent Conversation footer rows between History and the composer: the status row (`ConversationStatusView`) and the held row (`ConversationHeldView`), in that order.
- **Do not use for:** History rows, Work list rows (Section and ListRow), notices, or a third footer row.
- **Why:** One fixed-height row with typed slots keeps the composer top and the History viewport bottom in place for every status and for 0 or N held messages; nothing appears or disappears above the composer (#539).
- **Source:** [Studio #539](https://github.com/tya5/shellboy-studio/issues/539) (integrated spec, user OK 12/18); pending messages are a current projection, not History (Shellboy `pending-messages.md`); whole-row navigation follows [Apple HIG lists](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables) and [Material 3 lists](https://m3.material.io/components/lists/guidelines).

Both instances are always mounted while a Thread is admitted, have the same
height, gutter, ground and type, and change only in place.

Slots, left to right, each fact in its own slot:

| Slot | Content |
| --- | --- |
| Character | `ConversationCharacter`, one mounted instance per row; artwork, tile and motion change by props. The state word is its accessible name (`role="img"`) and opens the shared Tooltip on hover and keyboard focus. It is never visible text. Touch has no Tooltip path. |
| Text | One line, ellipsized; the full text opens in the shared Tooltip. |
| Trailing | Facts (tabular), then actions, then the open control (›). |

| State | Artwork | Tile |
| --- | --- | --- |
| Running | thinking, dots hop | `accent` |
| Waiting (inside `shellboy wait`) | thinking, still | `muted` |
| Awaiting | ask | `wait` |
| Recovery or failed | error | `bad` |
| Idle and other states | neutral, still | `muted` |
| Held ≥ 1 | thinking, still | `muted` |
| Held 0 | neutral, still | `muted` |

**Status row.** Text is the first running Work description, or in a recovery
wait the short recovery reason. Facts are the running count and the Run's
elapsed time. In a recovery wait the trailing slot holds Retry, Stop and Change
model (a blocked Retry keeps its reason in the shared Tooltip) and › opens the
right panel's Work tab, whose first card holds the full recovery content:
diagnosis, the re-billing note and what continues the Thread. The status row is
the only owner of the Working cue; History renders none. One polite live
announcement carries the state word. An informational Stop settlement note is
not a Stop action.

**Held row.** The whole row is one button to the right panel's Work tab, where
each held message has its full text, state and Cancel. Text is the newest held
message; the count sits directly before ›, exact when the Work read is
complete and a lower bound otherwise. With a complete read and nothing held the
row shows the neutral character, muted 「保留なし」 ("None pending") and 0. A held
message has no History position until Core delivers it; it never appears in
the conversation before its saved row does.

Do not mount another instance in an accepted row, add rows beside these two, or
infer Thread activity from the window's content. The screen binding supplies the
selected Thread status (the same as the header), the Work facts, the recovery
projection, the display clock and the Work-tab opener. Memory (Studio #144): the
only motion is the character's CSS keyframes; no timers, frames or per-frame
state.

Styles: style.css in this directory; the column gutter is in `layout.css`.
