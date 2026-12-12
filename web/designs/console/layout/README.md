# Console layouts (Studio #435)

The built-in layout is `default.json`. The Console uses the same binding and
rendering path for it and for alternate version 1 documents, irrespective of
the theme. The app reads the independent browser layout preference at mount;
absence selects the built-in document. There is no editor, import control,
model-written file access, or watch in phase 1.

- Use the five required region names: `leftSidebar`, `rightSidebar`, `main`,
  `header`, and `footer`. Each contains an ordered array of nodes.
- A leaf is `{ "part": "..." }`; a container is `{ "container": "...",
  "children": [...] }`. `tabs`, `horizontal`, and `vertical` are schema
  vocabulary. The Console implements the inspector tabs in phase 1. The list
  containers and `app` are reserved, not executable Console parts.
- Currently the Console requires each of its default parts exactly once in its
  supported region. Reorder the sidebar leaves or inspector tabs by changing
  their list order. Stable tab IDs keep actions and focus independent of order.
- No colours, fonts, CSS, sizes, context identifiers or actions belong in the
  file. Chrome retains the sidebar drawers, inspector sheet, widths, collapse,
  splitters, and navigation. Each inspector gets the exact active handle's
  `ThreadContext` and uses the existing qualified leases and actions.
- A document is limited to 32 KiB of UTF-8, 64 nodes and two levels of containers.
  Invalid or unsupported documents are rejected as a whole before rendering.
  Studio displays a localized reason above the shell and uses the bundled
  default. **Use default design** clears just the layout preference, from that
  banner or Settings > Appearance; it does not reset theme or widths.

Precedents: [VS Code named views](https://code.visualstudio.com/docs/configure/custom-layout)
for host-controlled regions, [WAI-ARIA APG Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
for the inspector. See [#411](https://github.com/tya5/shellboy-studio/issues/411)
for the accepted layout boundary.
