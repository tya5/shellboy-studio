# Inspector

Use for dense groups of facts in the Conversation inspector (dock and sheet), not ordinary thread or navigation lists. Follows the [round 3b comparison](https://github.com/tya5/shellboy-studio/issues/420#issuecomment-7644786947), with label hierarchy sourced from GitHub PR/Actions, Linear Inbox, and Xcode Inspector. Use a real link for navigation or a button for detail; use neither for read-only facts. Put an independently named icon action beside, never inside, a target. Show accepted empty groups with a single muted line; show partial, loading, and failed reads distinctly. Do not put links in metadata or use a border per row.

Each group uses the existing rounded Section card, with a muted heading and count. Do not add a separate container treatment or section dividers.

Styles: style.css in this directory. Header actions use Section’s existing action slot.

For a collapsible fact group, supply `disclosure` so Section uses the card title itself as the trigger. The row mark column is for an icon, not a word: place visible status qualifiers such as Foreground in the wrapping metadata.

Each subject retains its Section and list identity through loading, read failure, and accepted empty. Use the shared Section list slot for preview, continuation, and Back; do not turn unconfirmed absence into an empty message.

For retained paged facts, keep the continuation visible through transport loss. Use the reader’s admission state for its disabled reason; do not substitute a view-local connection check.

For a link that can carry an in-app handoff, `onNavigate` handles only an unmodified primary click (including keyboard activation). Modified clicks keep the native `href` behavior and open the bare route without handoff authority.

Register Conversation parts as scoped section publications, not arbitrary components. The Inspector boundary renders each publication with Section; paged subjects supply typed ListRow slots and a stable ID. Keep auxiliary body content for composed views such as Usage, Settings, and Automation disclosures, not for replacing a paged row or its read status.

Each publication requires a stable `subject` ID. Translated titles are labels only; a deliberate reset belongs to the disclosure, not the Section or its list page. A capability-gated subject uses the same publication for read demand and display: unsupported subjects are absent and retained same-scope results survive outages.

The selected Thread's Activity Stop menu uses the current execution image when
this tab owns the shared demand. Do not read Thread details to obtain that run
ID. A tab without the demand retains the ordinary detail projection. Saved
Settings and the independent Work list keep their existing admission rules.
