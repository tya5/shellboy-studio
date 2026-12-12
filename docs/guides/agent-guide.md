# Shellboy Studio: agent guide

Shellboy Studio is a browser interface for Core. Its Apps
feature hosts small web applications that can exchange data and messages with a
Thread. It does not require a separate app server.

To make an app, search the Docs source `studio-guide` if the current Core
has it: `shellboy docs search --source studio-guide --query shellboy.call`. Studio supplies
this launch source only when it starts Core and the
guide folder exists. If the source was configured manually, use its registered
name. Read the result with the returned `shellboy docs get` command. If the
current Core has no source for the Studio guides, read `docs/app-guide.md` next
to this installed agent guide for the layout, sandbox, APIs and limits. An app is a frontend folder (the artifact) plus, when it needs a
backend, a named Core service owned by the same Thread; the guide shows how pages call it. Services may be shared by several pages, or combined by one page. An app is a folder you write anywhere you like and register with
`shellboy artifact add --uri shellboy-app:./FOLDER`; there is no apps directory.

Test app logic and the backend service locally. Ask the person to open Apps in Studio, open
the app, and report any displayed errors. Do not claim that browser or device
checks were performed unless they were actually performed.

Studio rewrites this guide on each startup. Edits to the installed copy are lost.

Read the bundled user guide with `shellboy-studio guide user` for connection and
phone pairing. Never request or copy Studio tokens, pairing codes, real
conversations or API credentials into app files, logs, screenshots or Git.
Studio talks to Core; apps must use their documented APIs,
not the Core database or data-directory internals.

## Write a Studio theme

Write `$SHELLBOY_DATA_DIR/studio/themes/<name>.json` (lowercase letters, digits
or hyphens, starting with a letter or digit, at most 32 characters). Example:

```json
{"version":1,"tokens":{"accent":"#50cdfa","font-sans":"mono","size-title":25,"type-title":{"weight":650,"lineHeight":1.3},"space-8":9,"size-control":34,"radius":5}}
```

Each file is limited to 16 KiB. An Appearance catalogue read scans at most 64
directory entries, including unrelated files and directories. Exceeding that
work budget fails the whole catalogue read; it is not a supported theme count.

Use token names without `--`. Omitted tokens use Console values. Use `#RRGGBB`
for colors (`#RRGGBBAA` for `scrim`), `sans`, `mono`, or `system` for local font
stacks, and numbers without units for sizes, spacing, radii and other numeric
tokens. A type role takes `weight` and `lineHeight`; `size-<role>` sets its pixel
size. `shadow-popover` takes `x`, `y`, `blur`, `spread` and `color` (`#RRGGBBAA`).
For `size-header`, allow room for the touch target, top and bottom padding,
and divider; omit it to let the shared Layout fit the controls. Set
`size-shell-rail` to exactly `size-shell-column` plus the 1px divider. The
column must be at least `size-touch` so the coarse-pointer footer toggle fits.
The shipped
Console token catalogue defines the supported names. Studio rejects
unknown keys, low text contrast, and out-of-range values as a whole. Do not put
CSS, assets, layout or code in the file. The person selects it in Appearance, which validates the file again before
applying it. Writing the file does not apply it.

## Show a page to the person

After making or updating an app, or when the person asks to see something the app shows, put a Markdown link in your ordinary reply. Use `shellboy-app:NAME?key=value`, where `NAME` is the registered app folder basename (not the title or Thread name). Percent-encode the name and values; use `&` to combine fields. For example:

- Text: `[Open the notes](shellboy-app:board?label=Release%20notes)`
- Folder: `[Open the repository](shellboy-app:board?repo=%2Fwork%2Fstudio)`
- Choice: `[Show the checks](shellboy-app:board?view=checks)`

Use the app's declared keys and its stable choice values, not their labels. Any Thread can offer the link. Studio shows the folder name and parameter values as written, and looks up the folder only when the person activates the link. It reports missing apps and offers a choice when multiple registrations match. The selected app opens or gets focus in Studio, not a new window. If a parameter is rejected, Studio shows the reason beside the button; use the app’s declared values. Never put secrets in the link. Studio does not remember opened parameter sets; if your app offers recents, manage them in the app's own `data/`.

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

Read the Viewer starters section of `docs/app-guide.md`. Copy a complete starter from
`$SHELLBOY_DATA_DIR/studio/docs/viewers/` to a writable project folder and register it as a
`shellboy-app:` artifact. Use its actual folder basename and percent-encode the `path` value:

```markdown
[Open the notes](shellboy-app:file-viewer?path=docs%2Frelease%20notes.md&format=markdown)
```

The viewer reads only the launch session's accepted path. A relative path starts at that
app's owning Thread cwd at launch. This read is available for local Core only; don't copy sensitive
paths into a link or claim a remote read succeeded.

## Protocol compatibility

Studio v0.9.1 pairs with Core v0.23.0 (IPC 85); its desktop packages
include Services v0.5.1. For other versions, check the exact pairing in the
[release notes](https://github.com/tya5/shellboy-studio/releases). There is no
protocol downgrade or ownership alias. Never restart Core while it is running work or change its data to resolve a
version mismatch without explicit approval.

Runs are independent: no Run owns another Run and organizational Thread parents
are not Run owners. Shell ownership remains unchanged. Studio reads bounded directional `message.list` pages. The **Decisions** badge counts distinct accepted request IDs across **For you**, **Requests received**, and **Requests sent**; it is not a field from `thread.get`. **Activity** shows Work and direct children. **Thread** shows outputs, Usage, and Settings, including Automation.
A row in **Decisions > Requests received** is captioned Asked back only when its message ID is in Core's `thread.get.pending_replies.awaiting_own_ask`
list; Studio never derives that state. The sender is shown from the saved
identity. Answer a duty with `message.reply` and its exact message ID. A count
marked with `+` is a lower bound. A recovery wait does not clear a duty.

## Show an image in your reply

Write a PNG, JPEG, GIF, or WebP file, then include its path in Markdown, for example:

```markdown
![Build graph](./build-graph.png)
```

A relative path uses the saved message working directory when present, otherwise the selected Thread's current working directory. Local images are available only with a local Core and are limited to 8 MiB per file. If a local image cannot be shown, Studio offers its path through the normal Markdown file link action. Do not use SVG or `file:` URLs. For an already published image, use its HTTPS URL; the person's Appearance preference controls whether their browser loads it directly or only offers a link.
