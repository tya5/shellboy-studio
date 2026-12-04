# AppCard

- **Use for:** Show one app library entry, its folder and bound Thread; the app title is the primary link to open it, with named-instance links kept separately operable.
- **Do not use for:** For an open app's page use AppFrame; for a Thread summary use the sidebar ThreadItem.
- **Why:** A stretched title link makes the card surface navigable without nested links or a card click handler.
- **Source:** [Studio Apps design](../../../../../../docs/design/apps.md); [Bootstrap 5.3 Stretched link](https://getbootstrap.com/docs/5.3/helpers/stretched-link/); [Inclusive Components: Cards](https://inclusive-components.design/cards/)

Keep the title heading and its primary native link before the sibling instance links in DOM order. The app title is the one primary native link. Its stretched pseudo-element covers the card; named-instance links remain sibling anchors layered above it and independently focusable. The folder name is shown only when it differs from the title ignoring case. Bound Thread context remains visible.

Styles: style.css in this directory

The title link stretches across the card. Other interactive descendants sit above that overlay, so links, disclosure summaries and form controls receive their own pointer input.
