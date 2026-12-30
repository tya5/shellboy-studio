# Tooltip

Use for an icon button that already has an accessible name, a focusable, visually truncated text label whose full text must remain available, or the reason of an action that cannot be pressed now (Button `reason` with `tooltipSlot`). The visual label opens on pointer hover and keyboard focus, in the popover layer so clipped Work groups do not cut it off. Escape dismisses it without moving focus. Center the bubble on its trigger where it fits, clamping it within the page gutter on both sides.

Touch has no hover, so a bubble that only names or completes its trigger opens nothing there. The reason of an action that declines stands nowhere else: with `tap` (Button sets it while there is a reason) a tap on the trigger opens the same bubble and runs nothing. A tap elsewhere, focus leaving, Escape, a scroll or the end of the reason closes it; no timer does (#671). The bubble is in the popover layer, so nothing moves.

If the tooltip repeats the trigger's accessible name, pass only `label`; the bubble stays hidden from assistive technology. If it adds information, such as Send's keyboard shortcut, pass `descriptionId` and set the trigger's `aria-describedby` to that same ID. Keep the trigger's accessible name unchanged. An optional caller-owned class hook supports layout-specific placement without styling Tooltip's internal wrapper class.

Omit `label` only when a trigger needs the same wrapper across a state transition to retain focus but has no tooltip text in one state. An unlabeled Tooltip does not open a bubble or describe the trigger. Keep the trigger mounted and give it its own accessible name.

Styles: style.css in this directory

A shared row that cannot take a wrapper element (a row whose layout selects its direct children) uses `useTooltip` on its existing focusable trigger and renders `TooltipBubble` with the returned `bubble` as a sibling. Its text comes from `measure`: `truncatedText` reads every `data-truncatable` slot under the trigger that is cut off at that moment (`scrollWidth > clientWidth` or `scrollHeight > clientHeight`, measured on the element when the pointer or focus arrives) and returns their full text, one slot per line. A row with nothing cut off opens no bubble. The text gets no focus stop of its own, and touch pointers open nothing.

A caller-provided `revision` changes when the measured slots, words, or source lifetime changes, even if the visible words stay the same. Tooltip clears the previous measurement before paint and measures again if the trigger is still hovered or focused and has not been dismissed.

Conversation tool rows supply `restMs` (pointer only) and measured `{ title, code }` content. A still-current measurement may wait for the owner read; an unfinished or superseded measurement never opens a partial bubble. Focus measures immediately. After leaving or dismissing, the hidden bubble keeps no measured text. The structured bubble is capped at 640 px, the width approved in Studio #704’s `r2/after-1-1280.png`. Structured content shows the whole title in body type and up to six visual code lines with an end mark when cut. The text remains hidden from assistive technology as a repeat.
