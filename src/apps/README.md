# Making an app

If the current Core owner has the `studio-guide` Docs source, run
`shellboy docs search --source studio-guide --query shellboy.call` and use the
returned `shellboy docs get` command for this app guide. If the source was set
up manually, use its registered name. Without the source, read the installed
`$SHELLBOY_DATA_DIR/studio/docs/app-guide.md` if available. Studio refreshes it at startup and serves the same text at `/_shellboy/guide.md`, beside `/_shellboy/api.js`.

Unless the person asks for something else, a request for "a screen" ends in an app that you have registered and linked in your reply (`[Open the board](shellboy-app:FOLDER)`). Registering records a Thread artifact; it is not a change to the Studio or Shellboy configuration.

An app is a Thread artifact whose URI uses the `shellboy-app:` scheme. You write the app in a folder anywhere you like and register the folder; there is no apps directory and no required manifest. Studio finds apps with `artifact.list`, and the person opens them from **Outputs > Artifacts** or under **Apps** in the Web UI.

## The whole app in one picture

```text
Thread (owns the whole app; you build and change both halves)
  artifact = frontend: the folder (shellboy-app:), versioned, opened by the person
  service  = a named Core service of this Thread, resolved by Studio
  data/    = app state: the page and Thread read and write it
```

The page never starts anything. It reads `data/`, and calls a named service of its owning Thread with `shellboy.call(serviceName, path, body)` when it must act. Several pages can call the same service, and one page can combine calls to several services; services do not know about each other. A service can also update the app's `data/` when configured with that path; the page redraws through `data.onChange`. Forking or rewinding the Thread copies the artifact (the page) but not its service, so the backend stays with the original Thread. If a service fails, its Thread is notified; its output stays readable with `shellboy shell read`.

## Layout

```text
kanban/
  index.html  plain HTML and JS; there is no build step
  app.json    optional launch declarations
  data/       the app's own files, also yours to read and edit from the Thread
```

### Register the folder

Register the folder once, from your own working directory, in your own Thread:

```sh
shellboy artifact add --thread "$SHELLBOY_THREAD_ID" --uri shellboy-app:./kanban --title Kanban
```

The CLI turns `./kanban` into an absolute folder. The entry is always `index.html`. The Thread that owns the artifact is the app's bound Thread; forks and rewinds carry the app as Core copies artifacts. After a change, `shellboy artifact update --artifact A --uri shellboy-app:./kanban` publishes a new version reference; the person reloads the tab to see it.

Studio reads regular files inside the folder directly, only when its server runs on the owner machine. Registering a folder does not start or select a service. `data/` is read and written by Studio on the local disk, so an app works where Studio and the folder are on the same machine. Files served unchanged stream up to the length observed when opened, with no configured per-file cap. The pinned Core protocol frame limit bounds the raw file bytes buffered for inline previews and for app HTML that Studio rewrites to add the API and script attributes.

A single HTML file is shared with `shellboy artifact add --thread "$SHELLBOY_THREAD_ID" --uri ./report.html --title Report --mime text/html` instead. Studio shows it as one static page, without `shellboy.*` and without its neighbouring files. Core does not inherit the MIME type on update, so pass `--mime text/html` on every `shellboy artifact update` of that page too; a version without it is no longer opened as a page.

Hand an app over by copying its folder, then register it again in the other Thread.

## Rules

- Use relative URLs only, without a leading `/`: `app.js`, `img/logo.png`, `data/x.json`. Never write a host or port into an app. Reach Shellboy only through `shellboy.*`.
- The page runs sandboxed with no origin of its own. **`localStorage`, `sessionStorage`, IndexedDB and cookies don't work** and throw or do nothing. Keep state with `shellboy.data.*`. A page can't navigate the window it sits in, and `alert` and popups are allowed.
- Scripts, styles, images and `fetch` from the app's own folder work with relative URLs, also `type="module"`. They and `shellboy.*` work through a tunnel as they do locally.
- `/_shellboy/api.js` is added to every HTML page for you, and errors on the page are shown to the person with a button that sends them to the bound Thread.
- Keep it small enough to read. Load nothing from other hosts if a local copy will do: the app should work offline.

## API

Every call returns a promise and rejects with an `Error` that has a `code`.

The page stays open while the connection is lost: calls reject until it is back, so keep unsaved text on the page and
try again. When its launch has ended, for example because Core or Studio restarted, every call rejects with code
`app_ended` until the person presses **Reopen**.

