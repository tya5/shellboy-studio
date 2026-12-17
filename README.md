# Shellboy Studio: See what needs your reply

Studio is the browser and desktop interface for [Shellboy](https://github.com/tya5/shellboy)'s long-lived Threads. See what needs your reply and what you're waiting for, then pick up the conversation without losing track of the work. Shellboy Core runs the agent and owns its data; Studio connects you to it.

[Start](#start) · [User guide](docs/guides/user-guide.md) · [日本語](docs/guides/user-guide.md#日本語)

## What you can do

- **Find your Threads.** Pin, search, and archive Threads in the [sidebar](docs/guides/user-guide.md#find-threads-and-read-a-conversation).
- **Follow the work.** Read the [conversation](docs/guides/user-guide.md#find-threads-and-read-a-conversation), expand tool rows, and inspect shell output without leaving the Thread.
- **Keep track of replies.** The [Conversation side panel](docs/guides/user-guide.md#conversation-side-panel) separates **Received** (受けた依頼), **Sent** (出した依頼), and **Activity** (動作).
- **See how your Threads use tokens.** In [Analytics](docs/guides/user-guide.md#inspect-usage-and-cost), explore hourly requests and compare recorded usage by Thread.
- **Continue from your phone.** [Pair over private HTTPS](docs/guides/user-guide.md#open-on-another-device) on a trusted network.
- **Launch from your desktop.** The [macOS, Windows, and Linux desktop app](docs/guides/user-guide.md#install-and-open-studio) includes Core and opens Studio in your browser.

![Light-theme Studio with the Threads sidebar, conversation, and the Received request panel](docs/assets/studio-reply-duties.png)

*Development build with synthetic Threads and messages. Received (受けた依頼) is selected; its badge and the neighboring Sent (出した依頼) badge each show one. [Regenerate the screenshot](docs/assets/README.md).*

## Start

**Studio v0.9.1 pairing:** [Core v0.23.0](https://github.com/tya5/shellboy/releases/tag/v0.23.0) (IPC 85) and, in desktop packages, [Shellboy Services v0.5.1](https://github.com/tya5/shellboy-services/releases/tag/v0.5.1). See the [v0.9.1 release notes](docs/release-v0.9.1.md). The screenshot and feature list describe current source, which may be ahead of the download.

Download the matching archive from [Releases](https://github.com/tya5/shellboy-studio/releases) and verify it against `SHA256SUMS`. If upgrading, [back up before starting the new Core](#upgrading-and-connecting).

### Terminal (macOS arm64, Windows x64, Linux x64)

1. Install the Studio CLI and the matching Core separately.
2. Run `shellboy serve`, or use a running Shellboy TUI that already owns the same data directory.
3. Run `shellboy-studio` in another terminal and open the printed URL. Keep its token private.

### macOS desktop ZIP

1. On Apple silicon with macOS 14 or later, download and extract the `aarch64-apple-darwin` desktop ZIP. It includes Core.
2. Open **Shellboy Studio.app**. The app is unsigned and not notarized; use **Open Anyway** in **System Settings > Privacy & Security** only if you trust the verified download.
3. Continue in the browser that opens. The launcher attaches to Core or starts the bundled copy.

### Linux desktop AppImage

1. On x86_64 Linux, download `shellboy-studio-desktop-vX.Y.Z-x86_64.AppImage` and verify it against `SHA256SUMS`.
2. Make it executable (`chmod +x shellboy-studio-desktop-vX.Y.Z-x86_64.AppImage`) and run it from a graphical desktop session. It includes Core and the pinned services; `xdg-utils` (`xdg-open`) and a default browser are required to open Studio.
3. Studio opens in your default browser. AppImage execution requires FUSE 2 (`libfuse2` on Ubuntu); FUSE-free extract-and-run is not supported. Real Linux desktop use has not yet been verified; see the release notes for package test coverage.

### Windows desktop ZIP

1. On Windows x64, download and extract the full `x86_64-pc-windows-msvc` desktop ZIP. Keep the extracted files and folders together.
2. Open `Shellboy Studio.exe`. On a company PC, ask IT if any bundled executable is blocked; do not bypass SmartScreen, Defender, or application-control policy.
3. Continue in your default browser. If it does not open, see the [Windows desktop guide](docs/guides/windows-desktop.txt) for startup logs and company-PC checks.

The macOS and Windows desktop ZIPs and the Linux desktop AppImage all include Core and the pinned Shellboy Services tools (`shellboy-acp`, `shellboy-editor`, `shellboy-mcp`) and recipes. Studio puts the tools on the PATH of Core it starts; it does not change the PATH of an already running Core. On macOS the tools and recipes are in the app’s `Contents/Resources/bin/` and `Contents/Resources/recipes/`; on Windows the tools sit next to `shellboy.exe` and the recipes are in `recipes/`. See [guide and recipe setup](docs/guides/user-guide.md#manage-instructions-and-docs-sources). Studio does not start or configure any of these services for you.

On first run, choose **Connect a model service**, or **Import settings** if you have a portable TOML file. An API key, when required, is separate from a Claude or ChatGPT subscription. See [Connect a model](docs/guides/user-guide.md#connect-a-model).

## Upgrading and connecting

Before upgrading, quit Studio and Core and back up the entire Core data directory and any external configuration. Core migrates data on startup; Studio cannot undo migrations. Use the exact release pairing for downloads, or check `Cargo.toml` and `Cargo.lock` for a source build's pin.

Run both under the same OS account and point them at the same data directory. The CLI attaches to Core without managing its lifetime. For desktop shutdown and supervision, see [Stop or restart the desktop app](docs/guides/user-guide.md#stop-or-restart-the-desktop-app).

Studio binds to authenticated loopback by default. Keep the token URL and pairing QR private. For phone access, use the [private HTTPS setup](docs/guides/user-guide.md#open-on-another-device), not a public endpoint. Use `--no-auth` only in [explicitly trusted development](docs/guides/user-guide.md#explicit-development-authentication-opt-out).

## Development

Install Node and the pinned Rust toolchain, then build the frontend:

```sh
(cd web && npm ci && npm run build)
```

Follow the [isolated-owner guide](docs/development/isolated-owner.md) to start the paired Core and Studio with temporary data, configuration, and authentication.

Move the Core pin with `tools/pin-core.sh <full Core commit SHA>`. It rewrites the two `rev` lines in `Cargo.toml`, updates `Cargo.lock` with `cargo update -p shellboy -p shellboy-protocol --precise`, and moves the `source` of the reviewed Core entries in `tools/notice-sources/sources.json`. It fails before touching the notice sources if Core's license text differs from its reviewed sha256; that change needs a review. Update the comment above the `rev` lines (revision, IPC, Issues) by hand.

The bridge embeds the built frontend; plain Vite runs only the frontend. See [AGENTS.md](AGENTS.md), the [architecture](docs/design/architecture.md), and the [terminology glossary](docs/README.md). Run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test` from the root, and `npm run check` from `web/`. The explicit `real-owner-tests` suite uses the exact paired Core and temporary data in CI; owner-free checks are not integration evidence.

MIT. See [LICENSE](LICENSE). For dependency notices in Studio v0.9.1 packages, see [Third-party notices](docs/guides/user-guide.md#third-party-notices).
