# Studio #685 — where an action refusal appears

[Placement decision](https://github.com/tya5/shellboy-studio/issues/685#issuecomment-8102637974). Japanese, light; 1280×900 and 390×844 viewports. Each image shows the entire viewport twice at native scale: current behavior on the left, proposed placement on the right. The product screens are from `e6d5fd42259f388023eac448328ad228d696a477`, mounted against a synthetic owner. The capture used mouse/touch on the actual controls and then parked the pointer. The right side puts the refusal in the proposed host with the existing Notice and Dismiss, and uses the approved or proposed #666 wording. It is not a product implementation.

| Refused action | Desktop | Phone |
| --- | --- | --- |
| Archive from the Thread list | [1280](list-1280.png) | [390, drawer shut](list-closed-390.png) · [390, drawer open](list-open-390.png) |
| Archive from the conversation header | [1280](header-1280.png) | [390](header-390.png) |
| Same header refusal with a queued message and a recovery row | [1280](collision-1280.png) | [390](collision-390.png) |
| Stop everything from Work | [1280](work-1280.png) | [390](work-390.png) |
| Stop a shell from its execution detail | [1280](shell-1280.png) | [390](shell-390.png) |
| Share settings in Connections, with the sheet closed before the refusal | [1280](share-1280.png) | [390](share-390.png) |
| New Thread from the empty conversation | [1280](empty-1280.png) | [390](empty-390.png) |

The old footer is behind the open phone drawer or inspector in the relevant left-hand frames. With the drawer shut, the right-hand list frame has only the opener mark, not a second Notice. Work and execution keep the message in the subject and do not add a mark.

The heading and collision pictures use the same gap as the composer: 16 px desktop, 12 px phone. The queue and recovery rows stay together; the Notice stands apart. The existing Notice keeps the same 12 px text and icon insets, with the × on the first line. The Archive guidance wraps to four lines in the desktop sidebar and three in the phone drawer. The open phone drawer has no tooltip over the first row.

In the execution detail, the raw command and icon share one line, with ⋮ at its trailing end. The 12 px panel gap separates the line from the facts card; the Notice stays in the card. The output tools sit immediately above the output and share its left edge. The WorkElementRow/ExecutionLine and ListRow rules describe History/Work list rows, not the expanded detail; the Section contract does not require today's standalone menu placement.

Archive uses the approved busy-case wording from [#666’s frames](https://github.com/tya5/shellboy-studio/issues/666#issuecomment-8093293708). Share uses the accepted `config_invalid` wording with `written:false`: 「変更できませんでした。設定は変わっていません。」. Proposed under #666’s generic `{action}できませんでした。` form: Work Stop everything 「すべての作業を停止できませんでした。」, shell Stop 「シェルを停止できませんでした。」, and New Thread 「新しいスレッドを作成できませんでした。」. #666 has a shell-specific row for a missing shell, not for the refusal shown here. It has no dedicated Work Stop or New Thread row.

The fixture has complete Japanese conversation messages and replies, OpenAI / gpt-5-mini, a saved API key state, Japanese output, and capture-day dates. I verified the full frames with enlarged OCR, raster and DOM measurements; I cannot do an eyes-on graphical review from this session.
