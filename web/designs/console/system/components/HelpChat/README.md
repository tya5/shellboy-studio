# HelpChat

The accepted Studio #273 mock places this disclosure after the startup or
troubleshooting details. The disclosure follows the existing native Disclosure
pattern ([WHATWG details](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-details-element)); the chat uses the standard Conversation composer. Messages are plain text with a visible speaker. Use this only for focused help alongside another task, not the normal Console Conversation, a model/tool configuration surface, or saved history navigation.

The caller owns session state. Composer owns the draft and the existing send and receipt handling. The shared Disclosure supplies the visual strength; do not frame the panel.

Styles: style.css in this directory

Keep the disclosure mounted while its launcher session is active, even when
surrounding startup details change. Do not add a rescue-specific draft, send button, or receipt path.

`HelpChatArea` keeps the panel in the startup column and scrollable at phone
width. Place it after startup details. A single action beside the conversation,
named for what it does (**End chat and export**, #660), exits the panel and initiates export; do not use a disclosure
collapse to abandon the owned child. Do not use this as a second Console.

Use the same ordered Conversation rows and Composer inside the disclosure,
without Console dock spacing or a second frame. Do not add transcript or
receipt controls specific to HelpChat.
