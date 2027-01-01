# ConversationRow

- **Use for:** The two permanent Conversation footer rows between History and the composer: the status row (`ConversationStatusView`) and the held row (`ConversationHeldView`), in that order.
- **Do not use for:** History rows, Work list rows (Section and ListRow), notices, or a third footer row.
- **Why:** One fixed-height row with typed slots keeps the composer top and the History viewport bottom in place for every status and for 0 or N held messages; nothing appears or disappears above the composer (#539).
- **Source:** [Studio #539](https://github.com/tya5/shellboy-studio/issues/539) (integrated spec, user OK 12/18); [Studio #547](https://github.com/tya5/shellboy-studio/issues/547) (rows that mounted above the composer fold into these two rows, user OK 12/18); pending messages are a current projection, not History (Shellboy `pending-messages.md`); whole-row navigation follows [Apple HIG lists](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables) and [Material 3 lists](https://m3.material.io/components/lists/guidelines).

Both instances are always mounted while a Thread is admitted, have the same
height, gutter, ground and type, and change only in place. Under coarse pointers the row and its targets are size-touch (#548): the row is size-touch, the visible buttons stay size-control with a size-touch hit area, and fine pointers are unchanged.

**One leading lane (#547) and one trailing open lane (#569).** The whole-row
button and the action variant render the same lanes: a fixed-width leading lane
(`.conversation-line-lead`, the character size), then the text lane, and the
open control (›) in a fixed-width trailing lane (`.conversation-line-open`,
`--size-control` wide, glyph centred; the action variant's IconButton fills it,
the whole-row button's bare icon is centred in it), so the status row's and the
held row's › share one x. The gutter rule selects the shared
`.conversation-line` class only, never an element or variant. In every state
the status row's and the held row's characters share one x, and their text
starts at one x. `footer-parent-lifecycle.test.tsx` and
`conversation-surface.test.tsx` assert this structurally.

**One footer rhythm (#572).** The two rows form one band aligned to the
composer box: the band's inline edges equal the composer's (the column gutter
as `margin-inline`, space-24, space-12 on phone), its outer corners take
`--radius` (status row top, held row bottom), and the gap between the band and
the composer equals the gap between the composer and the bottom bar (the dock's
bottom token, space-16, space-12 on phone; the dock's top padding uses the same
token). The gap comes out of the History viewport, so rows never move and the
composer top keeps its y in every state. No per-screen offsets: the rule lives
in `layout.css` only. `footer-parent-lifecycle.test.tsx` asserts it.

Slots, left to right, each fact in its own slot:

| Slot | Content |
| --- | --- |
| Character | `ConversationCharacter`, one mounted instance per row, in the leading lane; artwork, tile and motion change by props. The state word is its accessible name (`role="img"`) and opens the shared Tooltip on hover and keyboard focus. Touch has no Tooltip path. |
| Text | One line, ellipsized; the full text opens in the shared Tooltip. When the row has no text of its own, the slot shows the state word in the row's muted text style (the same token and type as 「保留なし」), at desktop width only; phone width keeps the character alone. The word's single source is the `word` prop, and the visible copy is hidden from assistive technology because the character already carries it. |
| Trailing | Facts (tabular), then actions, then the open control (›). |

| State | Artwork | Tile |
| --- | --- | --- |
| Running | thinking, dots hop | `accent` |
| Waiting (inside `shellboy wait`) | thinking, still | `muted` |
| Awaiting | ask | `wait` |
| Recovery or failed; stop not confirmed; unconfirmed own send (held row) | error | `bad` |
| Idle and other states | neutral, still | `muted` |
| Held ≥ 1 | thinking, still | `muted` |
| Held 0 | neutral, still | `muted` |

**Status row.** Text is the first running Work row's label (a shell, or a call an
external agent runs now, #765: the newest start), or in a recovery
wait the short recovery reason. Facts are the running count, with a `+` only when
the owner says there are more, and that row's elapsed time. In a recovery wait the trailing slot holds Retry, Stop and Change
model (a blocked Retry keeps its reason in the shared Tooltip; Stop opens its
confirmation) as typed `rowActions`. At phone width Retry and Stop stay buttons
and Change model goes into the row's one overflow, the same phone form as the
held row below: Stop is the emergency Stop and never goes into an overflow
([Studio #631](https://github.com/tya5/shellboy-studio/issues/631), form A). › opens the
right panel's Work tab, whose first card holds the full recovery content:
diagnosis, the re-billing note and what continues the Thread. When Core reports
a stop it could not confirm (and no recovery wait is shown), the text slot holds
the short stop-settlement text with the error character, and › opens the Work
tab, whose first card (a Section `diagnostic` view, a peer of the recovery card)
holds the full text. It is information, not a Stop action. The status row is
the only owner of the Working cue; History renders none. One polite live
announcement carries the state word.

**Held row, unconfirmed send (#547).** While the person's own send is
unconfirmed, the same held row instance switches to the action variant: the
error character (state word 「送信受付未確認」), the message text, the actions
Check receipt / Retry / Discard, then ›. The whole-row button rule yields here
only; the leading lane stays identical. No notice is mounted for it.
At phone width (below 900 px) with three actions, the first (and any Stop) stays a visible button and
the rest go into the row's one overflow (`RowMenuTrigger`/`RowMenu`, the mixed-risk form
of [row actions](../../patterns/row-actions.md)): Retry, then Discard last after a
separator in `bad`. The text keeps the rest of the row, ellipsized, and › is never
clipped. With two actions or fewer every action stays a button. A menu item runs exactly
its button's action; the menu shows the row's current actions; when the overflow leaves
while open (the send ended or its actions changed), focus goes to the composer through
the shared `returnFocusAfterCommit`. Only the visible ⋮ opens the menu, so desktop, which
shows every button, has no menu. A blocked action keeps its place, blocked, and its reason is the shared
Tooltip's description; a row never shows a caption, at any width. Both rows take their actions as typed `rowActions`, never as children
([Studio #618](https://github.com/tya5/shellboy-studio/issues/618), leader decision 8040768774).

**Rescue variant (#553).** The Rescue conversation has one footer row: the held
row only, always mounted directly above the composer; it has no status row, no
Work panel, no › and no count. Idle shows the neutral character and the muted
state word 「送信待ちなし」 ("No pending send"). An unconfirmed own send switches
the same instance to the action variant (error character, the message text,
Send again, Discard, and Check outcome when there is a receipt), with the same phone form. The leading
lane keeps the character at one x in both states, and the phone side gutter is
the Conversation's (12 px, `HelpChat/style.css`).

**Held row.** Otherwise the whole row is one button to the right panel's Work tab, where
each held message has its full text, state and Cancel. Normally the line shows the
newest Work message and its state. A send pressed while the Thread was running
or preparing uses the line for its own text, with no state word borrowed from
Work; the count and opener still come from Work. A send pressed while idle stays
in the conversation even if Core holds it. A textless matched History row is not
a handoff: it shows the own text in the tail place or stays out of History if the
footer owns the text. Canonical content takes over in the accepted update.

The count sits directly before the chevron, exact when the Work read is complete
and a lower bound otherwise. It is the held count of the Thread's one Work
projection (`threadWork`), the same as the Work tab's Pending rows and badge; a
retained complete read stays exact after a disconnect (#558). With a complete
read, no own send and nothing held, the row shows the neutral character, muted
"None pending" and 0.

Do not mount another instance in an accepted row, add rows beside these two, or
infer Thread activity from the window's content. The screen binding supplies the
selected Thread status (the same as the header), the Work facts, the recovery
projection, the display clock and the Work-tab opener. Memory (Studio #144): the
only motion is the character's CSS keyframes; no timers, frames or per-frame
state.

Styles: style.css in this directory; the column gutter, band edges and footer gaps are in `layout.css`.

The Conversation Pending region may show retained outcomes above its ordinary held summary. Each uses the held row lanes with the Notice below, starting at the text lane. Sending and accepted attempts use the summary itself; no extra message or cancel control appears here.

For a known saved agent startup failure (#710), the existing recovery text
and its Work detail use the same localized step and cause. Unknown values
keep the owner’s message. This does not alter the recovery actions.
