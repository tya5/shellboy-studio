# Studio v0.6.1

## English

Release pairing: Core v0.19.0 (`ee82d3d31df90cdb39ea3e80c4f59b761cf84f8d`, IPC 61). The changes already on main do not require a newer Core.

### Changes since v0.6.0

- **Sending no longer leaves a stuck pending message (#154).** [Pending: confirm the landed fix and record its commit before release.] The saved message replaces the pending row without a reload or a **Could not load the conversation** error.
- **Composing clears as soon as the reply is saved (#223).** [Pending: confirm the landed fix and record its commit before release.] The answer stays visible until the saved reply replaces it.
- **Request tabs show which way a request went (#206).** **Received** uses an inbox icon for requests this Thread answers; **Sent** uses a paper plane for requests it sent. This does not rename the per-message **Awaiting reply** status.
- **Requests by recipient lists requests awaiting a reply, grouped by who can answer (#207).** Answer requests in **You** as before. Requests addressed to another named recipient are read-only. Each recipient group shows its count and can load more requests separately.
- **Request details show From and To (#213).** In **Received** and **Sent**, a known Thread title links to its conversation. Named parties and unavailable Thread titles appear as plain text.
- **Desktop packages include Shellboy Services tools and recipes (#218).** The macOS and Windows desktop ZIPs bundle Services v0.1.0. Studio puts the tools on the PATH of Core it starts, not of a Core already running. Threads can search the `recipes` docs source. Studio does not configure or start these services automatically.
- **Apps stays usable when a Thread title cannot be loaded (#219).** The catalogue still shows apps and lets you load more if their Thread titles are temporarily unavailable.
- **Schedule actions check the current Thread before proceeding (#215).** The existing row menu and removal confirmation stay in place; the layout and startup settings do not change.

### Re-check after upgrading from v0.6.0

- **Send in an existing conversation (#154).** Try an idle Thread and one with a running foreground shell. When the owner accepts the send, check that the pending row gives way to the saved message in order, and that **Composing** clears when the reply is saved without the answer disappearing or requiring a reload (#223). While a shell really is holding a message, check for **Waiting for the shell to finish**; use the running shell's menu to move it to the background (#159).
- **Activity refreshes (#202).** With Activity open on a busy Thread, check that Context commands keeps its rows or its empty message while refreshes are in flight, without flashing an unavailable state.
- **Conversation scrolling during tool activity (#208).** Watch while following the latest message, then scroll up and read earlier messages. Tool updates and streaming replies should not make the scrollbar disappear or shift the reading position unexpectedly.

### Verification

- **Pending:** confirm the final Studio commit with Core v0.19.0, exercise the send and live-reply scenarios above, and verify the desktop packages, upgrade, and behavior on the user's host and physical devices. Synthetic captures do not count as real-host verification.

### Upgrade

Quit both Studio and Core before upgrading. If also upgrading Core, back up its entire data directory and any configuration files stored outside it before starting the new Core. Startup may migrate data; an automatic downgrade is not provided.
