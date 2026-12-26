# AppCard

- **Use for:** Show one app library entry, its folder and bound Thread. A single stretched title link opens the app, or hands off to the shared launch form when parameters are declared.
- **Do not use for:** An open app page (use AppFrame) or a Thread summary (use the sidebar ThreadItem).
- **Source:** [Studio Apps design](../../../../../../docs/design/apps.md); [Bootstrap Stretched link](https://getbootstrap.com/docs/5.3/helpers/stretched-link/).

Keep the title as the card's only interactive target. When enabled, its link preserves native navigation for modified clicks; the optional activation callback hands the opener to the shared launch sheet for focus return. While the card is opening, or while its owner has not confirmed the row with the current Core instance (a kept list over a loss or a restart, Studio #679), the title is exposed as a disabled link without a destination; both ordinary and modified activation are unavailable. The folder name is shown only when it differs from the title ignoring case; bound Thread context remains visible.

Styles: style.css in this directory
