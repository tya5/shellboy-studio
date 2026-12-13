# Picker

Shared choice layout for paths. The adapter owns candidates, validation, and committing an eligible choice. Do not use it to save settings, edit file contents, or create a parallel dialog host. WorkSheet owns focus and Escape.

Follows the approved #298 comparison: [VS Code remote file dialogs](https://code.visualstudio.com/docs/remote/faq#_how-do-i-use-local-tools-on-remote-files), [Apple Open panels](https://developer.apple.com/documentation/appkit/nsopenpanel), and [APG modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). The sheet is 70% of the desktop viewport and full-screen on phones. Places wrap without truncation; the choice footer uses body text. Use shared touch targets and token insets. The address and footer stay fixed; suggestions are a bounded edit accessory, separate from the results scrollport. Sorting and completion apply to the returned slice only. The bridge examines up to 200 directory entries per listing; exact typed paths resolve independently of Home and listing availability. When Home is unavailable, omit that Place. Result selection and activation use the same decision; repeated folder gestures during navigation do not start another read.

For existing Thread path fields, Places contains only Home, the Thread working folder, and Root. Resolving a file in folder mode navigates without staging a folder. The footer and Choose reflect the same staged path; Choose fills the editor but does not save it.

Styles: style.css in this directory.

An unavailable directory listing gets an error notice, separate from the bounded-list notice; exact resolved paths remain eligible.

Registered guide Places (#318) are live destinations from the same Core registry read as Settings > Guides. They navigate without staging a choice and never replace the fixed Places or the manual address field.

For a choose-then-confirm flow, provide a preview to keep the same dialog while replacing the results viewport with content-sized confirmation. Do not use that stage for an immediate file or folder choice.

For a native file table, pass the fixed switch/filter, inline status and labelled suggestions via `table.controls`, and pass a `contained` DataTable as `results`. Keep native columns aligned with the sticky header; the table viewport, not the results column or sheet, scrolls the rows. Places remains in its own region and the footer remains fixed. Do not use this layout for flat candidate lists or a confirmation preview.

Core path navigation uses [PathBreadcrumb](../PathBreadcrumb/README.md), with Command+Up on macOS and Alt+Up elsewhere entering the exact parent reported by Core. There is no separate Up button. The current crumb is not a selection action: the footer offers Select this folder only when eligible and not staged. Path suggestions are labelled, appear only during an active matching address edit, and can be entered by Down Arrow from the address. Keep them separate from navigation and the table; do not turn them into a second listing or read.

Focus reveal scrolls only this component's owned scrollport, never an outer viewport.
