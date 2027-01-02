# Icon roles

- **Use for:** Render semantic `IconRole` names with default, small or menu size tokens; see the role catalog below.
- **Do not use for:** Use StatusMark for state marks and BrandLogo for branding. Never pass glyph names or paths from callers.
- **Why:** The active theme can remap glyphs without changing what any caller means.
- **Source:** [Studio iconography](../../README.md#iconography) and [Console decisions](../../../../../../docs/design/design-system.md#the-console-design)

Consumers use semantic `IconRole` names only. Glyph names, paths, and the role-to-glyph map are module-private in `Icon`; only the semantic role list is exported. A theme may reuse a glyph for distinct roles or assign a different glyph without changing call sites. Choose `size="default"`, `size="small"`, or `size="menu"`; the SVG dimensions come from `--size-icon`, `--size-icon-small` (15px), and `--size-icon-menu` (16px), respectively.

The module-private glyph registry pairs each factory with the artwork’s left inset in viewBox units, published as `--icon-left-inset`. The inset excludes the shared stroke. It stores factories, not SVG VNodes. Invoke a factory for each render so every Icon receives a fresh SVG subtree. Do not cache or reuse rendered glyph VNodes: their Preact parent links can retain an obsolete render.

| IconRole | Meaning and use | Current glyph |
| --- | --- | --- |
| `settings.shortcuts` | Identify the Shortcuts section in Settings. | `keyboard` |
| `shell.leftPanel` | Identify the left sidebar toggle in the shell and in Shortcuts. | `panelLeft` |
| `shell.rightPanel` | Identify the right panel toggle in the shell and in Shortcuts. | `panelRight` |
| `action.selectThreads` | Enter Thread selection mode. | `listChecks` |
| `action.archive` | Archive the current Thread; row action before it is archived. | Lucide `archive` (`icons/archive.svg`) |
| `action.unarchive` | Restore an archived Thread; archive-toggle row action. | Lucide `archiveArrowUp` (`icons/archive-arrow-up.svg`) |
| `action.stop` | Stop the active model Turn, Run, or shell; labeled controls distinguish the scope. | Lucide `square` (`icons/square.svg`) |
| `work.backgroundPlacement` | A running execution's committed background placement. Display only; use `action.shellBackground` for the move action. | Dedicated placement glyph |
| `action.shellBackground` | Move a running shell to background execution. | Lucide `arrowRight` (`icons/arrow-right.svg`) |
| `action.refresh` | Request a fresh read of the displayed section for its owner. | Lucide `refreshCw` (`icons/refresh-cw.svg`) |
| `status.readOnly` | Mark a read-only access state alongside its label. | Lucide `lock` (`icons/lock.svg`) |
| `action.retry` | Retry a recoverable Run; recovery and Analytics controls. | Lucide `refreshCw` (`icons/refresh-cw.svg`) |
| `action.delete` | Delete a Thread after its exact preview is confirmed, or remove a schedule after confirmation; destructive last row-menu item. | Lucide `trash` (`icons/trash.svg`) |
| `action.power` | Turn a schedule on or off. | `power` |
| `action.editTags` | Open the tag editor for a Thread from any shared row menu. | Lucide `tag` (`icons/tag.svg`) |
| `row.menu` | Open a row’s action menu in the sidebar. | Lucide `ellipsisVertical` (`icons/ellipsis-vertical.svg`) |
| `path.ancestors` | Open the menu of collapsed filesystem ancestors in a path breadcrumb. | Lucide `more` (`icons/ellipsis-vertical.svg`) |
| `path.separator` | Separate successive filesystem path segments; decorative, not a control. | Lucide `chevronRight` (`icons/chevron-right.svg`) |
| `output.copy` | Copy a command or output to the clipboard. | Lucide `copy` (`icons/copy.svg`) |
| `output.copied` | Confirm a successful clipboard copy. | Lucide `check` (`icons/check.svg`) |
| `output.wrap` | Toggle line wrapping in inline shell output. | Lucide `textWrap` (`icons/text-wrap.svg`) |
| `output.format` | Toggle formatted rendering of inline shell output; off shows raw text. | Lucide `code` (`icons/code.svg`) |
| `output.openDetails` | Open the shell execution in the Activity panel. | Lucide `panelRightOpen` (`icons/panel-right-open.svg`) |
| `menu.checked` | Show that a toggle item in a menu (`menuitemcheckbox`) is on. | Lucide `check` (`icons/check.svg`) |
| `composer.modelMenu` | Show that the composer model control opens its picker. | Lucide `chevronDown` (`icons/chevron-down.svg`) |
| `settings.picker` | Show that a setting value opens its picker. | Lucide `chevronDown` (`icons/chevron-down.svg`) |
| `composer.addAttachment` | Open the native composer image picker. | Lucide `plus` (`icons/plus.svg`) |
| `composer.removeAttachment` | Remove one draft image thumbnail from the composer before sending. | Lucide `x` (`icons/x.svg`) |
| `thread.create` | Create a new Thread from the sidebar. | Lucide `plus` (`icons/plus.svg`) |
| `thread.search` | Find a Thread in the sidebar list. | Lucide `search` (`icons/search.svg`) |
| `settings.applicationPanel` | Open or close the application Settings panel from the main header. | Lucide `settings` (`icons/settings.svg`) |
| `nav.conversation` | Navigate to Conversation. | Lucide `messageCircle` (`icons/message-circle.svg`) |
| `nav.inbox` | Navigate to Inbox. | Lucide `inbox` (`icons/inbox.svg`) |
| `nav.apps` | Navigate to Apps from the More menu. | Lucide `layoutGrid` (`icons/layout-grid.svg`) |
| `nav.branches` | Navigate to Branches from the app navigation More menu. | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `nav.analytics` | Navigate to Analytics from the More menu. | Lucide `chartNoAxesColumnIncreasing` (`icons/chart-no-axes-column-increasing.svg`) |
| `nav.settings` | Navigate to Settings from the More menu. | Lucide `settings` (`icons/settings.svg`) |
| `nav.openThreadList` | Open the phone Thread-list drawer. | Lucide `menu` (`icons/menu.svg`) |
| `nav.more` | Open the phone More navigation menu. | Lucide `menu` (`icons/menu.svg`) |
| `panel.back` | Return to the screen before: from panel detail to its tab list, from a phone's Branches comparison, from an App's page on a phone. | Lucide `arrowLeft` (`icons/arrow-left.svg`) |
| `panel.work` | Open conversation activity. | Lucide `squareTerminal` (`icons/square-terminal.svg`) |
| `panel.reply_needed` | Identify a request this Thread should answer. | Lucide `inbox` (`icons/reply.svg`) |
| `panel.awaiting_reply` | Identify a request awaiting another recipient. | Lucide `send` (`icons/hourglass.svg`) |
| `panel.information` | Open Thread analytics. | Lucide `info` (`icons/info.svg`) |
| `artifact.image` | Identify an artifact with a stored image MIME. | Lucide `image` (`icons/image.svg`) |
| `artifact.text` | Identify an artifact with a stored text MIME. | Lucide `fileText` (`icons/file-text.svg`) |
| `artifact.pdf` | Identify an artifact with a stored PDF MIME. | Lucide `fileText` (`icons/file-text.svg`) |
| `artifact.unknown` | Identify an artifact without a recognized stored MIME. | Lucide `file` (`icons/file.svg`) |
| `list.openDetail` | Indicates that activating the whole list row opens its detail view. | Lucide `chevronRight` (`icons/chevron-right.svg`) |
| `list.chosen` | Marks the chosen row of a single-choice list (ListRow `choice` target); the row button's `aria-pressed` carries the state. | Lucide `check` (`icons/check.svg`) |
| `connection.item` | Identifies a configured connection in a list. | Lucide `plug` (`icons/plug.svg`) |
| `artifact.detail` | Open artifact details in the current panel. | Lucide `chevronRight` (`icons/chevron-right.svg`) |
| `artifact.reveal` | Reveal the artifact in its local parent folder. | Lucide `folderOpen` (`icons/folder-open.svg`) |
| `artifact.download` | Save a file to this device: in a file's frame, an artifact row and the image viewer. | Lucide `download` (`icons/download.svg`) |
| `settings.appearance` | Identify Appearance settings. | Lucide `palette` (`icons/palette.svg`) |
| `settings.general` | Identify the General settings section. | Lucide `settings` (`icons/settings.svg`) |
| `settings.connections` | Identify the Connections settings section. | Lucide `plug` (`icons/plug.svg`) |
| `settings.storage` | Identify the Storage settings section. | Lucide `fileText` (`icons/file-text.svg`) |
| `settings.index` | Identify the Index settings section. | Lucide `database` (`icons/database.svg`) |
| `settings.agent` | Identify instruction and documentation settings. | Lucide `fileText` (`icons/file-text.svg`) |
| `settings.studio` | Identify the Studio settings section. | Lucide `settings` (`icons/settings.svg`) |
| `analytics.overview` | Identify Analytics overview. | Lucide `chartNoAxesColumnIncreasing` (`icons/chart-no-axes-column-increasing.svg`) |
| `analytics.tokens` | Identify token-usage analytics. | Lucide `layers` (`icons/layers.svg`) |
| `analytics.compaction` | Identify compaction analytics. | Lucide `refreshCw` (`icons/refresh-cw.svg`) |
| `analytics.threads` | Identify Thread analytics. | Lucide `network` (`icons/network.svg`) |
| `analytics.storage` | Identify storage analytics. | Lucide `database` (`icons/database.svg`) |
| `analytics.memory` | Identify memory analytics. | Lucide `box` (`icons/box.svg`) |
| `analytics.index` | Identify index analytics. | Lucide `search` (`icons/search.svg`) |
| `request.direction` | Separate sender and recipient in request details. | Lucide `arrowRight` (`icons/arrow-right.svg`) |
| `empty.apps` | Empty Apps catalog state. | Lucide `layoutGrid` (`icons/layout-grid.svg`) |
| `empty.threadArchive` | No archived Threads or archived Thread matches. | Lucide `network` (`icons/network.svg`) |
| `empty.organizationItems` | No matching organization tags or directories. | Lucide `network` (`icons/network.svg`) |
| `empty.inbox` | Empty Inbox state. | Lucide `inbox` (`icons/inbox.svg`) |
| `empty.noThread` | No Thread is selected for Conversation. | Lucide `messageCircle` (`icons/message-circle.svg`) |
| `empty.conversation` | The selected Conversation has no messages yet. | Lucide `messageCircle` (`icons/message-circle.svg`) |
| `empty.branches` | No branches are available for the selected Thread. | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `empty.panelReplies` | Compact empty state of the Reply needed tab. | Lucide `reply` (`icons/reply.svg`) |
| `empty.panelAwaiting` | Compact empty state of the Awaiting reply tab. | Lucide `hourglass` (`icons/hourglass.svg`) |
| `empty.panelAttachments` | Compact empty state of the Possessions (attachments) tab. | Lucide `paperclip` (`icons/paperclip.svg`) |
| `empty.panelArtifacts` | No saved artifacts in the right panel. | Lucide `box` |
| `empty.panelContextCommands` | No saved Context Commands in the right panel. | Lucide `square-terminal` |
| `empty.panelServices` | No saved service definitions in the right panel. | Lucide `power` |
| `empty.panelSchedules` | No saved schedule definitions in the right panel. | Lucide `clock` |
| `empty.panelRunning` | No running work in the right panel. | Lucide `square-terminal` |
| `empty.panelPending` | No pending delivery work in the right panel. | Lucide `hourglass` |
| `empty.panelCompactions` | Compact empty state of the compaction history in the panel's information tab. | Lucide `refreshCw` (`icons/refresh-cw.svg`) |
| `work.group` | Expand or identify a grouped set of work records. | Lucide `layers` (`icons/layers.svg`) |
| `work.command` | Identify a command shown in the details pane. | Lucide `squareTerminal` (`icons/square-terminal.svg`) |
| `work.execution` | Default mark for a generic execution/work row. | Lucide `box` (`icons/box.svg`) |
| `work.notification` | Identify a notification or activity record in Conversation. | Lucide `inbox` (`icons/inbox.svg`) |
| `conversation.outputLimit` | Identify a provider output-limit stop notice in Conversation. | Lucide `info` (`icons/info.svg`) |
| `work.unsupported` | Identify an unsupported or unavailable work record. | Lucide `fileText` (`icons/file-text.svg`) |
| `work.tool` | Identify a tool call, result, or compressed tool record. | Lucide `box` (`icons/box.svg`) |
| `work.reasoning` | Identify reasoning metadata without exposing its content. | Lucide `bot` (`icons/bot.svg`) |
| `work.interruption` | Identify an interruption/problem record. | Lucide `x` (`icons/x.svg`) |
| `work.terminal` | Identify a terminal command or shell work record. | Lucide `squareTerminal` (`icons/square-terminal.svg`) |
| `status.complete` | Completed status mark. | Retained approved status mark |
| `status.failed` | Failed status mark. | Retained approved status mark |
| `message.user` | Identify a person as a message sender. | Lucide `userRound` (`icons/user-round.svg`) |
| `composer.send` | Send the composed message. | Lucide `send` (`icons/send.svg`) |
| `app.open` | Open an App card. | Lucide `arrowRight` (`icons/arrow-right.svg`) |
| `branch.listItem` | Identify a branch row in Branches. | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `branch.rewindFromMessage` | Open a saved message as the Branch or Rewind point. | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `branch.mark` | Identify a branch link on a Conversation row. | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `summary.details` | Expand summary details in the Conversation. | Lucide `layers` (`icons/layers.svg`) |
| `tab.close` | Close an application tab. | Lucide `x` (`icons/x.svg`) |
| `tab.add` | Add an application tab. | Lucide `plus` (`icons/plus.svg`) |
| `viewer.previous` | Show the previous image in the image viewer. | Lucide `arrowLeft` (`icons/arrow-left.svg`) |
| `viewer.next` | Show the next image in the image viewer. | Lucide `arrowRight` (`icons/arrow-right.svg`) |
| `viewer.zoomIn` | Enlarge the image in the image viewer. | Lucide `plus` (`icons/plus.svg`) |
| `viewer.zoomOut` | Reduce the image in the image viewer toward its fitted size. | Lucide `minus` |

Styles are colocated in `system/components/Icon/style.css`.

Styles: style.css in this directory

- `panel.attachment`: the Possessions tab and its attachment rows; denotes a saved attachment, not a download.

Sidebar and shared state roles (Orca sidebar and Lucide semantics):
- `status.running`: in-progress Thread or shell (open rotating arc; stationary when motion is reduced).
- `status.error`: Thread recovery or failure, or an App with errors (circle and exclamation).
- `status.waiting`: a Run inside its own wait (circle and center dot).
- `status.awaiting`: needs a human answer (circle help; same outer diameter as every StatusMark).
- `status.complete`: completed (circle check), and `status.failed`: failed (circle alert); all use the same outer diameter.
- `status.idle`: no Thread action needed (empty circle for completed, stopped and idle).
- `thread.pinned`: the pin action.
- `thread.children`: the child disclosure and count.
- `sidebar.filter`: opens list filter controls.
- `settings.close`: dismisses a local control or surface; rendered as `cross`. It is not top-level Settings navigation.

- `group.expand`: right-facing disclosure chevron for a sidebar band (Pinned, All or Archive) or a History Work group. History Work rotates it down when open, in the same leading slot.
- `group.collapse`: collapse one sidebar band (Pinned, All or Archive); down-facing chevron.

| `thread.rename` | Edit a Thread title. | Lucide `pencil` (`icons/pencil.svg`) |

- `panel.threadSettings`: the editable settings for the selected Thread, not application settings.

- `analytics.previousBucket` / `analytics.nextBucket`: choose the earlier / later chart bucket.

For an icon beside a visible label, center the icon on the label's capital height, not its line box. Give the text item `data-icon-label` in the shared, center-aligned row. The shared Icon CSS trims the text box to `cap alphabetic`; browsers without text-box trimming keep the normal line-box alignment. Do not nudge individual icons or apply the rule to icon-only controls or stacked icon-over-text navigation.

Action menu roles: `action.cancel` (cross), `thread.move` (tree),
`thread.markRead` (check), `thread.markUnread` (circle), `thread.directory`
(open folder), and `sidebar.moreFilters` (down chevron).

## Glyph sources

Lucide symbols are inline SVG paths from the official `lucide-icons/lucide` repository at release 1.84.0 (`icons/*.svg`); see the upstream license notices below. `index.tsx` names the copy with a `Third-party material:` marker line, which puts Lucide's notice into the release notice and package list (`tools/notice-sources/copied.json`, Studio #622); a new copied source needs its own marker and reviewed entry. Existing stroke width (1.7), round caps/joins and 24px viewBox are supplied by Icon styles. No runtime icon package is used.

| Glyph | Source / decision |
| --- | --- |
| `reply` | Lucide `reply` (`icons/reply.svg`) |
| `hourglass` | Lucide `hourglass` (`icons/hourglass.svg`) |
| `info` | Lucide `info` (`icons/info.svg`) |
| `circleArc` | Retained approved status mark |
| `circleWait` | Retained approved status mark |
| `circleHelp` | Retained approved status mark |
| `circleCheck` | Retained approved status mark |
| `circleAlert` | Retained approved status mark |
| `dot` | Retained approved status mark |
| `circle` | Retained approved status mark |
| `pin` | Lucide `pin` (`icons/pin.svg`) |
| `chevronLeft` | Lucide `chevronLeft` (`icons/chevron-left.svg`) |
| `chevronRight` | Lucide `chevronRight` (`icons/chevron-right.svg`) |
| `chevronDown` | Lucide `chevronDown` (`icons/chevron-down.svg`) |
| `filter` | Lucide `funnel` (`icons/funnel.svg`) |
| `pencil` | Lucide `pencil` (`icons/pencil.svg`) |
| `attachment` | Lucide `paperclip` (`icons/paperclip.svg`) |
| `web` | Lucide `globe` (`icons/globe.svg`) |
| `compacted` | Retained custom glyph: no Lucide symbol means compaction |
| `git` | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `bot` | Lucide `bot` (`icons/bot.svg`) |
| `user` | Lucide `userRound` (`icons/user-round.svg`) |
| `chat` | Lucide `messageCircle` (`icons/message-circle.svg`) |
| `inbox` | Lucide `inbox` (`icons/inbox.svg`) |
| `term` | Lucide `squareTerminal` (`icons/square-terminal.svg`) |
| `cross` | Lucide `x` (`icons/x.svg`) |
| `copy` | Lucide `copy` (`icons/copy.svg`) |
| `brackets` | Lucide `code` (`icons/code.svg`) |
| `wrap` | Lucide `textWrap` (`icons/text-wrap.svg`) |
| `openPanel` | Lucide `panelRightOpen` (`icons/panel-right-open.svg`) |
| `check` | Lucide `check` (`icons/check.svg`) |
| `search` | Lucide `search` (`icons/search.svg`) |
| `gear` | Lucide `settings` (`icons/settings.svg`) |
| `plus` | Lucide `plus` (`icons/plus.svg`) |
| `send` | Lucide `send` (`icons/send.svg`) |
| `tree` | Lucide `network` (`icons/network.svg`) |
| `tag` | Lucide `tag` (`icons/tag.svg`) |
| `arrow` | Lucide `arrowRight` (`icons/arrow-right.svg`) |
| `arrow-left` | Lucide `arrowLeft` (`icons/arrow-left.svg`) |
| `clock` | Lucide `clock` (`icons/clock.svg`) |
| `square` | Lucide `square` (`icons/square.svg`), filled for Stop |
| `retry` | Lucide `refreshCw` (`icons/refresh-cw.svg`) |
| `layers` | Lucide `layers` (`icons/layers.svg`) |
| `menu` | Lucide `menu` (`icons/menu.svg`) |
| `more` | Lucide `ellipsisVertical` (`icons/ellipsis-vertical.svg`) |
| `branch` | Lucide `gitBranch` (`icons/git-branch.svg`) |
| `apps` | Lucide `layoutGrid` (`icons/layout-grid.svg`) |
| `chart` | Lucide `chartNoAxesColumnIncreasing` (`icons/chart-no-axes-column-increasing.svg`) |
| `plug` | Lucide `plug` (`icons/plug.svg`) |
| `play` | Lucide `play` (`icons/play.svg`) |
| `cube` | Lucide `box` (`icons/box.svg`) |
| `database` | Lucide `database` (`icons/database.svg`) |
| `image` | Lucide `image` (`icons/image.svg`) |
| `pdf` | Lucide `fileText` (`icons/file-text.svg`) |
| `folderOpen` | Lucide `folderOpen` (`icons/folder-open.svg`) |
| `document` | Lucide `file` (`icons/file.svg`) |
| `chevron` | Lucide `chevronRight` (`icons/chevron-right.svg`) |
| `file` | Lucide `fileText` (`icons/file-text.svg`) |
| `palette` | Lucide `palette` (`icons/palette.svg`) |
| `archive` | Lucide `archive` (`icons/archive.svg`) |
| `archiveRestore` | Lucide `archiveArrowUp` (`icons/archive-arrow-up.svg`) |
| `trash` | Lucide `trash` (`icons/trash.svg`) |

### Lucide license notices

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

`panel.outputs` identifies the Outputs tab (artifacts and attachments), not an archive action.

For a small status beside a larger title (Conversation header: mark and status word after the title), the lane element carries `data-cap-lane`: the lane aligns on the title baseline, so the status word shares it, and the mark's centre sits on the title's capital-height centre by the shared `--title-cap` offset (see the Icon style). This is the only cross-size pair; same-size pairs use `data-icon-label`. Do not add per-screen offsets.

`document.openInTab` places a Conversation in its own tab. `document.openTabs` opens the list of all Conversation tabs.

`document.openRight` places a Conversation in a new column to the right.
`document.openBelow` places a Conversation in a new pane below.
`document.mergeColumns` returns the open Conversations to one column.
The open-right icon is an outlined square divided down the middle; return to one
column uses the same outline without the divider. Neither uses a chevron.

`document.moveTabLeft` and `document.moveTabRight` reorder a tab one position
in the shown strip. `document.moveTabNext` moves it to the next shown strip;
its framed arrow is distinct from returning to one column.
