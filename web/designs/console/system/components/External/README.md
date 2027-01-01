# External

- **Use for:** A standalone link to a page outside Studio: a guide, a provider's key page. It opens a new tab, so the work in Studio stays.
- **Do not use for:** A page of Studio (`.nav-link` with `formatRoute`), a link inside a message, or an action (Button).

The look is `.nav-link`: accent text, underlined on hover and focus, no icon, at least `size-touch` high at phone width. `name` is the accessible name when several links on a page show the same words; it starts with the visible words (WCAG 2.5.3).

A Section draws one in its heading through `headingAction: { kind: "external" }` ([Section README](../../section/README.md)). Addresses of the guides come from `ui-core/src/guide-links.ts`, never from a screen.
