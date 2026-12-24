# Studio #608 captures (task/studio-608-owner-state-mark b790ff0)

Fixture: the Inbox with two local questions and an enrolled Studio (studio-b.example:8443) whose Inbox group is open.
Steps per width: `ok` (group open), `down` (Refresh while it cannot be reached), `back` (Refresh answers again),
`signin` (Refresh answers sign-in needed). `608d-*` is the phone drawer scrolled to the enrolled Studio's row.

- before/: main d108a5e. Unreachable inserts "利用できません" above the rows: rows +35.5 px at 1280 and 390, the local
  answer card at 390 +35.5 px.
- after/: b790ff0. The mark stands in the heading slot (before the count) and at the end of the sidebar row; rows stay
  at y 359.9 / 421.6 (1280) and 338.3 / 399.9 (390), blocked; the local card at 390 stays at y 621.6.
  Sign-in needed: the needs-action mark; the enrolled rows are cleared as before (denial retires the cut), so the local
  card at 390 moves up (621.6 -> 498.3; on main 533.8 with the notice).
