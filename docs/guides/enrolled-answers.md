# Answer an enrolled Studio's human questions

Ordinary enrollment is read-only. To enable answers, sign in on the issuing
Studio (the owner of the questions), revoke the existing enrollment with
`POST /enrolled-read/revoke`, then explicitly choose
`POST /enrolled-read/issue-answer` instead of `/enrolled-read/issue`. These are
same-origin, authenticated actions on the issuing Studio. Redeem the private,
120-second, one-use code in the laptop's authenticated session by posting
`{"code":"<one-use code>"}` to `/enrolled-read/connect` as usual.

On the laptop, open **Inbox**, then **Inbox on <remote owner>**. Review the owner
label, then open the question; at phone width the question replaces the list and its label. The grant permits only plain-text
answers to the issuing Core's named human requests. Typed questions must still
be answered on the remote Studio. The grant cannot send new messages, withdraw
requests, or control Runs.

After you choose **Answer and resume**, the Inbox rereads the owner's questions.
The question leaves the list once it closes. At phone width an accepted answer
also returns to the list. The Inbox does not show a delivery
receipt. Do not resend to resolve an uncertain outcome; verify on the issuing
Studio instead.

Revoking the grant blocks the next action, not work the issuing Studio already
admitted. Use `/enrolled-read/issue` to enroll again with read-only access.
