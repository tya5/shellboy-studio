# GuideCopy

- **Use for:** Show the exact AGENTS.md guidance and offer Copy.
- **Do not use for:** Use typed Property editor to edit a setting; this component never writes files.
- **Why:** Keeping the text selectable gives a direct fallback when clipboard access fails.
- **Source:** [Studio bundled guidance decision](https://github.com/tya5/shellboy-studio/commit/54c387dab0d6d0efb61f3ad17320deb65b8dbb58)

Shows the exact AGENTS.md guidance and copies it on request. Clipboard failure leaves selectable text and an error; the component never writes a file.

Styles: style.css in this directory
