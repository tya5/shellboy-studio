# OwnerLevel

- **Use for:** The level above one owner's sidebar bands (Pinned, All, Archive) while another Studio is enrolled: this Studio and the enrolled Studio each get one.
- **Do not use for:** Use ThreadGroup for a band inside an owner, ThreadItem for a Thread, and ListDivider for a static group label. Do not draw it when this Studio is the only owner.
- **Why:** A container must not look like its contents (#600). The owner is a tree parent: a leading chevron and the inset of everything under it show that the bands belong to it, without a surface, a line or a colour. With one owner there is nothing to tell apart, so there is no level.
- **Source:** [VS Code Remote Explorer (host above its folders)](https://code.visualstudio.com/docs/remote/ssh), [Apple HIG Sidebars (at most two levels)](https://developer.apple.com/design/human-interface-guidelines/sidebars), [WAI-ARIA APG Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/), the user's choice of form B on #600

## Row

A ghost disclosure button the width of the sidebar: the chevron (`group.expand` / `group.collapse`, `size-icon-small`, `muted`) in the `size-row-action` column first, then the owner name in `type-label` at weight 600 in `fg`, one line, truncated. Height `size-control` (`size-touch` at phone width). No surface, no line, no count. It is not sticky; the bands under it keep theirs.

- **State slot (#608):** the enrolled Studio's row ends with a fixed slot one `size-icon-small` wide (StatusMark's `OwnerStateMark`), reserved whether or not it holds a mark, so the name never moves. Unreachable shows the status bar's lost-connection mark, sign-in needed the needs-action mark; the word (`owners.unavailable` / `owners.signIn`) is the mark's name and tooltip and is not written, at any width. The state is `OwnerSwitch.state` only, the Studio's last answer: one value written where every enrolled request passes (`ready` clears it, `sign_in_needed` sets sign-in; no valid answer, `unavailable`, `not_sent` or `unconfirmed` sets unreachable; a History read without a valid answer, `read_only`, `grant_changed`, an aborted request or one for an earlier endpoint changes nothing). The list's own failure is its own note, not this mark. A Studio nobody has asked shows nothing, and nothing polls for it. When it answers again after an outage, the closed link is re-entered and every page comes back; a page that failed while the link stayed open is read again only by its ordinary ways (a change, Refresh, opening it). This Studio's row has no slot: its state is the status bar's.

- The button's accessible name is the visible owner name, then the mark's name when it shows one; `aria-expanded` carries the state and the action word (`show` / `hide`) is its description.
- Everything under the row is inset by `space-12`. Two owner levels are `space-8` apart.
- Each owner level controls its own disclosure (#442); do not aggregate counts across owners.

## When it shows

`OwnerSection` is its only user. It draws the level only when a remote owner is enrolled, a fact the bridge's `hello` frame carries (`enrolled_owner`, a launch setting of the bridge; it changes only when the bridge restarts). Loading, reconnecting or an offline enrolled Studio never adds or removes it; an offline enrolled Studio keeps its row, with the unreachable mark in its slot once a request has found it so, and its existing note shows inside when opened. No Thread row can be read before the `hello`, so until then this Studio's place holds, without bands or a level, the list's own note where the connection says why no hello comes (sign-in needed, owner unavailable), else the list's Loading status; the bands and, if enrolled, the level arrive together. A reconnect with the same value changes nothing. With no level, this Studio's list is always open, whatever an earlier fold was.

Styles: style.css in this directory
