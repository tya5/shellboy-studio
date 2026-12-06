# OverlayHost

Console mounts one host beside the App surface. WorkSheet uses the native dialog top layer (WAI-ARIA APG Modal Dialog); command menus (APG Menu Button) mount above pane chrome in the host, or in their invoking modal's slot to stay inside native focus containment. The responsive Thread drawer keeps its existing layout node and supplies the same slot and dialog policy.

Escape dismisses the active child in its own scope before the dialog gets a cancel event. Retiring a modal closes attached children without restoring their focus. Menu-to-modal actions skip menu return focus; the WorkSheet receives the surviving trigger or a logical fallback for final dismissal.

Do not use for in-flow disclosures, the existing Model chooser, or noninteractive native hints. More and quick Settings retain their own placement unless a user-visible defect requires migration (#299).

Styles: style.css in this directory.

Each App owns its registration and dismissals. Standalone component tests must mount an explicit host; an unhosted floating surface or WorkSheet does not mount.

Escape only reaches overlays registered to the focused modal, even if a root menu is still mounted underneath.

Committed focus returns from a mounted surface go through its host. The optional `onFocusReturn` receives the actual completion promise, including when no move is needed. It does not schedule, choose, or redirect focus.
