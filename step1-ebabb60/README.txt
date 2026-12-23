Studio #602 captures, real Studio console Inbox on the synthetic fixture owner (headless Chrome, theme console).
before = b5a61a35 (#590 tip), after = ebabb609 (this branch). Widths 1280 and 390.
typed: a typed question with a half-written field, focus in it. 1-before (connected) -> 2-during (connection dropped)
  -> 3-reconnecting (same Core back, its first human page still outstanding) -> 4-after (first page answered).
  before: the fields go disabled at 2 and the focus falls to the page body; after: fields stay editable and focused,
  only Answer/Decline/withdraw are blocked until 4.
held: an answer sent and lost before Core announced it. 1-before (sent) -> 2-during (dropped) -> 3-reconnecting -> 4-after.
  before: "新しい試行を開始" is enabled at 3 while the question is not confirmed; after: blocked with the reconnect reason
  until 4.
facts-*.json: focus, field disabled flags, values and button states per shot.
