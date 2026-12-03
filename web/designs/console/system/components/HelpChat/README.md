# HelpChat

The accepted Studio #273 mock places this disclosure after the startup or
troubleshooting details. The disclosure follows the existing native Disclosure
pattern ([WHATWG details](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-details-element)); the form uses a native text area and submit button. Messages are plain text with a visible speaker. Use this only for focused help alongside another task, not the normal Console Conversation, a model/tool configuration surface, or saved history navigation.

The caller owns session state, draft, and actual sends. The component owns layout,
phone control size, and the Composer keyboard convention (Enter sends,
Shift+Enter inserts a line, IME confirmation stays with the IME).

Styles: style.css in this directory

Keep the disclosure mounted while its launcher session is active, even when
surrounding startup details change. A submitted draft clears only on the
matching receipt; keep it on refusal or unknown delivery.

`HelpChatArea` keeps the panel in the startup column and scrollable at phone
width. Place it after startup details. A single **Close** action beside the
conversation exits the panel and initiates export; do not use a disclosure
collapse to abandon the owned child. Do not use this as a second Console.
