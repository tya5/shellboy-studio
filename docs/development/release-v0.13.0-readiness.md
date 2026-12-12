# Studio v0.13.0 release readiness

Final pin cut on Studio main `cc8f5a5638f1765cb56a51b0afe131208c0a950d`, following preparation from `4d14113097f9f702310aa381190d14b12a974c6c`. See the [English and Japanese notes](../release-v0.13.0.md).

| Gate | Status |
| --- | --- |
| Exact pairing | Core v0.27.0 resolves to `c109aba0f3f29c0955b5873ee21f0b65ae7e672f` (IPC 111). Services v0.9.0 resolves to `34c9c90f74f0674e4667170d9a9ec3b593644ace`; its tagged Core pairing record selects v0.27.0. Studio pins the published Services asset checksums. |
| Notices | Validate producer checksums and notice bytes across the published archives and regenerate the locked Studio notice. Require all three notices in every final CLI archive and desktop bundle; see the [notice requirements](third-party-notices.md). |
| Release qualification | Local exact-pair evidence is recorded on #446. Independent review, macOS/Windows/Linux Checks including Linux AppImage smoke, final package verification, and installed acceptance are separate. Landing, tagging, and publication belong to the release owner. |
