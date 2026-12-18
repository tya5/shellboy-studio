# ConversationCharacter

- **Use for:** The character slot of both Conversation footer rows (`ConversationRow`: the status row and the held row). The tile colour comes from the state token: `accent` running, `wait` awaiting, `bad` recovery or failed, `muted` idle, waiting and held.
- **Do not use for:** Use Message's avatar for senders and StatusMark for a semantic state in lists and headers.
- **Why:** Keep the existing artwork and staggered hops, with each dot animated by its own HTML wrapper rather than an SVG root, and one mounted element per row.
- **Source:** [Studio Conversation status artwork](../../README.md#conversation-status-artwork), [Studio #539](https://github.com/tya5/shellboy-studio/issues/539)

Decorative (`aria-hidden`); the row gives it the state word as an accessible name. Props are `name` (thinking, ask, error, neutral), `running` and `tone`.

All four artworks are inlined from the tracked 24 px SVGs, one source each. Their baked teal tile is rendered with `fill="none"`; the tile is the root's CSS `background-color` from the existing state tokens, with the artwork's 50/390 corner radius. The root element stays mounted when the artwork, tone or running state changes.

The thinking dots remain in separate, overlaid SVGs, each inside a same-size HTML wrapper. The parent owns the running state and the wrappers animate with CSS keyframes, transform only, without duplicate state attributes and without timers or frames (Studio #144; compositor-friendly transform pattern from the web.dev Animations guide). Running keeps the 1.2s hop and 150ms stagger; `will-change` is applied only under no-preference motion. Waiting, held and reduced-motion views keep the dots still.

## Bubble colour

The bubble outline uses `logo-bright` (the approved cream) in light colour schemes. Cream fails 3:1 against the dark themes' tiles, so dark colour schemes use the existing `bg` token (`light-dark()` on the theme's `color-scheme`; older engines keep cream). No new colour token.

| Theme | Bubble | `accent` | `wait` | `bad` | `muted` |
| --- | --- | --- | --- | --- | --- |
| Light | `logo-bright` #FEF2D1 | 5.32:1 | 6.36:1 | 5.80:1 | 5.73:1 |
| Console (dark) | `bg` #0a1220 | 8.75:1 | 11.23:1 | 6.78:1 | 8.43:1 |
| Terminal (dark) | `bg` #000000 | 12.05:1 | 15.93:1 | 7.80:1 | 8.33:1 |

For comparison, cream on the dark tiles: Console 1.92 / 1.50 / 2.48 / 2.00, Terminal 1.56 / 1.18 / 2.41 / 2.26 (all below 3:1). Ratios are WCAG 2 relative luminance from `tokens.json`.

Styles: style.css in this directory
