# Home bridge contract (#720)

Home proposals are inert UTF-8 JSON (without a BOM) in `studio/homes/<slug>.json`. A slug
matches `[a-z0-9][a-z0-9-]{0,31}`. A profile is at most 4096 bytes and has
exactly `version` (integer `1`), `title` (one nonempty, trimmed line of up to
64 Unicode scalars, without controls or bidi formatting) and `sources` (one to
three distinct entries from `questions`, `schedule`, `usage`, in that order
of preference as supplied by the author). Duplicate keys are invalid. The
bridge does not serve a catalogue and never reads a proposal at startup.

- `GET /home-files/{slug}` returns the exact bytes as `application/octet-stream`,
  with `nosniff`, `Cache-Control: no-store` and a quoted lowercase hex SHA-256
  `ETag` computed by the bridge from the bytes in that response. The client
  compares the quoted ETag with the digest in the saved offer (no browser
  hashing), then admits the profile before presenting it.
- Every `/home-selection` request carries `?directory=…` (percent-encoded): the data
  directory the page was admitted to, exactly as the bridge's hello named it. The bridge
  compares it before any Core or file work. A bridge serving another directory, and a
  request without one, gets `other_directory`: no choice, nothing created or written.
- `GET /home-selection` returns `{ "kind": "standard" | "kept" | "broken",
  "revision": "…" }`; `kept` includes `record`. `standard` uses revision
  `standard` (no file). Existing bounded regular files use the lowercase hex
  SHA-256 of their exact bytes, even if broken. Oversized and nonregular entries
  use `unreadable` and are not hashed or parsed.
- `POST /home-selection` takes
  `{ "kind": "keep", "revision": "…", "record": … }` or
  `{ "kind": "reset", "revision": "…" }`. On success it returns the new
  selection in the GET shape. A stale refusal includes `current` in that shape.
  GET and POST selection responses use `Cache-Control: no-store`. The bridge
  limits the POST body to the stored-record budget plus a 64-byte revision
  and the compact Keep envelope.
- `record` is the entire serialized `studio/home.json` (at most 16 KiB):
  `{ "version": 1, "slug": "…", "digest": "…", "source": "…" }` with
  a nonempty `schedule_thread_id` present only for a schedule source. A file with an
  empty one is broken. `source` is the exact
  UTF-8 file represented as a JSON string; `digest` is lowercase hex SHA-256 of
  those bytes, not of the JSON string representation. Keep validates the exact
  record sent; it does not reread the proposal. It verifies the schedule Thread
  through the local owner's public RPC before writing. A source later becoming
  unavailable does not invalidate the stored record. Reset never parses the file
  to delete it, never follows a link, and never removes a directory.

Refusals are JSON `{ "kind": "refused", "reason": "…" }`: `unauthorized`
(401), `forbidden` (403, including Team writes), `invalid_slug` (400),
`missing` (404), `too_large` (413), `invalid_format`, `invalid_digest`, and
`invalid_thread` (422), `stale` (409, includes `current`), `other_directory` (409), `unavailable` and
`busy` (503), `timed_out` (504). A read of the choice or of an offer is a page's own load: it waits
for a shared permit like a layout file (`studio_files::authorized_permit`, `page_reads`) and answers
`timed_out` after that wait. Write admission uses existing Studio authorization/origin checks;
paired phones use ordinary authentication. No page-context or Referer check.

Keep/Reset compare and commit under one lock shared by bridge processes using
this data directory. Replacing the `studio` directory from outside Studio during
a Keep or Reset is not supported. A contended lock returns `busy`; no wait queue or
automatic write retry is added. Keep writes a temporary file and renames it over the
selection; a pre-rename failure leaves the prior choice. A late write affects
only the next read, not a page's route. After a lost reply, read the current
choice; never repeat the mutation automatically.
`other_directory` is an answer, not a lost reply. A Reset that finds `standard`, in
the stale refusal or in that read, has reached its aim.

The page holds the choice for the directory the hello names, before its Core
connects. Another directory ends the held choice, its read, its running action and
any late answer, and an `other_directory` answer before that hello changes nothing
in the page; a restart on the same directory keeps the choice. A failed read
keeps a known choice, and leaves Home only when none is known.
