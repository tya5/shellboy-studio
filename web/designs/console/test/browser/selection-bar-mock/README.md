# #209 Compact selection-bar options

Static, non-product comparison fixture based on the approved #209 active-selection baseline at `39594a7`. Choose A/B/C with `?v=A|B|C&theme=light|dark`. Captures are retaken at 390x844 and 1440x900 in both themes.

- Phone selection hides destination navigation; the Threads menu contains Select Threads. Desktop destination navigation remains unchanged.
- Every option shows its action overflow open with Include descendants, on phone and desktop.
- A: one-row icon actions and close; C: phone bottom bar and desktop inline bar; both use overflow for Include descendants.
- B: same one-row structure with text actions.

Recommendation: A. It retains compact icon actions while reserving the overflow menu for the less-frequent descendants option. The count remains prominent and the list is not displaced by wrapped controls. Use tooltips and accessible names for Archive and Delete.

References: [Material Design 2 selection](https://m2.material.io/design/communication/selection.html) (contextual action bar replaces the app bar during selection); [Gmail Help: archive or mute Gmail messages](https://support.google.com/mail/answer/7401?hl=en) (selection exposes a compact action toolbar with Archive and More).

This is a visual mock only; it does not change product behavior or components. The user chooses before any product-code change; remove this fixture from the branch when the chosen bar is implemented.
