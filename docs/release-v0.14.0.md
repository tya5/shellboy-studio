# Studio v0.14.0

<!-- Held draft: do not publish until #491 is confirmed and the published pairing is qualified. -->

Changes since [Studio v0.13.0](release-v0.13.0.md), through Studio main `51f773c9d21d16f846f41fe16f28818759c2ad31`. This is release preparation, not a publication or approval of the desktop bundle.

## What's new

- **Conversation stays in place.** A reply or commentary in progress stays visible and becomes the saved entry in place. Studio preserves the text it already showed during a temporary disconnection. Committed History changes and explicit reveals use the same conversation scroll handling. (#469)
- **Inbox and Decisions stay current.** Local and granted enrolled Inbox views and the Decisions tab apply committed question changes without rereading the whole list for each change. Read-only access stays read-only. Enrolled rows stay visible through a temporary outage, and the owner disclosure shows the supported question count. (#470)
- **The Active list and loaded History update in place.** Studio applies committed additions and supported list changes without clearing accepted rows. When continuity is lost it rereads only the affected view. The History Work summary shows counts for the saved work it represents.
- **A clearer sidebar on desktop and phone.** Branch controls, titles, pending badges, status, age, and row menus have separate space. Open child groups show loading placeholders when their size is known. Sidebar bands again show the full localized count beside the chevron. Core recovery preserves the displayed Conversation and sidebar position; on phones the connection facts are available through the footer disclosure, without a shifting banner. (#451, #489, #493–#495, #503)
- **Work and Outputs are easier to find.** The Thread panel gives Outputs its own tab for artifacts and attachments. Running shell rows show the saved description, or the command when there is no description. Titles have room to render, and shell details still open from the row. (#497, #498)
- **Model choices and Thread Settings stay usable during refresh.** Open the composer model picker without waiting for a saved-settings read; keep the selected model and accepted choices visible while data refreshes. Studio checks that a choice can still be saved, explains refused or unsent edits, and does not replay them. A temporary hold no longer looks like unsupported Thread Settings, and Undo remains available. The selected model highlight follows the label width; loading and empty text still use the list width. (#496, #499, #501, landed portion of #502, #504)
- **Other fixes.** Phone inspector tabs adapt to the available width; request timestamps stay readable; Storage list totals keep their own space. Stopping a Thread size measurement discards the measurement without stopping Core work. Button reasons and tooltips are explicit while preserving existing presentation and keyboard access. (#488, #505)

- **Accepted empty sections stay empty during a refresh.** A background read no longer replaces a known empty result with a loading message.
- **Development tools.** The local Storybook catalogue and landing-time visual comparison landed. Storybook dependencies use a separate lockfile and are not part of the Studio release install. (#506)
- **Pending confirmation, not in this main cut:** Conversation branch marks use one range from the visible History viewport, including marks on nodes without visible rows. (#491)

## Upgrade

Use Shellboy Core v0.28.0 (tag commit `e60211c1663c58b6b98d38aeb84f7724bada9e40`). Studio requires native IPC **123**, up from **111**, and does not negotiate down. Core v0.28.0 upgrades the owner database schema from 92 to 102. Quit Studio and shut down Core before upgrading, then back up the entire Core data directory and any configuration outside it. Core can migrate data at startup; there is no automatic downgrade. CLI archives and desktop bundles carry the [third-party notices](development/third-party-notices.md) for Studio, Core, and Services.

## Release checks (not for publication)

- #508 landed the IPC 123 compatibility changes without adding pending-input UI. The release branch resolves the official Core v0.28.0 tag, not the earlier Core main commit. Both Cargo manifest revisions, the lockfile, and the Core notice identities resolve to the same tag commit. Follow the [exact-pair notice procedure](development/third-party-notices.md) for the final artifacts. The public Core release and its checksum-verified assets still need to be available to the packaging guard.
- The Services pin is unchanged from Studio main. Desktop packaging still needs a verified published stable Services pairing and checksum-verified producer assets. Do not substitute the previous release's Services version.
- The earlier [Checks run 49544993706](https://github.com/tya5/shellboy-studio/actions/runs/49544993706) covered Studio `344c69f1ca682c8510c075bed60df7639fb39fc5`, not this release cut or the packaged artifacts.
- Confirm #491 on main before changing its pending line. Obtain exact-source hosted Checks, owner acceptance, and release packaging/notice verification before publication.
