# Tooltip

Use for an icon button that already has an accessible name or a focusable, visually truncated text label whose full text must remain available. The visual label opens on pointer hover and keyboard focus, in the popover layer so clipped Work groups do not cut it off. Escape dismisses it without moving focus.

If the tooltip repeats the trigger's accessible name, pass only `label`; the bubble stays hidden from assistive technology. If it adds information, such as Send's keyboard shortcut, pass `descriptionId` and set the trigger's `aria-describedby` to that same ID. Keep the trigger's accessible name unchanged. An optional caller-owned class hook supports layout-specific placement without styling Tooltip's internal wrapper class.

Omit `label` only when a trigger needs the same wrapper across a state transition to retain focus but has no tooltip text in one state. An unlabeled Tooltip does not open a bubble or describe the trigger. Keep the trigger mounted and give it its own accessible name.

Styles: style.css in this directory

A shared row that cannot take a wrapper element (a row whose layout selects its direct children) uses `useTooltip` on its existing focusable trigger and renders `TooltipBubble` with the returned `bubble` as a sibling. Its text comes from `measure`: `truncatedText` reads every `data-truncatable` slot under the trigger that is cut off at that moment (`scrollWidth > clientWidth` or `scrollHeight > clientHeight`, measured on the element when the pointer or focus arrives) and returns their full text, one slot per line. A row with nothing cut off opens no bubble. The text gets no focus stop of its own, and touch pointers open nothing.
