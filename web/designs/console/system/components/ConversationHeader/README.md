# ConversationHeader

- **Use for:** Show title, owner status and Thread actions; retain only list opener, title, status, panel sheet toggle and overflow on phones.
- **Do not use for:** Use Composer for model, effort and context controls.
- **Why:** The header reuses the row menu for its actions rather than introducing another menu interaction.
- **Source:** [Studio #66](https://github.com/tya5/shellboy-studio/issues/66); [Studio row actions (shadcn/ui, Radix, APG)](../../patterns/row-actions.md)

Conversation title, owner status, and desktop actions. Design system v2 header: the status follows the title with the title group's `space-4` gap plus its `space-8` start margin, and every trailing action is a ghost icon button (`size-control` for standard header icons; overflow uses shared row-action geometry on desktop) `space-8` apart; the desktop ShellToggle stays in ShellFooter. The header does not own per-message actions. On phones the panel sheet toggle precedes the existing Thread overflow; neither replaces the list opener. An App's page on a phone has Back in the list opener's place, no title and no Thread status, because the App brings its own heading (Studio #734); its overflow holds the App's tab menu, with its errors' count beside it while it has any. Uses the existing row menu (WAI-ARIA APG menu button, Studio row actions) rather than a second menu implementation. Model and context controls belong in Composer, not here.

Only the phone Conversation header overflow overrides the shared row-action size and hit-inset tokens. It reserves a 44 × 44 CSS px layout slot (`size-touch`) with a small hit inset for the rounded corners, rather than keeping a compact button and extending only its hit region. Desktop overflow and row actions elsewhere keep their shared geometry.

The title slot is the conversation route's page heading: the shell's only `h1` (Studio 559; the phone's App page has none), with the header's own type, not a second, hidden heading. The title is one line at every width: the title slot (`conversation-header-name`) is nowrap and ellipsized like the folder, and the header stays one row tall. When space runs out the folder shrinks before the title; the status lane and actions keep their reserved space. The title never wraps to a second line. The full text is offered through the shared truncation Tooltip ([Studio #541](https://github.com/tya5/shellboy-studio/issues/541)).

Styles: style.css in this directory.

Status uses a reserved caption lane on desktop and a mark-width lane on phone; it does not size the adjacent title or actions.

The selected Thread header keeps its last displayed title and folder while the
owner has not supplied a replacement row. The retained text does not qualify
menus or edits; those still need a current row and live action scope.

Alignment ([Studio #570](https://github.com/tya5/shellboy-studio/issues/570)): the title group is a `data-cap-lane` ([Icon alignment](../Icon/README.md)). The status word sits on the title baseline and the status mark is centred on the title's capital height, for idle, running and awaiting, on desktop and phone (the phone lane shows the mark only). The title's own position does not change.

On phones, Settings alone stays a direct gear in the overflow slot. If there is any Thread action, the shared overflow includes Settings. The desktop gear stays separate from Thread actions.

Closing the Conversation document strip to one tab can focus this heading
programmatically. It is not an added Tab stop (#696).

On a phone, `errors` puts a button left of the overflow while the shown App has errors: the error
[StatusMark](../StatusMark/README.md), as on its desktop tab, and their count. It is `size-touch` high and grows to the
left, so the overflow never moves or changes. A press opens the overflow's own menu, which says what the errors are, at
the overflow; the focus returns to the overflow, also when the last error goes while the button has the focus. A phone's Thread header lists the open documents first in its
overflow when there is more than one.

The local Conversation places its page-wide return-to-one-column command first
in the header menu while multiple panes exist, including when folded on desktop. The command is not offered on the phone. Thread
row menus only carry actions on their own Thread.
