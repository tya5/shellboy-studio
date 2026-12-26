# Current Conversation Publication

Status: adopted contract for Studio #24, November 15, 2026. Implementation and
qualification are tracked by source SHA. This document is not a claim that the
reported live incident is resolved. The first exact-source three-OS run at
`3abb238` failed the unchanged five-second sustained-reading and selected-window
controls; local green did not qualify that CI run.

## Expected Behavior

Show the current Thread's selected saved rows using their exact identities and
order. Never replace a newer accepted history revision with an older reply.
While a successor read is pending, incomplete, invalid, or rejected by a bound,
keep the last legitimate display for that same Thread. This does not authorize
retaining a deleted row, an old Thread, or a revoked owner as current content.

A readable live answer stays visible until its exact current saved counterpart is
qualified. Switching between the two happens in one accepted publication. An
unrelated answer, canonical human message, tool execution, or local send must not
lose its display because another owner fails. Equal text is not identity.

## Three Responsibilities

**Canonical body authority** comes from the typed current selected history. A
complete canonical item belonging to that Thread/selection can render without a
live owner. Its identity, ordinal, kind, body completeness, and Core revision are
not supplied by overlay ownership. Incomplete assistant text does not gain body
permission from the partial-human display contract. An independently complete
saved sibling is not hidden by an incomplete sibling's preview reservation.

**Live overlay ownership** belongs to the actual held original and its lifetime.
A persisted receipt says that exact attempt has saved identity, not that its body
is available or that the original may be retired. The exact read job/lease owns
in-flight readback. A ninth receipt-capacity refusal cannot replace the readable
source with a staged record that cannot retire. Another still-qualified owner
keeps its own host, body, and container. Source-owned placement records when a
stream began relative to the selected path or a preceding exact original; it is
ordering metadata, not body/read authority.

**Atomic publication** owns one immutable current cut: selected rows, history
revision/total/cursor, body decisions, live ownership, Work metadata, local sends,
placement, and post-commit retirement. A pending candidate never mutates the
accepted cursor or partially replaces buckets. An invalid candidate does not
publish an empty ready plan. Effects use the accepted ref and the same local
owner lifetime; there is no renderer-side registry of saved/body authority.

These are responsibilities of existing data, source, and publication modules, not
three new security frameworks or three independent version clocks.

## One Input Boundary, One Internal Representation

External RPC values pass through their typed decoder and an owned immutable input
constructor. That constructor isolates mutable caller data/getters once, validates
plain values, aliases, cycles, depth and visit limits, and returns either owned
input or an explicit bounded failure. Getter/mutation tests belong to this entry
boundary; moving them is not permission to weaken their assertions.

Internal projection and publication constructors consume those owned typed inputs
and share their immutable graph. They must not treat the whole internal snapshot
as an unknown hostile graph again on every publication. No `Object.isFrozen`
shortcut, generic trusted-data whitelist, old projection cache, or generation
restamp replaces the input constructor. All semantic fields and execution
multiplicity remain represented. Issuer facts stay with their exact typed source;
internal code is not an adversarial consumer that needs repeated whole-graph
fingerprinting to invent permission.

The main publication loop must not stringify the entire canonical/display/Work/
local graph to determine whether it changed. A typed current input change and a
single prepared publication own that transition. Exact graph sharing removes
copies; it does not create another body-authority store. The accepted input is
one projection authority: canonical body, live owner qualification, and
presentation metadata are composed from that input without an unused whole
projection recomputation. This is an architecture invariant, not a deadline
optimization; test-fixture, assertion, and trace overhead remain UNKNOWN unless
measured separately. Superseded copy,
fingerprint, and whole-graph-key paths must be removed in the same unit, not kept
as alternate producers or renamed compatibility fallbacks.

## Versions and Lifetime

Validated selected pages are joined as owned typed DTOs under the existing row, page, revision, scope, ordinal, and selected-row limits. Raw capture depth/visit bounds apply at each untrusted page boundary; joining already-owned pages does not reapply that raw-graph budget. A raw capture failure remains a body-free `invalid_response` outcome, while an ordinal/revision/identity mismatch remains a selection-gap outcome. Rich multi-page rows are therefore legal when each page independently qualifies; no limit or worker increase is implied.

Core **revision** identifies the selected history state. Local **generation**
orders semantic display publications, including live/Work changes at the same
history revision. The local **owner identity** invalidates callbacks on cancel,
Thread changes, reconnect, and revoke. One accepted ownership boundary owns that
identity. An additional capability/epoch security framework with the same meaning
is unnecessary; private code still needs the actual cancellation identity.

