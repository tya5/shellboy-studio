# AppRequest

- **Use for:** Review the exact app request and working folder before creating its Thread.
- **Do not use for:** Use Composer for messages to an existing Thread.
- **Why:** Edits invalidate the review so the submitted request is the one the person actually saw. The caller owns submission and errors.
- **Source:** [Studio app-request review decision](https://github.com/tya5/shellboy-studio/commit/54c387dab0d6d0efb61f3ad17320deb65b8dbb58)

The form owns the request and working-folder draft, and blocks review with a reason when the folder is blank. The caller supplies the `folderField` slot, backed by the shared `CorePathPicker`, and owns submission. The slot receives the current folder and a draft-edit callback. Choosing or typing a folder updates the draft without reviewing or sending it; changing the folder or request invalidates an existing review.

Design system v2: Review and Create are the form's one primary action at each step; template actions are ghost. The text areas start four rows high.

Styles are colocated in `system/components/AppRequest/style.css`.

Styles: style.css in this directory

The main action and the ordinary Cancel (a Text action, `cancelLabel`/`onCancel`) stand in one `ActionRow`; Cancel closes the form; the caller makes its opener ready again and returns focus to it, and moves focus into the form (`requestRef`, the request field) when it opens it from a focused opener (Studio issue 658). Place the blocked reason under that action row (Button README), not by the form title. A blocked Button remains focusable. Explain the current missing prerequisite or pending request, not general form instructions.

Show the outcome inline below the review action, only in the form that submitted it. Acceptance clears the submitted revision if it is still current; subsequent folder or text edits (even back to the same text) and their review stay intact. A refused or uncertain outcome keeps the draft. If a Thread was created but Send was definitively refused, name that Thread, direct the user to it, and block resubmitting the same reviewed revision. An uncertain receipt keeps the shared submission block. Reopening the form does not replay inline outcomes.
