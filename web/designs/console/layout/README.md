# Console layouts (Studio #435 and #439)

The built-in layout is `default.json`. The Console uses the same binding and
rendering path for it and for alternate version 1 documents, irrespective of
the theme. The app reads the independent browser layout preference at mount;
absence selects the built-in document. A saved file from `studio/layouts` is
read and validated again on each browser load. There is no editor or watcher.

- Use the five required region names: `leftSidebar`, `rightSidebar`, `main`,
  `header`, and `footer`. Each contains an ordered array of nodes.
- A leaf is `{ "part": "..." }`; a container is `{ "container": "...",
  "children": [...] }`. `tabs`, `horizontal`, and `vertical` compose the left sidebar, right sidebar and main. Installed `app` leaves can be placed in those regions or follow the fixed footer part. The host owns their compact and regular heights, and validates the exact owning Thread before mounting the same sandboxed frame used in Apps.
- The Console requires each shell part exactly once in its supported region,
  with the sidebar placement rules below. Reorder the sidebar leaves or inspector tabs by changing
  their list order. Stable tab IDs keep actions and focus independent of order.
- Do not put colours, fonts, CSS, arbitrary sizes, owner URLs, or actions in
  the file. An App leaf names a registered artifact and its expected Thread. Chrome retains the sidebar drawers, inspector sheet, widths, collapse,
  splitters, and navigation. Each inspector gets the exact active handle's
  `ThreadContext` and uses the existing qualified leases and actions.
- A document is limited to 32 KiB of UTF-8, 64 nodes and two levels of containers.
  Invalid or unsupported documents are rejected as a whole before rendering.
  Studio displays a localized reason above the shell and uses the bundled
  default. The first wrong entry is named by its path and field
  (`regions.main[1].params`), in the words of VS Code's JSON diagnostics (#732);
  the shape check (`ui-core/src/layout.ts`) and this directory's arrangement check
  return the same `LayoutRejection`, and `ui-core/src/layout-words.ts` words it. A valid document with an unavailable App renders a notice only in that slot. **Use default design** clears just the layout preference, from that
  banner or Settings > Appearance; it does not reset theme or widths.