A lease is an actual read job, not a version clock. A receipt is an exact source
observation or transfer fact, not a version clock. A physical page is part of its
owned selected read, not a new independent read authority. Preserve the existing
bounds: 200 rows per page, eight markers, two leases, the original dispatch-start
budget, depth 64 and 65,536 input visits. Replacement reads cover the selected
viewport and its render margin. A logical selected dispatch is charged once; its independent successor is
charged separately. Physical RPC counts are reported separately, never hidden.

Selected coverage means the accepted contiguous range plus exact public attempt
refs at one revision/current owner. It is not the whole Thread. Earlier pages of a
multi-page successor remain private input until all required pages qualify. Revoke, cancel, a newer local owner, a gap, or a mixed revision prevents
the entire candidate swap. The previous current display remains unchanged.

## Bound Failure and Minimal Diagnostics

A 65,536-visit/depth-64 exception alone is not a user-facing recovery policy.
External malformed/over-bound input must fail before candidate buckets, total,
revision, or cursor are installed. With an accepted same-Thread cut, retain that
cut and expose a bounded reason; without one, expose an explicit initial-read
error rather than a successful empty conversation. A legitimate empty history
and a rejected publication are different outcomes.

The existing publication/read state carries a small reason code, local generation,
Core revision, owner identity/epoch and time where needed. Reasons include invalid
input/bound, stale owner/revision, incomplete selection and unavailable body. Do
not record body text, prompts, secrets or private conversation payloads. Do not
add an RPC, an unlimited registry, or a tracing framework. Qualification belongs
before a swap, not in a catch-all that hides a partly installed cursor.

## Alternatives Not Adopted

- **Remove every owner identity because modules are private.** Private visibility
  does not stop a callback from a cancelled connection arriving after the same
  Thread is reopened. The ABA, same-ref revoke, copied/replaced lease and cancelled
  page cases require the actual local lifetime, not a new security framework.
- **Collapse revision, generation and owner into one number.** A live delta can
  change the display without changing Core revision; reconnect can invalidate an
  old callback at that same revision. Accepted R2 followed by point R1 must not
  pin a fresh R1 successor. One number either loses these distinctions or hides
  the same extra state elsewhere.
- **Render arbitrary saved data whenever live ownership is uncertain.** A saved
  response from another Thread or an old/deleted selected path is not current
  canonical data. Render known complete current canonical bodies independently;
  do not resurrect foreign, deleted, old-revision, or revoked content.
- **Copy/fingerprint every internal object to prevent internal forgery.** This
  repeatedly normalizes owned data, duplicates graph allocation and serializes
  the entire selected cut. It contributed to the measured local hot path and the
  failed cross-platform performance controls, but is not asserted as the sole
  cause of every OS difference. Move mutation/getter isolation to the typed input constructor and share internal
  immutable representation, while retaining real source/lifetime checks.
- **Use a frozen-object exception, cached plan, repaint, forced ready/complete,
  text matching, deduplication, larger limits or longer timeouts.** None supplies
  missing source/body/currentness evidence. They can hide mixed revisions, an
  independent equal-text execution, wrong-attempt retirement, or an over-bound
  partially installed display.
- **Add one production exception for each historical failure.** The historical
  causes stay as regression evidence, but production behavior is explained by
  canonical body authority, live ownership, and atomic publication. Remove an
  obsolete path rather than layering another alternate permission source.
- **Defer known performance/boundary defects to a future issue to meet a date.**
  Current three-OS timeout and incomplete failure recovery are part of this unit.
  Dates never qualify red source or authorize weaker original assertions.

## Source and Regression Links

- Input validation/ownership: `web/data/src/operations.ts`,
  `web/data/src/store.ts`;
  `web/data/test/operations.test.ts`, `web/ui-core/test/window-provenance-capture.test.ts`.
- Accepted ownership/atomic swap: `web/ui-core/src/accepted-view.ts`,
  `web/ui-core/src/window.ts`; `web/ui-core/test/accepted-view.test.ts`,
  `web/ui-core/test/window-accepted.test.ts`, `web/ui-core/test/pending-invalidation.test.ts`.
- Current canonical/body and overlay composition: `web/ui-core/src/conversation-input.ts`,
  `web/ui-core/src/conversation-display-plan.ts`, `web/ui-core/src/assistant-ownership.ts`,
  `web/data/src/handoff.ts`; `web/ui-core/test/owner-isolation.test.ts`,
  `web/designs/console/test/conversation-public-entry.test.tsx`.
- Selected pages and exact source negatives: `web/data/src/terminal-read.ts`;
  `web/data/test/terminal-read.test.ts`,
  `web/designs/console/test/terminal-receipt-selected-cut.test.tsx`,
  `web/designs/console/test/terminal-receipt-ninth-source.test.tsx`.
