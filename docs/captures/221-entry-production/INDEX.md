# Studio #221: Team entry A, branch 1

Captured `d87691755b0d612d052df3413471e0669d4541fd`, tree `eccae9fc48ede8863e9a94c6f715dda6db684726`, using [green exact-tip Checks](https://github.com/tya5/shellboy-studio/actions/runs/46334080353). The 16 links below are unmodified viewport PNGs at 1x. Desktop is 1440 x 900; phone emulation is 390 x 844.

| State | Desktop light | Desktop dark | Phone light | Phone dark |
|---|---|---|---|---|
| Signed out | [PNG](signed-out-desktop-light.png) | [PNG](signed-out-desktop-dark.png) | [PNG](signed-out-phone-light.png) | [PNG](signed-out-phone-dark.png) |
| Signed in, not ready | [PNG](not-ready-desktop-light.png) | [PNG](not-ready-desktop-dark.png) | [PNG](not-ready-phone-light.png) | [PNG](not-ready-phone-dark.png) |
| Owner unreachable | [PNG](unreachable-desktop-light.png) | [PNG](unreachable-desktop-dark.png) | [PNG](unreachable-phone-light.png) | [PNG](unreachable-phone-dark.png) |
| Ordinary setup hand-off | [PNG](setup-desktop-light.png) | [PNG](setup-desktop-dark.png) | [PNG](setup-phone-light.png) | [PNG](setup-phone-dark.png) |

## Fixture and design check

Same Studio binary for Unix front and backend, release-pinned Core v0.19.0 (`ee82d3d31df90cdb39ea3e80c4f59b761cf84f8d`, IPC 61, checksum verified), and a fresh owner with an empty config and no model/key. A local synthetic gateway supplies a fixed fixture identity per request and WebSocket upgrade over the trusted Unix ingress. No identity yields signed out, no route yields not ready, an assigned missing socket yields unreachable, and a healthy assigned backend automatically opens Studio's ordinary `#/setup` on the live owner link. No route or product UI was stubbed; the gateway is synthetic. This is same-UID Chrome evidence, not a physical device, OIDC, cross-UID, or native accessibility test. [Browser audit](render-audit.ndjson.txt), [capture adapter](capture.mjs), [PNG checksums](SHA256SUMS).

Checked each viewport/theme against `web/designs/console/system/README.md`:

- **Signed out:** only the gateway link, no identity or card. The link is 32px desktop / 44px phone and points to the gateway. **Mismatch:** the anchor uses `btn primary` rather than the applied `btn-primary` style or a standalone `nav-link`; it renders a lone outline. Captured as shipped, not corrected in the fixture.
- **Not ready:** shows signed-in identity and the admin next step, with no extra action or card. **Unreachable:** preserves identity and shows one filled Retry action, 32px desktop / 44px phone; no icon-only actions or cards in either state.
- **Setup hand-off:** ordinary setup shows settings import and service choice in two sibling `Section`s. The inset `ChoiceList` is a list with row separators, not nested cards. **Shell chrome:** Thread list actions is ghost; other visible icon-only controls are not all using the shared ghost Button variant. Desktop: Filters, New and Open settings; phone: Open thread list and Open settings. These are existing chrome, not controls added by team entry.
- **Spacing and type:** `space-24` desktop / `space-12` phone horizontal perimeter (24px / 12px measured); `space-16` vertical insets, section gaps and card padding; `space-12` brand, section, and choice insets/gaps; `space-8` row and control spacing; `space-4` closely related text; `space-2` radio nudge. `type-title`, `type-heading`, `type-body`, `type-label`, `type-caption`.
- **Surfaces and controls:** `bg`, `panel`, `inset`, `fg`, `muted`, `line`, `line-strong`, `accent`, `on-accent`, `accent-bg`, `raised`, `hover`; `radius` sections, `radius-s` controls; `size-brand-mark`, `size-control`, `size-touch`, `size-setup-column-width`, `size-section-heading-basis`. No nested `Section` in any frame.