| Call | Result |
|---|---|
| `shellboy.params` | Read-only exact launch strings, after `await shellboy.ready` |
| `shellboy.app` | `{name, title, thread}`, after `await shellboy.ready` |
| `shellboy.file.read(path, cursor?)` | A regular-file page `{base64, next_cursor}`. Local Core only; `remote_core_unavailable` means no bytes were read. See Viewer starters below. |
| `shellboy.data.read(path)` | `{exists, text, hash}`, UTF-8, up to 8 MiB |
| `shellboy.data.write(path, text, {hash})` | `{hash}`. With `hash`, fails with code `conflict` if the file changed since you read it; `hash: null` means it must not exist yet. Without the option, overwrites |
| `shellboy.data.list(path?)` | `{entries: [{name, dir, size}]}`; examines up to 4096 entries in the requested directory |
| `shellboy.data.onChange(fn)` | Calls `fn({paths, gap, truncated})` soon after any file in `data/` changes, whoever wrote it: your Thread's shell, a service configured to use that folder, or the page itself. Returns a function that stops it. Watches up to 4096 entries across `data/` |
| `shellboy.thread.send(text, {thread, deliver})` | Sends a message recorded as `external_cli` with the sender label `app:<App title>`, not as a message from a person. The title is that of the App version this page runs, on one line, cut to 64 characters with `…`. `deliver` is `next` (default) or `complete`; `now` fails with Shellboy's code `invalid_argument`, passed through unchanged |
| `shellboy.thread.get(thread?)` | A Thread details object: `thread_id`, `title`, `cwd`, `connection`, `model`, `agents_path`, `shells_count`; optional fields include `run_id`, `turn_id`, `parent_thread_id`, `effort` and `archived_at` |
| `shellboy.thread.messages({thread, limit, cursor, since})` | `{items, limit, filters, next_cursor?}`, oldest first, as `shellboy history list` returns them |
| `shellboy.threads.list({query, limit, cursor, archived})` | `{items, limit, filters, next_cursor?}`; each item has `thread_id`, `title`, `cwd`, `state`, `activity`, `updated_at` and `excerpt`; `parent_thread_id` and `archived_at` may be omitted |
| `shellboy.screen.onChange(fn)` | Calls `fn(screen)` with the present screen and later changes. Returns an unsubscribe function. Only Apps placed in layout slots can follow a local Conversation; an App on its own page returns `none`. An exception thrown by a listener is an uncaught page error. |
| `shellboy.thread.onChange(fn, {thread})` | Calls `fn()` when that Thread may have changed; re-read then. Returns a function that stops it. `{list: true}` also watches the Thread list |
| `shellboy.inbox.open(messageId)` | Shows the person their Inbox on that question; **Back** returns to the app. Works only while your page is shown in Studio and has the focus, so call it from a press on the page; otherwise it rejects with code `not_in_use`. It returns nothing about the question and answers nothing. An ID that is no longer waiting shows what the Inbox shows for it |
| `shellboy.call(serviceName, path, body?)` | Resolves `serviceName` only among services owned by this app's Thread through Core (there is no cross-Thread service target), then makes one `POST path` with `body` as JSON and the service token. Returns `{status, body}`, where `body` is parsed JSON for a JSON answer, else text. Rejects with `no_backend` (unknown service), `backend_down`, `backend_refused`, `backend_timeout` (25 s), `backend_failed`, `too_large` (over 8 MiB either way) or `invalid_path`. Other HTTP statuses are the service's answer and arrive as results. No retry: the page decides |

Each `onChange` subscription calls its listener once when its watch begins, then for later changes.
For `data.onChange`,
`paths` covers the changed files since that listener's last reply. If `gap` is
true, re-list and re-read the files your page uses instead of relying on
`paths`: a file may have been removed, or the bridge no longer has that
position. `truncated` means the scan could not cover the whole directory.
An interrupted first `shellboy.ready` read waits for the same launch to be
confirmed again. Other calls are not replayed.

These thread calls return the owner's fields directly: use `thread_id`, `title`,
and `cwd` exactly, not `id`, `name`, or `working_directory`. `cwd` is the
Thread's current working directory, not necessarily the directory of every past
shell. List results are paginated; follow `next_cursor` only when needed.
`thread.get` gives configuration and current Run/Turn IDs; `state` is on each
`threads.list` item, not guaranteed on `thread.get`.