Precedents: [VS Code named views](https://code.visualstudio.com/docs/configure/custom-layout)
for host-controlled regions, [WAI-ARIA APG Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
for the inspector. See [#411](https://github.com/tya5/shellboy-studio/issues/411)
for the accepted layout boundary.

## Sidebar catalogue (#441, #442)

The bundled layout places local `thread-tools`, `awaiting`, local `thread-list`,
and `remote-thread-list`, in that order. The remote section appears only for
the one enrolled owner currently supplied by the bridge. When absent from an
authored layout, it is placed immediately after the local list; an omitted
`awaiting` is placed immediately after `thread-tools` (#609): the section comes
with the first hello, so it stands below the tools and nothing drawn before it
moves. An authored placement is kept as it is. The retired `owner-picker` placement no longer
renders. Layout files never supply endpoint or action authority.

Each section binds one exact OwnerContext. While a remote owner is enrolled,
each section is headed by its machine's level 1 [ThreadGroup](../system/components/ThreadGroup/README.md)
strip (#600, form A of #654); local and remote disclosure are independent, the local list starts
open and the remote list starts closed. With no enrolled owner the local
section has no level and is always open. Both sections, and Needs you, draw their rows with the one
`OwnerThreadList` from each owner's adapter (#654); sidebar composition does not use Section. No
merged list or ordering across owners. Register composition in the catalogue,
not in App.tsx. N-upstream enrollment is #444.

## App placement (#575)

An App leaf is a frameless top-level section: Studio adds no header, title or
disclosure, and what the App draws is all it shows. The left sidebar's Threads
section is the fixed heading ("Threads", `h2#sidebar-thread-list-heading`, focus
target kept) with its selection menu plus `thread-tools`, `thread-list` and
`remote-thread-list`. `SidebarParts` renders it through `Region`'s `runs`.
A **scope** is the top-level region or one branch of a tabs container. In each
scope the first contiguous run of Threads parts is that scope's Threads section
(`[data-sidebar-section="threads"]`) and gets the heading and selection menu; a
later run in the same scope has none. An App, `awaiting` or a container between
Threads parts starts a new run. So a tab page that holds Threads parts shows the
heading at the top of its own run, and switching tabs never leaves Threads parts
without their heading; a page without Threads parts has no heading. Layout
validation is unchanged. `AppSidebar` no longer renders the heading, so a
first-position App sits above it, under the fixed destinations.

Only an exposed scope renders its heading (`visible && active`; inactive tab pages
that stay mounted are hidden and render none). `#sidebar-thread-list-heading` and
the leading shell extent belong to one heading at a time: the top-level scope's when
it has a Threads run, otherwise the heading of the first tabs container that holds
Threads parts (one of its pages is exposed at a time). Any other heading renders
without the id. Focus: `visibleFocusTarget` skips a heading that is not exposed,
and when no Threads heading is exposed (the active tab has none, or the list is
hidden) the fallback falls through exactly as it does when the list is hidden;
`App.tsx` adds no fallback of its own.

Position-dependent rendering, per region (inventory): the left sidebar lifts Apps
that follow every other leaf (no containers) into the pinned `ShellPriority`
slot, which keeps nav, heading and search at their required space; every other
left-sidebar App renders inline in the scrolling flow. The right sidebar and main
render an App inline where it is placed, with no pinned form (main only adds the
`.main-region` wrapper once any node is not a plain part). The footer pins its
Apps by region, after `connection-status`. The witness
(`test/sidebar-app-containment.test.tsx`) covers an App at the first, a middle
and the trailing position.

## Collapsed rail (#581)

Collapsing the left sidebar (desktop, width 900px and up) leaves a rail that shows
only the brand mark, the fixed destinations and the toggle. Every arrangeable
`leftSidebar` part is region content, whatever its kind (Threads parts, `awaiting`,
an App, a container or a tab page), and lives in one of two containers: `.side-region`
(everything after `nav.nav` in `.side-middle`, rendered by `AppSidebarContent`) and the
pinned App slot (`.shell-app-slots`, hidden through `appsHidden` under the same
condition). The rail hides those containers: one rule, `.nav-collapsed .side-region`,
in the rail block of `layout.css`, plus the pinned slot's own `hidden` attribute. It
never names a part class, so a new part kind is hidden without a CSS change; do not add
one to the rail list. Expanding shows them unchanged, and the phone drawer is not a rail
and is unaffected. A new rail presentation of an App (an icon, say) would be a new look
and needs a mock and the user's OK. Witness: `test/sidebar-collapsed.test.tsx`.

## Containers (#445)

The region catalogue admits the complete tree before mounting anything. Left
sidebar, right sidebar and main support horizontal, vertical and tabs nodes
with up to two container levels, including App leaves. Required parts remain
unique. The default file keeps its existing sidebar and inspector controls.
The shell owns sizing and scrolling: horizontal children share available width
and stack in authored order on narrow frames (app width below 900px); tabs retain
keyboard navigation and never become stacks. In either sidebar, horizontal children
share a row only while each is at least `size-sidebar-cell-min` (260px) wide: the
others take the next row in authored order, all cells keep one width, and an odd last
one leaves the place beside it empty (#735). That is one rule in `system/layout.css`,
decided by the width the sidebar has, not by a count of children or a breakpoint; the
main area always keeps one row. A row in a bounded sidebar may be lower than its
content, so a long tab page scrolls itself and an App beside it stays whole. Crossing
the switch only moves the boxes: nothing is mounted again. Witness:
`npm run check:sidebar-rows` (real Chrome, run by hand; not part of CI). Layouts cannot set sizes or resize handles. A right
sidebar whose panels sit in one tab group, however wrapped, is bounded: the tab page
scrolls. Any other right sidebar is a stack: panels and tab groups keep their own
height and the sidebar scrolls (#733).

For a placed App, Conversation selection is screen context, not launch identity
(#717). Left, main and footer places already live outside the Conversation. The
right sidebar Region lives beside the pane hosts, and only its built-in pages
are keyed to the selected Thread. Do not use a binding key for a Region or move
an iframe between panes. An unchanged placement hears `screen.onChange` through
its existing relay. Leaving the Conversation removes the right-sidebar place;
the compact sheet retains the App on close and reopen (#718). Crossing the
dock/sheet breakpoint may end the session.
