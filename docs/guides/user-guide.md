# Shellboy Studio: user guide

[日本語](#日本語)

## Install and open Studio

Download Studio for your platform from the [published releases](https://github.com/tya5/shellboy-studio/releases) and verify the archive against that release’s `SHA256SUMS`. If you install Core or Services separately from Studio, use the matching versions for both in the [Studio release notes](https://github.com/tya5/shellboy-studio/blob/v0.22.0/docs/release-v0.22.0.md#english). Use the listed Core version even if you start it separately or attach to one already running. Before upgrading an existing installation, quit Studio and shut down Core, then back up the entire Core data directory and any config outside it. Core applies migrations on startup; there is no automatic downgrade.

- **macOS 14 or later, Apple silicon:** Extract the desktop ZIP and open **Shellboy Studio.app**. It is not signed with an Apple Developer ID and is not notarized. If Gatekeeper blocks it, review the warning and use **Open Anyway** in System Settings > Privacy & Security only if you trust the download.
- **Windows x64:** Extract the entire desktop ZIP, keep all extracted files and folders together, and open `Shellboy Studio.exe`. See the [Windows desktop guide](windows-desktop.txt) for security warnings and shortcut arguments. The executable is unsigned; follow your organization's policy.
- **CLI (including Linux x64):** Run `shellboy` and leave that terminal open. Skip starting Core only if the required Core version is already running under the same OS account for the same data directory. In another terminal run `shellboy-studio` and open the printed URL. Keep its token private. Studio binds to `127.0.0.1:8751` by default. If you use a custom Core data directory, pass the same absolute `--data-dir DIR` to both commands.

The desktop app opens your default browser and signs in locally. It attaches to a Core instance already running on the selected data directory or starts its bundled Core if needed. To use custom Core settings, launch with `--config PATH` and `--data-dir PATH`; relative paths are resolved from the launch folder. Don't start another Core instance for the same data. Opening the app again reopens the running Studio, but a different requested data directory requires quitting the existing Studio first.

On macOS, if Studio launches with `/` as its working folder, a bundled Core it starts uses your home folder if it can open it. Other launch folders stay unchanged.

The macOS and Windows ZIPs and the Linux desktop AppImage include the pinned Shellboy Services tools and recipes. On macOS, look inside `Shellboy Studio.app/Contents/Resources`: the tools are in `bin/` and the recipes in `recipes/`. On Windows, the tools sit next to `shellboy.exe`, and the recipes are in `recipes/` in the extracted folder. The tools are on the PATH of Core that Studio starts, not on the system PATH or the PATH of an already running Core. Studio does not configure or start these services.

### Check for Studio updates

Each time it starts, the desktop app asks GitHub once whether a newer Studio is published, and shows a notice if there is one. It downloads and installs nothing. To stop asking, turn off **Settings > Studio > Updates > Check for Studio updates**. The CLI version never asks.

### Run the Linux desktop AppImage

On x86_64 Linux, verify the `.AppImage` against the release’s `SHA256SUMS`, then run the commands below from the download folder in a graphical desktop session. You need FUSE 2, `xdg-open` (from `xdg-utils`), and a default browser. Studio opens that browser and starts the bundled Core when Core is not already running. FUSE-free extract-and-run is not supported; use the CLI instead if the desktop requirements cannot be met. The release smoke check covers the bundled tools and headless launch; use on a real Linux desktop has not been verified.

```sh
chmod +x ./shellboy-studio-desktop-v0.22.0-x86_64.AppImage
./shellboy-studio-desktop-v0.22.0-x86_64.AppImage
```

The AppImage includes `shellboy-acp`, `shellboy-editor`, `shellboy-mcp`, and Services recipes. As on macOS and Windows, Studio makes the tools available on the PATH of the Core it starts; it does not install them onto your system PATH or configure Zed for you.

### Third-party notices

Open `THIRD-PARTY-NOTICES.html` for Studio’s dependency notices and links to the separate Core and Services notices. In Studio packages, these files are at the CLI archive root, in `Shellboy Studio.app/Contents/Resources` on macOS, at the extracted ZIP root on Windows, and at the AppImage’s internal root on Linux.

`THIRD-PARTY-PACKAGES.csv`, in the same place and also attached to each GitHub release, lists every third-party package of Studio, Core and Services once: package, version, license, copyright and the parts that contain it.

### Use bundled Shellboy in Zed

The desktop bundles include `shellboy-acp` for Zed and `shellboy-editor` for editor commands. Open Studio first so the intended Core is running. In Zed's `settings.json`, merge the `Shellboy` entry into `agent_servers`. Set `command` to the bundled ACP executable and pass the bundled Core executable immediately after `--shellboy`.

Use one JSON string per argument, even for paths containing spaces. Replace the paths in the examples with your actual app location and the Core data directory selected by Studio. Do not add shell quotes inside the JSON strings.

**macOS example** (app in `/Applications`):

```json
{
  "agent_servers": {
    "Shellboy": {
      "type": "custom",
      "command": "/Applications/Shellboy Studio.app/Contents/Resources/bin/shellboy-acp",
      "args": ["--shellboy", "/Applications/Shellboy Studio.app/Contents/Resources/bin/shellboy", "--data-dir", "/Users/example/Shellboy Data"]
    }
  }
}
```

**Windows example** (desktop ZIP extracted to `C:\Apps\Shellboy Studio`):

```json
{
  "agent_servers": {
    "Shellboy": {
      "type": "custom",
      "command": "C:\\Apps\\Shellboy Studio\\shellboy-acp.exe",
      "args": ["--shellboy", "C:\\Apps\\Shellboy Studio\\shellboy.exe", "--data-dir", "C:\\Users\\example\\AppData\\Local\\shellboy\\data"]
    }
  }
}
```

In a local Zed project, choose **Shellboy** as the external agent. Studio does not edit Zed settings. Studio prepends its bundled executable directory to `PATH` when it starts Core, so shell commands in Threads on that Core can find `shellboy-editor` and `shellboy-mcp` by name. For a separately started Core, put that directory on the Core's `PATH` before starting it, or use the tools' absolute paths from the Thread.

### Windows on a company PC

**Downloaded ZIP.** Verify the download and extract it in full. Mark of the Web may carry through to the unsigned executables. Only unblock a verified ZIP if your organization explicitly permits it or IT directs you to; ask IT about a block on any bundled executable. Do not disable Defender or bypass your organization's SmartScreen or application-control policy.

**Data.** Keep Core's live data on a local, non-synced disk (normally `%LOCALAPPDATA%\shellboy\data`). If necessary, use `--data-dir` with an approved local folder, not a mapped or UNC share or a OneDrive sync folder. Studio settings and logs are separate, under `%APPDATA%\shellboy-studio`.

**VPN and proxy.** Being on the VPN or opening Studio in the browser does not prove Core can reach the model service. Core inherits the launcher environment, not another terminal's environment or the browser's proxy settings. Ask IT what outbound HTTPS proxy and certificate settings the Explorer-launched process needs.

**Firewall.** The desktop Studio server listens only on `127.0.0.1`, normally port 8751 (an available port if occupied). It does not need inbound LAN access. If Windows prompts or the local URL is blocked, check with IT rather than opening a firewall port.

**Open at login.** A shortcut in `shell:startup` does not prove Windows will run it. Check **Settings > Apps > Startup** and verify at sign-in; if company policy blocks registration or launch, open Studio manually.

**Updates.** Use **Quit Studio**, not just close the tab, and make sure the processes you are replacing have stopped. Extract the new ZIP and keep all its files and folders together. Update shortcuts if the folder moves.

**Removal.** Quit Studio, then remove the extracted folder and the Studio startup shortcut if present. This leaves Studio settings, its token and logs, and Core's separate config, credentials and conversation data. Keep the Core files if another client uses them.

### See what a Thread is doing

Open **Thread panel > Work**. **Running** shows active work. **Direct children** shows the immediate child Threads. Check pending deliveries and recent shells here without leaving the conversation. A shell’s row opens its details; **Foreground** means the Turn is waiting on it, while **Background** runs independently. Open **Thread** for **Schedules** and **Services**; these are saved definitions, not the running shell list. Core allows at most 64 schedules and services combined per Thread. On a phone open the **Thread panel** sheet and select the **Work** tab. Open a row for timing, command, **Working folder**, and latest output, then select **Work** to go back. A schedule row shows its next run and whether it is **On** or **Off**. In its details, **Last skipped run** shows when Core last skipped an occurrence because the previous run was still active. **Notify on skipped runs** is the saved setting for sending a message to this Thread when an occurrence is skipped. It is separate from the latest execution result. Schedule and service details also show **End reason** when Core recorded one. Open the row’s **⋮** menu and choose **Turn on** or **Turn off** to control future runs. **Remove schedule** asks for confirmation and stops the shell if it is running. A named service shows its saved name. Use **Start** or **Stop**; services have no next run time. A completed one-shot leaves the schedule list, but its shell execution remains in the Thread history.

Context commands are experimental. The **Context commands** group is also under **Thread**, including in the phone sheet. The card appears when Studio has accepted saved commands; an absent card during an incomplete read does not confirm that there are none. Open a row to read the saved command and timeout. This panel cannot run or edit Context commands.

## Open an App when Studio starts

Studio normally starts with the conversation. To start with an App, open it, then choose **Open at startup** in its tab menu: the **⋮** of its row in the list of open tabs, or the menu in the header on a phone. A check mark shows that it is saved. Choosing another App replaces it; choosing the checked one again removes it.

The App then opens when you start Studio without a specific address, in every browser that uses this data directory, including a paired phone. The conversation stays beside it as a tab, and on a phone **Back** leads to it. An address, Back or a notification takes precedence, and if you go somewhere else before the App has opened, it does not open.

**Settings → General → Startup** shows the chosen App; **Restore default** removes the choice, also when the App has been deleted. An App opened with launch values cannot be chosen. If a chosen App asks for values, its form opens first. This choice is not available with Team sign-in.

Apps now take the place of Home. Studio no longer shows a Home you kept, and leaves its files as they are.

## Connect a model

**Get a reply.** On **Connect a model service**, choose a provider, enter a key if required, and select **Test connection**. Choose a model and select **Save and use this connection**. On a fresh install, select **New thread**. Type “Reply with the sentence: Setup is ready.” and select **Send**. You’re connected when the reply appears in the conversation, not when the connection test passes.

**Make something yours.** In the same conversation, ask “Make a release checklist with sample items and register it as a Studio App.” Open the App from the reply. If you only get a code block, ask that conversation to save the files and register the folder as a Studio App. Once it opens, ask “Add a Reset button to this App.” Open the updated App and check that the button resets the checklist.

If **Go to Conversation** appears after saving, choose it to open your existing conversation. **Test connection** asks for a model list; it does not send a message or write settings. Only saving writes the connection. Choose a model from the list or enter its exact ID if the server does not list it. You can skip embeddings. Some presets let you use a key already in Core’s environment.

An API key is separate from a Claude or ChatGPT subscription. Connect Claude Code or Codex under **External agent**. Install the agent and a compatible handler on the Core computer, then follow the [installed-agent setup](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/configuration.md#installed-agent). Use **Import settings** only with a [trusted file](#share-settings-with-a-colleague). Studio exports omit API key values.

## Find Threads and read a conversation

The v2 interface uses consistent headings, links, action buttons, and loading and empty states. Studio starts in Japanese if the browser uses Japanese, and in English otherwise. Choose a language in **Settings > Appearance > Language** to keep it in this browser; other settings do not save a language. This is separate from Core's terminal language. On desktop, global **Settings** keeps the Thread sidebar. Select a Thread there to leave Settings and open its conversation.

- Use **Pin** in a Thread's row menu to put it in **Pinned**, above **All**. Pinned can include older Threads outside the loaded **All** list. Core orders **Pinned**, **All**, and **Archived** by creation time, newest first, even with filters; entries without a creation time come last.
- **All** lists only Threads without a live parent; every other Thread shows under its parent. The count beside **All** counts these rows. A child Thread whose parent is archived and that starts working again shows on its own in **All** while its parent stays in **Archived**. With search or a filter, the lists show the matching Threads flat.
- **Archived**, below **All**, lists archived Threads separately. **All** excludes them; among the Thread lists an archived Thread shows only here, pinned or not, including as a child of another Thread. An archived Thread that waits for you is also listed in **Awaiting you**. **Archive** and **Unarchive** in a row's menu apply to the Thread and its child Threads. To archive several Threads, select them in the sidebar and use **Archive** in the selection bar; one press applies it. **Unarchive** is available for selected archived Threads. In the selection bar, **Include descendants** controls whether the Core applies the action to their descendants.
- Use the sidebar’s **Awaiting you** filter with search, tags, or a directory. The same filters apply to **Pinned**, **All**, and **Archived**.
- Open **Inbox** to see pending requests grouped by name: **You** appears first when present, then other recipients by name. Choose **Show more questions** within a group or **Show more recipients** below the groups. A count with `+` is a lower bound. Open a request to see **From → To**: a Thread title links to its conversation when available; a named recipient is plain text. The list shows a short excerpt; open a local request to read its full saved question. Questions from another Studio show only the excerpt. Answer requests for **You** here; other groups are read-only. On a phone, a question opens on its own, whether you tap it in the list or come from a link; **Inbox** above it returns to the list, and an accepted answer or withdrawal returns there by itself. For running work, open the Thread’s **Work** panel.
- In the asking Thread, History shows a saved notice when an asked Thread stopped in recovery wait. It records what happened, not the current state, and has no Retry action.
- History says when a settings change ended background work. Already answered requests cannot be withdrawn; send a correction as a new message.
- In **Conversation**, the composer sends text to the model using the default next-safe-boundary delivery. Studio does not send input to a running shell; the model writes to the shells it starts. Studio always sends messages at the next safe boundary and has no **Now** choice. Use **Move to background** and **Stop this shell** in the right panel to manage shell execution. **Stop model** interrupts the current Turn without stopping shells. To stop the Run and its shells, open the **Running** section’s ⋮ menu in **Work**, choose **Stop everything…**, then confirm. If the connection drops after you request a Stop, Studio reports that it could not confirm the action. It does not send the request again. In recovery wait, the status row above the composer and its Work detail show the saved reason. For a known agent startup failure, Studio names the failed step and cause in the UI language; an unknown reason keeps Core’s wording. Use **Stop** and confirm to stop the Run and its shells, choose **Change model**, or send a new instruction to explicitly continue recovery. **Retry** may incur additional usage; if it is unavailable, the notice explains why. Recovery wait does not clear a reply duty. Drafts stay with their Thread when you switch. When a foreground shell holds a queued message, its pending-input row in **Work** names the shell. Open the shell details from that row to inspect it or move it to the background.
- When Core identifies your send as the one that started the Turn, Studio places it ahead of the Turn-start notification and streaming reply. The order stays the same when saved History replaces the pending message. A send held for later delivery stays below the current reply until Core identifies it as a Turn trigger.

Received asks show their reply state on the message when it is available.
Choose **View reply** to read the saved reply. With Core v0.20.0, an ask that
was already answered in another Thread may not show its reply state when you
first open the conversation.

### Choose a path on the Core computer

Use **Browse the Core computer** in Thread settings to select an instruction file or working folder. You can still type a path. Browsing is available only when Studio runs on the Core computer.

### Find child Threads

Child Threads are not listed in **All** on their own: expand a parent in the Thread sidebar to load its direct children, including children outside the loaded top-level pages. A folded parent shows a waiting mark when a Thread below it waits for you. Choose **Show more threads** within that parent’s group to load its next child page, not the next top-level page. Use **Set parent** in the row menu or Conversation menu to change where a Thread appears in the sidebar. This organization is separate from **Branches**, which shows where lines of conversation history diverged.

### Copy a message, code, or output

In a conversation, rest the pointer on a shortened tool row or focus it with the keyboard to see the full description and up to six lines of the command. Only shortened lines are shown. Open the row for the full command; on touch, tap the row.

Use **Copy message** when it appears on a saved message to copy its complete body. If **Show the full message** is offered, open it first, even if the visible parts are not abbreviated. If Studio cannot obtain the complete body, **Copy message** is not available. Use the code block’s own Copy control for just the code, or Copy on an expanded tool step for that output. Line wrapping does not change the copied text.

### Open several conversations

At desktop width, open a different Thread's row menu and choose **Open in a tab**.
A Thread that already has a tab is selected, not duplicated. Ordinary links,
sidebar selections, Back and Forward select the Thread's tab if it exists;
otherwise they replace the selected tab's Thread. A selected App keeps its tab,
and the Thread gets one beside it. The same selections work at phone width,
where the strip is hidden.

When there is enough room, choose **Open to the right** or **Open below** in a
Thread's row menu. An App's tab offers the same choices in its row menu in
**Open tabs**. Use the divider or its Left/Right keys to resize columns and
Up/Down keys to resize panes in a column. Lines between panes in a stacked
column are visual only: they cannot be dragged or focused. Narrowing stacks the rightmost panes;
reducing height folds lower panes into the last visible strip. They return when
there is room. Choose **Return to one column** in the header menu to keep all
tabs in one strip.
On desktop, drag a tab with a mouse or pen to a gap in a strip, onto another
Conversation to add it at the end, or to the right or lower edge to split
when there is room. Press Escape to cancel. In **Open tabs**, a tab's
row menu offers **Move left**, **Move right**, and **Move to the next pane**
where available. These commands follow the visible strips, including folded
tabs. On touch, use the menu rather than dragging. On a phone, **Open tabs** is
in the header menu; its rows open and close tabs and do not move them.

When you return to a conversation, with or without tabs, it opens where you
were reading, or at the nearest message that is still there. If neither can
be found, it opens at the newest message.

Use Left, Right, Home or End when a tab has focus. Hover or focus a tab to reveal
its close button; Delete closes a focused tab. On touch, open **Open Conversation
tabs**, then the relevant row's menu and choose **Close tab**. Closing leaves drafts
and running work alone. When one tab remains the strip disappears. If a Thread
fails to open, **Retry** in its Conversation attempts that same Thread again.

### Conversation side panel

With a Thread open in **Conversation**, use **Expand right panel** when the panel is collapsed, or press the number row `9` key with `Alt` (Option on Mac). On a phone, open the **Thread panel** sheet and use its tabs to switch sections. When only icons fit, the sheet title names the selected tab. Details open full-screen. Use the button named after the section (for example, **Work**) to go back. When formatted output is available in an expanded shell step, turn **Formatted** off to see raw text. When Core supplies stream information, the expanded step counts lines containing standard error. It marks those lines with a `stderr` label and an edge line where the display preserves the original line boundaries. Output without stream information is not labeled. Raw view and Copy keep the original text without labels. **Wrap lines** does not change what is copied. Use **Load earlier messages** when earlier history is available. The composer adjusts to the on-screen keyboard, and the sidebar row menu has its own touch target.

With a keyboard, use Tab or Shift+Tab to leave a row menu and continue outside that row. Collapsed Work rows keep a focus outline, and Tab can reach panel content with no controls. If **Stop** disappears while focused, focus returns to the composer. Global shortcuts are ignored in dialogs, while editing or composing text with an IME, and when a control has already handled the key.

#### Keyboard shortcuts

<!-- command-defaults:en -->
| Key | Command |
| --- | --- |
| `Alt+1` | Conversation |
| `Alt+3` | Inbox |
| `Alt+4` | Analytics |
| `Alt+5` | Settings |
| `Alt+6` | Branches |
| `Alt+8` | Apps |
| `Cmd/Ctrl+B` | Show/hide sidebar |
| `Alt+9` | Show/hide right panel |
| `Esc` | Focus Conversation |
<!-- /command-defaults -->

Use the number row for `Alt` shortcuts (Option on Mac). `Cmd/Ctrl+B` toggles the sidebar at desktop widths. `Alt+9` works with a Thread open in Conversation, including its phone sheet.

- In the composer, `Enter` sends; `Shift+Enter` and `Alt+Enter` insert a newline. Studio does not send on an IME confirmation keydown, including when Safari reports it just after composition ends. A later ordinary Enter can still send. `Escape` moves focus to History without changing the draft, unless an open menu, popover, sheet, or IME takes the key. The global shortcuts do not run while editing or composing text.
- `Tab` and `Shift+Tab` use normal page focus order. In a row menu they leave the menu and continue outside that row. Menu buttons/filters open with `Enter`, `Space`, or (for filters) `ArrowDown`; menus use `ArrowUp`/`ArrowDown`, `Home`/`PageUp`, `End`/`PageDown`, `Enter`/`Space`, and typing to navigate or choose items. `Escape` closes the quick-settings popover and returns focus to its opener; it also closes conversation details and subviews where applicable.
- Other focused controls have local keys: in a thread tree, `ArrowRight` focuses an already visible child and `ArrowLeft` focuses its parent; tabs use arrow keys (horizontal) or up/down (rail), plus `Home`/`End`; resizable separators use arrows, `Home`/`End` (hold `Shift` for a larger resize); toolbars use left/right and `Home`/`End`; charts use left/right and `Escape`. Except for IME keydowns, `Enter` in settings fields commits or saves, `Enter` in thread-setting edits saves and `Escape` cancels, and `Enter` in section search opens its first result. An IME `Escape` does not close global Settings. Model search can commit an entered ID; tag entry adds the typed tag.

The sidebar also gains screen-reader tree navigation, focused conversation rows stay mounted during scrolling, and Studio announces **Reply is arriving.** and **Reply saved.** without announcing each chunk. The page cannot guarantee where a screen reader’s independent browse cursor stays.

| Tab | What to look for |
| --- | --- |
| **Decisions** | **For you** lists questions for you from this Thread and its direct children. **Requests received** are duties this Thread owes; **Requests sent** are duties it is waiting on. Open a row to see **From → To** and its available actions. **Asked back** means Core reports that this Thread is waiting for an answer to its own question. |
| **Work** | **Running** contains running shells, the calls an external agent runs now, and pending deliveries; **Direct children** shows immediate child Threads. Open a shell row for its output or use its menu to move it to the background or stop it. A queued row takes you to its message in Conversation. |
| **Outputs** | **Artifacts** and **Attachments**; artifact versions reference files rather than copying them. |
| **Thread** | **Usage** shows token and model-request metrics. **Settings** is specific to this Thread. **Schedules**, **Services**, and **Context commands** show the saved definitions. |

A count marked with `+` is a lower bound. The Decisions badge counts only questions for you; the Work badge counts only running work. **Show … more** opens a complete list; **Show list** opens a list whose total is not yet known. In that list, **Show more** continues reading and the button named for the tab returns to it. In request details, select a Thread title to open its conversation. Named parties are plain text; a title that cannot be read is shown as unavailable. Use the button named for the tab to return to the list.
Select a question in **Decisions > For you** to answer it in the right panel without leaving the conversation. The detail shows the saved question, including its links. Choose **Decisions** to return to the list; on a phone the detail fills the screen. The draft is shared with Inbox. When an empty free-text draft is what blocks Answer, hover over, focus, or tap the dimmed button to see the reason. For a sent request to you, use **Open in Inbox** in its details. Studio opens the exact request even when it is not in the current Inbox page, or reports it unavailable if it cannot read it.

For a local file in **Outputs > Artifacts**, use **Show in Finder**, **Show in Explorer**, or **Show in File Manager** on the row or in its details. It reveals the folder without opening or running the file. This requires an authenticated, direct connection on the same computer as Studio and Core. On a phone or remote session, open the artifact details to see its location and use **Copy path**. Missing files or paths that resolve somewhere else cannot be revealed.

For model messages, **From Thread** is the recorded sender ID; **Current title** can change or be unavailable. A **Self-asserted label** is supplied by the sender and is not verified. Follow the ID link to inspect the sender.

### Delete selected Threads

In the sidebar use **Select Threads**, select the rows, then use **Delete**, **Archive**, or **Unarchive** in the selection bar. Archive applies in one press and can be reversed with Unarchive. **Include descendants** controls the archive scope. For Delete, review the exact names and IDs; active scheduled executions listed in the preview will be stopped. Live or stopping Runs block deletion. **Delete selected Threads** permanently deletes the selected set in a single all-or-none operation (up to 256 on the matching Core). Unselected descendants stay. If the selection or targets change, review and confirm the new preview. Use a Thread row's **Set parent** action to choose a parent, and **Edit tags…** to add or remove tags for that Thread.

### Follow a Thread's branches

Open **Branches** with a Thread selected. The first line says how many lines of work the Thread has split into; each card below names one line, says where it split off, and has a **Compare** check.

- **Where did it split?** Each line of work is a coloured lane, oldest at the top, and its name is always written next to its colour. A diamond marks where another line splits off. Long stretches show as "N more messages"; press **Show** to open them.
- Click or tap a message to open its actions under it. **New branch from here** makes a new branch that keeps the conversation up to that message, and sends the request you write there, if any; the original line does not change. **Rewind … to here…** first marks the messages that would leave that line and lists what would happen, including shell commands and file changes that are not undone. Nothing changes until you press **Rewind …** again. The removed part stays as a new branch you can open.
- **How do they differ?** Check **Compare** on two lines. Studio states once what they share, then shows only what each line did after the split, with **Open in Conversation** for each. It compares a line with the line it split from, or two lines that split at the same message.
- On a phone, the lanes fill the screen with large rows, and **Compare** in the bottom bar opens the comparison; **Branches** goes back to where you were.

The screen updates in place as Threads change: rows, your selected message and the scroll position stay.

## Inspect usage and cost

In **Analytics > Overview**, choose **24 hours** under **Period** to see hourly request bars for the last 24 hours across all Threads. Select a bar or use **Previous bucket** and **Next bucket** to move between hours. Open **Show values as a table** for exact counts.

With **Today** or **24 hours**, charts group values by hour. A 24-hour window that ends between clock hours shows 25 buckets, with partial hours at both ends. Longer periods group values by day. **Overview** keeps the same totals for every period. **Tokens**, **Compaction**, and **By Thread** also support **24 hours**. Opening Analytics or changing its period or section reads the full selected period as of that time. When you return to the same section, charts read from the start of the last previously open bucket through now, keep earlier buckets, and show the actual range and read time. If that would extend the range beyond the selected preset, Studio reads the full preset again instead. The chart stays visible until the read finishes. **By Thread**, **Storage**, **Memory**, and **Index** keep their last result on return. **Storage**, **Memory**, and **Index** do not use a period.

Token totals and Thread rankings use reported usage. When some requests have no usage, sums are shown as lower bounds and the cache rate uses only requests with both input and cached input reported. Missing usage is never counted as zero.

**Compare with previous 24 hours** starts off, and Studio remembers your choice in this browser. The earlier period appears as outlines behind the current bars. Differences are shown only when both periods are complete, have the same duration, and both values are available. When the previous count is zero, you can still see the count difference, but not a percentage change.

Select an hour to see its Threads ranked by requests. **Open conversation** opens that Thread without scrolling to the selected hour. Use **Show models for Thread** to see the selected hour's requests by model for one Thread. The Overview chart and totals still cover all Threads.

Open the global **Analytics** screen and choose a **Period**. Under **By Thread**, compare **Excl. cached** (conversation other plus all summaries), **Total**, **Cached input** (conversation only), or **Summary tokens**. The bars and shares follow the selected metric. Bars share one scale: the highest value fills its track, and other bars show their size relative to it. Read the adjacent token count for the exact value. An incomplete scan does not show rankings. Open a Thread row for its exact breakdown and model usage in the same period; **Back to ranking** returns to that row. In **By Thread**, choose **Table** beside **Period** to keep the recorded counters, cache rates and weighted values available. Summary usage is separate and is not attributed to models. **Show … more** gives the number of remaining rows and reveals rows already read. Incomplete totals can be lower bounds; a missing value is not zero. **Cache rate** is the cached share of conversation input where the counters support a comparison. **Effective tokens** uses editable cached-input and output weights stored in this browser. Neither that value nor **Summary cost** is a currency amount or a provider bill.


### Check a resource or a compaction

- **Tokens**: Check recorded input, output, and cached input for the period. Use the table for exact values.
- **Compaction**: Inspect when summaries were made, their reported cost in tokens, and the before/after input where available.
- **Storage**: See how logical usage and container overhead make up the database file. Warning and limit thresholds apply only to logical usage. WAL, logs and managed files are outside the database, and the free-space minimum is shown separately. Recent cleanup receipts remain below the breakdown.

In **Analytics > Storage**, desktop Studio can clear rotated Core logs or shrink the database file when it owns the selected running Core. Review the action in its row before confirming: Studio drains Core, runs the paired standalone command on the same profile, and attempts one restart. The command result and restart result are separate; inspect them before retrying. For logs, Core reports removed and failed paths but not freed bytes. For vacuum, the reported freed bytes are the change in the database file, not a prediction of free disk space. Attached Core and rollback backups use the CLI guidance instead. If Studio quits during maintenance, it does not replay the cleanup on the next launch.
- **Memory**: Check the reported Core and Studio server memory and cache information. Unavailable readings are not zero.
- **Index**: Check indexing spaces and job counts, including held or failed jobs. Use **Settings > Indexing** to change indexing settings.

## Find a setting

Open global **Settings** and search by setting name. **General** and **Connections** cover Core defaults and model services. Configure compaction defaults in **Connections**. Use **Indexing** or **Storage & capacity** for their respective Core settings and limits. **Appearance** changes this browser’s display; **Studio** contains app preferences such as startup, retained data, and phone pairing. **Core** manages Core startup and shutdown. For just one conversation, choose **Settings** in its header instead.

In desktop Studio, **Analytics > Storage > Files Studio leaves on disk** shows measured counts and sizes for startup failure reports, rescue history and leftover folders, rotated logs, and generated Docs copies. Open the group’s row to review its count and size, then choose **Delete** in the review. If removal stops early, Studio distinguishes a partial removal from a refusal and shows what remains. Read the reason before retrying. Active logs and rescue folders are excluded. Generated Docs copies are listed for information only. Studio refreshes them in place; there is no Delete action. This section does not change Core data or delete anything automatically.

When Studio connects to a Core on the same machine (including from a paired phone), choose **Attach files**, paste a PNG, or drop it into the composer. Unsent images stay only in this page: reloading or closing it clears them, and they do not appear on other devices. Use a thumbnail’s Remove button before sending. Core validates and stores the original PNG and keeps the sent image with the conversation; Studio keeps no separate copy. If Core refuses a transfer, the draft stays in place and Studio shows the reason. Retrying skips already accepted transfers. Studio does not repeat an unconfirmed transfer or submission. After sending, the conversation shows each image from the file Core saved. In the image viewer, **Mark area** and **Note on whole image** add a crop and note to the current draft. Web images without a local file cannot take notes.

Studio counts and deletes only published startup failure reports. It leaves unfinished `.part` files alone because another launcher may still be writing them. Startup failure reports in the system temporary folder, including legacy reports and reports from failures that prevent Studio from using its storage, are left for the operating system to clean up. Studio does not sweep them.

### Use a theme file

A Thread can write a version 1 JSON theme to `studio/themes/<name>.json` inside
the Core data directory. See the [theme authoring guide](agent-guide.md#write-a-studio-theme)
for the full path, token schema, and limits (in the CLI version, `shellboy-studio guide agent`
prints the bundled copy). In global **Settings > Appearance**,
find **Theme files** and choose the file's name; a check marks the theme in use.
Use **Reload themes** to discover new or changed files. If an entry shows a
validation reason instead of being selectable, ask the Thread to correct it. If
selection fails or the file changed after the list was read, Studio keeps the
current theme and shows the reason under the file. Reload themes after correcting
the file, or choose a built-in theme such as **Console**, **Light**, **Terminal**
or **Auto**.

A file can use `"base":"console"`, `"base":"light"`, or `"base":"terminal"`.
Without `base`, it starts from Console. This keeps Light and changes one size:

```json
{"version":1,"base":"light","tokens":{"size-control":34}}
```

### Use a layout file

A Thread can write a version 1 JSON layout to `studio/layouts/<name>.json` inside
the Core data directory. A layout arranges Studio's parts (the route content and
header, the Thread lists, the Decisions, Activity, Outputs and Thread panels, the
connection status) in fixed regions and can place a registered App. It does not
set colors or sizes. See the [layout authoring guide](agent-guide.md#write-a-studio-layout)
for the path, parts and limits (in the CLI version, `shellboy-studio guide agent`
prints the bundled copy). In global **Settings > Appearance**, find **Layout** and choose the file's
name; a check marks the layout in use. Writing a file never applies it, and the
list is read when you open **Appearance**, so reopen it to find new or changed
files. If an entry shows a reason instead of being selectable, ask the Thread to
correct it. A rejected file leaves the built-in design in place, and the notice
names the entry and field that are wrong: give that line to the Thread. Choose
**Built-in default** to go back (the notice for a rejected file also offers
**Use default design**); neither changes your theme.

A placed App can follow the local Conversation on screen and read the activity
and waiting-for-you facts Studio shows. An App opened on its own page does not
follow another page.

### Manage instructions and Docs sources

In **Settings > Instructions**, view the selected Core's global instructions and use the switch on each row to control whether it is enabled. A Thread's **Thread settings > Instructions** shows which layers are applied to its current reply, which take effect from the next reply, and which are off. Open a row to preview its contents.

When Studio starts its bundled Core, it supplies the Studio guide pointer if present. Core preserves that layer's enabled state across launches. Studio does not change instructions on an already running Core just by connecting to it.

**Settings > Docs** manages Docs search sources separately from instructions. If Core lists the `studio-recipes` source, ask a Thread to search it or run `shellboy docs search --source studio-recipes --query team`. If you registered it yourself under a different name, use that name.

Check `extra_instructions_move` and `docs_source_move` separately in `shellboy config get` or `shellboy status`. Remove the corresponding old `config.toml` key by hand only when Core reports `moved_remove_from_config`. `changed_after_move` means the move already happened and later TOML edits are ignored; use Core commands instead. For `not_applied_*`, keep that key, correct the reported problem, and restart Core if you intend to retry the move. Studio never edits that file for its guides. Removing the keys does not disable registrations already stored in Core. Use the Instructions switch to disable the Studio guide layer. Inspect them with `shellboy layer list --global` and `shellboy docs source list`; remove only your own obsolete entries with `shellboy layer remove --global --id ID` and `shellboy docs source remove --name NAME`.

## Studio retained data

**Settings > Studio > Retained data budget (MiB)** sets the per-tab budget for reusable data. The default is 64 MiB and is saved in this browser, independently of Core settings. In-use data stays pinned, so the retained amount can exceed the budget. Under pressure, Studio evicts the least recently used unpinned data first. The displayed totals estimate data Studio accounts for, not browser memory use.

## Remove a connection

In **Settings > Connections**, each row shows the configured model and credential source (not a connection health check). Select a row to open its settings, and expand **Advanced settings** for headers, request body overrides, and provider options. **Back to Connections** returns to the selected row. Use **Add connection** or **Share settings** from the list header.

To remove a connection, open its row, open **⋯** beside the connection title, choose **Remove connection**, review its name, and confirm with **Remove connection**. This removes the connection from settings; **Remove saved key** is a separate action that appears only when Core reports a saved key for the connection. If the running Core still uses it as the default, select a different default first. If it still uses it for embedding, change the embedding connection and restart Core before trying again. If Studio reports **Connection removal not confirmed**, check the Connections list before retrying; the write may have taken effect.

## Share settings with a colleague

1. In global **Settings > Connections > Share settings**, choose **Export file**. The `shellboy-settings.toml` download contains portable settings, model filters and defaults, not API key values, custom headers or request bodies, or local paths. Studio names connections omitted from the export.
2. Open **Import settings** on the first-run screen, or find **Import settings** under **Share settings** and choose **Change**. Choose or drop a trusted TOML file. A full configuration can apply local paths and custom headers; stored API keys are not imported. Review the connections, same-name overwrites, new defaults and any credential routing warnings, including the old and new endpoint, format, and key header. Confirm the routing changes only if you trust them, then choose **Apply settings**. Core accepts or refuses the reviewed batch as a whole. If Core refuses it, nothing is applied. When Core identifies a field, you can remove it from this import, review the remaining changes and confirm again. Otherwise, correct the file and select it again.
3. Enter your own key where needed and choose **Save key**, or choose **This connection does not need a key** only when that's true. On first run, continue with **Start a conversation**. If a restart is required, use **Restart Core** for the desktop-managed Core or restart the independently started Core yourself when safe to do so.

## Open Studio at login

In authenticated desktop Studio, go to **Settings > Studio > Startup and quit** and choose **Open Studio at login**. It is off by default and Studio does not prompt during setup. This opens Studio as if you opened the app normally, with the default launch arguments. It does not register Core as an OS service.

On macOS, manage or approve the app in **System Settings > General > Login Items & Extensions > Open at Login**. macOS may refuse registration, including for a bundle that does not meet its code-signing requirements. On Windows, Studio creates one shortcut for your account in `shell:startup`. If Studio cannot verify if Windows will launch it, check **Settings > Apps > Startup**; if it is not listed there, remove the **Shellboy Studio** shortcut from `shell:startup` to turn it off. Changes made outside Studio aren't undone. The option appears only in the desktop app for macOS and Windows.

## Stop or restart the desktop app

Closing the browser tab does not stop Studio. On the dedicated startup page, choose **Quit Studio** directly. Once the main Studio interface is open, choose **Settings > Studio > Startup and quit > Quit Studio** and confirm. If the Core that Studio started is still starting, startup can continue in the background and Studio requests normal shutdown once Core is ready. Studio waits for its Core to exit without forcing it, even if the stop request fails or shutdown takes longer than expected. Wait for Core to finish before replacing binaries or backing up data. Quit does not stop an independently started Core.

Before the main Studio interface opens, Studio shows a dedicated startup page. If startup fails, the separate failure page offers **Retry** and diagnostic details. On the startup page, when Studio receives a matching progress record for the Core it started, it shows the operation and marks the current step if it can identify one. Activity, report age, work completed and an estimate may appear when available; any fraction or estimate applies to that operation, not to all of startup. With no matching details, Studio shows ordinary startup status. A missing estimate does not mean startup is stalled.

In the main interface, open **Settings > Core** to manage Core. **Running now** links to the work’s Thread; a shell opens Work. **Restart Core** asks for confirmation when Runs or shells are running. **Stop Core** sends the stop request immediately, without a confirmation dialog. Interrupted Runs do not resume. **Start Core** starts the bundled Core again. An explicit Stop or Restart never triggers automatic restart. After an unexpected exit following readiness, Studio tries once; a manual Start or Restart resets that allowance.

For an independently started Core, the page offers **Stop Core** and a terminal start command but does not restart it. If a TUI-hosted Core refuses shutdown, quit the TUI in its terminal. **Restart pending** lists only settings saved in this tab that Core marked as requiring a restart. For diagnostics, see `studio.log` and `owner.log` under `~/Library/Application Support/shellboy-studio` on macOS, `%APPDATA%\shellboy-studio` on Windows, or `${XDG_CONFIG_HOME:-$HOME/.config}/shellboy-studio` on Linux. Each keeps at most 8 MiB, with the previous part in `studio.log.1` and `owner.log.1`. Don't share tokens or private log contents.

## Open on another device

Opening Studio on a phone or another computer needs the CLI version of Studio, started from a terminal. The desktop app answers only browsers on its own computer.

Keep Studio on loopback. Use a private HTTPS endpoint and add its exact hostname to Studio with `--allow-host HOSTNAME`. A VPN alone is not HTTPS or user authentication. For example, with both devices on the same Tailscale tailnet and access allowed to the Studio computer:

```sh
shellboy-studio --allow-host example-computer.example-tailnet.ts.net
# In another terminal, on the Studio computer:
tailscale serve --bg http://127.0.0.1:8751
tailscale serve status
```

Studio reads `--allow-host` when it starts. If it is already running, stop it and start it again with this option, and keep the other options you use.

Use your computer's full MagicDNS hostname. See [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). Do not use Funnel. In global **Settings > Studio**, under **Open on a phone**, choose **Create QR code** and scan it on the phone. The code is usable once and expires after 120 seconds. Never share the local token URL, QR code, or its contents. If pairing fails, check the exact hostname, HTTPS and network access, then reissue an expired code.

If you lose a paired device, revoke its access in the Tailscale admin console first, then restart the Studio server to drop all Studio sessions. Restarting only the Core does not revoke Studio sessions. Pair your remaining devices again as needed.

After pairing, use the phone browser at the same private HTTPS address. Open the Thread sidebar to navigate, then **Thread panel** to switch between Decisions, Work, Outputs, and Thread. Keep Studio and the private tunnel running on the host; the phone is a browser client, not a separate Core installation.

### Replace the access token

The access token signs a browser in to Studio. Replace it if someone else may have seen it:

1. Stop every Studio that uses the same settings folder. In the desktop app, choose **Quit Studio**; stop the CLI version in its terminal.
2. Delete only the file named `token` in the settings folder: `~/Library/Application Support/shellboy-studio` on macOS, `%APPDATA%\shellboy-studio` on Windows, or `${XDG_CONFIG_HOME:-$HOME/.config}/shellboy-studio` on Linux. If you start the CLI version with `--config-dir DIR`, the folder is `DIR`.
3. Start Studio again. It creates a new token. Every browser that was signed in, phones included, has to sign in again.

## Read Threads from another Studio

Enrolling another standalone Studio is opt-in and separate from phone pairing.
Console keeps its Threads in a separate sidebar section; the local and enrolled
lists are not merged.

1. Start the remote standalone Studio with `--enrolled-read-issuer`. Start the
   laptop's standalone Studio with `--enrolled-read-upstream https://REMOTE-HOST`,
   using the remote Studio's private HTTPS origin (no path). Literal loopback
   HTTP is allowed for local testing. Keep authentication enabled on both.
2. Sign in on the remote Studio. From its authenticated same-origin session,
   `POST /enrolled-read/issue` returns a one-use `code` that expires after 120
   seconds. Keep it private.
3. Sign in on the laptop Studio. From that authenticated same-origin session,
   `POST /enrolled-read/connect` with JSON `{ "code": "<one-use code>" }`.
   The laptop bridge keeps the remote grant in memory, bound to that laptop
   browser session; it does not expose the bearer to the page.
4. In Console, open the enrolled owner's section in the Thread sidebar and select a
   Thread to see its read-only History. The composer shows the owner; sending and
   running actions on the enrolled owner are unavailable. The list follows the
   other Studio's changes by itself. When a read of it fails, its rows stay where
   they are and the list offers **Retry**; while the other Studio cannot be
   reached, the rows stay and the mark beside its name says why they do nothing.

For a direct list-only request in the same laptop session, send
`POST /enrolled-read/thread-list` with JSON `{}` for the first page. The response
identifies the remote Studio origin and returns up to 50 Thread summaries in
`page`. Continue only when `page.next_cursor` is present and not `null`; pass
that value as `cursor` in the next request. This endpoint only returns Thread
summaries; it does not return History or perform writes.

To revoke, sign in to the issuing Studio and `POST /enrolled-read/revoke` from
its authenticated same-origin session. The next laptop Thread-list read returns
`sign_in_needed`; the laptop's own Core and local Thread list are unaffected.
Issue and redeem a fresh code if access is needed again.

For the separate, explicitly approved capability to answer a remote Studio's
plain-text human questions, see [enrolled answers](enrolled-answers.md). The
direct Thread-list endpoint remains read-only.

## Explicit Development Authentication Opt-Out

Keep default authentication for normal use. Explicit `--no-auth` is for disposable development over loopback or deliberately trusted private access through HTTPS with an exact allowed host. Any tailnet peer or local process that can reach Studio in this mode can read conversations, send messages, start or stop runs, delete threads, and browse files and folders on the Core machine when local browsing is available, without signing in. Host and Origin checks are not authentication. Never use this mode on the public internet or via Funnel. Studio does not configure or verify your proxy or VPN. **Authentication off** is visible. Token and session checks are skipped, but normal feature requirements such as exact Core selection and local-only desktop actions still apply. Phone pairing is not needed in this mode. If you enable `/debug`, it also lacks token/session protection in this mode. Use the console CLI for `--no-auth`, not the desktop launcher.

## Apps, guides, and troubleshooting

**Apps** lists `shellboy-app:` artifacts. Use **All apps** for apps across the current Core, including archived Threads, or select a Thread to see just its apps. The Core-wide list shows each app’s Thread title when available. You can still open apps and continue through the list without a title. Use **Show more apps** to continue through Core’s pages in newest creation order. A Thread registers the App folder by reference, not by copying it. See [the registration commands](agent-guide.md#register-an-app) if you are registering it yourself. The same app opens from the Thread panel under **Outputs > Artifacts**, and an HTML file registered as an artifact opens there as one static page without the app API. Studio can open local apps and HTML files only when its server is on the Core’s machine. With a remote Core, their metadata is still visible, but Studio reports that the content is not reachable. Review an app before using it: its Thread may also have started a background service for it, which runs as a program on the Core's machine. **Settings > Studio > User guide** opens this guide on GitHub, for the version you run. In the CLI version, `shellboy-studio guide user` and `shellboy-studio guide agent` print the bundled guides without starting Studio. The agent guide and the app API guide are available from `studio-guide` when the selected Core has that source; the app API guide is also served at `/_shellboy/guide.md`. If values go missing after an update, the app may use the earlier layout; ask its Thread to follow “Moving an app made for an earlier layout.”

Use **New app** or choose a template to start a request. Review the prompt and working folder before sending. The app appears after the Thread builds and registers it.

**How an app fits together.** An app is one picture with four parts, and the Thread owns all of it:

```text
 Thread (owns the whole app; builds and changes both halves)
   |
   +-- artifact  = the frontend: a folder (shellboy-app:), versioned, opens in Apps
   |                 |  shellboy.call(name, path, body) shellboy.data.*
   |                 v                                   |
   +-- service   = a named Core service of this Thread  |
   |                 Core resolves its private endpoint |
   |                 output stays in the Thread's shell list
   |                                                     |
   +-- data/     = shared state in the app folder <------+  (page and Thread share it; a service may use it when configured)
```

The page cannot start a service itself. It calls a named service of the artifact's owning Thread: `shellboy.call("tracker", "/issues")`; Studio asks Core to resolve that name within the same Thread and forwards the request with its token. One service can serve multiple pages: for example, `board.html` and `report.html` can both call `tracker`. A single dashboard can combine independent services, for example calling both `tracker` and `calendar` and arranging their results; the services do not call or know about each other. Ask a Thread "watch my issue tracker and show me a board" to create the page, add a named service with `shellboy service add --name tracker ...`, and have it serve tracker requests; the page can also redraw from its own `data/` when its files change. Your tracker login stays outside the artifact folder. A stopped service makes calls report that the backend is down, while the page remains available.

Share a clean copy of the App folder. Leave live `data/`, credentials, and private files out of the copy or archive. Include sample data and setup instructions. Ask the recipient to register their own copy and configure any services it needs.


If Studio cannot reach Core, check that Core is running under the same OS account, the data directories match, and both binaries match the release pairing. Studio does not downgrade the protocol. Do not reset data or restart a Core instance running work just to clear a mismatch. Follow the release notes for verification limits; the presence of an archive is not proof of a physical-device test.

## 日本語

### インストールと起動

[リリース一覧](https://github.com/tya5/shellboy-studio/releases)からお使いの環境向けの Studio をダウンロードし、そのリリースの `SHA256SUMS` でアーカイブを照合してください。Core または Services を Studio とは別にインストールする場合は、[Studio のリリースノート](https://github.com/tya5/shellboy-studio/blob/v0.22.0/docs/release-v0.22.0.md#日本語)に記載された両方のバージョンを使ってください。Core を別に起動する場合や稼働中の Core に接続する場合も、記載された Core のバージョンを使ってください。更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core は起動時にデータを移行し、自動では元に戻せません。

- **Apple シリコン搭載 Mac（macOS 14 以降）：** デスクトップ ZIP を展開し、**Shellboy Studio.app** を開きます。Apple の Developer ID による署名と公証はありません。Gatekeeper に止められた場合は警告を確認し、入手元を信頼できる場合だけ「システム設定」>「プライバシーとセキュリティ」から開いてください。
- **Windows x64：** デスクトップ ZIP をすべて展開し、展開したファイルとフォルダをまとめて保管し、 `Shellboy Studio.exe` を開きます。署名はありません。警告やショートカットの設定は [Windows デスクトップガイド](windows-desktop.txt)を参照し、所属組織の方針に従ってください。
- **CLI（Linux x64 を含む）：** `shellboy` を実行し、そのターミナルを開いたままにします。指定の版の Core が同じ OS アカウントと同じデータディレクトリで稼働中の場合だけ、この起動手順を省きます。別のターミナルで `shellboy-studio` を実行し、表示された URL を開きます。URL のトークンは共有しないでください。既定の待ち受け先は `127.0.0.1:8751` です。Core のデータディレクトリを変更している場合は、両方のコマンドに同じ絶対パスを `--data-dir DIR` で指定してください。

デスクトップ版は既定のブラウザを開き、ローカルで認証します。指定のデータディレクトリに稼働中の Core がいれば接続し、いなければ同梱の Core を起動します。Core の設定とデータの場所は `--config PATH` と `--data-dir PATH` で指定でき、相対パスの基準は起動フォルダです。同じデータに対して別の Core を起動しないでください。アプリをもう一度開くと既存の Studio が開きます。別のデータディレクトリを使う場合は、先に既存の Studio を終了してください。

macOS で Studio の起動フォルダが `/` の場合、Studio が起動する同梱の Core は、開ける場合はホームフォルダーを使います。それ以外の起動フォルダは変わりません。

macOS・Windows のデスクトップ ZIP と Linux の AppImage には、バージョンを固定した Shellboy Services のツールとレシピが同梱されています。macOS では `Shellboy Studio.app/Contents/Resources` 内の `bin/` にツール、`recipes/` にレシピがあります。Windows では展開したフォルダの `shellboy.exe` と同じ場所にツールがあり、`recipes/` にレシピがあります。ツールは Studio が起動した Core の PATH で使えます。システムや、すでに稼働中の Core の PATH は変わりません。Studio はこれらのサービスの設定や起動を行いません。

### Studio のアップデートを確認する

デスクトップ版は、起動するたびに新しい Studio が公開されているかを GitHub に一度だけ問い合わせ、あれば通知を表示します。ダウンロードやインストールは行いません。問い合わせを止めるには、**設定 > Studio > アップデート > Studio のアップデートを確認** をオフにします。CLI 版は問い合わせません。

### Linux でデスクトップ版 AppImage を起動する

x86_64 Linux では、リリースの `SHA256SUMS` で `.AppImage` を検証し、グラフィカルなデスクトップで、ダウンロード先のフォルダーから次のコマンドを実行します。FUSE 2、`xdg-utils` の `xdg-open`、既定のブラウザが必要です。Studio は既定のブラウザを開き、稼働中の Core がなければ同梱の Core を起動します。FUSE を使わずに展開して起動する方法はサポートしません。要件を満たせない場合は CLI 版を使ってください。リリースのスモークテストは同梱ツールと画面を使わない起動が対象です。実際の Linux デスクトップ環境での利用は未確認です。

```sh
chmod +x ./shellboy-studio-desktop-v0.22.0-x86_64.AppImage
./shellboy-studio-desktop-v0.22.0-x86_64.AppImage
```

AppImage には `shellboy-acp`、`shellboy-editor`、`shellboy-mcp` と Services のレシピが含まれます。macOS・Windows と同様に、ツールは Studio が起動した Core の PATH から使えます。システムの PATH や Zed の設定は変更しません。

#### サードパーティのライセンス通知

`THIRD-PARTY-NOTICES.html` には Studio の依存関係の通知と、Core・Services それぞれの通知へのリンクがあります。Studio のパッケージでは、CLI アーカイブの直下、macOS の `Shellboy Studio.app/Contents/Resources`、Windows の ZIP の展開先直下、Linux の AppImage 内のルートに収録されています。

同じ場所にある `THIRD-PARTY-PACKAGES.csv`（GitHub のリリースにも添付）には、Studio・Core・Services の第三者パッケージが重複なく 1 行ずつ、パッケージ名、バージョン、ライセンス、著作権表示、含まれる部分の形で並んでいます。

### 同梱の Shellboy を Zed で使う

デスクトップ版には、Zed 用の `shellboy-acp` とエディター操作用の `shellboy-editor` が同梱されています。先に Studio を開き、利用する Coreを起動してください。Zed の `settings.json` で、[上の macOS・Windows の設定例](#use-bundled-shellboy-in-zed)の `Shellboy` を既存の `agent_servers` に追加します。

macOS の `command` には `Shellboy Studio.app/Contents/Resources/bin/shellboy-acp` の絶対パスを指定します。Windows では、デスクトップ ZIP の展開先にある `Shellboy Studio.exe` と同じフォルダの `shellboy-acp.exe` を指定します。`args` では `--shellboy` の直後に同じフォルダの `shellboy`（Windows は `shellboy.exe`）の絶対パスを、`--data-dir` の直後に Studio が使っている Core のデータディレクトリを指定します。空白を含むパスも 1 つの JSON 文字列にし、文字列の中にシェル用の引用符を追加しないでください。

Zed でローカルプロジェクトを開き、外部エージェントとして **Shellboy** を選びます。Studio は Zed の設定を変更しません。Studio が Core を起動するときに同梱の実行ファイルのフォルダを `PATH` の先頭に加えるため、その Core 上の Thread のシェルコマンドでは `shellboy-editor` と `shellboy-mcp` を名前で呼び出せます。別に起動する Core では、起動前にそのフォルダをCore の `PATH` に追加するか、Thread からツールの絶対パスを指定してください。

### 会社の Windows PC で使う

**ダウンロードした ZIP。** 入手元とチェックサムを確認し、ZIP をすべて展開します。インターネット由来のマーク（Mark of the Web）が署名のない EXE に引き継がれる場合があります。確認済みの ZIP のブロック解除は、組織が明示的に許可している場合か IT の指示がある場合だけ行い、同梱の EXE が止められたら IT に相談してください。Defender を無効にしたり、組織の SmartScreen やアプリ実行制御のポリシーを回避したりしないでください。

**データの場所。** Core の使用中のデータは同期対象外のローカルディスク（通常は `%LOCALAPPDATA%\shellboy\data`）に置きます。必要なら `--data-dir` で承認済みのローカルフォルダを指定し、UNC・割り当て共有ドライブや OneDrive 同期フォルダは使わないでください。Studio の設定とログは別の `%APPDATA%\shellboy-studio` にあります。

**VPN とプロキシ。** VPN 接続中でも、ブラウザで Studio が開いても、Core がモデルサービスに接続できるとは限りません。Core は起動元の環境を引き継ぎますが、別のターミナルだけで設定した環境変数やブラウザのプロキシ設定は引き継ぎません。Explorer から起動するプロセスに必要な外向き HTTPS のプロキシ・証明書設定は IT に確認してください。

**ファイアウォール。** デスクトップ版は `127.0.0.1` だけで待ち受けます（通常は 8751、使用中は空きポート）。LAN からの受信許可は不要です。警告が出るかローカル URL が遮断される場合は、ポートを開放せず IT に確認してください。

**ログイン時の起動。** `shell:startup` にショートカットがあっても、自動起動するとは限りません。**設定 > アプリ > スタートアップ** と実際のサインインで確認し、組織のポリシーで登録・起動できない場合は手動で開いてください。

**更新。** タブを閉じるだけでなく **Studio を終了** を選び、交換するプロセスが止まったことを確認します。新しい ZIP を展開し、展開したファイルとフォルダをまとめて使ってください。フォルダを変えた場合はショートカットも更新します。

**削除。** Studio を終了し、展開したフォルダと、あれば Studio の自動起動ショートカットを削除します。Studio の設定・トークン・ログと、Core の設定・資格情報・会話データは残ります。他のクライアントでも使う Core のファイルは残してください。

### スレッドの動作を確認する

**スレッドパネル > 作業** を開きます。**実行中** に現在の作業と送信待ちの項目、**直接の子スレッド** にすぐ下の子が表示されます。送信待ちや最近のシェルも、会話を離れずに確認できます。シェルの行から詳細を開けます。**前面** は Turn がシェルを待つ状態、**裏** は独立して実行する状態です。**スレッド** にある **スケジュール** と **サービス** は実行中のシェル一覧ではなく登録内容です（Core の上限は合計64件）。スマホでは **スレッドパネル** のシートを開き、**作業** タブを選びます。行を開くと実行時刻、コマンド、**作業フォルダ**、直近の出力を確認でき、**作業** に戻れます。スケジュールの行には次回実行時刻と **オン** または **オフ** が表示されます。行の **⋮** メニューで **オンにする** または **オフにする** を選ぶと、今後の実行を切り替えられます。**スケジュールを削除** は確認が必要で、実行中のシェルも停止します。サービスには次回実行時刻がなく、**開始** と **停止** で操作します。一回限りのスケジュールは完了すると一覧から消えますが、シェルの実行結果はスレッドの履歴に残ります。

コンテキストコマンドは実験的な機能です。**スレッド** に **コンテキストコマンド** が表示されます。スマホのシートでも同じです。読み込みが完了していない場合、項目が表示されなくても保存済みのコマンドがないとは限りません。行を開くと保存済みのコマンドとタイムアウトを確認できます。このパネルではコマンドの実行や編集はできません。

### 起動時にアプリを開く

通常、Studio は会話の画面で起動します。アプリで始めるには、そのアプリを開き、タブのメニューで **起動時に開く** を選びます。メニューは、開いているタブの一覧で行の **⋮** から、スマートフォンでは画面上部から開けます。保存されるとチェックが付きます。別のアプリで選ぶと置き換わり、チェックの付いたアプリでもう一度選ぶと解除されます。

画面を指定せずに Studio を起動すると、そのアプリが開きます。同じデータディレクトリを使うほかのブラウザーや、ペアリングしたスマートフォンでも同じです。会話は隣のタブに残り、スマートフォンでは **戻る** で会話に移れます。画面を指定したアドレス、ブラウザーの戻る操作、通知から開く画面が優先されます。アプリが開く前に別の画面へ移ると、アプリは開きません。

**設定 → 一般 → 起動時** に、選んだアプリが表示されます。**既定に戻す** を選ぶと解除され、アプリを削除したあとでも解除できます。起動時の値を指定して開いたアプリは選べません。選んだアプリに値の入力が必要な場合は、先に入力フォームが開きます。チームのサインインを使う Studio では利用できません。

ホームはなくなり、アプリに置き換わりました。保存したホームは表示されません。そのファイルは変更も削除もしません。

### モデルの初期設定

**返事を受け取る。** **モデルのサービスに接続** でサービスを選び、必要ならキーを入力して **接続を確認** を押します。モデルを選び、**保存してこの接続を使う** を押します。初めて使う場合は **新しいスレッド** を選びます。「準備ができました、と返事してください」と入力して **送信** を押します。接続の確認だけでなく、会話に返事が表示されることを確かめます。

**自分のアプリを作る。** 同じ会話で「サンプル項目入りのリリース用チェックリストを作り、Studio のアプリとして登録して」と頼みます。返事のリンクからアプリを開きます。コードだけが返ってきたら、同じ会話でファイルを保存し、フォルダーをアプリとして登録するよう頼みます。開けたら「このアプリにリセットボタンを追加して」と頼み、追加されたボタンでチェックが元に戻ることを確かめます。

保存後に **会話へ進む** が表示されたら、既存の会話を開きます。**接続を確認** はモデル一覧を取得するだけで、会話の送信や設定の書き込みは行いません。接続は保存したときに記録されます。一覧からモデルを選ぶか、一覧にない場合は正確な ID を入力します。埋め込みは省略できます。一部のサービスでは、Core の環境にあるキーを使えます。

API キーは Claude や ChatGPT のサブスクリプションとは別です。Claude Code や Codex は **外部エージェント** で接続します。Core の端末にエージェントと対応するハンドラーをインストールし、[設定手順（英語）](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/configuration.md#installed-agent)に従います。**設定を取り込む** には信頼できるファイルのみを使います。Studio の書き出しに API キーの値は入りません。

### スレッド一覧と会話

デザインシステム v2 では、見出し、移動リンク、操作ボタン、読み込み中・空の表示が各画面で統一されています。Studio は、ブラウザーの言語が日本語なら日本語で、それ以外なら英語で起動します。**設定 > 外観 > 言語** で選んだ言語は、このブラウザーに保存されます。ほかの設定を変更しても言語は保存されません。Core のターミナル表示言語とは別です。デスクトップでは、全体の **設定** を開いてもスレッドのサイドバーが残ります。そこでスレッドを選ぶと、設定を離れてその会話を開きます。

- 行メニューの **ピン留め** で **すべて** の上にある **ピン留め** 欄に追加します。**すべて** の読み込み範囲外にある古いスレッドも表示されます。絞り込み中も、Core は **ピン留め**、**すべて**、**アーカイブ済み** を作成日時の新しい順に並べます。日時が不明なものは最後です。
- **すべて** の下の **アーカイブ済み** にアーカイブしたスレッドが表示されます。**すべて** には表示されませんが、ピン留めの有無にかかわらず、アーカイブ済みスレッドは子としても **アーカイブ済み** にだけ表示されます。複数のスレッドを選択し、サイドバーの選択バーで **アーカイブ** を1回押します。選択したアーカイブ済みスレッドには **アーカイブ解除** を使えます。**子孫も含める** は子孫への適用を切り替えます。
- サイドバーの **あなた待ち** は検索語、タグ、ディレクトリと組み合わせられます。同じ条件が **ピン留め**、**すべて**、**アーカイブ済み** に適用されます。
- **受信箱** を開くと、返答待ちの依頼が宛先の名前ごとに並びます。**あなた** 宛ての依頼があれば先頭に、そのほかは名前順に表示されます。グループ内の続きを見るには **質問をさらに表示**、グループを追加で見るには一覧の下の **宛先をさらに表示** を選びます。`+` 付きの件数は下限です。依頼を開くと **送信元 → 宛先** が表示されます。スレッド名が表示されていれば、そのリンクから会話を開けます。名前で指定された宛先にはリンクがありません。一覧には抜粋が表示され、ここで受け取った依頼を開くと保存された質問の全文を読めます。別の Studio の質問は抜粋だけが表示されます。Studio で回答できるのは **あなた** 宛ての依頼だけです。スマートフォンでは、一覧でタップしても、リンクから来ても、その質問だけが表示されます。上の **受信箱** で一覧に戻ります。回答や取り消しが受け付けられると、自動で一覧に戻ります。実行中の作業はスレッドの **作業** で確認できます。
- 依頼先が復旧待ちで止まったときは、依頼元の履歴に保存された通知が表示されます。現在の状態ではなく、起きたことの記録です。この通知から再試行はできません。
- 設定変更でバックグラウンド作業が終了した場合は、履歴の設定変更通知に表示されます。回答済みのため取り消せない場合は、訂正を新しいメッセージで送ってください。
- **会話** の入力欄は、既定の次の安全な区切りでモデルにメッセージを送ります。Studio から実行中のシェルへ入力を送ることはできません。モデルは自分が開始したシェルに書き込みます。Studio は常に次の安全な区切りでメッセージを送り、**今すぐ** の選択肢はありません。右パネルの **バックグラウンドに移動** と **このシェルを停止** でシェルを操作します。**モデルを止める** は現在の Turn のみを中断し、シェルは停止しません。Run とそのシェルを止めるには、**作業** タブの **実行中** セクションで ⋮ メニューを開き、**すべて止める…** を選んで確認します。停止を要求した直後に接続が切れた場合、Studio は結果を確認できなかったことを表示します。停止の要求を自動で送り直すことはありません。復旧待ちでは、入力欄の上の状態行と右パネルの詳細に、保存された理由が表示されます。エージェントの起動に失敗した手順と原因が分かる場合は UI の言語で表示し、分からない場合は Core の説明をそのまま表示します。**停止** を選んで確認すると Run とそのシェルが止まります。**モデルを変更** するか、新しい指示を送信して処理を再開することもできます。**再試行** では追加の利用量が発生する場合があります。使えないときは通知に理由が表示されます。復旧待ちになっても返信義務は消えません。書きかけはスレッドを切り替えても元のスレッドに残ります。フォアグラウンドのシェルが送信を待たせているときは、**作業** タブの保留中の入力の行にそのシェルが表示されます。その行からシェルの詳細を開き、状態を確認したり、バックグラウンドに移動したりできます。
- Core が Turn のきっかけとなったメッセージを特定すると、そのメッセージは Turn の開始通知と受信中の応答より先に表示されます。保留表示が保存済みの履歴に置き換わっても、順序は変わりません。先送りされたメッセージは、Core が Turn の起点として特定するまで現在の応答より下に表示されます。

#### Core のパソコンでパスを選ぶ

**Core のパソコンを参照**から、スレッド設定の指示ファイルや作業フォルダを選べます。パスの手入力も可能です。参照は Studioが Core と同じパソコンで動いている場合に限られます。

#### 子スレッドを探す

サイドバーで親スレッドを展開すると、最上位の一覧にまだ読み込まれていないものも含め、その親の直接の子が表示されます。親のグループ内の **さらに表示** は、その親の子の次ページを読み込みます。最上位の一覧の次ページは読み込みません。行メニューまたは会話メニューの **親を設定** でサイドバー上の所属先を変更できます。会話履歴が分かれた位置を示す **分岐** とは別の機能です。

#### メッセージ、コード、出力をコピーする

会話で省略されたツール行にポインターを置くか、キーボードでフォーカスすると、省略された説明の全文とコマンドの先頭最大6行を確認できます。コマンドの全文は行を開いて確認します。タッチ画面では行をタップします。

保存済みメッセージに **メッセージをコピー** が表示されていれば、本文全体をコピーできます。**メッセージ全体を表示** がある場合は、見えている部分が省略されていなくても先に開きます。本文全体を取得できない場合は **メッセージをコピー** は使えません。コードだけをコピーするにはコードブロックのコピー、出力だけをコピーするには展開したツールステップのコピーを使います。行の折り返しを変えてもコピー内容は変わりません。

#### 複数の会話を開く

デスクトップ幅では、別のスレッドの行メニューから **タブで開く** を選びます。
既にタブがあるスレッドは、そのタブを選びます。通常のリンクや一覧からの移動、ブラウザーの戻る・進むでは、既存のタブを選ぶか、選択中のタブを置き換えます。選択中のタブがアプリのときは、アプリのタブを残し、スレッドのタブを加えます。スマートフォン幅ではタブ列だけが非表示になります。
スペースに余裕があれば、行メニューの **右に並べて開く** または **下に並べて開く** を選べます。アプリのタブでも、**開いている一覧** の行メニューから同じように選べます。境界線をドラッグするか、フォーカスして、左右矢印キーで列の幅、上下矢印キーでペインの高さを変えます。複数の列が重なった列では、ペイン間の境界線は目印のみで、ドラッグやフォーカスはできません。幅が狭くなると右側のペインは最後の列の下に並び、高さが足りないと下側のペインは最後に表示されるタブ帯にまとまります。スペースを広げると元に戻ります。ヘッダーのメニューの **1 つに戻す** ですべてのタブを 1 つのタブ帯にまとめます。

デスクトップでは、マウスやペンでタブを帯の隙間にドラッグして移動できます。別の会話の本文にドロップすると末尾に入り、空きがあれば右端や下端でペインを分割できます。Esc で取り消せます。開いているタブの一覧の行メニューでは、移動先がある場合に **タブを左へ移動**、**タブを右へ移動**、**次のペインへ移動** を選べます。画面に表示されるタブの順序に従います。タッチではメニューを使います。

タブの有無にかかわらず、会話に戻ると前に読んでいた位置が表示されます。その位置のメッセージが残っていない場合は、最も近い位置に残っているメッセージが表示されます。どちらも見つからない場合は、最新のメッセージが表示されます。

タブにフォーカスして左右矢印、Home、End で移動し、Delete で閉じます。
タッチ操作では **開いている一覧** の各行メニューから **タブを閉じる** を選びます。スマートフォンでは、この一覧をヘッダーのメニューから開きます。タブの移動とペインの分割はデスクトップだけの操作です。
閉じても下書きや実行中の作業は残ります。会話を開けなかった場合は、その会話の **再試行** を選びます。

#### 右パネル

**会話** でスレッドを開いているとき、**右パネルを展開** で右パネルを開きます。数字列の `9` キーと `Alt`（Mac では Option）でも開閉できます。スマートフォンでは **スレッドパネル** のシートを開き、タブで項目を切り替えます。アイコンだけが収まる幅では、選択中のタブ名がシートの見出しに表示されます。詳細は全画面で開き、**作業** など項目名のボタンで元に戻ります。展開したシェルステップで整形済みの出力がある場合、**整形表示** をオフにすると生テキストを表示します。Core が出力の種別を返した場合、展開したステップに標準エラーを含む行数を表示します。元の行の区切りを保つ表示では、該当する行に `stderr` と左端の線を付けます。種別が不明な出力にはラベルを付けません。生テキスト表示とコピーにはラベルを含めません。**行を折り返す** を切り替えてもコピーする内容は変わりません。履歴が残っている場合は **以前のメッセージを読み込む** を使えます。画面キーボードに合わせて入力欄の位置が調整され、行メニューはスレッドのリンクとは別にタップできます。

Tab または Shift+Tab で行メニューから出ると、その行の外の操作に移ります。閉じた作業行にもフォーカス枠が表示され、操作のないパネルにも Tab で移動できます。フォーカス中の **停止** が消えると、入力欄に戻ります。ダイアログ内、編集中、IME 変換中、または操作側が処理済みのキーでは、全体のショートカットは動作しません。

#### キーボードショートカット

<!-- command-defaults:ja -->
| キー | コマンド |
| --- | --- |
| `Alt+1` | 会話 |
| `Alt+3` | 受信箱 |
| `Alt+4` | 分析 |
| `Alt+5` | 設定 |
| `Alt+6` | 分岐 |
| `Alt+8` | アプリ |
| `Cmd/Ctrl+B` | サイドバーの表示/非表示 |
| `Alt+9` | 右パネルの表示/非表示 |
| `Esc` | 会話に移動 |
<!-- /command-defaults -->

`Alt`（Mac では Option）と数字列のキーを使います。`Cmd/Ctrl+B` はデスクトップ幅でサイドバーを開閉します。`Alt+9` は会話でスレッドを開いているときに使え、スマートフォンではシートを切り替えます。

- 入力欄では `Enter` で送信し、`Shift+Enter` または `Alt+Enter` で改行します。IME の確定キーでは送信しません。Safari で変換終了直後に届く変換用のキー入力も同じです。その後に通常の Enter を押せば送信できます。`Escape` で下書きを残したまま履歴に移動します。メニュー、ポップオーバー、シートが開いているときや IME の変換中は、そちらが優先されます。入力欄の編集中や変換中は全体のショートカットは動作しません。
- `Tab` と `Shift+Tab` は通常のページ順にフォーカスを移します。行メニュー内ではその行の外へ移動します。メニューのボタンやフィルターは `Enter`、`Space`（フィルターでは `ArrowDown` も可）で開きます。メニュー内は `ArrowUp`/`ArrowDown`、`Home`/`PageUp`、`End`/`PageDown`、`Enter`/`Space`、文字入力で移動・選択できます。`Escape` でクイック設定のポップオーバーを閉じ、開いたボタンにフォーカスを戻します。会話の詳細やサブビューも、該当範囲で閉じます。
- そのほか、スレッドツリーでは `ArrowRight` で表示中の子へ、`ArrowLeft` で親へフォーカスを移します。タブは左右（縦レールでは上下）と `Home`/`End` で移動します。サイズ変更バーは矢印と `Home`/`End` を使い、`Shift` を押しながらなら大きく変更できます。ツールバーは左右と `Home`/`End`、グラフは左右で移動し、`Escape` で選択を解除します。IME のキー入力を除き、設定欄の `Enter` は保存・確定、スレッド設定の編集では `Enter` で保存、`Escape` でキャンセルします。IME の `Escape` では全体の設定を閉じません。セクション検索では `Enter` で先頭の結果を開き、モデル検索では入力した ID を確定できます。タグ入力の `Enter` はタグを追加します。

サイドバーは読み上げでツリーとして操作でき、スクロール中もフォーカス中の会話行は維持されます。読み上げ通知は **返信を受信中です。** と **返信を保存しました。** のみで、受信のたびに通知しません。読み上げソフト独自の閲覧カーソルの位置はページ側では保証できません。

| タブ | 内容 |
| --- | --- |
| **判断** | **あなたへの依頼** は、このスレッドと直接の子スレッドからあなたへの質問です。**スレッドの依頼** に **受けた依頼** と **出した依頼** が並びます。Core がこのスレッド自身の質問への答えを待っていると報告した場合、受けた依頼に **質問返し中** と表示されます。 |
| **作業** | **実行中** に実行中のシェル、外部エージェントが実行中の呼び出し、配信待ちの項目、**直接の子スレッド** にすぐ下の子が表示されます。シェルの詳細で出力を確認でき、行メニューで **バックグラウンドに移動** や **このシェルを停止** を選べます。配信待ちの行から会話のメッセージへ移動できます。 |
| **成果** | **成果物** と **添付** を確認できます。 |
| **スレッド** | **使用量** と、このスレッドの **設定** を確認できます。**スケジュール**、**サービス**、**コンテキストコマンド** では登録内容を確認できます。 |

`+` 付きの件数は下限です。続きを表示する操作は、その名前が付いた一覧に適用されます。依頼を開くと詳細に **送信元 → 宛先** が表示されます。スレッド名のリンクから会話を開けます。名前で指定された送信元や宛先にはリンクがありません。

**判断 > あなたへの依頼** の質問を選ぶと、会話を離れずに右パネルで回答できます。詳細では、リンクを含む保存済みの質問を読めます。**判断** で一覧に戻ります。スマートフォンでは詳細が全画面に開きます。下書きは受信箱と共通です。自由記述の下書きが空で回答できないときは、薄く表示された回答ボタンにポインターを重ねるか、フォーカスするか、タップすると、その理由が表示されます。あなた宛てに出した依頼の詳細では **受信箱で開く** を使えます。現在の一覧にない場合も該当する依頼を開き、読み取れない場合はその旨を表示します。

**成果 > 成果物** のローカルファイルは、行または詳細の **Finderで表示**、**エクスプローラーで表示**、または **ファイルマネージャーで表示** で親フォルダーを表示できます。ファイル自体は開かず、実行もしません。Studio と Core が動作する同じコンピューターから、認証済みの直接接続が必要です。スマホやリモート接続では、詳細の場所を確認し、**パスをコピー** を使ってください。存在しないファイルや、解決先が異なるパスは表示できません。

モデルからのメッセージでは **送信元Thread** の ID が送信元です。**現在のタイトル** は変わることがあり、**自己申告ラベル** は送信者が付けた未検証の表示です。送信元を確認するには ID のリンクを開きます。

#### スレッドの一括削除

サイドバーで **スレッドを選択** を選び、対象にチェックを入れます。選択バーの **削除**、**アーカイブ**、**アーカイブ解除** を使います。アーカイブとアーカイブ解除は1回押すと適用され、削除はプレビューを表示します。**子孫も含める** で子孫にも適用できます。削除では、プレビューで名前と ID、停止対象となるスケジュール実行を確認してください。実行中または停止処理中の Run があると削除できません。**選択したスレッドを削除** は、対応する Core では最大 256 件を一度の操作で全件削除するか、何も削除しません。選択していない子孫は残ります。対象が変わった場合は新しいプレビューで確認し直してください。行メニューの **親を設定** で親を選び、**タグを編集…** でそのスレッドのタグを追加・削除できます。

#### スレッドの分岐を見る

スレッドを選んだ状態で **分岐** を開きます。最初の一文でそのスレッドがいくつの流れに分かれたかを示し、その下のカードで各流れの名前、どこで分かれたか、**比較** のチェックを表示します。

- **どこで分かれた？** では流れごとに色の付いた縦のレーンを表示します。上が古く、色の横には必ず流れの名前があります。ひし形は別の流れが分かれた位置です。長い区間は「ほか N 件」と表示され、**表示** で開けます。
- メッセージをクリックまたはタップすると、その下に操作が開きます。**ここから新しい枝** はそのメッセージまでの会話を引き継ぐ新しい枝を作り、依頼を書いた場合はそこへ送ります。元の流れは変わりません。**… をここまで巻き戻す…** は、まずその流れから外れるメッセージに印を付け、元に戻らないシェルコマンドやファイルの変更を含めて何が起きるかを表示します。もう一度 **… を巻き戻す** を押すまで何も変わりません。外れた部分は新しい枝として残り、開けば取り戻せます。
- **どう違う？** では 2 本の流れで **比較** を選びます。共有している部分を一度だけ示し、分岐後にそれぞれが何をしたかだけを表示します。各流れに **会話で開く** があります。比較できるのは分岐元との組み合わせか、同じメッセージで分かれた 2 本です。
- スマートフォンではレーンが画面幅いっぱいに大きな行で表示され、下部のバーの **比較** で比較画面を開きます。**分岐** で元の位置に戻ります。

スレッドが変わっても画面はその場で更新され、行、選んだメッセージ、スクロール位置はそのまま残ります。

受信した依頼には、確認できる場合に返信の状態が表示されます。保存された返信を読むには **返信を表示** を選びます。Core v0.20.0 では、別のスレッドですでに返信された依頼を含む会話を初めて開いたとき、返信の状態が表示されないことがあります。

### 使用量とコストを確認する

全体の **分析 > 概要** で **期間** を **24 時間** にすると、直近 24 時間のリクエスト数を 1 時間ごとの棒で確認できます。棒を選ぶか、**前の区間** と **次の区間** で表示する時間帯を切り替えます。正確な件数は **値を表で表示** で確認できます。

**今日** と **24 時間** のグラフは時間別、それより長い期間は日別です。24 時間の範囲が正時に終わらない場合は、両端の途中の時間帯を含め、25 個の時間枠が表示されます。**概要** にはどの期間でも同じ集計項目が表示されます。**トークン**、**圧縮**、**スレッド別** でも **24 時間** を選べます。分析を開くか、期間やセクションを切り替えると、その時点の対象期間全体を読み込みます。同じセクションに戻ると、グラフは前回まだ途中だった区間の開始から現在までを読み直し、それより前の区間はそのまま表示します。実際の対象範囲と読み取り時刻も表示します。対象範囲が選んだ期間より長くなる場合は、その時点の対象期間全体を読み直します。読み取りが終わるまでは前回のグラフを表示します。**スレッド別**、**保存領域**、**メモリ**、**インデックス** は、戻ったときに前回の結果をそのまま表示します。**保存領域**、**メモリ**、**インデックス** には期間の選択はありません。

トークンの合計とスレッドの順位には報告済みの使用量を使います。使用量が不明なリクエストがある場合、合計は下限として表示し、キャッシュ率は入力とキャッシュ入力の両方が報告されたリクエストだけで計算します。不明な使用量をゼロとして扱うことはありません。

**前の 24 時間と比べる** は初めはオフで、選んだ設定はこのブラウザに保存されます。前の期間の件数は、今回の棒の背後に輪郭で表示されます。両方の期間の長さが同じで、集計が完了し、両方の値がそろっているときだけ差が表示されます。前の件数がゼロなら件数の差は表示されますが、増減率は表示されません。

時間帯を選ぶと、その時間帯のリクエスト数が多い順にスレッドが並びます。**会話を開く** でそのスレッドを開けますが、選んだ時間帯までは移動しません。**Thread のモデルを表示** でスレッドを 1 つ選ぶと、その時間帯のリクエスト数をモデル別に確認できます。概要のグラフと合計は引き続き全スレッドが対象です。

全体の **分析** で **期間** を選び、**スレッド別** で **キャッシュを除く**（会話のその他と要約全体）、**合計**、**キャッシュ済み入力**（会話のみ）、**要約のトークン** を比較できます。棒と割合は選択項目に対応します。棒は共通の尺度で比較でき、最大値の棒が枠いっぱいに伸びます。正確な値は隣のトークン数を確認してください。集計が不完全なときは順位を表示しません。行を開くと同じ期間の内訳とモデル別使用量を確認でき、**ランキングに戻る** で元の行に戻ります。**スレッド別** で **期間** の隣にある **表** を選ぶと、記録済みの内訳、キャッシュ率、実効トークンを引き続き確認できます。要約は別集計で、モデル別には配分しません。**残り…件を表示** は残りの件数を示し、読み込み済みの行を追加で表示します。集計が不完全な場合は下限になり、値がない場合はゼロとは限りません。**キャッシュ率** は比較できる会話入力のうちキャッシュを使った割合です。**実効トークン** のキャッシュ入力と出力の重みはブラウザに保存されます。実効トークンも **要約コスト** も金額ではありません。


#### リソースや圧縮を確認する

- **トークン**：期間内に記録された入力、出力、キャッシュ済み入力を確認します。正確な値は表で確認できます。
- **圧縮**：要約の作成時刻、報告された使用トークン、取得できる場合は圧縮前後の入力を確認します。
- **保存領域**：Core の使用量と上限、最近のクリーンアップ結果を確認します。
- **メモリ**：Core と Studioのメモリやキャッシュの報告値を確認します。取得できない値はゼロではありません。
- **インデックス**：インデックス対象と、保留・失敗などのジョブ件数を確認します。設定の変更は **設定 > 索引** で行います。

### 設定項目を探す

全体の **設定** を開き、項目名で検索します。**一般** と **接続** では Core の既定値やモデルサービスを設定します。要約の既定値は **接続** で設定します。**索引** と **保存と容量** では、対応する Core の設定や上限を確認できます。**外観** はこのブラウザの表示、**Studio** は起動・保持データ・スマホとのペアリング、**Core** はCore の起動や停止を管理します。会話ごとの設定は、その会話のヘッダーで **設定** を選びます。

デスクトップ版の **分析 > 保存領域 > Studio がディスクに残したファイル** で、起動失敗レポート、レスキュー履歴と残存フォルダー、ローテーション済みログ、生成された Docs のコピーの実測件数とサイズを確認できます。起動失敗レポート、レスキュー履歴と残存フォルダー、ローテーション済みログは、**削除** を選び、件数とサイズを確認してから削除できます。途中で停止した場合は、一部を削除したのか、何も削除しなかったのかと、残っている量が表示されます。再試行の前に理由を確認してください。使用中のログとレスキューフォルダーは対象外です。生成された Docs のコピーは表示のみです。Studio が同じ場所で更新するため、削除操作はありません。Core のデータは変更されず、自動削除も行いません。

Studio が同じマシン上の Core に接続している場合（ペアリングしたスマートフォンを含む）は、**ファイルを添付** を選ぶか、PNG を貼り付けるか、入力欄にドロップします。未送信の画像は開いているページにのみあり、再読み込みやページを閉じると消え、ほかの端末には表示されません。送信前はサムネイルの取り除くボタンを使えます。Core が元の PNG を検証・保存し、送信済み画像を会話に保持します。Studio は別のコピーを保存しません。Core が転送を拒否すると、下書きと理由が表示されます。再試行では受理済みの転送をスキップし、結果が未確認の転送や送信は繰り返しません。送信後は、Core が保存したファイルから画像が会話に表示されます。画像ビューアーの **範囲を指定** と **画像全体にメモ** で、切り抜きとメモを下書きに追加できます。ローカルファイルのないウェブ画像にはメモを追加できません。

Studio は公開済みの起動失敗レポートだけを集計・削除します。別のランチャーがまだ書き込んでいる可能性があるため、作成途中の `.part` ファイルには触れません。システムの一時フォルダーにある起動失敗レポート（以前のレポートや、Studio の保存先が使えないときのレポートなど）は、OS のクリーンアップに任せます。Studio は一括削除しません。

#### テーマファイルを使う

スレッドは Core のデータディレクトリ内の `studio/themes/<name>.json` にバージョン 1 のテーマを書けます。パス、トークン、上限は[テーマ作成ガイド](agent-guide.md#write-a-studio-theme)を参照してください。全体の **設定 > 外観** の **テーマファイル** からファイル名を選びます。使用中のテーマにはチェックが付きます。新規作成や変更後は **テーマを再読み込み** を使います。選べる行の代わりに理由が表示されたら、ファイルを直して再読み込みします。選択時の検証に失敗しても現在のテーマは変わらず、理由がそのファイルの下に表示されます。**Console**、**Light**、**Terminal**、**自動** などの同梱テーマにも切り替えられます。

`base` には `console`、`light`、`terminal` を指定できます。省略すると Console がベースになります。次の例は Light のままコントロールのサイズだけを変更します。

```json
{"version":1,"base":"light","tokens":{"size-control":34}}
```

#### レイアウトファイルを使う

スレッドは Core のデータディレクトリ内の `studio/layouts/<name>.json` にバージョン 1 のレイアウトを書けます。レイアウトは Studio の部品（画面の本体とヘッダー、スレッド一覧、判断・アクティビティ・成果物・スレッドの各パネル、接続状態）を決まった領域に配置し、登録済みのアプリを置くこともできます。色や大きさは決めません。パス、部品、上限は[レイアウト作成ガイド](agent-guide.md#write-a-studio-layout)を参照してください（CLI 版では `shellboy-studio guide agent` で同梱版を表示できます）。全体の **設定 > 外観** の **レイアウト** からファイル名を選びます。使用中のレイアウトにはチェックが付きます。ファイルを書いただけでは適用されません。一覧は **外観** を開いたときに読み込まれるので、新規作成や変更後は開き直してください。選べる行の代わりに理由が表示されたら、スレッドに直してもらいます。拒否されたファイルは組み込みのデザインを変えません。通知には誤っている箇所と項目が示されるので、その行をスレッドに伝えます。元に戻すには **組み込みの既定デザイン** を選びます（拒否の通知にも **既定のデザインを使用** があります）。どちらもテーマは変えません。

#### 指示と Docs ソースを管理する

**設定 > 指示**では、選択中の Core のグローバル指示を確認し、各行のスイッチで有効・無効を切り替えられます。**スレッド設定 > 指示**では、現在の応答に適用済みの指示、次の応答から適用される指示、無効な指示を確認できます。行を開くと内容をプレビューできます。

Studio が同梱の Core を起動する場合は、Studio ガイドの案内ファイルがあれば渡します。Core はその指示の有効・無効の状態を再起動後も保持します。すでに稼働中の Core に接続するだけでは、指示は変更されません。

Docs の検索ソースは **設定 > ドキュメント** で指示とは別に管理します。Core に `studio-recipes` ソースがある場合は、スレッドに検索を頼むか、`shellboy docs search --source studio-recipes --query team` を実行します。別の名前で登録した場合は、その名前を使います。

`shellboy config get` または `shellboy status` で `extra_instructions_move` と `docs_source_move` を個別に確認します。`moved_remove_from_config` と報告された項目に限り、対応する旧キーを `config.toml` から手動で削除できます。`changed_after_move` は移行済みで、その後の TOML の変更が無視されたという意味です。変更にはCore のコマンドを使います。`not_applied_*` の場合はそのキーを残し、報告された問題を直してから、移行をやり直す場合に Core を再起動します。Studio はガイドのためにこのファイルを編集しません。旧キーを削除しても、Core に保存済みの登録は無効になりません。Studio ガイドの指示を無効にするには、指示一覧のスイッチを使います。`shellboy layer list --global` と `shellboy docs source list` で確認し、自分の不要な登録だけを `shellboy layer remove --global --id ID` と `shellboy docs source remove --name NAME` で削除できます。

### Studio の保持データ

**設定 > Studio > 保持データの上限 (MiB)** で、タブごとに再利用するデータの上限を設定します。初期値は 64 MiB で、Core の設定とは別にこのブラウザーへ保存されます。使用中のデータは固定されるため、保持量が上限を超えることがあります。上限を超える場合、固定されていないデータを最後に使われた時刻が古い順に削除します。表示値は Studio が計上したデータ量の概算で、ブラウザーのメモリー使用量ではありません。

### 接続を削除する

**設定 > 接続** で編集可能な接続を開き、接続名の横にある **⋯** から **接続を削除** を選びます。名前を確認し、もう一度 **接続を削除** を選びます。削除するのは接続設定です。**保存したキーを削除** は別の操作です。稼働中の Core がその接続を既定に使っている場合は、先に別の接続を既定にします。埋め込みに使っている場合は、埋め込み接続を変更して Core を再起動してから削除します。**接続の削除を確認できませんでした** と表示された場合も、書き込みが反映されていることがあります。再試行する前に接続の一覧を確認してください。

### 設定を共有する

1. 全体の **設定 > 接続 > 設定を共有** で **ファイルに書き出す** を選びます。`shellboy-settings.toml` には移せる接続設定、モデルの絞り込み、既定値が入ります。API キーの値、カスタムヘッダーやリクエスト本文、端末固有のパスは入りません。対象外の接続は Studio が表示します。
2. 初期設定の **設定を取り込む** を選ぶか、**設定を共有** 内の **設定を取り込む** の行で **変更** を選びます。信頼できる TOML を選択またはドロップします。設定ファイル全体を取り込むと、端末固有のパスやカスタムヘッダーも適用されることがあります。保存済みの API キーは取り込まれません。接続、同名項目の上書き、既定値、キーの送信先変更の警告を確認します。変更前後の接続先、形式、キーヘッダーを信頼できる場合のみ確認して **設定を適用** を押します。Core は確認した変更をまとめて受け付けるか拒否します。拒否された場合は何も適用されません。Core が項目を特定した場合は、その項目を除外して残りの変更を確認し、再度適用できます。それ以外の場合はファイルを修正して選び直してください。
3. 必要な接続ごとに自分のキーを入力して **キーを保存** を押します。不要な接続に限り **この接続にはキーが不要** を選びます。初期設定では **会話を始める** で進みます。再起動が必要な場合、デスクトップ版が起動した Core には **Core を再起動** を使い、別途起動した Core は作業を止めてよいときに自分で起動し直してください。

### ログイン時に Studio を開く

認証付きのデスクトップ版で **設定 > Studio > 起動と終了 > ログイン時に Studio を開く** を選びます。既定はオフで、初期設定時に確認は出ません。通常どおり既定の起動引数で Studio を開きます。Core を OS のサービスとして登録することはありません。

macOS では **システム設定 > 一般 > ログイン項目と機能拡張 > ログイン時に開く** で管理・承認できます。署名の要件を満たさない場合など、macOS が登録を拒否することがあります。Windows では自分の `shell:startup` にショートカットを 1 つ作ります。Studio で起動状態を確認できない場合は **設定 > アプリ > スタートアップ** を確認してください。そこに表示されない場合は、`shell:startup` から **Shellboy Studio** のショートカットを削除すると無効にできます。Studio が外部での変更を元に戻すことはありません。この項目は macOS 版と Windows 版のデスクトップ版にだけ表示されます。

### デスクトップ版の終了と再起動

ブラウザのタブを閉じても Studio は停止しません。起動専用画面では、その場で **Studio を終了** を選びます。Studio のメイン画面が開いている場合は、**設定 > Studio > 起動と終了 > Studio を終了** を選び、確認します。Studio が起動した Core がまだ起動中なら、バックグラウンドで起動処理が続くことがあります。準備ができた時点で Studio が通常終了を要求します。停止要求が失敗したり終了に時間がかかったりしても強制終了せず、Core の終了を待ちます。バイナリの交換やデータのバックアップは Core の終了後に行ってください。別途起動した Core はこの操作では停止しません。

メイン画面が開く前は、起動専用画面が表示されます。起動に失敗すると、別の失敗画面に **再試行** と診断の詳細が表示されます。起動画面で Studio が起動した Core に対応する進捗記録が届くと、処理内容を表示し、特定できる場合は現在の工程に印を付けます。情報があれば、処理の動き、最後の報告からの経過時間、処理量、見積もりが表示されます。進捗率や見積もりはその処理についてのもので、起動全体についてではありません。該当する詳細がなければ通常の起動状態を表示します。見積もりがないだけでは、起動が止まったとはいえません。

メイン画面で Core を管理するには **設定 > Core** を開きます。**実行中の作業** の行を選ぶと、そのスレッドを開きます。シェルの場合は右パネルの「作業」も開きます。実行中の Run やシェルがある場合、**Core を再起動** の前に確認します。**Core を停止** は確認ダイアログを表示せず、すぐに停止を要求します。中断された Run は再開されません。**Core を起動** で同梱 Core を起動できます。明示的な停止や再起動では自動再起動しません。準備完了後の予期しない終了に対して自動再起動は一度だけで、手動で起動または再起動すると回数が戻ります。

別途起動した Core には **Core を停止** と端末で起動するコマンドを表示しますが、Studio は再起動しません。TUI が停止を拒否した場合は、その端末で TUI を終了してください。**再起動待ち** には、このタブで保存した設定のうち、Core が再起動を必要と判定したものだけを表示します。診断ログ `studio.log` と `owner.log` は macOS では `~/Library/Application Support/shellboy-studio`、Windows では `%APPDATA%\shellboy-studio`、Linux では `${XDG_CONFIG_HOME:-$HOME/.config}/shellboy-studio` にあります。各ログは最大 8 MiB で、それより前の部分は `studio.log.1` と `owner.log.1` に残ります。トークンや非公開ログを共有しないでください。

### スマホなど別の端末で開く

スマホや別のパソコンで開くには、ターミナルから起動する CLI 版の Studio が必要です。デスクトップ版は、同じパソコンのブラウザからしか開けません。

Studio はループバックのまま、別の端末から届くプライベート HTTPS の入口を用意し、正確なホスト名を `--allow-host HOSTNAME` で許可します。VPN だけでは HTTPS や利用者認証にはなりません。[Tailscale Serve の例](#open-on-another-device)は同じ tailnet に両端末を参加させて使います。公開する Funnel は使わないでください。`--allow-host` は起動時に読み込まれます。Studio がすでに動いている場合は終了し、使用中のほかのオプションも付けたまま、`--allow-host` を加えて起動し直してください。全体の **設定 > Studio > スマホで開く** で **QR コードを作成** を選び、スマホで読み取ります。コードは一度だけ使え、120 秒で失効します。トークン付き URL や QR コードは共有しないでください。接続できない場合はホスト名、HTTPS、ネットワークを確認し、期限切れならコードを発行し直します。

ペアリングした端末を紛失した場合は、先に Tailscale 管理画面でその端末のアクセスを取り消し、その後 Studioを再起動して Studio の全セッションを失効させます。Coreだけを再起動しても Studio のセッションは失効しません。残りの端末は必要に応じて再ペアリングしてください。

ペアリング後はスマホのブラウザで同じ非公開 HTTPS アドレスを使います。スレッド一覧から会話を開き、**スレッドパネル** で **判断**、**作業**、**スレッド** を切り替えます。ホスト側で Studio と非公開トンネルを動かしておいてください。スマホに Core を別途インストールする必要はありません。

#### アクセストークンを再発行する

アクセストークンは、ブラウザが Studio にサインインするためのものです。ほかの人に見られた可能性がある場合は、次の手順で作り直します。

1. 同じ設定フォルダを使う Studio をすべて終了します。デスクトップ版は **Studio を終了** を選び、CLI 版は起動したターミナルで止めます。
2. 設定フォルダにある `token` ファイルだけを削除します。設定フォルダは、macOS では `~/Library/Application Support/shellboy-studio`、Windows では `%APPDATA%\shellboy-studio`、Linux では `${XDG_CONFIG_HOME:-$HOME/.config}/shellboy-studio` です。CLI 版を `--config-dir DIR` を付けて起動している場合は `DIR` です。
3. Studio を起動し直すと、新しいトークンが作られます。サインイン済みのブラウザは、スマホも含めて再度サインインが必要です。

### 別の Studio のスレッドを読む

スマホとのペアリングとは別に、別のスタンドアロン Studio 一台を登録できます。Console のサイドバーでは、この Studio と登録先のスレッドが別々のセクションに表示されます。一覧は統合されません。

1. 接続先の Studio は `--enrolled-read-issuer`、ノート PC 側は `--enrolled-read-upstream https://REMOTE-HOST` を指定して起動します。接続先にはパスを含まない非公開 HTTPS オリジンを指定し、両方で認証を有効にします。
2. 接続先にサインインし、同じオリジンの認証済みセッションから `POST /enrolled-read/issue` で一回限りの `code` を発行します。有効時間は 120 秒です。コードを公開しないでください。
3. ノート PC 側にサインインし、そのセッションから `POST /enrolled-read/connect` に JSON `{ "code": "<発行したコード>" }` を送ります。許可のトークンはブリッジのメモリ内に保持され、ページには渡りません。
4. Console のスレッド一覧で登録先のセクションを開き、スレッドを選ぶと読み取り専用の会話履歴が表示されます。入力欄には接続先が表示され、登録先への送信や実行はできません。**更新** はその接続先の一覧と、その接続先の会話が選択されている場合は会話履歴も更新します。

一覧だけを直接取得するには、ノート PC 側の同じセッションから `POST /enrolled-read/thread-list` に初回は `{}` を送ります。応答には接続先のオリジンと、最大 50 件のスレッド概要を含む `page` が返ります。`page.next_cursor` があり、`null` でない場合だけ、その値を次のリクエストの `cursor` に指定します。このエンドポイントが返すのはスレッドの概要だけです。会話履歴の取得や書き込みは行いません。

取り消すには、発行側の Studio の認証済みセッションから `POST /enrolled-read/revoke` を送ります。ノート PC 側の次の一覧取得は `sign_in_needed` を返します。ノート PC 自身の Core とローカル一覧には影響しません。再接続には新しいコードが必要です。

### 開発時の認証なしモード

通常は既定の認証を使います。`--no-auth` はループバック、または正確な許可ホストと HTTPS を設定した、信頼できる非公開の開発環境向けです。到達できる tailnet 上の端末やローカルプロセスは、ログインなしで会話の閲覧、メッセージの送信、Run の開始・停止、スレッドの削除ができます。ローカル参照が使える場合は、Core のマシン上のファイルやフォルダーも参照できます。Host と Origin の検査は認証ではありません。インターネットや Funnel には絶対に公開しないでください。Studio はプロキシや VPN の設定を検証しません。**認証なし** が表示されます。トークンとセッションの確認だけが省略され、Core インスタンスの指定やローカル専用の操作など、各機能の利用条件は変わりません。スマホのペアリングは不要です。`/debug` を有効にすると、その画面もトークン・セッションなしで接続できます。このフラグはデスクトップ版ではなく CLI 版で使います。

### アプリ、ガイド、トラブル対応

**アプリ** は `shellboy-app:` 成果物の一覧です。**すべてのアプリ** には、アーカイブ済みのスレッドも含め、現在の Core全体のアプリが表示されます。スレッドを選ぶと、そのスレッドのアプリだけを確認できます。全体の一覧では取得できる場合に所有スレッド名も表示します。スレッド名がなくても、アプリを開いたり一覧の続きを表示したりできます。**さらにアプリを表示** で Core が作成日時の新しい順で返すページを続けて読み込めます。アプリの登録では、フォルダーをコピーせず参照を記録します。自分で登録する場合は [agent ガイドのコマンド（英語）](agent-guide.md#register-an-app)を参照してください。同じアプリは**成果 > 成果物** からも開けます。HTML ファイルを成果物として登録した場合は、アプリ API なしの単一ページとして開きます。スレッドがアプリ用のバックグラウンドサービスを起動している場合があり、それはCore の端末上のプログラムとして動くので、使う前にアプリを確認してください。**設定 > Studio > ユーザーガイド** を選ぶと、使用中のバージョンのガイドが GitHub で開きます。CLI 版では、`shellboy-studio guide user` と `shellboy-studio guide agent` で Studio を起動せずに同梱ガイドを読めます。選択中の Core で `studio-guide` が利用できる場合は、agent ガイドとアプリ API のガイドをその Docs ソースから読めます。アプリ API のガイドは `/_shellboy/guide.md` でも読めます。更新後に値が表示されないときは、以前の配置を使っている可能性があります。作成したスレッドに「Moving an app made for an earlier layout」に沿った移行を依頼してください。

**新しいアプリ** またはテンプレートから作成を依頼できます。送信前に依頼文と作業フォルダを確認してください。スレッドが作成して登録すると一覧に表示されます。

**アプリの仕組み。** アプリは次の1枚の図で表せます。全体はスレッドが所有します。

```text
 スレッド（アプリ全体の所有者。両方の半分を作り、変更する）
   |
   +-- 成果物   = フロントエンド: フォルダ（shellboy-app:）。版管理され、アプリ画面で開く
   |                 |  shellboy.call(name, path, body) shellboy.data.*
   |                 v                                   |
   +-- サービス = 同じスレッドが所有する名前付き Core サービス |
   |                 Core が非公開の接続先を解決する       |
   |                 出力はスレッドのシェル一覧から読める    |
   |                                                     |
   +-- data/    = アプリフォルダ内の共有状態 <-------------+（ページ・サービス・スレッドが読む）
```

ページはサービスを起動しません。成果物を所有するスレッドの名前付きサービスを `shellboy.call("tracker", "/issues")` のように呼びます。Studio は Core に同じスレッド内で名前を解決させ、サービスのトークンを使って転送します。1つのサービスを複数のページで共有できます。たとえば `board.html` と `report.html` がどちらも `tracker` を呼びます。1つのダッシュボードから複数の独立したサービス（例: `tracker` と `calendar`）を呼び出して組み合わせることもできます。サービス同士は呼び合わず、互いを知りません。スレッドに「課題トラッカーを監視してボードで見せて」と頼むと、ページと `shellboy service add --name tracker ...` で追加するサービスを作り、`data/` を更新できます。ファイルが変わるとページが再描画します。ログイン情報は成果物フォルダの外に置きます。サービスが止まってもページは開けますが、呼び出しはバックエンド停止を返します。

アプリを共有するときは、確認したフォルダーのコピーを渡します。運用中の `data/`、認証情報、非公開ファイルはコピーや ZIP に入れません。サンプルデータと設定手順を添えます。受け取った人は、自分のコピーを登録し、必要なサービスを設定します。


Core に接続できない場合は、同じ OS アカウントで起動したか、データディレクトリが一致するか、リリースノートどおりの組み合わせかを確認します。古いプロトコルへの切り替えはありません。不一致を解消するためにデータを初期化したり、作業中の Core を無断で再起動したりしないでください。配布物があるだけでは実機検証済みとはいえません。検証範囲はリリースノートを参照してください。