The bound Thread is the artifact's owner Thread. An archived one still works. Deleting the Thread deletes the artifact record, so the app no longer opens.

### Following the screen

A placed App learns which local Conversation is on screen and the status Studio
shows for it. This does not change the App's owning Thread or grant a new data
operation. To read more, pass the reported `thread_id` to the existing Thread API.

```html
<p id="conversation"></p>
<script>
shellboy.screen.onChange(screen => {
  const row = document.querySelector("#conversation");
  if (screen.state !== "ready") {
    row.textContent = screen.state === "opening" ? "Opening conversation..." : "No conversation available";
    return;
  }
  const awaiting = screen.awaiting;
  const questions = awaiting ? `${awaiting.count}${awaiting.exact ? "" : "+"}` : undefined;
  row.textContent = [screen.title, screen.attention ?? screen.status, questions].filter(value => value !== undefined).join(" / ");
});
</script>
```

`ready` includes `thread_id` and `title`. `status`, `attention` and `awaiting`
are present only when Studio knows them; an exact zero is different from an
omitted count. `opening` includes the ID if known. `unavailable` includes the
ID of the selected but unavailable Conversation. `none` carries no ID, including
on enrolled Conversations. This is the latest screen, not a history of changes.

## Services

Add a service to the same Thread that owns the app, giving it a stable name. Its working folder need not be the artifact folder:

```sh
shellboy service add --thread "$SHELLBOY_THREAD_ID" --name tracker --cwd ./tracker --command 'python3 service.py'
```

The service listens on loopback, chooses a free port and authenticates requests with its per-start token. Core provides a private runtime endpoint file through `SHELLBOY_SERVICE_ENDPOINT_FILE`; the service writes its `{port, token}` there. Core keeps that endpoint scoped to the named service and removes it when the service stops, is disabled or removed. Studio asks Core for the endpoint of the named service belonging to this app's Thread, and forwards the call with its token. Neither the service endpoint nor its token is placed in the artifact folder or exposed to the page.

Read the whole POST request body before answering, even if the handler does not use it. Send a `Content-Length` header with the exact number of bytes in the response body, or leave the header out and close the connection normally after the body. Do not send `Transfer-Encoding`: Studio refuses such an answer with `backend_failed`. Closing a connection with an unread request body can reset it. Studio does not retry a POST.

Hidden files and folders (names starting with `.`, such as `.env` and `.git`) are never served to the page. Keep credentials out of the artifact folder: read them from the service's environment or a file the person put elsewhere. The service's output stays in Core (`shellboy shell read`), and it can use `shellboy message ask` and waits. Periodic work uses `shellboy schedule`.

## Redistributing an app

An app is a portable folder with no Thread ID inside. Share only a clean copy. Leave out live `data/`, credentials, and private files. Check the contents before sharing the repository or ZIP archive.

Include:

