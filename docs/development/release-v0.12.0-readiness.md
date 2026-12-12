# Studio v0.12.0 release readiness

Release preparation from Studio main `bec6f5274ea8ac65c0dc4ab080a0d9535dde16db`, compared with v0.11.0 at `0cc3eb7919ef400d2e4429260ad3e0b204fedd5e`. See the [English and Japanese release notes](../release-v0.12.0.md).

| Gate | Evidence |
| --- | --- |
| Stable pairing | Core v0.26.0 resolves to `69268576064aa9c2630c3e673395a0e26496b9c9` (native IPC 110). Services v0.8.0 resolves to `8f2aedb19d78d405099a58e416102bd7df62e6c2`; its tagged Core pairing record selects v0.26.0. Studio's Cargo manifest/lock and web package/lock use v0.12.0; the Services bundle selects the stable tag and its published checksums. |
| Local exact-pair owner | On macOS arm64, `tools/exact-owner.py` verified the official tag checkout, locked revision, and published binary (`shellboy 0.26.0`, IPC 110). After checking the archive against the producer SHA256SUMS, `cargo +1.99.1 test --locked --features real-owner-tests --test real_owner -- --nocapture` with that binary as `SHELLBOY_BIN` passed all 24 tests using disposable data and local mocks. |
| Local web and release tools | `npm ci`, `npm run check` (2,443 passed, one skipped, one todo), and `npm run build` passed. `python3 -B tools/check-release.py` passed source and synthetic archive checks; these do not qualify release packages. |
| Notice provenance | `tools/published-notices.py` verified archive SHA-256 values and byte equality across Linux, macOS, and Windows archives for each producer. Core notice SHA-256: `fd1840180d61365c81181f2ba8d4c88a8913e1d871cae10de5a9363c029fbfa0`; Services notice SHA-256: `ff2f671ec896231958aa3ecda6caed019f13d6d874db92dd965f3dd44467fab5`. The locked Studio notice was generated with the pinned cargo-about 0.9.3 provenance scanner (local HTML SHA-256: `5aae2f202a5e0cd5bab8f145139c149ffbc0a5e3d10487284ac5188ea5635365`); both the AWS-LC crate and its shipped LICENSE matched their existing checksums. |
| Hosted review and release qualification | Pending on the final release SHA: independent review, native Checks and exact-owner matrix, Linux AppImage smoke, and three-notice verification in every final CLI archive and desktop bundle. See the [notice requirements](third-party-notices.md). |
| Installed acceptance and release | Not run. Local synthetic owner acceptance is not a device or package check. Landing, tagging, and publication are separate release-lead steps. |
