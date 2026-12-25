# LocationPath

Display an owner-reported location inside a read-only Settings row (#384). Preserve the last component when the available width clips the prefix. Hover, touch-and-hold, or activate to see the full path in the same typeface; Escape closes it. Pair with the row's explicit Copy action and, only for an eligible local browser, Show in folder. Do not use for inputs, links or path selection: use Field, Message or PathPicker for those.

Patterns: [WAI-ARIA APG Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) for the expandable value and Chrome Downloads' Show in folder for the separate row action. Uses Console Button and existing spacing and typography tokens.

`PathText` is the same shortening without the disclosure, for a row that is not a Settings value: a Menu entry with a `path` (#643). It renders the prefix and the last component as two parts; the row that holds them owns their widths.

Styles: style.css in this directory.
