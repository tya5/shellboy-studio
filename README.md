# Shellboy Studio: Ask for the screen you want

Say in one or two sentences what you want to see, such as a release board. The agent builds a small app, and minutes later you open your own screen in Shellboy Studio. In the same conversation, ask it to change the board or set up a nightly check that reports slipping dates. That conversation looks after both the screen and what runs behind it.

![Studio with a conversation on the left and the release 2.4 board it built on the right, showing 11 open tasks and a two-day delay.](docs/assets/studio-app.en.png)

*We asked for a board showing what was left for 2.4 and what we could defer. Moving CSV export to the next release changed the sample files and brought the forecast back from February 5 to February 3. Three tries with a real model took 3 to 5 minutes; the picture replays the first. The tries were in Japanese; for this picture we rewrote the words in English. [How this picture was made](docs/assets/README.md).*

https://github.com/user-attachments/assets/194fb40e-f826-4c57-a47c-eaef8dde39fb

*The film: 44 seconds, no sound. The team and figures are fictional.*

Studio opens in your browser. The desktop download includes [Shellboy Core](https://github.com/tya5/shellboy), the program that runs commands and saves your conversations.

- Open the board from the link in the reply or from **Apps**. In a wide window, keep it beside the conversation while you ask for changes: open the list at the end of the tab strip and choose **Open to the right** from the app's menu. [Apps](docs/guides/user-guide.md#apps-guides-and-troubleshooting)
- Ask for a nightly check that posts here if a date slips. Core runs the check while your computer and Core are on; its message can start another model request. [Schedules](https://github.com/tya5/shellboy/blob/main/docs/guides/user-guide.md#schedule-a-command)
- Open a shell step to see the command and its recorded output. [Conversations](docs/guides/user-guide.md#see-what-a-thread-is-doing)
- Send a correction while the agent works. It may wait for a command to finish. **Stop model** leaves running commands alone; use **Stop this shell** to stop one.
- In Decisions, answer questions addressed to you or see which requests are still waiting for a reply. [Decisions](docs/guides/user-guide.md#conversation-side-panel)
- Set up private HTTPS, then pair your phone to use Studio in its browser. Leave Studio and the tunnel running. [Pairing](docs/guides/user-guide.md#open-on-another-device)

Shellboy is [MIT-licensed](LICENSE). Connect a supported model API or a compatible local server. API usage may cost money. To use an installed agent such as Claude Code or Codex, choose **External agent** and configure a compatible handler. [Connect a model](docs/guides/user-guide.md#connect-a-model)

> **Safety:** Commands run with Core's account permissions, without a sandbox or a prompt before each command. For a first test, use a restricted account, container or VM. [Safety model](https://github.com/tya5/shellboy/blob/main/docs/guides/user-guide.md#safety-model)

[Start](#start) · [User guide](docs/guides/user-guide.md) · [Japanese guide](docs/guides/user-guide.md#日本語) · [日本語](#日本語)

## Start

The [Studio 0.22](docs/release-v0.22.0.md) desktop package includes Core 0.35 and Services 0.17. If you already use Shellboy, [back up your Core data and configuration](#upgrading-and-connecting) first.

### Desktop

**1. Download the file for your system.**

- macOS 14 or later, Apple silicon: [ZIP](https://github.com/tya5/shellboy-studio/releases/download/v0.22.0/shellboy-studio-desktop-v0.22.0-aarch64-apple-darwin.zip)
- Windows x64: [ZIP](https://github.com/tya5/shellboy-studio/releases/download/v0.22.0/shellboy-studio-desktop-v0.22.0-x86_64-pc-windows-msvc.zip)
- Linux x64: [AppImage](https://github.com/tya5/shellboy-studio/releases/download/v0.22.0/shellboy-studio-desktop-v0.22.0-x86_64.AppImage)

**2. Verify it before opening it.** Run the command for your system in the download folder and compare the result with that file's line in the release's [SHA256SUMS](https://github.com/tya5/shellboy-studio/releases/download/v0.22.0/SHA256SUMS).

```sh
# macOS
shasum -a 256 shellboy-studio-desktop-v0.22.0-aarch64-apple-darwin.zip
# Linux
sha256sum shellboy-studio-desktop-v0.22.0-x86_64.AppImage
```

```powershell
# Windows
Get-FileHash .\shellboy-studio-desktop-v0.22.0-x86_64-pc-windows-msvc.zip -Algorithm SHA256
```

**3. Open it.**

- **macOS:** extract the ZIP and open **Shellboy Studio.app**. The app is not signed with an Apple Developer ID and is not notarized; use **Open Anyway** in **System Settings > Privacy & Security** only if you trust the verified download.
- **Windows:** extract the whole ZIP, keep the files together and open `Shellboy Studio.exe`. The app is unsigned. On a company PC, ask IT if it is blocked; do not bypass SmartScreen, Defender, or application-control policy. [Windows guide](docs/guides/windows-desktop.txt)
- **Linux:** after verifying the download, run these commands from its folder in a graphical session. You need FUSE 2, `xdg-utils`, and a default browser. Real Linux desktop use has not yet been verified. See the [Linux guide](docs/guides/user-guide.md#run-the-linux-desktop-appimage).

  ```sh
  chmod +x ./shellboy-studio-desktop-v0.22.0-x86_64.AppImage
  ./shellboy-studio-desktop-v0.22.0-x86_64.AppImage
  ```

**Before your first request,** remember that the working folder does not limit what commands can reach: they can read other files your account can read, including credentials, and use the network. "Do not change files" is a request to the model, not a lock. Use a restricted account or a disposable VM with no unrelated secrets.

Studio opens in your browser. It uses Japanese if your browser is set to Japanese and English otherwise; you can open Apps, Settings, and the other pages before connecting a model.

**Get a reply.** On **Connect a model service**, choose a provider, enter a key if required, and select **Test connection**. Choose a model and select **Save and use this connection**. On a fresh install, select **New thread**. Type “Reply with the sentence: Setup is ready.” and select **Send**. You’re connected when the reply appears in the conversation, not when the connection test passes.

**Make something yours.** In the same conversation, ask “Make a release checklist with sample items and register it as a Studio App.” Open the App from the reply. If you only get a code block, ask that conversation to save the files and register the folder as a Studio App. Once it opens, ask “Add a Reset button to this App.” Open the updated App and check that the button resets the checklist.

Connect Claude Code or Codex under **External agent**. Install the agent and a compatible handler on the Core computer. Follow the [installed-agent setup](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/configuration.md#installed-agent).

If you use **Import settings**, choose only a trusted TOML file. Studio exports omit API key values. Review the changes and supply your own key if needed before choosing **Start a conversation**.

The desktop package includes [Shellboy Services tools and recipes](docs/guides/user-guide.md#install-and-open-studio) but doesn't start them.

### Terminal (macOS arm64, Windows x64, Linux x64)

1. If an older Core is running, quit Studio, [stop Core and confirm it exited](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/user-guide.md#stop-core-and-confirm-it-exited), and back up its data and configuration before replacing it. Install Core 0.35.0 with the line for your system.

   macOS or Linux:

   ```sh
   curl -fsSL https://github.com/tya5/shellboy/releases/download/v0.35.0/install.sh | sh
   ```

   Windows PowerShell:

   ```powershell
   irm https://github.com/tya5/shellboy/releases/download/v0.35.0/install.ps1 | iex
   ```

   The installer doesn't change PATH. If it tells you to add a directory, do so before you start Core; an `export` line works only in the terminal where you run it. Or start Core by the full path the installer prints.

2. Download the `shellboy-studio-v0.22.0` archive for your system from the [release](https://github.com/tya5/shellboy-studio/releases/tag/v0.22.0), verify it against `SHA256SUMS` as above, and extract it.

3. With default locations, run `shellboy` and leave its terminal open. Skip this step only if Core 0.35.0 is already running under the same OS account for the same data directory.
4. In another terminal, run `./shellboy-studio` (Windows: `.\shellboy-studio.exe`) from the extracted folder and open the printed URL. Keep its token private. For a custom data directory, pass `--data-dir "FULL_PATH"` to both commands, replacing `FULL_PATH` with the same absolute path.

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

## 日本語

### Shellboy Studio: 欲しい画面を頼む

Shellboy Studio で、たとえば「リリースの状況が分かる画面がほしい」と、見たいものを 1〜2 文で伝えます。エージェントが小さなアプリを作り、数分後には自分の画面を Studio で開けます。画面を直したいときも、日程の遅れを毎晩調べて知らせてほしいときも、同じ会話で頼めます。画面も、その裏で動く処理も、頼んだ会話が受け持ちます。

![Studio の画面。左に会話、右にその会話で作ったリリース 2.4 の画面。残り 11 件、予定より 2 日遅れ](docs/assets/studio-app.png)

*2.4 の残作業と、次回に回せるものが分かる画面を頼みました。CSV 出力を次のリリースに回すと、サンプルのファイルが書き換わり、完了見込みは 2 月 5 日から 2 月 3 日に戻りました。本物のモデルで 3 回試したところ、頼んでから返事が来るまで 3〜5 分でした。この画像は、その 1 回目を再現したものです。[この画像の作り方](docs/assets/README.md)*

https://github.com/user-attachments/assets/bacae078-ddb6-42c2-9a1b-f829145523fa

*動画は 44 秒、音声なし。チームと数字は架空のものです。*

Studio はブラウザーで開きます。デスクトップ版には、コマンドを実行して会話を保存する本体、[Shellboy Core](https://github.com/tya5/shellboy) が入っています。

- 作った画面は、返事の中のリンクか「アプリ」から開きます。ウィンドウの幅が十分なら、会話の横に並べて、見ながら直しを頼めます。タブの列の右端にある一覧を開き、アプリのメニューから「右に並べて開く」を選びます。
- 「日程が遅れたらここに知らせて」と、毎晩の確認を頼めます。確認は Core が実行するので、パソコンと Core を動かしたままにしておきます。知らせが届くと、モデルへのリクエストが新たに発生することがあります。
- シェルのステップを開くと、実行したコマンドと、記録された出力を確認できます。
- 作業の途中でも訂正を送れます。ただし、実行中のコマンドが終わるまで待つことがあります。「モデルを止める」を押しても、実行中のコマンドは止まりません。コマンドを止めるには「このシェルを停止」を使います。
- 「判断」では、自分宛ての質問に答えたり、まだ返事が来ていない依頼を確認したりできます。
- スマートフォンのブラウザーからも使えます。非公開の HTTPS 接続を用意してペアリングし、Studio とトンネルは動かしたままにします。

Shellboy は MIT ライセンスです。対応するモデルの API か、互換性のあるローカルサーバーにつないで使います。API の利用には料金がかかることがあります。Claude Code や Codex など、インストール済みのエージェントを使う場合は、「外部エージェント」を選び、対応するハンドラーを設定します。

> **安全について：** コマンドは Core を動かしているアカウントの権限で実行されます。サンドボックスはなく、実行前の確認もありません。初めて試すときは、権限を絞ったアカウント、コンテナ、仮想マシンのいずれかを使ってください。

Studio はブラウザーで開きます。ブラウザーの言語が日本語なら日本語、それ以外なら英語で表示され、モデルの接続前でも **アプリ** や **設定** などのページを開けます。

**返事を受け取る。** **モデルのサービスに接続** でサービスを選び、必要ならキーを入力して **接続を確認** を押します。モデルを選び、**保存してこの接続を使う** を押します。初めて使う場合は **新しいスレッド** を選びます。「準備ができました、と返事してください」と入力して **送信** を押します。接続の確認だけでなく、会話に返事が表示されることを確かめます。

**自分のアプリを作る。** 同じ会話で「サンプル項目入りのリリース用チェックリストを作り、Studio のアプリとして登録して」と頼みます。返事のリンクからアプリを開きます。コードだけが返ってきたら、同じ会話でファイルを保存し、フォルダーをアプリとして登録するよう頼みます。開けたら「このアプリにリセットボタンを追加して」と頼み、追加されたボタンでチェックが元に戻ることを確かめます。

Claude Code や Codex は **外部エージェント** で接続します。Core の端末にエージェントと対応するハンドラーをインストールします。[設定手順（英語）](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/configuration.md#installed-agent)を参照してください。

**設定を取り込む** には信頼できる TOML のみを使います。Studio の書き出しに API キーの値は入りません。変更を確認し、必要なキーを入力してから **会話を始める** を選びます。

[導入手順（英語）](#start) · [日本語ガイド](docs/guides/user-guide.md#日本語)
