# Apps

Status: implemented (2026-11-07), local only; apps became Thread artifacts in #169 slice A (2026-11-27). Code in `src/apps/`, `web/ui-core/src/apps.ts`, `web/designs/console/screens/Apps.tsx`.

A person asks a Thread to make an app. The Thread writes a small web app, the bridge hosts it, and the Web UI shows it. Typical apps by theme: todo management, a mail viewer, monitoring a work task, data analysis and visualization.

## Decided with the user

- Shellboy communication goes through the bridge's app API. Apps get a separate origin and never see the Web UI token.
- Navigation: Apps in the left navigation; the right pane has tabs on top to move between open apps.
- Apps can send requests to Shellboy. Delivered from the app's own UI: buttons and message boxes are the author's choice.
- No build step: HTML and JS as written. Dynamic languages such as Python are fine for server-side scripts. Ease of use comes first.
- Version control is the user's choice, not required by the format.
- Sharing with colleagues is wanted: an app is a folder that can be handed over.
- Breakage must be considered.

## Security stance (user, 2026-11-07)

Personal use comes first: no permission declarations, approval prompts or per-app restrictions now. Only what is hard to add later is built in from the start: apps reach Shellboy only through the provided JS API, which the bridge serves, and on their own origin, so a stricter mode can be added later without rewriting apps.

## Uses the user wants (2026-11-07)

- A communication tool with a Thread, in place of conversation.
- A learning app made on the spot: the Thread leads with diagrams and comprehension checks, and guides the person.
- A live project dashboard from Jira or Redmine issue lists.

So a Thread must be able to drive the screen: it writes to `data/` from its shell, and the open app updates at once. Answers come back as messages the Thread can act on.

## Shape

An app is a Thread artifact whose latest version URI is `shellboy-app:` plus an absolute folder (Core: `docs/design/thread-artifacts.md`). The folder lives wherever the Thread put it; Studio has no apps directory, no `--apps-dir` and no manifest.

```text
<any folder>/
  index.html  the entry, always
  data/       the app's own files, shared with its Thread
  named service  resolved by Core within the artifact's owning Thread
```

The bridge's app API. The bound Thread is the default target; an app may name another Thread.

| API | Purpose |
|---|---|
| `data.read`, `data.write` | Own `data/`, with a hash to detect concurrent writes |
| `data.onChange(fn)` | The Thread or a script changed `data/`; the screen updates |
| `thread.send(text, thread?)` | Message a Thread, recorded as coming from the app |
| `thread.messages(thread?)`, `threads.list()` | Read conversations and the Thread list |
| `thread.onChange(fn)` | Change hints from the shared `events wait` |
| `call(serviceName, path, body?)` | One HTTP request to a named service of the artifact's owning Thread; returns `{status, body}` |

## What was built

The product ships no app: no sample, no demo folder. Tests write throwaway apps into a temp folder. The guide a model reads (`src/apps/README.md`) is installed beside the user guide in the registered `studio` docs source at startup. The same text is served at `/_shellboy/guide.md` beside `api.js`.

