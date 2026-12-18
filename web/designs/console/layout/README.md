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
  default. A valid document with an unavailable App renders a notice only in that slot. **Use default design** clears just the layout preference, from that
  banner or Settings > Appearance; it does not reset theme or widths.

Precedents: [VS Code named views](https://code.visualstudio.com/docs/configure/custom-layout)
for host-controlled regions, [WAI-ARIA APG Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
for the inspector. See [#411](https://github.com/tya5/shellboy-studio/issues/411)
for the accepted layout boundary.

## Sidebar catalogue (#441, #442)

The bundled layout places `awaiting`, local `thread-tools` and `thread-list`,
and `remote-thread-list`, in that order. The remote section appears only for
the one enrolled owner currently supplied by the bridge. When absent from an
authored layout, it is placed immediately after the local list; omitted
`awaiting` stays leading. The retired `owner-picker` placement no longer
renders. Layout files never supply endpoint or action authority.

Each section binds one exact OwnerContext. Local and remote disclosure are
independent; the local list starts open and the remote list starts closed.
Use the existing ThreadGroup sidebar disclosure (Apple HIG list section
headers and WAI-ARIA APG Disclosure) and existing qualified Thread rows. No
merged list or ordering across owners. Register composition in the catalogue,
not in App.tsx. N-upstream enrollment is #444.

## App placement (#575)

An App leaf is a frameless top-level section: Studio adds no header, title or
disclosure, and what the App draws is all it shows. The left sidebar's Threads
section is the fixed heading ("Threads", `h2#sidebar-thread-list-heading`, focus
target kept) with its selection menu plus `thread-tools`, `thread-list` and
`remote-thread-list`. `SidebarParts` renders it through `Region`'s `runs`:
each run of adjacent Threads parts is one `[data-sidebar-section="threads"]`
element, and the heading belongs to the run holding the first Threads part in
document order (a later run has none; layout validation is unchanged). An App,
`awaiting` or a container between Threads parts starts a new run. `AppSidebar`
no longer renders the heading, so a first-position App sits above it, under the
fixed destinations.

Position-dependent rendering, per region (inventory): the left sidebar lifts Apps
that follow every other leaf (no containers) into the pinned `ShellPriority`
slot, which keeps nav, heading and search at their required space; every other
left-sidebar App renders inline in the scrolling flow. The right sidebar and main
render an App inline where it is placed, with no pinned form (main only adds the
`.main-region` wrapper once any node is not a plain part). The footer pins its
Apps by region, after `connection-status`. The witness
(`test/sidebar-app-containment.test.tsx`) covers an App at the first, a middle
and the trailing position.

## Containers (#445)

The region catalogue admits the complete tree before mounting anything. Left
sidebar, right sidebar and main support horizontal, vertical and tabs nodes
with up to two container levels, including App leaves. Required parts remain
unique. The default file keeps its existing sidebar and inspector controls.
The shell owns sizing and scrolling: horizontal children share available width
and stack in authored order on narrow frames; tabs retain keyboard navigation
and never become stacks. Layouts cannot set sizes or resize handles.
