# AppRequest

- **Use for:** Review the exact app request and working folder before creating its Thread.
- **Do not use for:** Use Composer for messages to an existing Thread.
- **Why:** Edits invalidate the review so the submitted request is the one the person actually saw. The caller owns submission and errors.
- **Source:** [Studio app-request review decision](https://github.com/tya5/shellboy-studio/commit/54c387dab0d6d0efb61f3ad17320deb65b8dbb58)

An explicit review step shows the exact request and working folder before a Thread is created. Inputs remain editable; changing either requires reviewing again. The caller owns submission and error state.

Design system v2: Review and Create are the form's one primary action at each step; templates and the manual-folder switch are ghost. The text areas start four rows high.

Styles are colocated in `system/components/AppRequest/style.css`.

Styles: style.css in this directory

Place the blocked reason under the app request or review action, not by the form title. A blocked Button remains focusable. Explain the current missing prerequisite or pending request, not general form instructions.

Show the outcome inline below the review action, only in the form that submitted it. Acceptance clears the submitted revision if it is still current; subsequent folder or text edits (even back to the same text) and their review stay intact. A refused or uncertain outcome keeps the draft. If a Thread was created but Send was definitively refused, name that Thread, direct the user to it, and block resubmitting the same reviewed revision. An uncertain receipt keeps the shared submission block. Reopening the form does not replay inline outcomes.