- Original performance controls: `web/ui-core/test/window-measure.test.ts`,
  `web/ui-core/test/window.test.ts`, `web/ui-core/test/reader-state.test.ts`.
- Reported incident evidence is separate from synthetic tests, source review, CI,
  landing, deployment and actual user confirmation. No private owner/DB access or
  deployment permission follows from a green source test.

## Ownership And Validation Contract

The accepted source lease is producer-owned. Typed `updateRecord` transitions
increment source revision only for semantic source changes; same-content
confirming repeats and transfer bookkeeping preserve a captured display lease.
Confirming-to-failed revokes a prior lease, while an already-failed readable source
remains readable. Repeated failure and same-content updates are true no-ops.

Conversation identity uses one captured Work source/facts descriptor plus the typed
own-send extension. Equality compares named identity fields and the stable Work
source. Accepted successor staging retains the full `AssistantOwnership` relation,
including mode, proof revision, receipt revision, item keys, and selected refs.

Accepted publication uses the View capability and currentness/disposal guards as
one lifetime identity. History joins use `MAX_HISTORY_ROWS` for both admission and
joined-output checks; raw page capture remains independently bounded. Visual
window diagnostics remain a separate body-free UI concern and are not changed by
this unit.

## Composer Send Ownership

The composer owns a draft generation until the send reservation is accepted. The
model commits acceptance through one typed pending-to-accepted transition matching
operation, Thread, and scope; failure, retry, Stop, navigation, and a newer draft
retain the current owner. The composer's own text store (used where no page draft
is supplied) keeps unsent text for up to 16 Threads and restores it on return; page
drafts (`PageDrafts`) are kept per Thread until they leave. The existing send acceptance regression remains the
producer boundary for clear-on-accept and draft retention.

