# Answer an enrolled Studio's human questions

Ordinary enrollment is read-only. To enable answers, sign in on the issuing
Studio (the owner of the questions), revoke the existing enrollment with
`POST /enrolled-read/revoke`, then explicitly choose
`POST /enrolled-read/issue-answer` instead of `/enrolled-read/issue`. These are
same-origin, authenticated actions on the issuing Studio. Redeem the private,
120-second, one-use code in the laptop's authenticated session by posting
`{"code":"<one-use code>"}` to `/enrolled-read/connect` as usual.

On the laptop, open **Inbox**, then **Inbox on <remote owner>**. Open the question
and review the owner label before sending. The grant permits only plain-text
answers to the issuing Core's named human requests. Typed questions must still
be answered on the remote Studio. The grant cannot send new messages, withdraw
requests, or control Runs.

**Answered on <remote owner>** means Core saved the reply. If confirmation is
lost, choose **Check answer**, which only reads the saved outcome. Do not send
again to resolve a lost confirmation. If the grant was revoked or the outcome
cannot be confirmed, verify from the issuing Studio.

Revoking the grant blocks the next action, not work the issuing Studio already
admitted. Use `/enrolled-read/issue` to enroll again with read-only access.

An unconfirmed outcome names the question even after it leaves the pending
list. Once the answer is confirmed, its recovery action disappears; the Inbox
briefly shows the result while open. If enrollment is retired first, a
notice names the previous owner and directs you to verify there. You can
dismiss that notice after reading it.
