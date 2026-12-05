# Shellboy Studio: agent guide

Shellboy Studio is a browser interface and local bridge for Shellboy. Its Apps
feature hosts small web applications that can exchange data and messages with a
Thread. It does not require a separate app server.

To make an app, search the Docs source `studio-guide` if the current Core owner
has it: `shellboy docs search --source studio-guide --query shellboy.call`. Studio supplies
this launch source only when it starts Core with bundled guides enabled and the
guide folder exists. If the source was configured manually, use its registered
name. Read the result with the returned `shellboy docs get` command. If the
current owner has no source for the Studio guides, read `docs/app-guide.md` next
to this installed agent guide for the layout, sandbox, APIs and limits. An app is a frontend folder (the artifact) plus, when it needs a
backend, a named Core service owned by the same Thread; the guide shows how pages call it. Services may be shared by several pages, or combined by one page. An app is a folder you write anywhere you like and register with
`shellboy artifact add --uri shellboy-app:./FOLDER`; there is no apps directory.

**Proposed, not available yet (#375):** In `app.json`, declare launch `params`
with a unique `name`, display `label`, and `kind` (`text`, `folder`, or `choice`).
Read the launch values from `shellboy.params`, not `shellboy.instance` after the
transition. The values appear in bookmark URLs: do not put secrets in them.
Studio does not store opened sets or restore tabs. If the app offers Recent,
keep it in the app's own `data/` and display it in the app, for example on an
empty launch when all fields are optional. See the [proposed Apps reference](../design/apps.md#proposed-launch-parameters-375).

Test app logic and the backend service locally. Ask the person to open Apps in Studio, open
the app, and report any displayed errors. Do not claim that browser or device
checks were performed unless they were actually performed.

Studio rewrites this guide on each startup. Edits to the installed copy are lost.

Read the bundled user guide with `shellboy-studio guide user` for connection and
phone pairing. Never request or copy Studio tokens, pairing codes, real
conversations or API credentials into app files, logs, screenshots or Git.
The bridge talks to the Shellboy owner; apps must use their documented APIs,
not the owner database or data-directory internals.

## Protocol compatibility

Studio v0.9.1 pairs with Core v0.23.0 (IPC 85); its desktop packages
include Services v0.5.1. For other versions, check the exact pairing in the
[release notes](https://github.com/tya5/shellboy-studio/releases). There is no
protocol downgrade or ownership alias. Never restart a working owner or change its data to resolve a
version mismatch without explicit approval.

Runs are independent: no Run owns another Run and organizational Thread parents
are not Run owners. Shell ownership remains unchanged. Studio reads bounded directional `message.list` pages and uses
`thread.get.pending_replies` for tab counts. A row in **Received** (requests this Thread answers, as opposed to **Sent**) is captioned
Asked back only when its message ID is in Core's `pending_replies.awaiting_own_ask`
list; Studio never derives that state. The sender is shown from the saved
identity. Answer a duty with `message.reply` and its exact message ID. A count
marked with `+` is a lower bound. A recovery wait does not clear a duty.
