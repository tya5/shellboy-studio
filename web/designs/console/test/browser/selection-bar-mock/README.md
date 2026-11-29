# #209 Compact selection-bar options

Static, non-product comparison fixture based on the current #209 thread list at 39594a7.
Choose A/B/C with `?v=A|B|C&theme=light|dark`. Captures include 390x844 and 1440x900 in both themes.

- A: one-row icon actions, close, count, overflow for Include descendants.
- B: same one-row structure with text actions.
- C: phone bottom action bar; desktop remains inline.

Recommendation: A. It retains familiar, compact icon actions while reserving the overflow menu for the less frequent descendants option. The count remains prominent and the list is not displaced by wrapped controls. Use tooltips and accessible names for Archive and Delete.

References: [Material Design 2 selection](https://m2.material.io/design/communication/selection.html) (contextual action bar replaces the app bar during selection); [Gmail Help: archive or mute Gmail messages](https://support.google.com/mail/answer/7401?hl=en) (selection exposes a compact action toolbar with Archive and More).

This is a visual mock only; it does not change product behavior or components. The user chooses before any product-code change.
