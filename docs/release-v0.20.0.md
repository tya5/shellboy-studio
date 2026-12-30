# Studio v0.20.0

**Held draft: Do not use these notes to upgrade yet.** The public Core and Services releases, final pins, and upgrade still need verification.

[日本語](#日本語)

## English

Changes since Studio v0.19.0.

- Before updating, quit Studio and Core, then back up the entire Core data directory and any external configuration. Update all three together, then reload all Studio tabs. Planned pairing (bundled on desktop): Studio v0.20.0, Core v0.33.0 (minimum; native IPC 147), and Services v0.15.0.
- If another Studio is enrolled, update both. Before updating, verify any unconfirmed remote answer on the Studio that owns the question rather than sending it again.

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

- If an agent cannot start or open its session, Studio shows which step failed and that the prompt was not sent when Core can confirm those facts. Studio also tells you when changing settings ended the agent’s background work. An accepted answer stays in place; send a correction instead of trying to cancel it.
- Work records when a Thread you asked stopped and is waiting for recovery. The notice records what happened at that time; it is not a live status or a Retry action. If Studio cannot confirm whether a Stop worked, it says so instead of reporting a failure.
- If access to an enrolled Studio is revoked or replaced, reloading no longer brings back a saved answer from the previous access grant. Text already open in the field stays on screen.

### Apps and appearance

- A placed App can follow the Conversation you are viewing. When an App error report succeeds, newer errors that were not included in it remain available to report.
- An App placed above the inspector tabs keeps what you typed into it when you switch Conversations, including when you focus another pane.
- A custom theme file can use Console, Light, or Terminal as its base, so you can change just the parts you want.

CLI archives and desktop bundles include [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.20.0/docs/development/third-party-notices.md). Verify downloads against `SHA256SUMS` before opening them. **Archive links, notices and sums held pending the final release.**

## 日本語

**保留中の草案です。この案内を使ってまだ更新しないでください。** Core と Services の公開版、最終的な組み合わせ、および更新手順は未検証です。

Studio v0.19.0 からの変更点です。

- 更新前に Studio と Core を終了し、Core のデータディレクトリ全体とその外に置いた設定をバックアップしてください。3 つを一緒に更新し、Studio のタブをすべて読み込み直してください。組み合わせの予定（デスクトップ版は同梱）は Studio v0.20.0、Core v0.33.0（最小バージョン、ネイティブ IPC 147）、Services v0.15.0 です。
- ほかの Studio を登録している場合は、両方を更新してください。結果が未確認の回答は、送り直すのではなく、更新前に質問のある Studio で確認してください。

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

- エージェントを起動できない場合やセッションを開けない場合は、Core で確認できれば、どの段階で失敗したかと、プロンプトが送信されていないことが表示されます。設定変更でエージェントのバックグラウンド作業が終了した場合もわかります。受理済みの回答は取り消せないので、訂正を送ってください。
- 依頼先が復旧待ちで止まったことを右パネルの「作業」タブで確認できます。この通知はその時点の記録で、現在の状態ではありません。この通知から再試行はできません。 停止できたか確認できないときは、失敗と表示せず、確認できなかったことを伝えます。
- 登録先の Studio へのアクセス権が取り消されたり、別の権限に切り替わったりした場合は、読み込み直しても以前の権限で保存した回答は復元されません。すでに入力欄に表示されている本文はそのままです。

### アプリと表示

- 配置したアプリは、表示中の会話に追従できます。アプリのエラー報告が成功しても、報告に含まれなかった新しいエラーは残り、あとから報告できます。
- 右パネルのタブの上に置いたアプリは、タブを切り替えたり、並べた会話を選んだりしても、入力した内容を保持します。
- テーマファイルは Console、Light、Terminal のいずれかを土台にでき、変えたい部分だけを指定できます。

CLI アーカイブとデスクトップ版には[サードパーティーの通知](https://github.com/tya5/shellboy-studio/blob/v0.20.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルを開く前に `SHA256SUMS` で確認してください。**アーカイブのリンク、通知、チェックサムは最終リリースまで保留です。**
