# Rescue chat (#273)

## Non-goals

- No survivor detection or disclosure, owner adoption, fixed rescue profile,
  cross-restart marker, or automatic deletion.
- No stop confirmation or settlement, sandbox, enforced approval boundary,
  automatic repair, owner switching, dedicated History reads, or new Core contract.
- No transcript store in Studio, import, or changes to the main owner's reads.

Ask for help starts a Studio-owned child with the existing config and a new
`rescue/<timestamp>/` data directory. Close exports the rescue Thread using Core's
existing export to `rescue-history/<timestamp>` before requesting exact-instance
shutdown. Settings reports the count and size of exports and leftover rescue
folders and only deletes them on request. A failed deletion reports its reason;
it never blocks starting another rescue.

If export fails, Close still leaves the panel and requests shutdown. Studio shows
that export error; the existing Core folder remains in Settings as a leftover.
No shutdown acknowledgement is presented as proof of process exit.

Settings shows only two aggregate counts and sizes. Each group has one confirmed
delete action. The bridge acknowledges or refuses launcher actions on the request
that originated them. For deletion that result is completion, including any
retryable error; launcher watch state supplies totals only.

The launcher sends the vetted startup snapshot once as the first ordinary
message after it creates the rescue Thread and before it exposes the session.
Views render Core's ordered Conversation rows and never send startup facts.
If Core refuses the initial send, the panel states why without blocking normal
chat. An unknown outcome is not called a refusal; neither outcome triggers a
resend or creates a Studio transcript.
