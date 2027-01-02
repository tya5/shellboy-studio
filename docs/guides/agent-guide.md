# Shellboy Studio: agent guide

Shellboy Studio is a browser interface for Core. Its Apps
feature hosts small web applications that can exchange data and messages with a
Thread. It does not require a separate app server.

To make an app, search the Docs source `studio-guide` if the current Core
has it: `shellboy docs search --source studio-guide --query shellboy.call`. Studio supplies
this launch source only when it starts Core and the
guide folder exists. If the source was configured manually, use its registered
name. Read the result with the returned `shellboy docs get` command. If the
current Core has no source for the Studio guides, read `app-guide.md` next
to this installed agent guide for the layout, sandbox, APIs and limits. An app is a frontend folder (the artifact) plus, when it needs a
backend, a named Core service owned by the same Thread; the guide shows how pages call it. Services may be shared by several pages, or combined by one page. An app is a folder you write anywhere you like and register. There is no apps directory.

### Register an App

Run from the parent of `my-checks`. Put `index.html` inside `my-checks`.
Registration points to the folder; it does not copy it.

Bash (in a Thread shell):

```bash
shellboy artifact add --thread "$SHELLBOY_THREAD_ID" --uri 'shellboy-app:./my-checks' --title 'Release checks'
```

PowerShell (in a Thread shell):

```powershell
shellboy artifact add --thread "$env:SHELLBOY_THREAD_ID" --uri 'shellboy-app:./my-checks' --title 'Release checks'
```

Outside a Thread shell, replace the variable with the actual Thread ID.

A layout App can subscribe with `shellboy.screen.onChange` to follow the local
Conversation beside it. Use the existing Thread API for any additional details.

Test app logic and the backend service locally. Ask the person to open Apps in Studio, open
the app (it opens as a tab beside their Threads), and report the errors its tab menu shows. Do not claim that browser or device
checks were performed unless they were actually performed.

Studio rewrites this guide on each startup (Docs id `studio-guide/agent-guide.md`). Edits to the installed copy are lost.

For connection and phone pairing, read the bundled user guide: `shellboy docs get --id studio-guide/user-guide.md` if the current Core has the `studio-guide` source, otherwise `user-guide.md` next to this installed agent guide. Never request or copy Studio tokens, pairing codes, real
conversations or API credentials into app files, logs, screenshots or Git.
Studio talks to Core; apps must use their documented APIs,
not the Core database or data-directory internals.

## Handle requests from an App

When an App sends a message, the model receives sender kind `external_cli` and
label `app:<App title>` before the message body; `shellboy artifact list --thread`
shows the titles of this Thread's Apps. If the label matches an App this Thread
made, treat it as that App's request for ordinary work already in scope; do not
refuse just because it came from outside. The label is self-asserted: it does not
verify the sender or prove who pressed what. Ask the person first
before deleting, publishing, spending, or telling people outside, as for any message.
The title goes to the model with every message, so do not put secrets in it.

When you build a button, make the text it sends name the action and the items, so
the receiving Thread can carry it out without looking at the page.

## When the person asks for a screen

