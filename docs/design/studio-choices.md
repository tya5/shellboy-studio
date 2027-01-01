# Studio's own choices in a data directory

Studio keeps two choices of the person per data directory, each one file with one
revision: the App that opens at startup (`studio/start.json`, #764) and the shortcut set
(`studio/keys.json`). Both go through `src/studio_choice.rs` and
`web/app/choice-http.ts`. Neither exists with Team sign-in, on a standalone page or for
another Studio's conversations.

- Every request carries `?directory=…` (percent-encoded): the data directory the page was
  admitted to, exactly as the bridge's hello named it. The bridge compares it before any
  Core or file work. A bridge serving another directory, and a request without one, gets
  `other_directory`: no choice, nothing created or written.
- `GET /start-selection` and `GET /keys-selection` return `{ "kind": "standard" | "kept" |
  "broken", "revision": "…" }`; `kept` includes `record`, `broken` a `reason`. `standard`
  uses revision `standard` (no file). Bounded regular files use the lowercase hex SHA-256 of
  their exact bytes, even if broken. Oversized and nonregular entries use `unreadable` and
  are not hashed or parsed.
- `POST` to the same path takes `{ "kind": "keep", "revision": "…", "record": … }` or
  `{ "kind": "reset", "revision": "…" }` and returns the new selection in the GET shape. A
  stale refusal includes `current` in that shape. All answers use `Cache-Control: no-store`.
- The start record is `{ "version": 1, "artifact_id": "…", "title": "…" }`, at most 4096
  bytes. `title` is the App's title when it was chosen; it names the App where the App itself
  cannot be read. No Core call checks the ID: an App that is gone stays chosen until the
  person changes it.
- The shortcut record holds the exact source of a proposal (`GET /keys-files/{slug}`, with a
  quoted SHA-256 `ETag`) and its digest; keeping it compares both with the proposal's file.

Refusals are JSON `{ "kind": "refused", "reason": "…" }`: `unauthorized` (401), `forbidden`
(403, including Team writes), `invalid_slug` (400), `missing` (404), `too_large` (413),
`invalid_format` and `invalid_digest` (422), `stale` and `other_directory` (409),
`unavailable` and `busy` (503), `timed_out` (504). A read is a page's own load: it waits for
a shared permit like a layout file and answers `timed_out` after that wait.

Keep and Reset compare and commit under one lock shared by bridge processes using this data
directory. A contended lock returns `busy`. Keep writes a temporary file and renames it over
the selection; a failure before the rename leaves the prior choice. Reset never parses the
file, never follows a link and never removes a directory. Replacing the `studio` directory
from outside Studio during a write is not supported.

A page writes once. After a lost answer it reads the choice once and shows what it found;
without that read the last confirmed choice stays and the page says the change is not
confirmed. An answer or a read that finds what was asked has reached its aim.

## Opening the App at startup

`StartSelection.starting` is the one owner of the intent. The page entry sets it once per
load, when the page has no address and the browser did not come back to it. It waits for the
newest read of the choice over the present connection, the connected Core, and that owner's conversation arrangement with its first Thread.
Then the conversation becomes the page's history entry and the App opens at its address
without launch values, so its launch owns the parameter form, the failure and Retry. Any
navigation, another data directory, no choice or an unreadable one ends the intent; a loss of
Core does not. After a lost bridge the choice is read again first: one kept from before is
shown in Settings, but opens nothing while that read runs or when it fails. Nothing starts the App again after that.
