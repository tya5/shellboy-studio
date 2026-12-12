# Studio v0.13.0

[日本語](#日本語)

## English

Requires an exact IPC 111 match with Shellboy Core. Desktop packages bundle [Core v0.27.0](https://github.com/tya5/shellboy/releases/tag/v0.27.0) and [Services v0.9.0](https://github.com/tya5/shellboy-services/releases/tag/v0.9.0).

- Install Studio as a standalone web app in a browser that supports installation (#416).
- Apply a theme file or a Console layout from **Settings > Appearance**. Layouts can arrange sections and installed Apps in stacks or tabs (#421, #425, #435, #439, #445).
- Use **Decisions**, **Activity**, and **Thread** in the Conversation side panel. Open a request from Decisions in Inbox to answer it (#420, #431).
- Keep your place when reading older messages. Conversation keeps notices in saved order around replies and shows **Working** when a Turn is still active without a reply to display (#428, #432, #437).
- See Thread list changes such as renames without a reload flash in the unfiltered default list (#430).
- See local and enrolled Threads in separate sidebar sections. **Awaiting** shows waiting Threads. Enrollment alone is read-only: answer enrolled questions in **Inbox > Inbox on &lt;remote owner&gt;** only with an explicit answer grant from that owner (#427, #441, #442, #443).

CLI archives and desktop bundles include the [third-party notices](development/third-party-notices.md) for Studio, Core, and Services.

## 日本語

Shellboy Core との IPC 111 の完全一致が必要です。デスクトップ版には [Core v0.27.0](https://github.com/tya5/shellboy/releases/tag/v0.27.0) と [Services v0.9.0](https://github.com/tya5/shellboy-services/releases/tag/v0.9.0) を同梱します。

- インストールに対応するブラウザーで、Studio を独立したウィンドウで開くウェブアプリとしてインストールできます（#416）。
- **Settings > Appearance** からテーマファイルや Console のレイアウトを適用できます。レイアウトでは、セクションやインストール済みのアプリを並べたり、タブで切り替えたりできます（#421、#425、#435、#439、#445）。
- 会話の右パネルに **Decisions**、**Activity**、**Thread** がまとまりました。Decisions から Inbox に移動して依頼に回答できます（#420、#431）。
- 過去のメッセージを読んでいるときに、会話が更新されても読んでいる位置を保ちます。返信と通知は保存順に表示し、表示できる返信がなくてもターンが進行中なら「処理中」と表示します（#428、#432、#437）。
- 絞り込みなしの既定のスレッド一覧では、名前の変更などが再読み込み表示を挟まずに反映されます（#430）。
- ローカルと登録済みの接続先のスレッドは、サイドバーの別々のセクションに表示されます。**Awaiting** には待機中のスレッドだけが表示されます。接続先を登録しただけでは読み取り専用です。接続先から明示的に回答権限を付与された場合に限り、**受信箱 > &lt;接続先&gt; の受信箱** で質問に回答できます（#427、#441、#442、#443）。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](development/third-party-notices.md)を同梱します。
