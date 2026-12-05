# Studio v0.10.0 release readiness

The version and release-note preparation is on official Studio main at `7bdc18dd`. The repin builds on that source. It does not authorize a tag, publication, installation, or migration.

| Gate | Status at preparation |
| --- | --- |
| Phone Conversation (#354, #193 C7) | Landed on Studio main at `bac9a6ee82fd8116c970147f969e9eb425b1c201`; included in the English and Japanese notes. |
| Stable Core/Services pair | Studio requires native Core IPC protocol 95 and pairs with Core v0.24.0. A newer Core using a different IPC protocol will not connect. Core v0.24.0 resolves to `c8d015c87c386e3cf4df1dc77e91a198d7dd0c63`; the Cargo revision and lock use that exact published tag commit. Services v0.6.0 resolves to `4116b1e5c905c69e14bb1d98bc7d5c17945c713d`; its source names Core v0.24.0 and CLI contract 1. The four stable Services v0.6.0 archives were checksum-verified against the published `SHA256SUMS`, now pinned in Studio. |
| Independent review and hosted checks | Pending on the final release source with the stable pins: exact-pair owner acceptance on Linux, macOS and Windows, including Linux AppImage smoke. The baseline run `47519674795` skipped platform and exact-owner jobs; it is not qualification. |
| Release license notices | Pending final release inputs and package verification. Generate Studio's Rust/npm notice from the final locked checkout. The published Core and Services notice inputs were extracted unchanged from checksum-verified assets, with byte equality across each producer's target archives. Verify all three notices in every packaged target before publication. No synthetic notice or revision staging is release evidence. See [notice requirements](third-party-notices.md). |
| Tagged package verification and publication | Pending; owned by the release lead. Local source checks are not tagged package, native-device, or publication evidence. |