A draft belongs to its Thread in the connected data directory, not to the Core
instance that answers (#613). It leaves only when it is sent, when the person clears
it, or when the owner's data directory is another one. A lost connection or a new
instance of the same directory keeps the text, staged files and a chosen path. The
browser keeps each staged file's bytes until the draft leaves: a new instance does
not hold the old one's uploads or pins, so every staged file returns to a local file
and is uploaded to the instance that receives the Send.

An open send ends by what Core saved, whichever instance answers (decisions on #613
and #618): a saved receipt is the same proof whoever wrote it, so `mutationReceipt` does
not require the current instance, and an expired receipt still says completed
(accepted) or failed (refused). While a files or path send is open its draft is
read-only; typing stays open during a plain send. The send's operation ID in History
of its Thread ends its record in any state, as accepted, and a files or path draft
leaves with it. A refused plain send gives its text back to its Thread's composer
when that is empty; otherwise the record keeps the text with Send again (a new ID:
Core replays the saved refusal of the old one) and Discard, and blocks Send. Discard
always ends the record; plain text is dropped, never put back. An accepted record
whose Thread is not shown ends at once; deleting a Thread from this page ends its
records and its draft goes. An open send blocks Send only in its own Thread, and the
count of unsaved accepted rows is per Thread; the bytes of retained text are bounded
for the page. A Thread's own rows keep their identity while they are unchanged, so
another Thread's send does not draw this conversation again.
Each connection to an owner of the same directory asks for the receipt of every
unconfirmed send once (an answer of an earlier connection is dropped): accepted
ends the send and the draft leaves; refused ends it and the draft is editable; no
receipt, pending or expired, a failed question or a lost link leave it Unconfirmed
with Check outcome and Discard, and the next connection asks again. The instance a
send went to is the one its operation ID was first sent to; a replay of that ID does
not change it, and Retry with the ID is offered only while that instance is the one
connected, since Core refuses the ID once it has ended. Discard drops the draft too
only while that instance is the one connected; otherwise it drops only the send and
the draft is editable again (a path message step goes back to refused). A failed send
names its Thread and shows only in that Thread's composer. An attach step whose ID an ended instance minted and
for which Core holds no receipt (`operation_epoch_stale`) is refused, and the next
Send takes a new ID. The held row reads the open send from its one record (`ownSendIn` of the
Thread), so visiting another Thread changes nothing about it. Which owner a
connection reaches (same instance, new instance, another directory) is the store's
one answer, `ownerConnection`.

What the person typed survives a reload of its tab, best effort (decision on #650).
Page memory stays the only owner; the tab's `sessionStorage` holds a copy
(`SessionCopy`, `CopyMirror`) of three things only: the text of each Thread's
composer; the half-written Inbox answers, local and enrolled, per exact question
(text or typed fields); and the record of a plain-text send that is open, refused
with its text, or returned with its reason. The copy is keyed by scope and target.
Scope is the owner-confirmed data directory, or the enrolled endpoint and grant
that a page from the remote confirmed. A Thread's text and its send are one value,
so a draft that becomes a send is one write. Not copied: accepted rows, diagnostics
other than a returned send's reason, read state, images, files, paths, and area
notes. The copy of a scope is read once, in the step that binds page memory to it:
the first connection of the page or another data directory (`draftsOverConnection`),
or a first enrolled page under another grant. Nothing was typed in that activation
yet, and the admission of a typed entry applies (the retained budget of a send, the
bound of the Inbox drafts). After a reload an open plain send is Unconfirmed under
its original ID and instance; its receipt and History decide it, and only the person
sends it again. A refused one and a returned one come back as the page showed them.
A send with files or a path keeps only its text, as a draft without attachments. The
copy follows page memory and writes only for the scope it read, so another scope's
copy stays until that scope is active again; a page that ends (dispose) is not the
person clearing anything and leaves the copy as it is. Sign-out or a revoked grant
removes the keys of its scope: a sign-in denial from any enrolled read (the enrolled
Studio's one denial), a Read only answer, or a changed grant (the web has no unpair
action; a revoked pairing activates no scope). Another
enrolled Studio announced by the bridge is a change of scope and leaves the copy.
Sign-out removes every copy and the page writes none again before it navigates away.
Storage that refuses never refuses typing or Send; a refused write removes the old
copy if it can. A tab without inherited session storage starts empty; a duplicated
tab starts with a copy and is independent from then on.

## Handoff Record Transition Contract

Handoff source identity compares all own record keys shallowly; the `transferred`
key is the sole typed bookkeeping exception. An unchanged source returns the
canonical previous record, a source change advances the source revision, and a
bookkeeping-only transfer changes only the transferred field without revocation.
Canonical staging and observer publication consume the returned held record.

## Studio 18 Memory Card Contract

The public synthetic trace is `Operations.memoryStatus()` in
`web/data/src/operations.ts:248-252`, which issues `status` with `{ memory: true }`.
`Insights.refreshRead("memory")` calls the typed operation and `readInto`; its
successful result is decoded by `readMemory()` in `web/ui-core/src/resources.ts`
and rendered by `MemoryPane`/`CacheMeter` in
`web/designs/console/screens/Resources.tsx`. The public cache object contains
`retained_bytes`, limits, entries, units, live/pinned values, and optional
`unavailable_reason`. `CacheFact.retained` is the only value/missing authority;
the raw reason remains diagnostic data and is not parsed into owner state.

A missing retained value is rendered through the existing localized
`common.notReported` card contract. Other cache facts remain renderable, so one
cache absence does not make the owner unavailable. Unsupported operation,
malformed response, and disconnected transport remain separate typed outcomes
from `operations.ts:47-48,170-171,249`; the existing synthetic tests covering
bridge reads and invalid/error outcomes remain the evidence boundary. This unit
adds no compatibility fallback, body/private data, RPC, guessed field, or owner
state inference.

The mounted regression in
`web/designs/console/test/resources-memory.test.tsx` sets the successful
`readMemory` value on the existing Insights signal and mounts `MemoryPane` in
English and Japanese. It proves localized missing text, retained replay value,
raw diagnostic-reason non-leakage, and preservation of the other cache cards.
This is a mounted card oracle, not proof of transport execution, geometry at
browser widths, disconnect behavior, or installed-owner version reporting.

Owner application version remains an open source-gap investigation. The current
public trace only establishes bridge/protocol hello facts and the memory route;
it does not establish an application-version field or historical installed
v0.11.1 behavior. Read-only owner verification belongs to the separately
authorized lane and is not performed by this source/synthetic unit.

Notification rendering keeps factual kind/time context and never infers body text; routine copy decisions remain delegated and hidden diagnostics are separate.

### Committed pending-input holds (#466)

The existing Host `events.wait` requests scoped offers for watched Threads.
The Host forwards a complete pending-hold offer only to tabs watching that
Thread, separately from ordinary History and Thread facts. A tab has room for
one undelivered offer body within the existing frame ceiling; if an offer is
lost or its body is dropped, the Host sends a keyed loss instead.

The Conversation uses the owner's committed hold decision by message ID for
the existing pending-input holder label. It adds no Conversation caption and does not infer a hold
from shell placement, or request `message.get` to qualify one. The screen reads
one pending-only baseline on entry and re-reads only the
pending cohort (`history.pending_cohort`) for an uncovered accepted send or
a lost offer. The selected Conversation
cancels that read when its scope closes and will not let an earlier read
sequence replace a newer offer. The read and offer keep Core's 128-row bound;
ordinary History and Work observation are unchanged.
