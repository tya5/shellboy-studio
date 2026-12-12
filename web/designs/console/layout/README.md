# Console layouts (Studio #435 and #439)

The built-in layout is `default.json`. The Console uses the same binding and
rendering path for it and for alternate version 1 documents, irrespective of
the theme. The app reads the independent browser layout preference at mount;
absence selects the built-in document. A saved file from `studio/layouts` is
read and validated again on each browser load. There is no editor or watcher.

- Use the five required region names: `leftSidebar`, `rightSidebar`, `main`,
  `header`, and `footer`. Each contains an ordered array of nodes.
- A leaf is `{ "part": "..." }`; a container is `{ "container": "...",
  "children": [...] }`. `tabs`, `horizontal`, and `vertical` are schema
  vocabulary. The Console implements the inspector tabs in phase 1. List containers are reserved. Up to two installed `app` leaves can follow the fixed sidebar or footer parts. The host owns their compact and regular heights, and validates the exact owning Thread before mounting the same sandboxed frame used in Apps.
- Currently the Console requires each of its default parts exactly once in its
  supported region. Reorder the sidebar leaves or inspector tabs by changing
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
