# Tooltip

Use for an icon button that already has an accessible name or a focusable, visually truncated text label whose full text must remain available. The visual label opens on pointer hover and keyboard focus, in the popover layer so clipped Work groups do not cut it off. Escape dismisses it without moving focus.

If the tooltip repeats the trigger's accessible name, pass only `label`; the bubble stays hidden from assistive technology. If it adds information, such as Send's keyboard shortcut, pass `descriptionId` and set the trigger's `aria-describedby` to that same ID. Keep the trigger's accessible name unchanged. An optional caller-owned class hook supports layout-specific placement without styling Tooltip's internal wrapper class.

Omit `label` only when a trigger needs the same wrapper across a state transition to retain focus but has no tooltip text in one state. An unlabeled Tooltip does not open a bubble or describe the trigger. Keep the trigger mounted and give it its own accessible name.

Styles: style.css in this directory
