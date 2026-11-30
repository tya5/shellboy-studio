# #209 Real sidebar selection-bar options

Captured from Studio's real `integration-fixture.html` App sidebar using the existing SidebarThreadSelection, SelectionBar, Button, Icon, Menu and the standard synthetic fixture Thread data. Option controls use one selected `Improve history search` row, as in earlier captures. No product actions are invoked by these presentation variants.

- Phone hides destination navigation; desktop keeps it. Select Threads is not shown while selection is active.
- Every action overflow is opened through the existing menu and shows Include descendants.
- A: icon actions + Close in the existing horizontal selection bar.
- B: text actions + Close in the existing horizontal selection bar.
- C: horizontal bottom-pinned selection bar on phone and desktop.

The 12 fresh captures are 390×844 and 1440×900, light and dark; no selection bar or menu pixels extend beyond the viewport. C’s popup is above its bottom-pinned bar. See `captures/`.

Recommendation: A. It preserves the accepted quiet action form while keeping the infrequent descendants control in More. B's labels use more horizontal space. C is always anchored to the viewport bottom and visually separated from the row list.

Pattern sources: Material Design 2 — [Selection](https://m2.material.io/design/communication/selection.html) (contextual action bar replaces the app bar during selection); Gmail Help — [Archive or mute Gmail messages](https://support.google.com/mail/answer/7401?hl=en) (compact selection toolbar with Archive and More actions).

Capture-only fixture query: `?view=sidebar-selection-mock&option=A|B|C`. Remove the optional mock prop and query path from product/components after user decision. The capture-only CSS remains in integration-fixture.