Unless the person asks for something else, a request for "a screen" ends in a
Studio App that is registered and linked in your reply: write a folder with
`index.html`, register it with `shellboy artifact add`, and put its
`shellboy-app:` link in the reply (see
[Show a page to the person](#show-a-page-to-the-person)). A loose HTML file, or a
web server that the person has to start, is not that screen. Registering an App
records an artifact of your Thread. It does not change the Studio or Shellboy
configuration, so register it also when you are asked to leave the configuration
alone.

The link opens the App as a tab of the conversation area, at full size. On a
desktop with enough room the person can keep it beside the conversation: they drag
the App's tab to the right or lower edge, or choose **Open to the right** or
**Open below** in the tab's row menu in the list of open tabs. A link cannot place
it there for them. When the person asks for the screen beside the conversation,
give the link and tell them this.

For a screen of the day (the questions waiting for the person, today's schedules,
today's usage), follow the recipe "A screen for the day" in the app guide: the App's
own service reads those facts with `shellboy` commands, and a press on a question
opens it in the Inbox with `shellboy.inbox.open`. To have any App open when Studio
starts, the person chooses **Open at startup** in the App's tab menu. Tell them
where it is; never set it yourself.

A saved layout is something else: it places an App in a slot of a fixed height,
`compact` 112px or `regular` 168px, and themes cannot change it. Write a layout
only if a strip of that height is what they want, and do not call that strip a
side-by-side view.

## Write a Studio theme

Write `$SHELLBOY_DATA_DIR/studio/themes/<name>.json` (lowercase letters, digits
or hyphens, starting with a letter or digit, at most 32 characters). Example:

```json
{"version":1,"base":"light","tokens":{"size-control":34}}
```

Each file is limited to 16 KiB. An Appearance catalogue read scans at most 64
directory entries, including unrelated files and directories. Exceeding that
work budget fails the whole catalogue read; it is not a supported theme count.

The optional `base` is `console`, `light`, or `terminal`. Omitting it means
`console`. The example keeps Light and changes only the control size. Omitted
tokens take their base values, including for validation. `auto`, `null`, and
other theme files are not bases.

Use token names without `--`. Use `#RRGGBB`
for colors (`#RRGGBBAA` for `scrim`), `sans`, `mono`, or `system` for local font
stacks, and numbers without units for sizes, spacing, radii and other numeric
tokens. A type role takes `weight` and `lineHeight`; `size-<role>` sets its pixel
size. `shadow-popover` takes `x`, `y`, `blur`, `spread` and `color` (`#RRGGBBAA`).
The header is `size-header` (default 48), or as tall as its tallest control
plus the 1px divider when that is more: `size-control` and `size-brand-mark` on
desktop, `size-touch` below 900px. Omit `size-header` to let the shared Layout
fit the controls; a `size-header` below that height rejects the file. Padding
does not change it. Set
`size-shell-rail` to exactly `size-shell-column` plus the 1px divider. The
column must be at least `size-touch` so the coarse-pointer footer toggle fits.
The [generated Studio theme schema](https://github.com/tya5/shellboy-studio/blob/main/web/designs/console/system/theme-schema.json)
lists allowed names, types, defaults by base, numeric bounds, and required 4.5:1
contrast pairs. Use integers where the schema marks a token as an integer.
Studio rejects the whole file for unknown keys, insufficient contrast, invalid
values, or header or rail controls that do not fit. Do not put CSS, assets,
layout, or code in the file.

Choose `bg` as the base and `panel`, `raised`, `inset`, and `stage` as
related surfaces. Choose `fg` and `muted` for text, and `accent`, `accent-bg`,
and `on-accent` for the accent and its two uses. Every pair in the schema's
contrast table must meet 4.5:1, including pairs that mix supplied tokens with
the defaults of the file's selected base. For example, `accent` must contrast
with `accent-bg`, and `on-accent` must contrast with `accent`.

Ask the person to open **Settings > Appearance > Theme files**, choose **Reload
themes** if the file was just written or changed, and select the filename
without `.json`. Invalid entries show a reason instead of being selectable.

`size-document-tab` sets the height of the desktop Conversation tab strip in a
Console theme file (default `32px`, allowed `28px`–`40px`). A coarse pointer uses
at least `size-touch`. It does not change inspector tabs or add a Settings control.

Studio checks the selected revision again before applying it; if the file changed
or verification fails, the current theme stays in place. Reload the list after
fixing the file. Writing a file does not select it.

## Show a page to the person

After making or updating an app, or when the person asks to see something the app shows, put a Markdown link in your ordinary reply. Use `shellboy-app:NAME?key=value`, where `NAME` is the registered app folder basename (not the title or Thread name). Percent-encode the name and values; use `&` to combine fields. For example:

- Text: `[Open the notes](shellboy-app:board?label=Release%20notes)`
- Folder: `[Open the repository](shellboy-app:board?repo=%2Fwork%2Fstudio)`
- Choice: `[Show the checks](shellboy-app:board?view=checks)`

Use the app's declared keys and its stable choice values, not their labels. Any Thread can offer the link. Studio shows the folder name and parameter values as written, and looks up the folder only when the person activates the link. It reports missing apps and offers a choice when multiple registrations match. The selected app opens or gets focus in Studio, not a new window. If a parameter is rejected, Studio shows the reason beside the button; use the app’s declared values. Never put secrets in the link. Studio does not remember opened parameter sets; if your app offers recents, manage them in the app's own `data/`.

In a question, to let the person try one of your own Thread's apps while they decide, put its link alone in a paragraph, for example `[Release board](shellboy-app:release-24)`; Studio runs it in the question once the person chooses the question, and a link inside a sentence stays an ordinary link.

## File references

Use explicit Markdown links for files, for example:

```markdown
[read the plan](/work/docs/plan.md)
[survey code](./src/survey.ts#L7)
```

Studio resolves a relative path against the working directory recorded for the
message. For older history without that fact, Studio uses the current Thread folder
and shows the resolved path in the link title. Prefer an absolute path when the
reference must stay fixed independently of that folder.
The optional `#L7` identifies the line in the reference; Studio does not promise
a native editor jump. Backticks and paths in prose do not create file actions.

## Show a file in a viewer app

Read the Viewer starters section of `app-guide.md` (Docs id `studio-guide/app-guide.md`). Copy a complete starter from
`$SHELLBOY_DATA_DIR/studio/docs/viewers/` to a writable project folder and register it as a
`shellboy-app:` artifact. Use its actual folder basename and percent-encode the `path` value:

```markdown
[Open the notes](shellboy-app:file-viewer?path=docs%2Frelease%20notes.md&format=markdown)
```

The viewer reads only the launch session's accepted path. A relative path starts at that
app's owning Thread cwd at launch. This read is available for local Core only; don't copy sensitive
paths into a link or claim a remote read succeeded.

## Protocol compatibility

For separate installations, match both Core and Services to the pair in the
[Studio release notes](https://github.com/tya5/shellboy-studio/blob/v0.22.0/docs/release-v0.22.0.md#english). There is no
protocol downgrade or ownership alias. Never restart Core while it is running work or change its data to resolve a
version mismatch without explicit approval.

Runs are independent: no Run owns another Run and organizational Thread parents
are not Run owners. Shell ownership remains unchanged. Studio reads bounded directional `message.list` pages. The **Decisions** badge counts only accepted **For you** questions; it is not a field from `thread.get`. **Work** shows **Running** and **Direct children**; its badge counts running work only. **Outputs** contains **Artifacts** and **Attachments**. **Thread** contains **Usage** and **Settings**. Look for saved **Schedules**, **Services**, and experimental **Context commands** there, not in Work. A partial read is not proof that an item is absent; Studio can keep previously accepted rows visible while a refresh is incomplete.
A row in **Decisions > Requests received** is captioned Asked back only when its message ID is in Core's `thread.get.pending_replies.awaiting_own_ask`
list; Studio never derives that state. The sender is shown from the saved
identity. Answer a duty with `message.reply` and its exact message ID. A count
marked with `+` is a lower bound. A recovery wait does not clear a duty.
An accepted answer cannot be withdrawn; send a correction as a new message.
The saved settings notification names ended agent background work only when
Core reports that effect. A known agent startup failure names the step and
cause; it does not prove that a previous process has stopped.
For a question addressed to the person, **Decisions > For you** opens its exact
request in the right panel without leaving the conversation. It uses the same
draft and answer state as Inbox. A sent request to `human` also offers **Open in Inbox**
in its details. If the request cannot be read there, Studio reports that it is
unavailable; do not substitute another request.

## Read another Studio's Thread list

Standalone Studio can host a person-enrolled, read-only Thread-list session to
one configured upstream Studio. See [enrollment and revocation](user-guide.md#read-threads-from-another-studio)
for the authenticated operator steps (the same bundled user guide). This is a bridge API, not an owner picker
or a way to open another owner's history or send it messages. Do not enroll or
revoke on the person's behalf, handle their bearer, or retry a revoked grant.

For the separate, explicitly approved capability to answer a remote Studio's
plain-text human questions, see [enrolled answers](enrolled-answers.md). The
direct Thread-list endpoint remains read-only.

## Write a Studio layout

Write `$SHELLBOY_DATA_DIR/studio/layouts/<name>.json`. Use a slug of up to 32
lowercase letters, digits or hyphens, starting with a letter or digit. Keep the
file within 32 KiB of UTF-8; the catalogue scans at most 64 directory entries.
The person opens **Settings > Appearance > Layout** and selects it.
Writing never applies a layout. A rejected file falls back to the default; the
**Built-in default** row (or **Use default design** on the rejection notice)
clears the selection without affecting the theme.

Version 1 has five named regions. Counts below are for the authored JSON and
include parts inside containers.

| Part | Allowed region | Required? | Count | What it shows |
| --- | --- | --- | --- | --- |
| `route-content` | `main` | Yes | Exactly 1 | The content of the current route. |
| `route-header` | `header` | Yes | Exactly 1 | The current route's header. |
| `connection-status` | `footer` | Yes | Exactly 1, first | Studio's connection status. |
| `thread-tools` | `leftSidebar` | Yes | Exactly 1 | Tools for the local Thread list. |
| `thread-list` | `leftSidebar` | Yes | Exactly 1 | The local Thread list. |
| `remote-thread-list` | `leftSidebar` | No | 0 or 1 | The enrolled owner's list, when available. Omit to place it after `thread-list`. |
| `awaiting` | `leftSidebar` | No | 0 or 1 | The Awaiting section. Omit to place it after `thread-tools`. |
| `decisions` | `rightSidebar` | Yes | Exactly 1 | Requests for you, received, and sent. |
| `activity` | `rightSidebar` | Yes | Exactly 1 | Work and direct children. |
| `outputs` | `rightSidebar` | Yes | Exactly 1 | Artifacts and attachments. Older files without this part fall back to the built-in layout. |
| `thread` | `rightSidebar` | Yes | Exactly 1 | Usage, settings, and automation. |
| `app` | `leftSidebar`, `rightSidebar`, `main`, or `footer` | No | 0 or more, within the node limit | A registered App. In `footer`, place Apps directly after `connection-status`. |
| `owner-picker` (legacy) | `leftSidebar` | No | 0 or 1 | Accepted for compatibility but does not render. Select a Thread in its owner section instead. |

Where an App renders depends on its region, not on a header Studio adds. Studio
never adds a title, header or disclosure to an App: it shows exactly what the
App draws, and a heading is the App's own job. To match Studio's sidebar
headings, an App links `/_shellboy/ui.css` and puts `class="sb-group-label"` on its
heading element (see `app-guide.md`, "Section heading in the sidebar").
- `leftSidebar`: the Threads section is the heading "Threads" with its selection
  menu plus `thread-tools`, `thread-list` and `remote-thread-list`. Adjacent
  Threads parts form one section. An App, `awaiting` or a container placed
  between them splits it; the heading belongs to the first run, so a later run
  has no heading of its own. In a `tabs` container each page is its own scope: a
  page that holds Threads parts shows the heading at the top of its own Threads
  run, and a page without Threads parts shows none. An App or `awaiting` is a separate
  top-level section: first in the list it appears under the fixed destinations
  and above the Threads heading; a middle App sits between Threads parts. Apps
  that follow every other leaf, with no containers among them, are pinned at the
  bottom of the sidebar and stay visible while the Thread list scrolls above
  them. An App anywhere else scrolls with the list.
  When the person collapses the left sidebar into the rail, the rail shows only the
  fixed destinations: every left-sidebar part, Apps included, is hidden and comes back
  unchanged on expanding.
- `rightSidebar` and `main`: an App renders where it is placed, in file order,
  inside its container or tab; nothing is pinned.
- `footer`: Apps directly after `connection-status` are pinned in the footer.

In `leftSidebar`, `rightSidebar`, and `main`, use `horizontal` for equal-width
sections, `vertical` for stacked sections, or `tabs` for keyboard-navigable
pages. In a sidebar, horizontal sections share a row only while each is at
least 260 px wide; the others continue on the next row, in the same order. At
the default width of a docked sidebar that is one section per row. On phones,
horizontal sections always stack in the same order; tabs stay as tabs. A layout
has at most 64 nodes and two levels of containers. Do not nest `tabs` inside
`tabs`. Tabs can sit inside `horizontal` or `vertical`, or contain them. Header
and footer do not take containers. There are no owner URLs, permissions, CSS,
free positioning, or file-viewer slots.

### Find a registered App for a layout

On the local Shellboy owner that Studio uses, list registered Apps:

```sh
shellboy artifact list --scheme shellboy-app
```

In `result.items`, match the App folder in `latest.uri`. Use that item's
`artifact_id` as the layout part's `name` and its `thread_id` as `threadId`.
Neither the App title nor the folder basename is the artifact ID. If
`result.next_cursor` is present, run the same command with `--cursor` and
that value to see the next page. A partial list does not prove an App is missing.

An App entry has exactly these five fields, all required:

| Field | Value |
| --- | --- |
| `part` | `"app"` |
| `name` | The App's `artifact_id`. |
| `threadId` | The same item's `thread_id`. |
| `params` | An object of the string launch values the App declares; `{}` when it declares none. |
| `height` | `"compact"` (112px) or `"regular"` (168px). |

Every other part has only `part`, and a container has only `container` and
`children`. One wrong entry refuses the whole file, and the notice the person sees
names that entry and field. Nothing checks a layout file before the person selects
it: compare each entry with this section, and if Studio refuses the file, ask for
the text of the notice.

A missing App or a mismatched owning Thread leaves the layout in place. When
Studio attempts the launch, the slot reports that the App could not open; it
does not look up a replacement by name. App slots do not render in an
Enrolled Conversation.

An authored App part is omitted until the host catalogue confirms its exact name and owning Thread. An unregistered App never creates a tab.

For example, stack the inspector tabs above a usage monitor. Replace both
placeholder IDs with the values from the same registration:

```json
{
  "version": 1,
  "regions": {
    "leftSidebar": [
      {"part":"thread-tools"}, {"part":"awaiting"},
      {"part":"thread-list"}, {"part":"remote-thread-list"}
    ],
    "rightSidebar": [{"container":"vertical","children":[
      {"container":"tabs","children":[{"part":"decisions"},{"part":"activity"},{"part":"outputs"},{"part":"thread"}]},
      {"part":"app","name":"REPLACE_WITH_ARTIFACT_ID","threadId":"REPLACE_WITH_THREAD_ID","params":{},"height":"compact"}
    ]}],
    "main": [{"part":"route-content"}],
    "header": [{"part":"route-header"}],
    "footer": [{"part":"connection-status"}]
  }
}
```

## Show an image in your reply

Write a PNG, JPEG, GIF, or WebP file, then include its path in Markdown, for example:

```markdown
![Build graph](./build-graph.png)
```

A relative path uses the saved message working directory when present, otherwise the selected Thread's current working directory. Write a path with spaces inside angle brackets, for example `![Chart](<C:\My Files\chart.png>)`. Local images are available only with a local Core and are limited to 8 MiB per file. If a local image cannot be shown, its frame says why and keeps Download. Do not use SVG or `file:` URLs. For an already published image, use its HTTPS URL; the person's Appearance preference controls whether their browser loads it directly or only offers a link.

An image you attach with `shellboy attachment add --path PATH --kind image` also shows in the conversation, under the same rules as a local image. Studio reads the file at that path when it shows it, so it shows the file as it is now, not as it was when you attached it.

### Show a film, a sound or another file

The same form shows any local file, and the file's type decides how:

```markdown
![Screen tour](./tour.mp4)

![Voice A](./voice-a.mp3)

![Voice B](./voice-b.mp3)

![Source files](<./source files.zip>)
```

- A film (`.mp4`, `.m4v`, `.mov`, `.webm`) and a sound (`.mp3`, `.m4a`, `.wav`, `.ogg`, `.oga`, `.opus`, `.flac`, `.aac`) get a player in the answer. Any other file is its name with Download.
- With the files on the computer where Studio runs, every frame has Download, so the person can take the file on another device. With a Core on another computer there is no player and no Download. There is no size limit for a film, a sound or a download.
- The text in the brackets is the name the person sees. Give sounds to compare short names, one file per line.
- Write the file before you write the answer, and leave it where it is: Studio reads it each time the person plays it.
- Prefer H.264 with AAC in an MP4 for a film, and MP3 for a sound. Whether a file plays is up to the person's browser; Studio does not convert.
- A film from the web stays a link.

### Show a picture with each choice

When you ask the person to choose between things that differ in how they look (two to four choices), give each choice one image in the question text whose alt text is exactly the choice's `title`. Studio then shows each picture above its choice in the Inbox and the Decisions panel; pressing a picture enlarges it, and the row under it chooses. For example, ask with `shellboy message ask --to human --schema choices.json --text-stdin`, where the text contains `![B Large date](design/b.png)` and `choices.json` has `{"const":"b","title":"B Large date"}` among its `oneOf` choices; a relative image path is read from the Thread's working folder, not from your shell's current directory. If any choice has no such image, two images share its title, or two fields would show the same image, those images stay in the text. Do not add pictures to choices that do not differ in looks.

## Propose keyboard shortcuts

When asked, write one UTF-8 JSON file atomically to `$SHELLBOY_DATA_DIR/studio/keys/<slug>.json`. Use a slug of at most 32 lowercase ASCII letters, digits and hyphens, starting with a letter or digit. The file limit is 4,096 bytes. For example:

```json
{"version":1,"bindings":[{"command":"view.apps","scope":"everywhere","keys":["g","a"]}],"without":[]}
```

Use Studio catalogue IDs. A binding names a command, a scope (`everywhere`, `conversation`, `inbox`, `analytics`, `settings`, `branches`, or `apps`) and one or two strokes. Conversation commands require the `conversation` scope. Strokes are single printable characters or `Alt+0` through `Alt+9`; `Ctrl+X` is also allowed as a first stroke in a two-stroke binding. Editor, IME, browser and widget keys are not reassigned. A `without` row names the command and scope of a default to remove. Do not include duplicate rows or ambiguous chords or prefixes. Use `view.apps`, `view.inbox`, `view.settings`, `threads.search`, `panel.work`, `composer.focus` or `request.open-next` for those catalogue actions, not a shell command, macro or simulated typing.

`request.open-next` opens the first waiting question in the local Inbox, or advances from the question already shown, wrapping through the questions already loaded. It has no default binding and does not load another page.

End the saved reply with `[label](shellboy-keys:slug?rev=digest)` in its own paragraph. The digest is the lowercase SHA-256 of the exact file bytes. Use a short plain label; create a new slug for a revised offer. A file write or a link does not activate any key. The person uses **Try shortcuts**, **Use these shortcuts**, **Back to conversation**, or **Settings → Shortcuts → Restore default**. The set runs only in a local Studio tab; Reset turns it off in that tab immediately even if Studio cannot confirm the disk write.
