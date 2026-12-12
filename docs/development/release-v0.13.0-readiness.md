# Studio v0.13.0 release readiness

Held: wait for the approved Core v0.27.0 and Services v0.9.0 tags. This is a preparation cut from Studio main `4d14113097f9f702310aa381190d14b12a974c6c`, compared with v0.12.0 (`1c4469c8dde9e1d0a65fc116f15d7c87e19ca191`). See the [English and Japanese notes](../release-v0.13.0.md).

| Gate | Status |
| --- | --- |
| Exact pairing | Studio manifests and locks use v0.13.0. The inherited Core revision `e49032d5de6ada9c2178384eaeb94537963ce997` (IPC 111) and Services v0.8.0 are preparation inputs, not the release pair. Verify both authorized stable tags, their revisions and IPC pairing, and the published binary checksums before changing pins. |
| Notices | Keep current provenance inputs while held. Regenerate the locked Studio notice and verify Core and Services notices from producer-checksummed archives for the approved pair. Require all three notices in every final CLI archive and desktop bundle; see the [notice requirements](third-party-notices.md). |
| Release qualification | Pending on the final pin cut: exact-owner acceptance, independent review, macOS/Windows/Linux Checks including Linux AppImage smoke, and separately recorded installed acceptance. No tagging or publication during preparation. |
