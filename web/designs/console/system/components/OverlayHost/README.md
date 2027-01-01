# OverlayHost

Console mounts one host beside the App surface. WorkSheet uses the native dialog top layer (WAI-ARIA APG Modal Dialog); command menus (APG Menu Button) mount above pane chrome in the host, or in their invoking modal's slot to stay inside native focus containment. The responsive Thread drawer keeps its existing layout node and supplies the same slot and dialog policy.

Escape dismisses the active child in its own scope before the dialog gets a cancel event. The host alone decides where the focus goes when a layer closes, whatever closed it (Escape, a choice, its caller turning it off): a close that leaves the focus nowhere gives it to the layer's return target, or else to the first stop of the modal the layer was in. Escape and a press outside return it at once, before the layer is redrawn away, because some return targets are shown only while their layer is open (a row's menu button); any other close returns it when the layer retires. Returning the focus scrolls nothing. Where touch is the main pointer, only Escape (a real keyboard) returns it to a text field; any other close leaves it, so no on-screen keyboard opens. A focus the person moved elsewhere, or that a choice handed to another surface, stays where it is: a layer registers its own surface, and a press outside takes the focus only from there, never from another layer in the same slot. A layer retires by turning off while its component stays mounted: one that unmounts at its close still holds the focus then, and the host cannot return it. Callers do not move the focus when they close a layer. Retiring a modal closes attached children without restoring their focus. Menu-to-modal actions skip menu return focus; the WorkSheet receives the surviving trigger or a logical fallback for final dismissal.

Do not use for in-flow disclosures or noninteractive native hints. More and quick Settings retain their own placement unless a user-visible defect requires migration (#299).

The host is the visible area: at phone width it follows the visual viewport as the App frame does, so an open keyboard shrinks it. A Popover inside it is placed and sized against the host. A WorkSheet is in the top layer, so it, and a Popover inside it, is placed against the window.

Styles: style.css in this directory.

Each App owns its registration and dismissals. Standalone component tests must mount an explicit host; an unhosted floating surface or WorkSheet does not mount.

Escape only reaches overlays registered to the focused modal, even if a root menu is still mounted underneath. With no modal open, Escape goes to the root layer that holds the focus or whose return target has it. When the focus is nowhere (the focused control was removed or disabled), the topmost root layer takes it, so Escape never reaches the view behind an open layer. A layer does not repair the focus for this.

Page-level keyboard handlers share `hasKeyboardLayer`. An open dialog or a mounted `data-keyboard-layer` suspends page shortcuts regardless of focus. Floating panels mark their mounted surface; inline menus and quick Settings mark only while open. This does not replace a layer's own keyboard handling. Escape dismissal starts only on an unconsumed, non-composing press; the owning layer still decides what to close and where to return focus.