**Discovery and files (#169 A).** Core's `artifact.list` is the registry; Studio keeps no copy and scans no folder. `apps.list {thread?, cursor?}` returns the `shellboy-app:` artifacts of one Core page, including available owner titles on global scheme rows, and Core's `next_cursor`; the Apps view offers Show more while a cursor remains, so every app is reachable and the person decides how far to read. With a Thread selected, the Apps view lists that Thread's apps. With no Thread selected, it lists apps across live, non-archived Threads, newest first, with the owner title when present. If the owner disappears between pages, an artifact without a title still appears. Show more follows Core's cursor; list hints reconcile the displayed prefix rather than resetting pagination. The Possessions detail of the artifact opens the same tab. The app name in routes, tabs, calls and the sender label (`app:<artifact id>`) is the artifact ID. The bound Thread is the artifact's owner Thread. `apps.open` resolves the latest version and mints a file session that serves exactly that version; reload mints a new one. Studio reads the exact version's folder directly when its server runs on the owner machine. It checks the relative path and resolved target before opening a regular file; paths and links that leave the folder are refused. Studio streams unchanged files up to the length observed when opened, with no configured per-file cap. The pinned Core protocol's `MAX_FRAME_BYTES` bounds the raw file bytes buffered for previews and for app HTML that Studio rewrites to add the API and script attributes. A `text/html` local file opens as one static page in the same sandbox: only the entry is served, `api.js` is not added, and API calls fail with `not_an_app`. Without local access, Studio keeps the metadata and reports that content is not reachable. Possessions previews use the same bounded local reader. `data/` stays on the local disk under the app folder: `data.*` and the watcher work on `<folder>/data`, and a host is replaced when a new version moves the folder. Named instances are listed in `<folder>/.instances.json`. An app works where Studio and its folder share a machine, as before. There are no migrations of old `apps/` folders (pre-1.0): register them as artifacts.

**One port, opaque origins (user decision 2026-11-07).** Every app is served from the Web UI's own port, in an iframe with `sandbox` and without `allow-same-origin`. The page gets an opaque origin, so it can't read the Web UI's cookie, storage or DOM even though it shares a port. This replaces a port per app, which didn't survive a tunnel forwarding one port (`tailscale serve`, `ssh -L`). It relies on no name resolution and no extra listener, and `sandbox` is defined the same way in every engine, so by design it holds in WebView2 and WKWebView. That reasoning hasn't been tested in them.

What an opaque origin costs, and how each is handled:

| Consequence | Handling |
|---|---|
| No cookies are sent with the page's requests | Files are at `/a/<session>/<path>`. The session is 128 random bits in memory, minted by `apps.open` over the authenticated `/ws`, at most 256 of them; when full, one that is no longer valid is dropped first, else the oldest. Closing or reloading its App ends one; so does an open answered too late to show, and one whose page no browser asked for ends with the connection that opened it. A restart ends them all, and reopening the App mints another |
| Its own files are cross-origin to it | `Access-Control-Allow-Origin: *` on those files, so module scripts and `fetch` work; the path is the capability |
| An uncaught error in a cross-origin script reads "Script error." | The bridge adds `crossorigin` to `<script>` tags with a local `src` in served HTML. Other hosts' tags stay as written |
| `localStorage`, IndexedDB and cookies don't work | Said in the guide, which points to `data.*` |
| The page can't call a same-origin API | The API goes by `postMessage` to the parent frame, which forwards it |

**Isolation.** Every file under `/a/` carries `Content-Security-Policy: sandbox ...; frame-ancestors 'self'`. That matters as much as the iframe attribute: opened directly in a tab, an HTML or SVG file would otherwise be same-origin with the Web UI. `nosniff` and `no-referrer` go with it, the latter so the path doesn't leak to another site. A sandboxed page's requests carry `Origin: null`, which `/ws` and `/auth` refuse even with a valid cookie attached; `tests/apps.rs` tests that. Pages can't navigate the top window. What's left, by the stance above: a page can navigate its own frame elsewhere, and the page it lands on can use that app's API, because the parent identifies an app by its frame. Pages may also fetch other hosts freely.

**API.** `/_shellboy/api.js`, added to every HTML page ahead of the app's scripts, talks to the parent by `postMessage`. The parent (`app-frame-relay`) finds the tab by the message's source window, ignoring anything the page says about who it is, and calls `apps.call {name, op, args}` (`name` is the artifact ID) over the Web UI's own `/ws`. So the Web UI's session authorizes the call, and a page can name neither an app nor a credential. In a desktop shell only the transport under `/ws` changes. Calls: `data.read/write/list` (8 MiB, temp and rename, SHA-256 `hash` compared under a per-app lock), `thread.send` (`human: false`, `sender_label: app:<name>`), `thread.get`, `thread.messages`, `threads.list`, `thread.onChange` and `data.onChange` (long polls that hold no owner connection), and `call`. The hub session behind `thread.onChange` is held while a page waits and 30 s after the last wait returned or was cancelled; the app's one lifecycle task (the same one that watches `data/`) then releases it, so it stops counting against the hub's 64 sessions. The first wait after a release reports a change, since hints were missed. An app whose pages wait only on hints gets no `data/` walks. At most 64 apps are hosted at once; a host nobody is using gives up its slot when a new app needs one (the slot is evicted by its reference count), and a host whose folder moved in a new version is replaced. Waiting calls don't take one of the Link's four call slots, or two apps would starve the Web UI; at most 64 calls per open app, 256 per tab at the bridge. Closing a tab cancels its calls. The incoming frame limit rises from 1 to 24 MiB to carry an 8 MiB write, escaped. Each Thread subscriber carries its own position over the shared session.
The host retains one version per demanded Thread (at most the Hub's 64 watch IDs),
plus one for list changes. Each demand expires 30 s after its last wait returns
or is cancelled, independently of other demands; the session is released after
the last demand expires. A new Thread at capacity receives `busy` without
displacing existing readers. Returning to retired demand or crossing a Hub resync
produces a gap. The first wait for either feed answers with the same refresh
request as a gap, once its baseline exists. The same
launch's unfinished bootstrap read follows the next successful launch
confirmation in the browser; it is the only call automatically reissued.

**Screen context (#560).** `shellboy.screen.onChange` uses an opt-in port on the
same frame relay, not an owner operation or a theme broadcast. An `EmbeddedAppHost`
reads the shared current Conversation and its Thread projection. App pages and
windows return `none`; enrolled Conversations do not expose a local ID. No
placement grant, settings switch, or additional read API is involved. The
relay holds one port and at most one unacknowledged value per subscribed frame;
after acknowledgement it reads the latest projection. Unsubscribe, page reload,
frame retirement, and owner replacement end that frame's subscription. A stale
refresh cannot replace the admitted Conversation with a refusal.

**From an App to a question (#764).** `shellboy.inbox.open(messageId)` is answered by
the page itself: it goes to the Inbox on that question, the same navigation as a
press in Studio. It is taken only from the frame that is shown and holds the focus,
which is the App in use but not proof of a press; any other frame, and a
standalone page, gets `not_in_use`. The App learns nothing about the question.


**`data.onChange`.** One lifecycle task per app, in the bridge, however many pages are open. It runs while a page waits and 30 s after, then ends with nothing left behind. Native file events would add a dependency and platform differences, so it is a stat walk of `data/` every second, a fixed interval: at most 4096 entries per scan, on the blocking pool, not following links. The same scanner supplies the initial baseline and subsequent changes without taking the App write lock. Pages long-poll one call (`data.wait`), so a tab has no polling loop of its own, and a change made between two waits isn't lost, because the bridge retains the last change version of each scanned file. A removed file, a changed scan bound, or a replaced snapshot is reported as a gap: path-selective readers must re-list and re-read. A file changed to the same size within the file system's time resolution would be missed. Measured in Chrome on the temp owner with the earlier 200 ms interval, from `writeFileSync` in another process to the page's callback, 10 samples: 16, 29, 36, 44, 75, 79, 85, 172, 175, 190 ms (macOS, debug build, a nearly empty `data/`). These are observations, and the interval is what drives them; they haven't been measured again at 1 s (#171).

**`call`.** `shellboy.call(serviceName, path, body)` resolves a named Core service only among the services owned by the artifact's Thread (there is no cross-Thread target), then forwards `POST path` to that service's current Core-published endpoint with its token. The endpoint is private runtime state supplied by Core through `SHELLBOY_SERVICE_ENDPOINT_FILE`, never stored in the artifact folder or exposed to the page. A service can serve multiple artifacts; one page may combine multiple services and the services remain unaware of each other. Calls return `{status, body}` (JSON parsed when the response has a JSON content type, otherwise text). Typed errors remain (`no_backend` for an unknown name, `backend_down`, `backend_refused`, `backend_timeout`, `backend_failed`, `too_large`, `invalid_path`); other HTTP statuses return as results. No retry and no polling. The existing file gate still rejects every hidden path component (`.env`, `.git`, and others).


**Web UI.** Apps is in the left navigation, and under More on a phone; it lists every App. An opened App is a tab of the Conversation area, beside Threads: it can be moved, opened to the right and closed like a Thread tab, and its tab menu holds its Thread, errors, Reload and Open standalone. The saved arrangement keeps Threads only. Every open app's iframe lives in one layer directly under the shell (`AppFrames`), in the order opened, and never changes its parent or its order, because a moved frame loads its page again. The App's pane only gives the rectangle of the shown app; every other frame is hidden, so another tab, view, layout or the sign-in screen loses nothing. Focus leaving a frame goes to the edges of the App's own pane. `#/apps/<name>` (with `?values` for parameters) is the address of the open App; `#/apps` is the list. The Web UI CSP gains `frame-src 'self'`.

**Breakage.** `api.js` reports script errors, failed loads and unhandled rejections to the frame by `postMessage`. The Web UI accepts them only from that app's own frame, shows them as text (at most 20 per tab), and offers a button that sends them to the bound Thread, recorded as from the person. An entry document that cannot be served returns a plain content-unreachable message with its HTTP status. A deleted bound Thread leaves the app open with a notice, and `thread.*` calls reject; an archived one still works, with a note.

**Shared styles.** `/_shellboy/ui.css`: the three token files, status classes and `.sb-group-label`, the sidebar section-heading look (#577). Optional. The frame sends the theme, and `api.js` sets `data-ds`.

## Decisions

| Decision | Reason | Revisit when |
|---|---|---|
| `data/` is watched by a bounded stat walk rather than native events, every second (fixed, no adaptive interval; 200 ms until #171) | Simplest thing with one code path on every OS, and no new dependency. An app page left open for weeks, hidden or not, costs at most 4096 entry stats per scan. A direct `data.list` call uses the same entry-work limit for one directory. Watches have no separate depth or changed-path count limit: each hint compares two bounded snapshots | Latency or cost shows up in use |
| One port with opaque origins, not a port per app (user decision) | Works through a one-port tunnel; no name resolution; no listeners to manage | A need for storage inside apps, which would need separate origins |
| API by `postMessage` through the frame | An opaque page has no session of its own, and the frame alone can say which app it is. The Web UI must be open for an app to work | — |
| One hub session per app for hints, released 30 s after the last wait (#171) | Bounded; no owner connection; an app nobody waits on doesn't keep one of the hub's sessions. Two tabs of one app share and can split hints, which are only hints | It shows up in use |
| Error report from the button is recorded as from the person | They pressed it | — |
| `sha2` added as a direct dependency, `=0.11.1`, same version as Shellboy | The data hash; compiles nothing new | — |
| `tokio` gains `fs`, `net` and `io-util` | Files and the backend call. Already in the tree | — |
| `tokio` gains `test-util` for tests only (dev-dependency) | Paused time tests the 30 s hint-session release without waiting 30 s. No new crate | — |
| `call` is a plain HTTP/1.0 request over `tokio::net` to a loopback port, not an HTTP client crate | One POST with a bounded body; no dependency | A need for streaming or keep-alive |

## Limits, and what isn't verified

- **Tunnels.** Apps use paths on the Web UI's port, so one forwarded port carries them. Checked in Chrome through a second Host name with `--allow-host`, not through a real `tailscale serve`.
- **Other engines.** Verified in Chrome only. WebView2, WKWebView, Safari and Firefox weren't run. An `https://` tunnel serves the frame `https://` as well, so mixed content doesn't arise, but that also wasn't run.
- **Windows.** Symlink checks are unix-tested only.
- **Sharing.** A handed-over app is a folder with no Thread inside; the receiving Thread registers it as its own artifact (redistribution conventions are #169 slice B).
- **A real model** hasn't made an app. The flow is `shellboy artifact add --uri shellboy-app:./DIR` plus the guide at `shellboy docs get --id studio-guide/app-guide.md`; Core's Agent Guide names the `shellboy-app:` scheme.
- **App sends are requests, not confirmations.** `thread.send` records the sender
  kind `external_cli` and the self-asserted label `app:<App title>`: the title of
  the served version on one line, cut to Core's 64 characters, or `app` when it
  is blank. It is saved as sent, so older rows keep their artifact ID. Core puts
  both before the unchanged message body in the model's input. When the label
  matches an App this Thread made, the agent should handle ordinary work already
  in scope, not refuse just because it came from outside. The label cannot verify
  origin or a button press. Ask the person before deleting, publishing, spending,
  or telling people outside. A button's text names the action and the items so
  the Thread doesn't need to see the page.

### Manual app reload

Each open app tab offers an explicit reload. It mints a fresh file session and
remounts the iframe; it does not write or remove the app's `data/` files. App
file responses use `Cache-Control: no-cache` so cached files are revalidated.
The page is not automatically reloaded on file changes. A session-open failure
is shown, and the existing tab remains available.

### A lost connection and a restart (#740)

An open App belongs to its launch, which Studio's file session stands for. A lost
connection does not end one: the page stays mounted with its text, its calls are
refused meanwhile and work again after. A launch ends when another Core replaces the
one that admitted it, when Studio restarts, or when the bound on file sessions drops
it. Only Studio judges, by comparing: a launch in its table is valid exactly while the
Core that admitted it is the connected one. Page files and calls ask that each time,
every call names its session, and each confirmed connection asks once which of the
shown sessions are valid (`apps.launches`). Without a connected Core nothing is
launched or called, and nothing ends. The page of an ended launch
also stays: its calls are refused with code `app_ended`, and Reload reads **Reopen**
until the person presses it. A check that was refused leaves the launch unconfirmed:
Reopen too, until a later connection confirms it. Nothing reopens by itself. A launch
whose page was never served ends with the connection that asked for it. One that is
closed while disconnected, or left by a page refresh, stays until the bound drops it.

While the sign-in prompt has the view (two refused reconnects), the page has no
place, so its frame is hidden as it is in any other view: the page keeps its text
but cannot be seen or focused, and its calls are refused.
Signing out in this tab, or another data directory, ends every open App. An App in
its own window still stops at the first loss.

### Named instances

A named instance is identified by the pair of an app name and a validated
instance name. An absent instance retains the existing route and API behaviour.
The route is `#/apps/NAME/INSTANCE`; each pair has its own tab and iframe.
Names used as path components must reject separators, dot components and `..`.
The page receives `shellboy.instance` as a string or `null`. App authors choose
how to store data, conventionally under `data/<instance>/`; this is a convention,
not a security boundary, and existing data calls retain their meaning.

Instance discovery needs a bounded, durable listing, including names opened
without yet writing data. Each saved registry is bounded by 8192 serialized bytes
on reads and writes, independently of live watcher admission. The bridge owns this registry and its lifecycle; it
must not modify Shellboy's core or use its database. A shared app-wide watcher keeps up to 128 scoped snapshots per app. Each scope
uses only its own paths, so ordinary changes to another instance do not wake it.
The underlying scan is bounded; when truncated, changes outside its scanned set
may be missed and the response marks this. The watcher stops on bridge shutdown.
Unnamed legacy pages retain their existing app-wide notifications.

### Library and named apps

The section navigator lists All apps and open apps. The desktop column can
collapse, and narrow layouts open the navigator in a sheet. Reload is in the app
toolbar. The library card opens the name field; a named app row and its toolbar
use `App title: value`, a choice by its label (#730). `apps.open` returns these
words as `labels`, in the form's order, from the declaration that accepted the
values. Previously opened names
appear in the app's card. The UI calls these names, not instances; the existing
route and API terminology remain unchanged.

The New app panel sends a reviewed request in a new Thread. Five localized
prompt drafts are data in ui-core, not bundled apps. The folder picker reads at
most one 200-name `thread.cwds` page while the panel is open; the panel owns
and cancels that read on close or disposal. Loaded Thread-list order brings
known recent folders forward, followed by remaining names in owner order. The
currently selected Thread supplies the default. More than one page is not yet
listed, and the manual path remains available. The AGENTS.md guidance is
collapsed at the bottom of the library.

With no selected Thread (#176), Apps uses a Core `artifact.list` page with
`scheme: shellboy-app` and no `thread_id`. After each nonempty scheme page the bridge asks Core once for `thread.list`
with the distinct owning Thread IDs. It adds titles when available, and keeps
the artifact order and opaque Core cursor even if title retrieval fails.
List hints reconcile exactly the number of displayed
Core pages (plus one admitted Show more page), so removed entries disappear without
scanning to the end. One busy/dirty/Show more loop owns reads and admission for the active scope.
Ordinary Show more reads the published cursor; Thread Refresh reads page one.
The request cache retains ordinary scope/cursor pages under the shared tab
budget and list or Thread hints invalidate them, including in-flight reads.
Displayed pages stay pinned until replaced or the scope closes. There is no
separate catalogue cap, cross-Thread registry, or list merge.

### Open at startup

An open App without launch values offers **Open at startup** in its tab menu (#764).
The choice is Studio's own record, one per data directory; see
[Studio's own choices](studio-choices.md).

### Open standalone

An open app tab offers **Open standalone** (on a narrow screen, under the app
header's more-actions button when the title and actions do not fit). It opens
an ordinary browser tab, including when Studio was started by the desktop
launcher. The Studio tab stays open.

The standalone address identifies the app and its accepted launch values; it
is bookmarkable. It does not contain a file-session address or sign-in data.
The app fills the new tab in the same sandbox as inside Studio, with a fresh
file session. If the owner connection changes, the page stops rather than
silently reopening on the successor. On supported phones, the app can be
added to the Home Screen under its own name with the Studio icon. That shortcut
starts the app without saved launch values; it does not provide offline access.