- a `README.md` with the install steps ([register the folder](#register-the-folder), then run `shellboy service add ...` if needed), the credentials it needs and where the person puts them (outside the folder), and the preference questions to ask the person first;
- a `.gitignore` that excludes `data/` from Git. It does not filter a ZIP of the working folder.

Installing is the person asking a Thread to follow that README; there is no install command.

## Shared styles (optional)

`<link rel="stylesheet" href="/_shellboy/ui.css">` gives the Web UI's colour tokens, following the person's theme: `var(--bg)`, `--panel`, `--fg`, `--muted`, `--accent`, `--ok`, `--wait`, `--bad`, `--line`, and `--font-sans`, `--font-mono`. Classes: `.sb-page` for a page, `.sb-btn`, `.sb-field`, and `.sb-status.running`, `.waiting`, `.recovery`, `.ok`, `.failed` for states, which differ by shape as well as colour. `.sb-group-label` for a section heading, described below.

### Section heading in the sidebar

Studio adds no title or header around an App placed in a layout: it shows exactly what the App draws. To head your section the way Studio heads its own (the "Threads" heading), give the heading element `.sb-group-label`:

```html
<link rel="stylesheet" href="/_shellboy/ui.css">
<body style="margin: 0; padding: var(--space-8) var(--space-12)">
  <h2 class="sb-group-label">Usage</h2>
  <ul>
    <li>Weekly: 62%</li>
    <li>5-hour: 18%</li>
  </ul>
</body>
```

The class draws Studio's group-label look from the person's theme: caption type, medium weight and the muted colour; capital letters with letter spacing only when the page's `lang` is English. A heading that is first in its container takes no space above it. Its left edge is your own: remove the body's margin and pad its sides with `var(--space-12)` to line it up with Studio's sidebar headings. An App that wants no heading draws none.

## Patterns

Two pages can share one service: register `tracker` once in the Thread, then both `index.html` and `admin.html` can call `shellboy.call("tracker", "/issues")`. A dashboard page can combine independent services without coupling them:

```js
const [issues, dates] = await Promise.all([
  shellboy.call("tracker", "/issues", {}),
  shellboy.call("calendar", "/events", {}),
]);
if (issues.status !== 200 || dates.status !== 200) throw new Error("A service request failed");
renderDashboard(issues.body, dates.body);
```

The page (or the Thread) composes the results; `tracker` and `calendar` remain unaware of each other.

**Keep a list both you and the page edit.** Store it as JSON in `data/`, and write with the hash, so a concurrent edit is noticed rather than lost:

```js
await shellboy.ready;
async function update(change) {
  for (let i = 0; i < 3; i++) {
    const { exists, text, hash } = await shellboy.data.read("items.json");
    const next = change(exists ? JSON.parse(text) : []);
    try { return await shellboy.data.write("items.json", JSON.stringify(next, null, 2), { hash: exists ? hash : null }); }
    catch (e) { if (e.code !== "conflict") throw e; }
  }
  throw new Error("Kept changing while saving");
}
```

**The app is how the person talks with the Thread.** This is the main pattern: the Thread writes state to `data/`, the app renders it, and the person's answer returns by `thread.send`. It suits a guided lesson with diagrams and questions, a review queue, or anything that would otherwise be a long conversation.

```js
// In the page: draw whatever the Thread last wrote, and send answers back.
async function draw() {
  const { exists, text } = await shellboy.data.read("state.json");
  render(exists ? JSON.parse(text) : { step: "starting" });
}
await shellboy.ready;
shellboy.data.onChange(draw);
form.onsubmit = () => shellboy.thread.send(JSON.stringify({ answer: input.value }));
```

```sh
# In the Thread's shell: write the next state. Write to a temp name and rename, so the page never reads half a file.
cat > lesson/data/.next <<'JSON'
{"step": "question", "text": "Which of these is a stable sort?", "choices": ["merge", "quick"]}
JSON
mv lesson/data/.next lesson/data/state.json
```

**What the Thread receives.** Before the message body, the model receives the
sender kind `external_cli` and the self-asserted label `app:<App title>`.
These saved sender facts are also available from `shellboy history list`
(`provenance.sender`) and `shellboy message get --message ID` (`sender`).

Find the App with `shellboy artifact list --thread "$SHELLBOY_THREAD_ID"`. The
model reads the title, so do not put secrets in it. A rename changes later
messages only; two Apps with the same title give the same label.

When the label matches an App this Thread made, treat the message as that App's
request for ordinary work already in scope. Do not refuse just because it came
from outside. The label does not verify the sender or prove who pressed what.
Before deleting, publishing, spending, or telling people outside, ask the person
first, as for any message.

**Build a button that sends a complete request.** Name the action and the items
in the text the button sends, so the Thread can act without looking at the page.
For example: `Summarize review items R12 and R14 in data/summary.md`, not `Run`.

**Ask the Thread to do something, and show when it's done.** Send a request, and re-read when files change:

```js
await shellboy.thread.send("Summarise today's mail into data/summary.md");
shellboy.data.onChange(render);
```

`thread.onChange` tells you the conversation changed, for the rare page that shows it. Prefer `data/`: the page shouldn't have to parse a conversation.

**A tracker watcher: a service plus its board page.** The service polls the tracker every 5 minutes and writes `data/issues.json`; the page draws it, and its refresh button calls `/refresh`, which runs one poll and returns its result. A failed poll ends the process with a non-zero exit, so Core's failure notice reaches your Thread.

Put `service.py` and the board's `index.html` in the same directory. Set `tracker_dir` to its absolute path and use it in both commands. Core resolves a relative service `--cwd` against the Thread's working directory, not the directory where you run these commands.

```sh
tracker_dir='/absolute/path/to/tracker'
shellboy artifact add --thread "$SHELLBOY_THREAD_ID" --uri "shellboy-app:$tracker_dir" --title "Tracker board"
shellboy service add --thread "$SHELLBOY_THREAD_ID" --name tracker --cwd "$tracker_dir" --command 'python3 service.py'
```

Use `python` instead of `python3` on Windows. Configure the tracker URL and supply `TRACKER_TOKEN` in the service environment before starting it; do not put credentials in the app folder. If you add an admin view, keep its HTML in the same app folder so both views read the same `data/issues.json`.

```python
# ./tracker/service.py
import http.server, json, os, secrets, threading, urllib.request
os.makedirs("data", exist_ok=True)
token = secrets.token_hex(16)
lock = threading.Lock()
def poll():
    req = urllib.request.Request("https://tracker.example/api/issues",
        headers={"Authorization": "Bearer " + os.environ["TRACKER_TOKEN"]})  # credential from the environment, not the folder
    with urllib.request.urlopen(req) as r: data = r.read()
    with open("data/.next", "wb") as f: f.write(data)
    os.replace("data/.next", "data/issues.json")   # the page's data.onChange fires
    return json.loads(data)
def loop():
    while True:
        try:
            with lock: poll()
        except Exception as e:
            print("poll failed:", e, flush=True)
            os._exit(1)   # a non-zero exit is what makes Core notify the Thread
        wake.wait(300); wake.clear()
wake = threading.Event()
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        size = int(self.headers.get("Content-Length", "0"))
        if len(self.rfile.read(size)) != size:
            return
        if self.headers.get("Authorization") != "Bearer " + token:
            self.send_response(401); self.send_header("Content-Length", "0"); self.end_headers(); return
        if self.path not in ("/issues", "/refresh"):
            self.send_response(404); self.send_header("Content-Length", "0"); self.end_headers(); return
        try:
            with lock:
                if self.path == "/refresh":
                    body = poll()      # refresh writes data and returns the fetched issue list
                else:
                    with open("data/issues.json", encoding="utf-8") as f: body = json.load(f)
            code = 200
        except Exception as e:
            code, body = 502, {"ok": False, "error": str(e)}
        out = json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
srv = http.server.HTTPServer(("127.0.0.1", 0), H)
with open(os.environ["SHELLBOY_SERVICE_ENDPOINT_FILE"], "w", encoding="utf-8") as f:
    json.dump({"port": srv.server_port, "token": token}, f)
threading.Thread(target=loop, daemon=True).start()
srv.serve_forever()
```

```js
// In the page.
await shellboy.ready;
async function draw() {
  const { exists, text } = await shellboy.data.read("issues.json");
  render(exists ? JSON.parse(text) : []);
}
shellboy.data.onChange(draw);
refresh.onclick = () => shellboy.call("tracker", "/refresh", {}).catch((e) => show(e.code === "backend_down" ? "The tracker service is stopped" : e.code === "no_backend" ? "No tracker service is configured" : e.message));
```

**A screen for the day: waiting questions, today's schedules and usage.** Studio has no feed of these facts for an app. A service of your Thread reads them from Core with ordinary commands and writes `data/today.json`; the page draws the file, and a press on a question opens it in the Inbox. `schedule list` answers for one Thread, so name the Threads whose schedules the person wants to see. Put both files in one folder and register it and the service as in the tracker example, with `--name today`.

```python
# ./today/service.py
import json, os, subprocess, time
from datetime import datetime, time as clock, timedelta
THREADS = [os.environ["SHELLBOY_THREAD_ID"]]   # whose schedules to show
def shellboy(*args):
    done = subprocess.run(["shellboy", *args], capture_output=True, text=True, encoding="utf-8", timeout=60)
    if done.returncode: raise RuntimeError(done.stdout or done.stderr)
    return json.loads(done.stdout)["result"]
def midnight(day): return datetime.combine(day, clock.min).astimezone()   # a day of a clock change is not 24 hours
def questions(start, end):
    page = shellboy("message", "list", "--awaiting", "--to", "human")
    return {"items": [{"id": q["message_id"], "title": q["excerpt"]} for q in page["items"]], "more": bool(page.get("next_cursor"))}
def schedules(start, end):
    rows = [s for t in THREADS for s in shellboy("schedule", "list", "--thread", t)["items"] if s["enabled"] and s["next_at"]]
    rows = [(datetime.fromisoformat(s["next_at"]), s["description"] or s["command"]) for s in rows]
    return [{"at": at.isoformat(), "title": title} for at, title in sorted(rows) if at < end]
def tokens(start, end):
    page = shellboy("usage", "get", "--group-by", "day", "--since", start.isoformat(), "--until", end.isoformat())
    totals = [day["total"]["total_tokens"] for day in page["items"]]
    if page["more"] or not page["scope_complete"] or any(t["known_sum"] is None or t["unknown_count"] for t in totals): return None
    return sum(t["known_sum"] for t in totals)
def known(read, *args):
    try: return read(*args)
    except Exception as e: print(read.__name__, "failed:", e, flush=True)   # None: this fact is unknown, the others stand
os.makedirs("data", exist_ok=True)
while True:
    now = datetime.now().astimezone()
    start, end = midnight(now.date()), midnight(now.date() + timedelta(days=1))
    facts = {"read_at": now.isoformat(), **{read.__name__: known(read, start, end) for read in (questions, schedules, tokens)}}
    with open("data/.next", "w", encoding="utf-8") as f: json.dump(facts, f)
    os.replace("data/.next", "data/today.json")
    time.sleep(60)
```

```html
<!-- ./today/index.html -->
<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/_shellboy/ui.css">
<body class="sb-page">
<h2>Questions for you</h2><div id="questions"></div>
<h2>Still to run today</h2><div id="schedules"></div>
<h2>Tokens today</h2><div id="tokens"></div>
<p id="read"></p><p id="problem" role="alert"></p>
<script type="module">
  const time = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const line = (text) => Object.assign(document.createElement("p"), { textContent: text });
  const list = (rows, none) => rows === null ? [line("Unknown")] : rows.length ? rows : [line(none)];
  function question({ id, title }) {
    const button = Object.assign(document.createElement("button"), { className: "sb-btn", textContent: title });
    button.onclick = () => shellboy.inbox.open(id).catch((e) => { problem.textContent = e.message; });
    const row = line("");
    row.append(button);
    return row;
  }
  const nothing = { questions: null, schedules: null, tokens: null };
  let shown = false;
  function show(facts) {
    questions.replaceChildren(...list(facts.questions && facts.questions.items.map(question), "None"), ...(facts.questions?.more ? [line("More in the Inbox")] : []));
    schedules.replaceChildren(...list(facts.schedules && facts.schedules.map((s) => line(`${time(s.at)} ${s.title}`)), "None"));
    tokens.textContent = facts.tokens === null ? "Unknown" : facts.tokens.toLocaleString();
    read.textContent = facts.read_at ? `Read at ${new Date(facts.read_at).toLocaleString()}` : "Not read yet";
    shown = true;
  }
  async function draw() {
    try {
      const { exists, text } = await shellboy.data.read("today.json");
      show(exists ? JSON.parse(text) : nothing);
      problem.textContent = "";
    } catch (e) {
      if (!shown) show(nothing);
      problem.textContent = `Could not read the latest facts: ${e.message}`;
    }
  }
  await shellboy.ready;
  shellboy.data.onChange(draw);
</script>
```

Show a fact you could not read as unknown, never as zero or "none", and keep the time of the last reading on the page: when the service or Core stops, that time is what tells the person how old the rest is. A file the page cannot read is said in one line, and what is already on the page stays. Token totals count what providers reported; an unreported amount makes the day's total unknown.

To have this screen open when Studio starts, the person opens the app and chooses **Open at startup** in its tab menu. That is their choice: tell them where it is, and never set it for them or edit Studio's files to do so.

**Charts.** Draw inline SVG from `data/` files; no library is needed for bars and lines.

## Moving an app made for an earlier layout

- **Shared state:** move the files from `$SHELLBOY_DATA_DIR/apps/<name>/data/` to `data/` inside the folder registered as the `shellboy-app:` artifact. Update the service's working folder or state path so it writes there. Confirm the new files are current before removing the obsolete copies from the old folder; keep any unrelated data.
- **Page calls:** replace direct requests to the old backend address or port with `shellboy.call(name, path, body)`. Keep the request paths in the service, but remove stale URLs and port settings from the page. The name resolves only within the app's owning Thread.
- **Service identity:** instead of identifying the backend in the page by its address or port, name the existing Core service with `shellboy service set --service ID --name NAME`. Use that exact name in the page's calls. Keep the service's private runtime endpoint registration; the page does not read it.

## Checking your work

Before saying the app is done, check from your Thread shell:

- Use `shellboy service list` for the owning Thread to confirm the service is running and has the name used by the page.
- After exercising the service, verify that the exact state file the page reads exists under the app folder's `data/` and contains fresh data. An old copy elsewhere does not count.
- Compare the page's `shellboy.call` paths and request bodies to the service's handlers, and test those handlers locally without printing tokens.

These checks do not show what the page looks like or prove that it works in the browser. Tell the person what you verified, put the app's link in your reply, and ask them to open it and report missing values or visible errors.

## Launch parameters

Place optional `app.json` beside `index.html`. For example:

```json
{
  "params": [
    {"name":"label","label":"Label","kind":"text"},
    {"name":"repo","label":"Repository","kind":"folder","required":true},
    {"name":"view","label":"View","kind":"choice","choices":[{"value":"checks","label":"Checks"}]}
  ]
}
```

The form follows declaration order. Names begin with an ASCII letter and use up to 40 ASCII letters, digits, underscores or hyphens. Names and choice values must be unique within their scope. `folder` is an absolute path on the Studio machine, kept as an exact string; validation does not grant permission or read the folder. Enter it or choose it with Browse. Empty optional form fields are omitted. After `await shellboy.ready`, read `shellboy.params`, a read-only object of validated strings. Apps without a manifest or declarations open directly with an empty parameter object.

The portable contract is this app format, the values and `shellboy` API documented here. Do not depend on Studio's UI, DOM, internal artifact bookmark representation, or tab state. Identical validated sets focus an existing in-memory tab. Studio does not restore tabs or store parameter history. Use `data/` for app-owned state. Values in bookmarks are visible, so do not use them for secrets or access controls.

Named-instance links and `shellboy.instance` are retired. Studio no longer reads or writes `.instances.json` and never migrates or deletes files in `data/`. Check the exact registered folder before manually removing only its obsolete `.instances.json` metadata; choose any mapping of older app data explicitly in the app.

## Viewer starters

Studio generates copyable `file-viewer`, `diff-viewer` and `table-viewer` folders under
`$SHELLBOY_DATA_DIR/studio/docs/viewers/`. Copy one complete folder to a writable project
location, give it a unique basename, adapt it if needed, then [register the folder](#register-the-folder). Do not edit the generated copies.
These are examples, not installed apps or Services recipes. No separate backend is required.

Each starter reads its required `path` launch parameter directly. File Viewer shows a small
Markdown subset, UTF-8 text or raster images. Diff Viewer shows a saved diff as plain text; it
never runs Git. Table Viewer shows CSV or a JSON array of objects as text cells (500 rows and
50 columns at most). Files are limited to 8 MiB and pages to 48 KiB. Follow the returned
`next_cursor` until null; concatenate decoded bytes before decoding UTF-8. Do not interpret
file content as HTML or evaluate formulas.

After `await shellboy.ready`, pass `shellboy.params.path` to `shellboy.file.read`. The bridge
grants the read only when `app.json` explicitly sets `"viewer_file": true` and declares a
required text `path`. A normal text parameter named `path` grants nothing. The grant allows
only the exact accepted path for that launch and connected Core;
a page cannot supply a different path, owner or Thread. Absolute paths refer to that Core's
machine; relative paths bind to the app-owning Thread's working directory at launch. Reopen the
viewer to use a changed working directory.
This API does not write, list directories, or execute commands. If Core is remote, it refuses
with `remote_core_unavailable`; it never reads the Studio host as a fallback. Only open or
share paths appropriate to the app and person: launch links and bookmarks show parameter values.

Use the actual registered folder basename and URL-encode the path value in ordinary Markdown:

```markdown
[Open the deployment notes](shellboy-app:file-viewer?path=docs%2Fdeployment%20notes.md&format=markdown)
[Open the saved diff](shellboy-app:diff-viewer?path=changes.diff)
[Open the results table](shellboy-app:table-viewer?path=results.csv&format=csv)
```

### Services boundary

The Services `kanban-cgi` recipe currently includes a Studio-format app and instructions
to register and connect it. A separate migration should move the frontend, Studio
registration, same-Thread wiring and UI witness to Studio's guide. Services should keep
the CGI backend, named-service setup and client-neutral request/response witness. The
recipe and its dependencies are unchanged here.
