# Studio v0.20.0

[日本語](#日本語)

## English

Changes since Studio v0.19.0.

- The desktop bundle includes Studio v0.20.0, Core v0.33.0, and Services v0.15.0. Use the same pair when installing separately. The minimum Core version is v0.33.0 (native IPC 147; Core CLI contract 2).
- Quit Studio and [confirm Core has exited](https://github.com/tya5/shellboy/blob/v0.33.0/docs/guides/user-guide.md#stop-core-and-confirm-it-exited). Back up the entire Core data directory and any configuration stored elsewhere. Replace Core, Services, and Studio together, then reload every open Studio tab. Core migrates its data to schema 108 at startup; restore the pre-upgrade Core backup before running the old version again.
- If another Studio is enrolled, update both. Before updating, verify any unconfirmed remote answer on the Studio that owns the question rather than sending it again.

### First launch

- The macOS app is not signed with an Apple Developer ID and is not notarized.
- On macOS, if Studio opens from `/`, a newly started Core starts in your home folder if it can open it.
- The API-key form explains that a key is separate from a subscription and lists where to connect Claude Code and Codex.
- Check connection tells you when the external agent command cannot be found or started.
- Agents can now open the Studio guides on a fresh install, so they can look up how to make Apps, layouts and themes.

### Conversation tabs and panes

- At desktop width, choose “Open in a tab” from a Thread’s row menu to keep several Conversations open. Switch back to pick up where you were reading. Move tabs by dragging them or by using the open-tabs list menu.
- When there is room, choose “Open to the right” or “Open below” to work in more than one Conversation at a time. Drag the dividers or use the arrow keys to resize the panes; choose “Return to one column” to bring the tabs back together.

### Answer questions in the right panel

- Open a question under Decisions in the right panel and answer it without leaving the Conversation. The Inbox shares the draft. The free-text Answer button stays in place and keeps focus while you type; standing blockers still appear beside it.

### Messages and tools

- A reply to an earlier send no longer clears or locks the next message you are writing. If Studio cannot confirm a send, use “Check outcome” instead of treating it as refused.
- Attach files and add image notes when connected to a local Core, even if you started Core separately. To read a shortened tool command, hover or focus the row; open it for the full command, including on touch screens.
- When you open a tool row from an agent such as Claude Code, it stays open when the next call arrives.
- Studio’s notification rows follow the display language, so system notices appear in Japanese when you use Studio in Japanese.
- When the outcome is known, an ended command’s notice shows “Completed,” “Failed,” or “Stopped” with the same status mark as the command row.

### Recovery and answers

- In Studio v0.19.0, you could not save a first connection from the screen. This now works.
- Over a slow connection, such as from a phone, opening a parent Thread while its child was working could leave a spinner and never show the children. They now appear. Filtered lists had the same fault and are fixed too.
- If an agent cannot start or open its session, Studio shows which step failed and that the prompt was not sent when Core can confirm those facts. If changing the connection or working directory ends an agent’s pending background work, a notice appears in History when Core processes the next Turn in that Thread. An accepted answer stays in place; send a correction instead of trying to cancel it.
- Work records when a Thread you asked needs a manual retry, including when its first attempt fails. The notice records what happened at that time; it is not a live status or a Retry action. If Studio cannot confirm whether a Stop worked, it says so instead of reporting a failure.
- If access to an enrolled Studio is revoked or replaced, reloading no longer brings back a saved answer from the previous access grant. Text already open in the field stays on screen.

### Apps and appearance

- A placed App can follow the Conversation you are viewing. When an App error report succeeds, newer errors that were not included in it remain available to report.
- An App placed above the inspector tabs keeps what you typed into it when you switch Conversations, including when you focus another pane.
- A custom theme file can use Console, Light, or Terminal as its base, so you can change just the parts you want.

CLI archives and desktop bundles include [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.20.0/docs/development/third-party-notices.md). Verify downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.19.0 からの変更点です。

- デスクトップ版には Studio v0.20.0、Core v0.33.0、Services v0.15.0 が同梱されます。個別にインストールする場合も同じ組み合わせを使ってください。必要な Core の最小バージョンは v0.33.0（ネイティブ IPC 147、Core CLI 契約 2）です。
- Studio を終了し、[Core が終了したことを確認](https://github.com/tya5/shellboy/blob/v0.33.0/docs/guides/user-guide.ja.md#core-を停止して終了を確認する)してから、Core のデータディレクトリ全体と、別の場所にある設定をバックアップしてください。Core、Services、Studio を一緒に入れ替え、開いている Studio のタブをすべて読み込み直してください。Core は起動時にデータをスキーマ 108 に移行します。旧版に戻すときは、起動前に更新前の Core のバックアップを復元してください。
- ほかの Studio を登録している場合は、両方を更新してください。結果が未確認の回答は、送り直すのではなく、更新前に質問のある Studio で確認してください。

### 初回起動

- macOS アプリには Apple の Developer ID による署名と公証はありません。
- macOS で `/` から Studio を開くと、新しく起動する Core は、開ける場合はホームフォルダーを使います。
- API キーの入力欄で、キーとサブスクリプションの違いと、Claude Code と Codex の接続先を案内します。
- 外部エージェントのコマンドが見つからない場合や起動できない場合は、接続の確認で理由を表示します。
- 新しくインストールした環境でも、エージェントが Studio のガイドを開いて、アプリ、レイアウト、テーマの作り方を調べられるようになりました。

### 会話をタブで開く・並べて開く

- デスクトップ幅では、スレッドの行メニューの「タブで開く」で、複数の会話を開いておけます。タブを切り替えて、読んでいたところに戻れます。ドラッグするか、開いているタブの一覧のメニューから、タブを移動できます。
- スペースに余裕があれば、「右に並べて開く」または「下に並べて開く」で複数の会話を同時に表示できます。境界線をドラッグするか、矢印キーで幅や高さを変えられます。「1 つに戻す」でタブをまとめられます。

### 右パネルで回答する

- 右パネルの「判断」から質問を開いて、会話を離れずに回答できます。書きかけの回答は受信箱と共通です。自由記述の回答ボタンは入力しても動かず、フォーカスを保ちます。入力とは別に回答できない理由がある場合は、引き続きボタンのそばに表示します。

### メッセージとツール

- 先に送ったメッセージの結果が届いても、次に書いている本文が消えたり、入力欄が使えなくなったりしません。送信結果がわからないときは、拒否されたと見なさずに「結果を確認」を選べます。
- 自分で起動したローカルの Core に接続している場合も、ファイルを添付したり、画像にメモを付けたりできます。省略されたツールのコマンドは、行にポインターを置くかフォーカスすると読めます。タッチ操作でも、行を開けばコマンド全体を確認できます。
- Claude Code などのエージェントのツール行を開くと、次の呼び出しが届いても、その行は開いたままです。
- Studio の通知行は画面の言語に合わせて表示されるので、日本語設定ではシステムの通知も日本語で読めます。
- コマンドの実行結果がわかっている場合、終了通知にはコマンドの行と同じマークと「完了」「異常終了」「中断済み」のいずれかが表示されます。

### 復旧と回答

- Studio v0.19.0 では、最初の接続を画面から保存できませんでした。今回の更新で保存できるようになりました。
- スマホなど遅い接続で、子スレッドの動作中に親を開くと、読み込み中のまま子が表示されないことがありました。表示されるように直しました。絞り込んだ一覧の同じ不具合も直しています。
- エージェントを起動できない場合やセッションを開けない場合は、Core で確認できれば、どの段階で失敗したかと、プロンプトが送信されていないことが表示されます。接続先や作業ディレクトリの変更でエージェントのバックグラウンド作業が終了した場合は、そのスレッドで次のターンを処理するときに履歴に通知が表示されます。受理済みの回答は取り消せないので、訂正を送ってください。
- 最初の試行で失敗した場合も含め、依頼先の作業に手動での再試行が必要になったことを、右パネルの「作業」タブで確認できます。この通知はその時点の記録で、現在の状態ではありません。この通知から再試行はできません。停止できたか確認できないときは、失敗と表示せず、確認できなかったことを伝えます。
- 登録先の Studio へのアクセス権が取り消されたり、別の権限に切り替わったりした場合は、読み込み直しても以前の権限で保存した回答は復元されません。すでに入力欄に表示されている本文はそのままです。

### アプリと表示

- 配置したアプリは、表示中の会話に追従できます。アプリのエラー報告が成功しても、報告に含まれなかった新しいエラーは残り、あとから報告できます。
- 右パネルのタブの上に置いたアプリは、タブを切り替えたり、並べた会話を選んだりしても、入力した内容を保持します。
- テーマファイルは Console、Light、Terminal のいずれかを土台にでき、変えたい部分だけを指定できます。

CLI アーカイブとデスクトップ版には[サードパーティーの通知](https://github.com/tya5/shellboy-studio/blob/v0.20.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルを開く前に `SHA256SUMS` で確認してください。
