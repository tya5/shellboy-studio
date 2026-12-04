# Picker

Shared choice layout for paths. The adapter owns candidates, validation, and committing an eligible choice. Do not use it to save settings, edit file contents, or create a parallel dialog host. WorkSheet owns focus and Escape.

Follows the approved #298 comparison: [VS Code remote file dialogs](https://code.visualstudio.com/docs/remote/faq#_how-do-i-use-local-tools-on-remote-files), [Apple Open panels](https://developer.apple.com/documentation/appkit/nsopenpanel), and [APG modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). The sheet is 70% of the desktop viewport and full-screen on phones. Places wrap without truncation; the choice footer uses body text. Use shared touch targets and token insets. The address and footer stay fixed; completions and results share one scroll region. Sorting and completion apply to the returned slice only. The bridge examines up to 200 directory entries per listing; exact typed paths are resolved separately.

For existing Thread path fields, Places contains only Home, the Thread working folder, and Root. Resolving a file in folder mode navigates without staging a folder. The footer and Choose reflect the same staged path; Choose fills the editor but does not save it.

Styles: style.css in this directory.
