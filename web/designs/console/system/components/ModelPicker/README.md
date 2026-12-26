# ModelPicker

- **Use for:** Choose a connection/model pair and reasoning effort in Conversation and Settings. In Conversation, Enter commits a typed model ID.
- **Do not use for:** Do not duplicate a Settings picker or attach effort to embedding models. Use typed Property editor to frame Settings edits.
- **Why:** One shared list and effort control keep the displayed pair and supported choices consistent; the caller owns scope and saving.
- **Source:** [Studio Settings pattern (Orca, VS Code, macOS)](../../patterns/settings.md); [Studio #66](https://github.com/tya5/shellboy-studio/issues/66); [Studio #39](https://github.com/tya5/shellboy-studio/issues/39); [Studio #589, the approved layout and its research table](https://github.com/tya5/shellboy-studio/issues/589); [Studio #597, the agent's names and their research](https://github.com/tya5/shellboy-studio/issues/597) ([ACP session config options: `value` and `name`](https://agentclientprotocol.com/protocol/session-config-options))

The Conversation composer chip shows owner-confirmed connection, model and effort.
Focus model search when the chooser opens and return focus to the trigger on Escape.
The Settings chooser closes with the `settings.close` icon at the inline end of its search row (`close`, Studio 660), never a word under the list.
Use the existing shared popover for dismissal and the shared searchable
ConnectionModelList. ModelPicker (ui-core) keeps the last accepted
list per connection across openings, for the same Core instance and `definition_id`
(#589). Opening shows it at once and reads every connection again; each connection's
rows are replaced when its own answer arrives, and a failed read leaves them below its
failure row. When the loaded configuration changes, the lists of connections and definitions it no longer
names are dropped, open picker or not, so the size is bounded by the configured connections; nothing is saved on disk.
AppModel reads models for configured connections and uses Settings' ConfigEditor
for connection discovery. Selecting a pair sends both fields together. Enter on
search commits the typed ID on the sole matching connection or on the Thread's
current connection if the matches are empty or ambiguous. Effort
presets apply immediately; press Enter to commit a value typed in Other. The chip and selection
mark follow the saved settings: the owner's committed `thread.set` answer shows the person's own change at once, and the changed/resync Thread detail readback shows other changes. Both are compared by `detail_revision`; an older readback never replaces a newer committed value. The committed answer is also the settings basis for the next edit until a newer revision is seen, so a second pick needs no re-read. The link opens Thread Settings for advanced values; the picker does not edit them.

The panel has one height from opening to closing, set so that the list has `size-details`
when nothing else is shown, whatever the row count, the search text or the number of
connections that have answered (#589). The one notice slot sits between the list and the
effort row and takes its height from the list, so the search field and the panel edge never move.
The list area shrinks only when the window leaves less room, never below two rows; below
that the panel scrolls. Beside the notice the list keeps at least one row, and the notice
stays in view while the list area scrolls, so a refused choice is seen. The effort row keeps its
place, disabled, while the connection kind is unknown. The composer, Settings and the phone sheet share the rule.

## The list

ui-core `projectModelList` projects the whole list from the shared catalogue: groups, counts, options with keys from connection and model, the typed option and what committing the search text does. The callers name their case (`thread` with the Thread's kind, lock and catalogue state, or `default` for a Settings default); the components only draw it.

- One [ListDivider](../ListDivider/README.md) heading per connection, in the order of the configuration, and one full-width [MenuRow](../Menu/README.md) per model with its value. When the agent gave its own name for a value (Core #739), the name is the row's `detail`, at the end of the row (value `opus`, name `Opus 5.5`); a row without one is as before. The name is the list's fact: it arrives with the list, stays with the kept list, and Studio never derives one. Models keep the order the owner gave. The accessible name of a row includes the connection, so the same model on two connections stays distinct.
- The heading count is the connection's total, also during a search. It is LoadingCount before the first answer and empty after a failure.
- A connection that has never answered shows one waiting row of a model row's height. A kept list that is read again shows no sign of it.
- A failure of one connection (its listing or its agent check) is one Notice with localized product wording under that heading. A search never hides a connection that failed or has not answered.
- An agent that declares no model is one row with the connection name, without a heading or a count. Settings leaves it out, because a default needs a model.
- Search matches the model value and the agent's name for it. If the connection name matches, all its rows stay.
- When nothing matches and the Thread's connection is HTTP, the typed text is one ordinary row under that connection. Choosing it equals Enter.
- The saved pair marks its row. If the list does not have it, no row is invented: the trigger shows it.

## Keyboard

The search field and the list are an [APG combobox with a listbox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/). The focus stays in the search field; neither the rows nor the scrolling list is a Tab stop, so Tab goes on to the effort row and the footer.

- Down and Up move through the rows of all connections and stop at the ends. The reached row scrolls into view, also when the notice shortens the list, and has the look of a focused menu row.
- Enter commits the typed text. Only after an arrow key reached a row does Enter choose that row. If that row has left the list since, Enter does nothing.
- Typing clears the reached row. A press anywhere in the list except on a failure leaves the focus in the search field.
- The list owns the position (native scroll anchoring is off). When a list arrives, the reached row keeps its offset in the scrollport while it is visible; otherwise (also after it has left the list) the first visible row of a scrolled list keeps it; at the top nothing is held.
- A waiting connection marks its own group busy. A failure is announced with its connection: the name is visually hidden text inside the alert.

## Behavior

Opening the Conversation picker reads published agent models. An accepted empty
catalogue for the Thread's selected agent may trigger one prompt-free Check for
that opening, bound to the selected Core instance. The picker uses the loaded
definition for local admission, not as a Core-side guard. Only a usable
handshake triggers a same-instance reread; refusals use the existing catalogue
notice. The picker makes no periodic or stage-2 probes.

Settings uses the shared model list without the agent check, the effort row or the footer. Its General default model and Index embedding model chooser triggers use Button’s `picker-value` variant via MonitorPopover. Button draws the persistent chevron; The shared Popover places the chooser on the side with room, in Conversation and Settings alike (#591). Do not apply this variant to read-only facts, Thread Settings’ separate Change action, or the Composer trigger, which already has its own cue. The Settings picker
uses the shared popover with search focused on open and focus returned to the
trigger on Escape. Settings reads and shows the same accepted lists as the Conversation
picker (`AppModel.browseModels`) for its configured connections. The selected pair comes from the
configuration even while the catalog is unavailable. The shared list does not
load models. Do not infer
supported effort values, or include effort for embedding models.

Styles: style.css in this directory

The effort row is a label and one ButtonGroup. Other turns the same slot into the field; Escape or Enter returns to the segments, and Escape does not close the picker then. A saved value outside the presets takes the place of the word Other. Settings rows keep `EffortControl`, where Other adds a field below the framed presets.

The Conversation footer row opens this Thread’s Settings at the Connection section. It does not write or own settings.

The picker does not own Thread setting destinations. Use its Settings link to open
the right-panel Thread Settings; callers that target a specific row provide the
existing `SettingsDestination` to that panel.

The composer trigger uses the shared Button label type, `space-8` inline inset,
and `size-control` / `size-touch` minimum height. Only the label truncates; the
button inset and full accessible name remain intact when space is tight.
The model name in the composer trigger uses monospace (`type-code`). The trigger shows the value only, not the agent's name: the name would come and go with the catalogue (#597).

The model and effort labels beside the menu icon follow [Icon alignment](../Icon/README.md).

Enter in the model ID and custom effort fields does not commit during IME composition.

The notice slot is about the picker as a whole: a submit error, or else the blocked reason, one at a time. Blocked rows and effort segments keep their layout and focus treatment; their accessible names include the reason, but they never render a per-item caption. The Settings chooser keeps its trigger footprint and adds the accessible reason through the popover Button’s accessible name; the binding renders one notice outside the trigger. Native inputs keep their normal disabled behavior. A background config refresh retains accepted content; never put visible loading prose in the results list.

For External agent connections (#388), use the same searchable list. Populate agent rows only from the accepted agent declarations: one row per declared model, or one connection-only row if none is declared. An agent's model is never a free-form ID. Both agent and HTTP Threads show the effort control and accepted effort label. Keep search, dismissal, the settings link, and accepted selection readback. The picker reads declared IDs only through Core `model.list`, preserves their order, and never fabricates models.

Only the current owner’s accepted loaded config establishes connection kind (omitted kind is HTTP). The composer chip’s effort label is a display fact: it takes the kind from the last accepted read and keeps it over a lost owner, a Core restart or a failed read until the next accepted read replaces it (#601). The list, the effort row and submitting use the current owner’s read only. `model.list` supplies IDs and the names an agent gave for some of them. HTTP manual IDs and effort remain available even if listing fails. With unknown kind, show the saved connection as a heading, its model as text and the disabled effort row, and admit no edits. An empty agent declaration is shown only after a successful list result.

Config invalidation keeps the accepted rows, empty label, and controls unchanged. A submit joins any already-active config and Thread settings publications in one await and sends only for the same picker scope and a still-valid choice with fresh settings. A missing receipt is unavailable; a qualified replacement or changed required selection reports that the target changed. It is not queued or replayed. The next qualified loaded publication reuses accepted and pending catalogue entries only for unchanged definitions on the same owner, preserving focus without relisting unchanged connections. Replacing a definition retires its old IDs and receipt even when the name is unchanged. The unknown-kind model is informational text outside the keyboard tab order; a successfully listed empty agent remains an ordinary button.

The catalogue keys receipts by the exact owner and the opaque `definition_id` from that owner's qualified `config.get` loaded connection. An unrelated publication retains both ready and in-flight entries, including redacted definitions. A missing identity leaves the connection informational; file IDs and redacted values never establish identity. The selected agent keeps one discovery ticket across a pending publication. The existing dispatch gate holds its unsent phase; a completed check is consumed once, and a local pre-send cancellation is not a catalogue refusal. IDs are not persisted. A settled config refusal shows unavailable, not Loading, and retains read-only rows until the next qualified publication.

The selected saved connection, model, and effort come from the Thread settings projection certified by the owner detail revision. Do not use the execution detail as a fallback.

An admitted Conversation can open and browse independently of the selected
Thread's saved-settings refresh. Keep displaying the last accepted settings
without a different visual state. If a submit needs a fresh receipt, await the
in-flight saved-settings read once, then recheck the fields the edit depends
on. Effort and typed IDs without an explicit connection depend on the
selected connection; catalogue choices name their own. Recheck freshness at
send, report conflicts in the existing error slot, and never queue or replay
an edit. A choice that is not sent shows its typed outcome in that slot: no saved settings, a read-only Thread, or unavailable loaded settings show unavailable; a connection, definition, kind or catalogue entry that no longer matches shows that the target changed. Only a write already in flight keeps the slot, under the existing pending lock.
