# Studio v0.19.0

**Held draft:** Do not use these notes to upgrade yet. The Core and Services releases still need to be pinned and verified.

[日本語](#日本語)

## English

Changes since Studio v0.18.0.

- Before updating, quit Studio and Core, then back up the entire Core data directory and any external configuration. Update Core, Services and Studio together, then reload every open Studio tab; the desktop package includes all three, or install Studio v0.19.0 with Core v0.32.0 and Services v0.14.0 separately.
- If another Studio is enrolled, update both. Before updating, verify any unconfirmed remote answer on the Studio that owns the question rather than sending it again.

### Conversation

- A plain-text send that fails keeps its text in the conversation. On that row, choose “Send again”, “Edit”, or “Discard”.
- “Compare” in Branches shows saved messages with their text. The timeline and your selection stay visible while Core restarts.

### Buttons and forms

- Failures say which action did not go through and, when known, why. Failed reads offer “Retry” where they failed; if a refresh leaves an earlier result on screen, Studio says so.

### Sidebar

- Enrolled Threads can appear in a tree, with child Threads under their parents. If an action such as deleting or archiving fails in the Thread list, the failure appears at the foot of the list, and the button that opens a closed list gets a mark.

### Another Studio enrolled

- After “Answer and resume”, the question leaves the Inbox when the other Studio closes it. There is no separate delivery receipt; if you are unsure whether it arrived, check on the Studio that owns the question.

### Right panel, Settings and Analytics

- “Files Studio leaves on disk” moved from Settings to Analytics > Storage. Open a row to review its measured size before deleting anything.
- Settings > Connections shows check results beside the saved connection, including sign-in status and whether the agent can resume or change working folder. Trying a reply has its own result.
- In Analytics > By Thread, choose “Ranking” or “Table” beside the period controls. On wide screens, scroll a wide table within its card; Thread names stay on one line.
- The desktop app’s “Quit Studio” moved to Settings > Studio > Startup and quit. Core settings show who started Core, with stop and restart actions when available.

### Several tabs

- Reloading the same tab can restore unsent conversation text, draft Inbox answers, and the status of plain-text sends if the browser can keep them. Images, files and selected paths are not restored, and a separately opened tab does not share those drafts.

CLI archives and desktop bundles include [third-party notices](development/third-party-notices.md). Verify downloads against `SHA256SUMS` before opening them.

## 日本語

**公開保留中の下書き:** このノートに従って更新するのは、組み合わせる Core と Services のリリースを確定し、検証してからにしてください。

Studio v0.18.0 からの変更点です。

- 更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、ディレクトリ外に置いた設定をバックアップしてください。Core、Services、Studio を一緒に更新してから、開いている Studio のタブをすべて読み込み直してください（デスクトップ版には 3 つとも同梱され、個別にインストールする場合は Studio v0.19.0 を Core v0.32.0 と Services v0.14.0 と組み合わせます）。
- ほかの Studio を登録している場合は、両方を更新してください。結果が未確認の回答は、送り直すのではなく、更新前に質問のある Studio で確認してください。

### 会話

- テキストだけのメッセージを送れなかった場合も、本文は会話に残ります。その行から「もう一度送る」「編集」「破棄」を選べます。
- 「分岐」の「比較」では、保存済みのメッセージを本文付きで表示します。Core の再起動中もタイムラインと選択はそのままです。

### ボタンとフォーム

- 操作が失敗した場合は、どの操作が失敗したかと、わかる場合はその理由を表示します。読み込みに失敗した場所から「再試行」でき、更新に失敗して前の結果を表示しているときは、そのことを明記します。

### サイドバー

- 登録先のスレッドも、親スレッドの下に子スレッドを並べて表示できます。スレッド一覧からの削除やアーカイブなどに失敗した場合は一覧の下に表示し、一覧を閉じているときは開くボタンに印を付けます。

### ほかの Studio を登録しているとき

- 「回答して再開」を選ぶと、登録先の Studio が質問を閉じた時点で、その質問が受信箱から消えます。送信結果は別に表示しないので、届いたかどうかわからないときは、質問のある Studio で確認してください。

### 右パネル、設定、分析

- 「Studio がディスクに残したファイル」は「設定」から「分析 > 保存領域」に移りました。削除する前に、対象の行を開いて実測サイズを確認できます。
- 「設定 > 接続」では、保存済みの接続先のそばに確認結果を表示し、サインインの状態や、エージェントが再開や作業フォルダーの変更をできるかどうかがわかります。応答を試した結果は別に表示します。
- 「分析 > スレッド別」では、期間を選ぶ操作の隣にある「順位」と「表」で表示を切り替えられます。広い画面では、幅の広い表をカード内で横にスクロールでき、スレッド名は一行で表示します。
- デスクトップ版の「Studio を終了」は「設定 > Studio > 起動と終了」に移りました。Core の設定では、誰が Core を起動したかがわかり、可能な場合は停止や再起動を選べます。

### 複数のタブ

- ブラウザーがデータを保持できる場合は、同じタブを読み込み直しても、未送信の会話本文、受信箱の書きかけの回答、テキストだけを送ったときの状態を復元できます。画像、ファイル、選んだパスは復元せず、別に開いたタブには書きかけの内容を共有しません。

CLI アーカイブとデスクトップ版には[サードパーティーの通知](development/third-party-notices.md)を同梱します。ダウンロードしたファイルを開く前に `SHA256SUMS` で確認してください。
