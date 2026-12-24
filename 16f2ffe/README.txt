Studio #602 REVISE #3 captures: the real Studio console Inbox on the synthetic fixture owner (headless Chrome, console theme).
before = ef01f787 (REVISE #2, held Notice), after = 16f2ffe4 (an answer is the draft of its question). Widths 1280 and 390.
Every scenario: an answer is sent and the connection drops before Core answers (outcome unknown).
  1-sending (pressed) -> 2-lost (connection lost) -> 3-back (Core back, first human page outstanding) -> 4-page (page lists the question).
unknown: Core back as the same instance. newinst: back as a new instance of the same data directory. newtyped: newinst with a typed answer.
  before: at 2 the editor is replaced by the held Notice (新しい試行を開始 / 破棄), focus falls to the page body; the typed answer is shown as "レビュー担当 · true".
  after: at 2 the draft stays in its editor with focus, the failure line shows under it and Answer is blocked;
         3 changes nothing (0 boxes moved); at 4 Answer (and Decline) are enabled; one message.reply in total.
facts-*.json: per shot focus, field states, values, button states, alerts, reply count and every measured box.

announced/: the same scenarios with the operation ID announced by the bridge (the usual case, review 602-ef01f78 must 1).
  before: the held Notice offers 結果を確認 (check) and 破棄 only, at every step and over the new instance; the typed answer is not shown at all.
  after: identical to the unannounced run (the draft, its failure, Answer enabled by the page; one message.reply).
