# Studio #298: owner path picker (Step 1 mock)

The before captures mount the current Console with synthetic owner facts: Guide
registration and its existing guide pointer, Thread Settings and its existing
AGENTS.md location, and the New button in the Thread list. Main does not have the
three proposed path entry fields or a New Thread form. After captures mark each
placement **Proposed**; evaluate the placements separately from the picker itself.

- Guide registration: proposed **Add guide folder** opens a folder picker. The
  Markdown pointer in the existing copy guidance links to the read-only preview.
- Thread Settings: the displayed AGENTS.md location opens the same read-only
  preview. The proposed **Add instruction file** entry uses file mode.
- New Thread: the existing New action opens a proposed working-folder choice.
  Before, it creates directly using the inherited working folder. The mock does
  not submit or create a Thread.
- The composer image-attach button opens the shared `Menu` with **From this device**
  (the existing browser input, unchanged) and **From the Core machine** (the same
  `PathPicker`). A chosen path appears as a removable draft tile in the existing
  composer strip, with the exact path as its accessible name and tooltip. For a
  remote owner the source choice itself gives the reason and cannot activate; the
  device choice still opens the browser input. The draft path cannot be sent in
  the mock: no files are read, copied, or attached.
- One mock `PathPicker` uses shared Console Button, KeyValue, ListRow and WorkSheet.
  The settings and New Thread placements reuse it through `PathField`. It starts at the current folder (or the current file's parent)
  when known, otherwise the fixture home. Navigate down with a folder row and up through the clickable path breadcrumbs.
  The footer shows the chosen absolute path beside the confirmation controls. Folder mode omits files; file mode selects a file then
  confirms explicitly. The chosen absolute path fills the original editable
  field; cancelling leaves it alone. Tab reaches controls, arrows move among
  entries, Enter activates an entry, and closing returns focus to Browse.
- If the owner is on another machine, the field remains editable with the reason
  and no Browse action. Both Markdown links reuse the existing artifact preview
  and renderer in a shared sheet. Preview IDs and content are synthetic; this
  does not imply that production Settings paths are registered artifacts.

## References

- [Apple NSOpenPanel](https://developer.apple.com/documentation/appkit/nsopenpanel) and [NSPathControl](https://developer.apple.com/documentation/appkit/nspathcontrol): show the location as a navigable path above the listing.

- [VS Code simple file dialog](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/dialogs/browser/simpleFileDialog.ts): use an editor-controlled path chooser rather than the browser file input; support file/folder modes and keyboard navigation in a remote context.
- [Jellyfin server folder browser](https://github.com/jellyfin/jellyfin-web/blob/master/src/components/directorybrowser/directorybrowser.js): browse a server-side directory, navigate to the parent, and return the chosen path to the setting.

Use the picker only for paths on the owner machine when the Studio bridge is
on that same machine. Do not use it as an upload, file manager, content browser,
or editor. Do not add a second picker, recents, or native browser file access.
No production source, save semantics, Core contract, or viewer changes. The
mock-only Vite transforms mount the proposals on the real screens, and the
read-only Markdown viewer receives only fixture bytes. No filesystem is read.

## Reproduce

From `web/`, `npm ci`, then:

```sh
npm exec -- vite --config mocks/studio-298/vite.config.mjs --host 127.0.0.1 --port 4398 --strictPort
```

Open `http://127.0.0.1:4398/?screen=guide&lang=en`; use `screen=instruction` or
`screen=thread`, or `screen=composer` for the other surfaces. Append `&after` to see the mock,
`&remote` for browsing unavailable, or use `lang=ja`.

```sh
'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  --headless=new --use-mock-keychain --password-store=basic \
  --user-data-dir="$(mktemp -d)" --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9397 --no-first-run --disable-background-networking about:blank
node mocks/studio-298/capture.mjs /tmp/studio298-evidence
```

Captures cover EN/JA at 1440 and 390, with keyboard down/up/selection, absolute
editable values, remote fallback, and read-only rendered Markdown. This is
synthetic browser evidence, not an installed or physical-device witness.

### Picker comparison

| Reference | What it does | What Studio borrows |
| --- | --- | --- |
| [Apple HIG: File management](https://developer.apple.com/design/human-interface-guidelines/file-management), [NSOpenPanel](https://developer.apple.com/documentation/appkit/nsopenpanel), [NSPathControl](https://developer.apple.com/documentation/appkit/nspathcontrol) | System Open/Save panels use places, a path control, and list/column browsing. | Places and a navigable location above one details list. |
| [Windows Common Item Dialog](https://learn.microsoft.com/en-us/windows/win32/shell/common-file-dialog) | Explorer-style navigation pane, address bar and details listing; the dialog can filter files. | Sortable details and file type restricted to file mode. |
| [GNOME GtkFileChooser](https://docs.gtk.org/gtk3/class.FileChooserDialog.html) | Places, a path bar, and a location entry with completion; includes hidden-file and quick-navigation controls. | Collapsible Places, address completion, hidden-file toggle and quick keyboard navigation. |
| [VS Code simple file dialog](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/dialogs/browser/simpleFileDialog.ts) | Quick Pick browses remote paths with a typed location, suggestions and file/folder modes. | Keyboard access and completing paths on the Core computer, not the browser device. |
| [JupyterLab file browser](https://jupyterlab.readthedocs.io/en/stable/user/files.html) | Server-side file navigation, breadcrumbs, sortable metadata, and double-click to open. | Breadcrumbs and double-click activation in a web UI. Not file editing or management. |

The prototype uses a full-screen sheet on phones; Places starts collapsed there.
The desktop lists Places beside the same sorting/filtering and details controls.
All paths, metadata, suggestions and hidden entries are synthetic. Only the
chosen path leaves the picker; no bytes are opened, transferred or changed.

### Shared Picker prototype

`Picker.tsx` is the single layout fixture for file/folder selection, Set parent,
and model selection. Use it for choosing one result from a browsable/searchable
set; do not use it to edit a name or tags, or for a simple select with a few
options. The adapter owns scope, input, results, tentative choice and commit.
The fixture uses the existing native WorkSheet top layer; production mounting,
Escape ownership and focus return across overlays belong to #299. Set parent
still enters the existing preview; model selection demonstrates layout only.

## Token redline

The [proposed Picker contract](../../designs/console/system/README.md#picker-proposed-studio-298) defines the geometry.

![Annotated desktop Picker](https://raw.githubusercontent.com/tya5/shellboy-studio/3a5fe5f90271651d9f35ac844a74bd89236cfadc/en-1440-picker-redline.png)
