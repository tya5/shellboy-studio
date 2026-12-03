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

The production web build records npm sources contributing rendered code, CSS, fonts, and other assets.
Vite's resolved-asset hook records sources before size-based inlining or emission,
without changing the default threshold. Explicit CSS `?inline` requests are rejected
because they bypass that hook.
The notice generator resolves each root against `web/package-lock.json`,
checks the installed identity and license, and verifies the package or pinned
upstream license text against the reviewed digest. The same built web assets
are embedded in all release variants. A dependency used only to perform the
build is not treated as a shipped web package. Normal Linux Checks run the
same strict Studio generator.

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
