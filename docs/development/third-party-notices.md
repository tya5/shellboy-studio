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
package/version and source evidence with pinned digests is required. Only
explicitly approved crates that declare MIT and ship no license text can
use the standard MIT template with a missing-copyright disclosure; the
template supplies no holder.

The web notice covers the production dependency tree in `web/package-lock.json`.
It omits only entries marked `dev: true` by npm: those dependencies are solely
for development and are not part of the shipped web bundle. Shared and optional
production dependencies remain covered, including packages for other platforms
and entries marked `devOptional` without `dev: true`.
It verifies each published tarball against locked integrity, its package
identity, and the digest of each reviewed notice source. License exceptions
are exact-version approvals, not additions to the allow-list. The approved
Rolldown binding versions lacking shipped MIT text use the reviewed standard
MIT grant and disclose that the package did not provide a copyright notice.
Normal Linux Checks run the same generator.

The release workflow also obtains the original, unmodified Core and Services
notice bytes from checksum-verified assets of their exact published pins. It checks each target archive matching
a desktop recipe and requires byte equality across all of each producer's
notices before using them as a shared release-wide input.
The Studio notice links to these files. All CLI archives and desktop bundles
carry the same three files. The macOS bundle places them in `Contents/Resources`;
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
