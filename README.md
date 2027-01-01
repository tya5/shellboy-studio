# Shellboy Studio: Ask for the screen you want

Say in one or two sentences what you want to see, such as a release board. The agent builds a small app, and minutes later you open your own screen in Shellboy Studio. In the same conversation, ask it to change the board or set up a nightly check that reports slipping dates. That conversation looks after both the screen and what runs behind it.

![Studio with a conversation on the left and the release 2.4 board it built on the right, showing 11 open tasks and a two-day delay.](docs/assets/studio-app.en.png)

*We asked for a board showing what was left for 2.4 and what we could defer. Moving CSV export to the next release changed the sample files and brought the forecast back from February 5 to February 3. Three tries with a real model took 3 to 5 minutes; the picture replays the first. The tries were in Japanese; for this picture we rewrote the words in English. [How this picture was made](docs/assets/README.md).*

Studio opens in your browser. The desktop download includes [Shellboy Core](https://github.com/tya5/shellboy), the program that runs commands and saves your conversations.

- Open the board from the link in the reply or from **Apps**. In a wide window, keep it beside the conversation while you ask for changes: open the list at the end of the tab strip and choose **Open to the right** from the app's menu. [Apps](docs/guides/user-guide.md#apps-guides-and-troubleshooting)
- Ask for a Home page with the questions waiting for you, that conversation's schedule for today and today's usage. Choose **Try Home**, then **Keep as Home**. [Home](docs/guides/user-guide.md#try-and-keep-a-home)
- Ask for a nightly check that posts here if a date slips. Core runs the check while your computer and Core are on; its message can start another model request. [Schedules](https://github.com/tya5/shellboy/blob/main/docs/guides/user-guide.md#schedule-a-command)
- Open a shell step to see the command and its recorded output. [Conversations](docs/guides/user-guide.md#see-what-a-thread-is-doing)
- Send a correction while the agent works. It may wait for a command to finish. **Stop model** leaves running commands alone; use **Stop this shell** to stop one.
- In Decisions, answer questions addressed to you or see which requests are still waiting for a reply. [Decisions](docs/guides/user-guide.md#conversation-side-panel)
- Set up private HTTPS, then pair your phone to use Studio in its browser. Leave Studio and the tunnel running. [Pairing](docs/guides/user-guide.md#open-on-another-device)

Shellboy is [MIT-licensed](LICENSE). Connect a supported model API or a compatible local server. API usage may cost money. To use an installed agent such as Claude Code or Codex, choose **External agent** and configure a compatible handler. [Connect a model](docs/guides/user-guide.md#connect-a-model)

> **Safety:** Commands run with Core's account permissions, without a sandbox or a prompt before each command. For a first test, use a restricted account, container or VM. [Safety model](https://github.com/tya5/shellboy/blob/main/docs/guides/user-guide.md#safety-model)

[Start](#start) · [User guide](docs/guides/user-guide.md) · [Japanese guide](docs/guides/user-guide.md#日本語)

## Start

The [Studio 0.21](docs/release-v0.21.0.md) desktop package includes Core 0.34 and Services 0.16. If you already use Shellboy, [back up your Core data and configuration](#upgrading-and-connecting) first.

### Desktop

**1. Download the file for your system.**

- macOS 14 or later, Apple silicon: [ZIP](https://github.com/tya5/shellboy-studio/releases/download/v0.21.0/shellboy-studio-desktop-v0.21.0-aarch64-apple-darwin.zip)
- Windows x64: [ZIP](https://github.com/tya5/shellboy-studio/releases/download/v0.21.0/shellboy-studio-desktop-v0.21.0-x86_64-pc-windows-msvc.zip)
- Linux x64: [AppImage](https://github.com/tya5/shellboy-studio/releases/download/v0.21.0/shellboy-studio-desktop-v0.21.0-x86_64.AppImage)

**2. Verify it before opening it.** Run the command for your system in the download folder and compare the result with that file's line in the release's [SHA256SUMS](https://github.com/tya5/shellboy-studio/releases/download/v0.21.0/SHA256SUMS).

```sh
# macOS
shasum -a 256 shellboy-studio-desktop-v0.21.0-aarch64-apple-darwin.zip
# Linux
sha256sum shellboy-studio-desktop-v0.21.0-x86_64.AppImage
```

```powershell
# Windows
Get-FileHash .\shellboy-studio-desktop-v0.21.0-x86_64-pc-windows-msvc.zip -Algorithm SHA256
```

**3. Open it.**

- **macOS:** extract the ZIP and open **Shellboy Studio.app**. The app is not signed with an Apple Developer ID and is not notarized; use **Open Anyway** in **System Settings > Privacy & Security** only if you trust the verified download.
- **Windows:** extract the whole ZIP, keep the files together and open `Shellboy Studio.exe`. The app is unsigned. On a company PC, ask IT if it is blocked; do not bypass SmartScreen, Defender, or application-control policy. [Windows guide](docs/guides/windows-desktop.txt)
- **Linux:** make the AppImage executable with `chmod +x` and run it in a graphical session. It needs FUSE 2, `xdg-utils` and a default browser. Real Linux desktop use has not yet been verified. [Linux guide](docs/guides/user-guide.md#run-the-linux-desktop-appimage)

**4. Look around, then connect a model.** Studio opens in your browser at **Connect a model service**, in Japanese if your browser is set to Japanese and in English otherwise. You can open Apps, Settings and the other pages before you connect one. When you are ready, choose a provider and select **Test connection**, or use **Import settings** if you have a portable TOML file.

**5. Before your first request,** remember that the working folder does not limit what commands can reach: they can read other files your account can read, including credentials, and use the network. "Do not change files" is a request to the model, not a lock. Use a restricted account or a disposable VM with no unrelated secrets.

The desktop package includes [Shellboy Services tools and recipes](docs/guides/user-guide.md#install-and-open-studio) but doesn't start them.

### Terminal (macOS arm64, Windows x64, Linux x64)

1. Install Core 0.34.0. Use the line for your system.

   macOS or Linux:

   ```sh
   curl -fsSL https://github.com/tya5/shellboy/releases/download/v0.34.0/install.sh | sh
   ```

   Windows PowerShell:

   ```powershell
   irm https://github.com/tya5/shellboy/releases/download/v0.34.0/install.ps1 | iex
   ```

2. Download the `shellboy-studio-v0.21.0` archive for your system from the [release](https://github.com/tya5/shellboy-studio/releases/tag/v0.21.0), verify it against `SHA256SUMS` as above, and extract it.

3. If Core is already running for this data directory, skip this step. Otherwise leave `shellboy serve` running in a separate terminal. This example uses the macOS data directory; see [the others](https://github.com/tya5/shellboy/blob/v0.34.0/docs/guides/configuration.md#locations-and-precedence).

   ```sh
   shellboy serve --data-dir "$HOME/Library/Application Support/shellboy/data"
   ```

4. In another terminal, run `shellboy-studio` from the extracted folder and open the printed URL. Keep its token private.

## Upgrading and connecting

Before upgrading, quit Studio, stop Core and verify it exited, then back up the entire Core data directory and any external configuration. Starting the new version can upgrade the database; Studio cannot undo that. Download the Core and Studio versions that the release notes pair. Building from source? Use the Core revision in `Cargo.toml` and `Cargo.lock`.

Run both under the same OS account and point them at the same data directory. The `shellboy-studio` command connects to an existing Core; it doesn't start or stop it. For the desktop app, see [Stop or restart the desktop app](docs/guides/user-guide.md#stop-or-restart-the-desktop-app).

Studio listens only on this computer by default and requires its token. Keep the token URL and pairing QR private. For phone access, use the [private HTTPS setup](docs/guides/user-guide.md#open-on-another-device), not a public endpoint. Use `--no-auth` only in [explicitly trusted development](docs/guides/user-guide.md#explicit-development-authentication-opt-out).

## Development

Install Node and the pinned Rust toolchain, then build the frontend:

```sh
(cd web && npm ci && npm run build)
```

Follow the [isolated-owner guide](docs/development/isolated-owner.md) to start the paired Core and Studio with temporary data, configuration, and authentication.

Move the Core pin with `tools/pin-core.sh <full Core commit SHA>`. It rewrites the two `rev` lines in `Cargo.toml`, updates `Cargo.lock` with `cargo update -p shellboy -p shellboy-protocol --precise`, and moves the `source` of the reviewed Core entries in `tools/notice-sources/sources.json`. It fails before touching the notice sources if Core's license text differs from its reviewed sha256; that change needs a review. Update the comment above the `rev` lines (revision, IPC, Issues) by hand.

The bridge embeds the built frontend; plain Vite runs only the frontend. See [AGENTS.md](AGENTS.md), the [architecture](docs/design/architecture.md), and the [terminology glossary](docs/README.md). Run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test` from the root, and `npm run check` from `web/`. The `real-owner-tests` suite uses the paired Core and temporary data in CI. The other checks don't establish that the two programs work together.

MIT. See [LICENSE](LICENSE). For dependency notices in Studio packages, see [Third-party notices](docs/guides/user-guide.md#third-party-notices).
