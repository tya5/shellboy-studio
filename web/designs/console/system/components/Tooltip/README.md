# Tooltip

Use for an icon button that already has an accessible name or a focusable, visually truncated text label whose full text must remain available. The visual label opens on pointer hover and keyboard focus, in the popover layer so clipped Work groups do not cut it off. Escape dismisses it without moving focus.

If the tooltip repeats the trigger's accessible name, pass only `label`; the bubble stays hidden from assistive technology. If it adds information, such as Send's keyboard shortcut, pass `descriptionId` and set the trigger's `aria-describedby` to that same ID. Keep the trigger's accessible name unchanged. An optional caller-owned class hook supports layout-specific placement without styling Tooltip's internal wrapper class.

Styles: style.css in this directory
