# Third-party release notices

Studio release CI generates `THIRD-PARTY-NOTICES.html` once from the exact
release checkout. The Rust scanner reuses Core #557's cargo-about 0.9.3 pin,
source checksum, and per-package provenance patch. Release recipes in
`.github/studio-release-targets.json` supply the target and feature union;
`about.toml` selects admissible SPDX requirements from the locked graph,
including build and transitive dependencies but excluding dev-only crates.
Independently, locked Cargo tree resolution for each release recipe must be
covered by the scan, and every selected full SPDX requirement must have a
corresponding text association before the notice can be written.
CC0 approval is scoped to `dunce 1.0.5` and `notify 8.2.0` and their
checksum-verified shipped texts. For a missing scanner source, reviewed
package/version and source evidence with pinned digests is required. The
reviewed Core entries move with the Core pin through `tools/pin-core.sh`. Only
explicitly approved crates that declare MIT and ship no license text can
use the standard MIT template with a missing-copyright disclosure; the
template supplies no holder.

The web notice covers the npm packages the shipped bundle contains, not the
build and test tools (Studio #622). `vite build` writes the bundler's own list,
`web/shipped-modules.json` (beside `dist`, not embedded): every module of every
chunk and the source files of every asset. The release `notices` job builds `dist`
once and uploads that exact `dist` to every build and desktop job, so the list
describes the shipped bytes. A path under `node_modules/` belongs to its innermost
lock entry; a tool's injected helper (`\0vite/preload-helper.js`,
`\0rolldown/runtime.js`) belongs to that tool's package and counts as shipped; any
other path must be a file of Studio's own web source. Anything else fails, and so
does a reviewed entry in `tools/notice-sources/web.json` for a package the bundle
does not ship. Each listed package's published tarball is verified against locked
integrity, its package identity, and the digest of each reviewed notice source.
License exceptions are exact-version approvals, not additions to the allow-list.
Normal Linux Checks run the same generator after `npm run build`.

Material copied into Studio's own source is no package, so no scanner sees it.
Each copy carries a marker line beside the copied code, `Third-party material:
NAME VERSION (tools/notice-sources/copied.json)`, and `copied.json` holds its
reviewed notice text (digest-pinned) and licenses. The generator reads the
markers in the bundled Studio files and in `src/**/*.rs`; a marker without a
reviewed entry, or an entry no shipped file names, fails. Today this is Lucide
1.84.0, whose icons are in `Icon/index.tsx` (ISC; the Feather-derived ones MIT).

The Rust selection is unchanged: cargo-about lists build-only and proc-macro
crates, and they stay. A proc-macro's expansion is code in the binary, and some
host-only crates write code or resources that are linked (`pest_generator`,
`phf_codegen`, `winresource`). Proving the rest absent would need a hand-kept
review list or each target's build-script output, neither of which exists.

The notice opens with a table of license kind and package count. Below it, one
section per license kind holds each distinct license text, unchanged, under the
packages that use it.

## Package list for registration

The generator also writes `THIRD-PARTY-PACKAGES.csv` beside the notice, from the
same sections: one row per package, `package,version,license,copyright,parts`,
UTF-8, RFC 4180 with CRLF, sorted by package then version. `license` is the SPDX
requirements the notice carries a text for, sorted and joined with ` AND `.
`copyright` is the lines of those texts that start with `Copyright`, `©`, or
`(c)`/`(C)` followed by a year (case-sensitive) and hold no year placeholder such
as `[yyyy]`, trimmed, unique and sorted, joined with a newline. The Apache-2.0
clause "(c) You must retain ..." is no holder. `parts` is `Studio`, `Core` and
`Services`, in that order, joined with `; `. Core and Services write the same
columns (Core #751). In a release, `tools/published-notices.py` takes their lists
from beside their notices in the same checksum-verified archives, requires byte
equality across those archives, and merges the three into one row per package and
version; a package whose license or copyright differs between parts fails the
release, and so does a pin without a list. The merged list ships beside the
notices in every archive and bundle and is a release asset.

The release workflow also obtains the original, unmodified Core and Services
notice bytes from checksum-verified assets of their exact published pins. It checks each target archive matching
a desktop recipe and requires byte equality across all of each producer's
notices before using them as a shared release-wide input.
The Studio notice links to these files. All CLI archives and desktop bundles
carry the same three notices and the package list. The macOS bundle places them in `Contents/Resources`;
Windows and Linux place them at the extracted package root. Each package job
verifies the extracted bytes before artifact upload. If either upstream pin
lacks a published notice, release assembly fails; there is no fallback. The
current pins are intentionally not changed by #285. Candidate and ordinary
package tests use explicitly labelled synthetic files, not release evidence.

## Services pins on main and in releases

Development may select `revision = "<full Services main commit SHA>"` in
`tools/services-pin.toml`. Staging verifies ancestry on official Services main,
builds all tools from that detached revision with Cargo `--locked`, and packages
the same producer HTML generated from its locked source. Candidate notice generation
runs on Ubuntu, as in the Services release workflow. The desktop target jobs consume
the HTML for their exact revision without rerunning the generator. A Core/Services
protocol update changes both pins together. Source staging is not release proof.

Releases must select `version = "vMAJOR.MINOR.PATCH"` for a published stable
Services tag and update `tools/services-SHA256SUMS` to match its assets. The
release guard rejects revision pins before packaging. Both paths use the same
Services notice filename; there is no alternate notice format.
