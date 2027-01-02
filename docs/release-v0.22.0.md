# Studio v0.22.0

[日本語](#日本語)

## English

Changes since Studio v0.21.0.

- The desktop bundle includes Studio v0.22.0, Core v0.35.0, and Services v0.17.0. Use the same versions when installing separately. Studio requires Core with native IPC 150; the Core CLI contract stays at 2 and the database stays at schema 108.
- Quit Studio, [stop Core and confirm it exited](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/user-guide.md#stop-core-and-confirm-it-exited), and back up the entire Core data directory and any configuration stored elsewhere. Replace the old versions with the matching versions, then reload every open Studio tab. If another Studio is enrolled, update both. For Team deployments, update the front and all team backends together.

### Open an App at startup

- Home is gone. To choose your first screen again, open the App you want and select **Open at startup** in its tab menu. Select the checked item again to return to the default. Links still open the screen they point to.
- You can ask for an App that shows the questions waiting for you, today's schedule, and today's usage. From the App, a question can open directly in the Inbox.
- If an existing App needs a sidebar heading, ask in its conversation to add one using Studio's App guide. Headings that use the guide's shared style now line up with Studio's own headings.

### Conversations and files

- The status row above the message box shows what an external agent is running, not only Shellboy shell commands. Conversation records say when an agent starts a session or starts over in a new one.
- In a conversation or on an artifact page, a shared file frame previews images and plays supported video and audio in place. Use **Download** to save a copy. If an App's server supplies no file length, media can play but cannot seek. Ask in the App's conversation to have its server send the exact file length in `Content-Length`.
- When the connection drops, a list card that already said “None” keeps the words and its height. A paused browser download no longer keeps Studio running after you stop it.

### Connection and help

- A brief disconnect keeps the current screen instead of asking for a token. A signed-out Team browser gets a sign-in screen.
- **Settings > Studio** shows the installed and connected versions and the controls for this Studio. Follow its guide links for setup and explanations. The README now starts with an example of asking for a screen and includes a short introduction film in both languages.

CLI archives and desktop bundles include [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.22.0/docs/development/third-party-notices.md). Verify downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.21.0 からの変更点です。

- デスクトップ版には Studio v0.22.0、Core v0.35.0、Services v0.17.0 が同梱されます。個別にインストールする場合も同じ組み合わせを使ってください。Studio にはネイティブ IPC 150 の Core が必要です。Core CLI 契約は 2、データベースのスキーマは 108 のままです。
- Studio を終了し、[Core を停止して終了を確認](https://github.com/tya5/shellboy/blob/v0.35.0/docs/guides/user-guide.ja.md#core-を停止して終了を確認する)してから、Core のデータディレクトリ全体と、別の場所にある設定をバックアップしてください。対応する版に入れ替え、開いている Studio のタブをすべて読み込み直してください。ほかの Studio を登録している場合は両方を、チームで使っている場合は入口の Studio とすべてのチーム用バックエンドを一緒に更新してください。

### 起動時にアプリを開く

- ホームはなくなりました。最初に表示する画面を選び直すには、使いたいアプリを開き、タブのメニューで **起動時に開く** を選びます。チェックの付いた項目をもう一度選ぶと、既定に戻ります。リンクはこれまでどおり、指定された画面を開きます。
- 返事を待っている質問、今日の予定、今日の使用量が見えるアプリを頼めます。アプリから質問を選ぶと、受信箱でその質問を開けます。
- 既存のアプリにサイドバーの見出しが必要なら、そのアプリを作った会話で、Studio のアプリガイドに沿って付けるよう頼んでください。ガイドと同じスタイルを使う見出しは Studio の見出しと左端がそろいます。

### 会話とファイル

- 入力欄の上の状態行に、Shellboy のシェルだけでなく、外部エージェントが実行中の作業も表示されます。エージェントがセッションを開始したときや、新しいセッションで始め直したときは、会話の記録に表示されます。
- 会話や成果物のページでは、共通の枠で画像を確認し、対応する動画や音声をその場で再生できます。保存するには **ダウンロード** を使います。アプリのサーバーがファイルの長さを返さない場合は再生できますが、途中に移動できません。そのアプリを作った会話で、正確なファイルの長さを `Content-Length` で返すよう頼んでください。
- 接続が切れても、すでに「なし」と表示されていた一覧は、その言葉とカードの高さを保ちます。ブラウザーでダウンロードを一時停止していても、Studio の終了は妨げられません。

### 接続とガイド

- 接続が一時的に切れても、トークン入力に切り替わらず、開いていた画面が残ります。チームでサインインしていないブラウザーには、サインイン画面が表示されます。
- **設定 > Studio** でインストール済みの版、接続先の版、Studio の操作項目を確認できます。設定手順や説明は、画面からガイドを開いてください。README には、画面を頼む例と短い紹介動画を英語と日本語で載せています。

CLI アーカイブとデスクトップ版には[サードパーティーのライセンス表記](https://github.com/tya5/shellboy-studio/blob/v0.22.0/docs/development/third-party-notices.md)が含まれます。開く前に、ダウンロードしたファイルを `SHA256SUMS` と照合してください。
