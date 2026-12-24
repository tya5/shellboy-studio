Studio #602 REVISE #1 captures: the real Studio console Inbox on the synthetic fixture owner (headless Chrome, console theme).
before = 830cb840 (#590 tip, the stack base), after = 08d73cd5 (this branch). Widths 1280 and 390.
held: an answer sent and lost before Core announced it, over a reconnect of the same Core instance.
  1-before (sent) -> 2-during (dropped) -> 3-reconnecting (same instance back, first human page outstanding) -> 4-after.
  before: Try again appears only at 3, enabled while the question is unconfirmed; at 390 the row grows (2 boxes moved).
  after: Try again is there from 2, blocked (aria-disabled, no caption) until 4; 0 boxes moved 2->3->4 at both widths.
typed: a typed question with a half-written field over a disconnect. 1 -> 2 (dropped) -> 3 (reconnecting) -> 4 (first page).
  before: fields disabled at 2-3, focus falls to the page body. after: fields editable and focused, Answer/Decline blocked to 4.
enrolled: a half-written answer to a remote (enrolled) question. 1-before -> 2-unreachable (the remote's change wait fails)
  -> 3-restarted (a new remote instance; the person presses Refresh).
  before: at 2 the rows and the card leave, focus falls to the body; at 3 the card does not return (text lost from view).
  after: the card, its text and the focus stay at 2 with Send blocked; at 3 Send is available again under the new instance.
  The existing "利用できません" Notice above the rows moves the card by 35-36 px at 2 and back at 3 (documented design, unchanged).
facts-*.json: per shot focus, field states, values, button states, enrolled facts, and every measured box.
