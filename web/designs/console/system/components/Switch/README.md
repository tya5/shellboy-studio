# Switch

Styles: style.css in this directory

No frame or outer button background: only the track and label are visible. Padding provides the 44 CSS px touch area; preserve the keyboard focus indicator.

Use for an immediately applied binary setting whose current state is known. Keep the accessible name stable and describe pending or exceptional states separately. The track and thumb distinguish On and Off without relying on color alone.

Use a checkbox for a choice submitted later, or a labeled set of controls for more than two values. Do not show an unchecked switch to represent unknown state.

Use for a binary setting; keep the switch label and checked state independent of its availability. Pass `reason` for a retained switch with a blocker the person can act on: Button places the caption below it and keeps it focusable without toggling; pass `state` while its save runs (`running`) or it is unavailable. Keep `describedBy` for separate setting help; do not repeat the reason there or use it as the on/off label. A switch blocked only by the lost connection is `unavailable` by the status bar's connection status instead of a reason, as [Button](../Button/README.md) does (Studio #603).

In Appearance (#385), place the external-image preference after Language. Keep the accessible name stable and associate the explanation with `describedBy`. Use native button activation and Console `:focus-visible`; do not emulate keyboard events or use a persistent touch-activation outline.
