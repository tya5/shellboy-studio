# Disclosure

- **Use for:** Expose caller-supplied content using native `details` and `summary` inside Console screens.
- **Do not use for:** Use StepRow for a tool heading, WorkElementRow for issued Work, and Popover for anchored controls.
- **Why:** This primitive keeps native disclosure markup inside the system without replacing keyboard behavior or owning open state.
- **Source:** 出典なし（この Studio で決めた）

Use for native disclosure containers within Console screens when StepRow's tool
heading is not appropriate. Pass existing details attributes, summary and children;
this primitive adds no state, identity, or authority. Callers own controlled
open choices. Keep raw details markup inside this system boundary.

Disclosure owns one native `toggle` listener per mounted details element. The listener reads the latest caller callback from a ref rather than being re-registered on each render. On teardown, remove the listener and clear the callback so a detached element cannot retain or invoke a retired render callback.

In Conversation, place **View reply** directly below the received ask's state caption, only when the saved reply has a node ID. Opt into `touchTarget` only when the design requires a phone-sized summary target, such as View reply and Analytics Overview “Adjust weights”; do not apply it globally to passive disclosures.

Styles: style.css in this directory

The #273 HelpChat may request a launcher action from its summary without
opening until the launcher confirms it. It does not use a native `toggle`
notification as confirmation of a process transition.
