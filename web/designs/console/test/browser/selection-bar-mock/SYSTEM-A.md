# #209: Selection toolbar and drawer close

Mock-only review. Option A stays just below the sidebar search and filters. The six originals use the actual Console sidebar, shared SelectionBar, Button and Menu, and the same synthetic Thread as the previous round. Source: `e131fb37e0bf1a4980eb127c39e3e6f6464042d4` (tree `eb2cccba06f169b1a239decc5890a2c7b313274e`), on the previous mock `84ad96d4493f17bd44ac36c513ae7710367395b4`. Vite/Chrome with an isolated profile; Core pin `ee82d3d31df90cdb39ea3e80c4f59b761cf84f8d`, no Core runtime.

| View | Toolbar | Include descendants open |
|---|---|---|
| 390 x 844 light | [PNG](system-a/A-closed-390-light.png) | [PNG](system-a/A-390-light.png) |
| 390 x 844 dark | [PNG](system-a/A-closed-390-dark.png) | [PNG](system-a/A-390-dark.png) |
| 1440 x 900 light | [PNG](system-a/A-closed-1440-light.png) | [PNG](system-a/A-1440-light.png) |

### Design system rules

| Token | Use and README rule |
|---|---|
| `space-4` and `space-8` | 4 px block and 8 px inline padding; 8 px between count and actions, and between actions. **Composer controls in one row:** row padding space-4 x space-8, gaps space-8. |
| `space-12` | Cancels the existing search block's 12 px inline margin for this toolbar only, preserving its vertical placement. This leaves enough width for the count without compressing any toolbar gaps. |
| `line` | Single separator below the toolbar, no enclosing card. **Layout:** use a line separator; avoid nested cards solely for spacing. |
| `size-control` and `size-touch` | Toolbar controls are 32 x 32 px at desktop and 44 x 44 px at phone width. The phone drawer close is also 44 x 44 px. **Controls:** ordinary size-control, at least size-touch on phone. |
| `size-icon-small` and `size-icon` | 15 px toolbar glyphs and the 18 px drawer X. **Icons and labels:** both sizes use space-8 when paired with text. These are icon-only buttons with accessible names, so no icon/label gap is needed. |
| `type-caption` | Compact, visible selection count. |
| `hover`, `muted` | Shared ghost Button surface and glyph color. **Buttons:** ghost for every icon-only button in headers and toolbars; no visible border. |
| `size-header`, `space-16`, `space-12`, `space-8`, `size-shell-column`, `size-brand-mark`, `type-heading`, `line` | Unchanged brand header height, right/block insets, logo/label gap, leading alignment, type, and divider. The named drawer X ends at the existing 16 px right inset and is centered with the logo. |

Browser checks covered the fitted count and actions, measured padding and gaps, open-menu geometry, transparent borders, and drawer focus, close and Escape return. OCR verified the count in all six PNGs and Include descendants in the three open-menu views. This is not a physical phone or assistive-technology test. The phone drawer X appears in all four phone views; desktop has no drawer.
