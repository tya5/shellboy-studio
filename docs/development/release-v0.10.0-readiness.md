# Studio v0.10.0 release readiness

Preparation starts from official Studio main `3f352b99`. It changes the Studio version fields in the four manifests and lockfiles used by the v0.9.1 preparation, plus the release notes and this record. It does not authorize a tag, publication, installation, or migration.

| Gate | Status at preparation |
| --- | --- |
| Phone Conversation (#354, #193 C7) | Pending official landing. Replay the release branch after it lands and add the verified change to both languages in the notes: panel toggle in the phone header; branch/rewind in the existing message menu; desktop unchanged. |
| Stable Core/Services pair | Pending release lead confirmation. Inherit Core `7594b5b235b9b90c0f3950142c55bb55cd7ef8fa` and Services `ff932ba5d9b5dbd6f67610d58ccb13b37f7a7ed7` (IPC 94) until then. Verify the actual tag sources and matching protocol and move the pair together to Core v0.24.0 and Services v0.6.0 with the resolved Cargo lock and verified Services asset checksums. |
| Independent review and hosted checks | Pending on the final release source with the stable pins: exact-pair owner acceptance on Linux, macOS and Windows, including Linux AppImage smoke. The baseline run `47519674795` skipped platform and exact-owner jobs; it is not qualification. |
| Release license notices | Pending final release inputs and package verification. Generate Studio's Rust/npm notice from the final locked checkout. Obtain Core and Services notices unchanged from checksum-verified published assets; require matching bytes across each producer's target archives. Verify all three notices in every packaged target before publication. No synthetic notice or revision staging is release evidence. See [notice requirements](third-party-notices.md). |
| Tagged package verification and publication | Pending; owned by the release lead. Local source checks are not tagged package, native-device, or publication evidence. |
