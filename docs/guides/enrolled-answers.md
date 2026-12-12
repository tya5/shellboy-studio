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

Each outcome names the question it belongs to, even after that question leaves
the pending list. Dismiss a settled outcome when you no longer need it. An
unconfirmed outcome remains available to check until the enrollment is retired.
