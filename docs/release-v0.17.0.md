# Studio v0.17.0

[日本語](#日本語)

## English

Changes since Studio v0.16.0.

- Studio v0.17.0 requires Core v0.30.0 or later with native IPC 132; Core v0.30.1 is recommended, because Core v0.30.0 can stop the Turns of Threads run by an external agent. Update Core and Studio together; the desktop packages already include Core v0.30.1 and Services v0.12.0.

### Conversation

- An open conversation no longer keeps the CPU busy while nothing happens. With a Work group in the conversation, Studio redrew the conversation on every display frame even when nothing changed; it now draws only when something changes.
- Work lists held messages in the order you sent them, oldest first, which is the order Core delivers them. The held-messages row above the composer shows the newest one.
- The sidebar menu, the status row, the composer and Work's Stop everything offer the same Stop and Retry for a Thread. Before, a recovering Thread could offer Retry in the status row but not in the menu, and a waiting Thread could offer Stop in the menu but not in Work.

### Threads run by an external agent

- With Services v0.12.0, a message you send while a Claude Code Thread is working reaches the agent in that Turn. Before, it was held until the Turn ended.
- On such a Thread the composer no longer shows the context ring, and Thread settings no longer offer the automatic summary threshold and target. Core does not summarize these Threads, and the ring compared the agent's total billed input with that threshold, so it was nearly always full. The Usage tab in the right panel still shows the Thread's usage. A lost connection or a Core restart no longer makes the ring or the two settings appear or disappear.

### Sidebar and Inbox

- With no other Studio enrolled, the sidebar no longer shows a foldable “This Studio” row above Pinned, All and Archive. With an enrolled Studio, each Studio's name is a level above its own sections, which are indented under it. The list shows Loading until Studio knows whether another Studio is enrolled, so the sidebar keeps its form once it appears.
- After a Core restart, the “Awaiting you” marks in the sidebar, the Inbox's questions with their Thread names, the selected question and a half-written answer stay on screen until the restarted Core answers. Meanwhile Answer and Withdraw are blocked and point to the connection status in the status bar instead of showing a message under them. When the questions for you fail to load, the Inbox offers Retry.
- The mark on a folded parent that a Thread below needs you follows the questions in the Inbox, so the two agree. The sidebar's “Awaiting you” section also lists the questions of archived Threads, as the Inbox does.
- Analytics, the rolling overview, Apps and reply recipients show a Thread's name even when that Thread is not among the rows the sidebar has loaded.
- Set parent lists Threads in its own pages with Show more, so any Thread that is not archived can be chosen as the parent, not only those the sidebar has loaded.
- In Large Threads, Archive also archives the Thread's child Threads, and its note says so.

### Model picker

- The Thread model picker and the default-model and embedding choosers in Settings show one heading per connection, in your configured order, with the number of models it lists. Each model is one full-width row with a check on the chosen one, in the order the connection gives. A connection that is still answering or that failed says so under its own heading, and a screen reader announces a failure with the connection's name. The other connections' rows stay usable.
- The picker keeps one size from opening to closing, so arriving lists and notices no longer move the search field. When you open it again, the lists it already received show at once and are replaced connection by connection as the new answers arrive. When a list arrives above the row you are on, that row stays where it is.
- The arrow keys move through the rows while the focus stays in the search field. Enter chooses the row you reached, or uses the name you typed.
- The picker stays inside the visible part of the window, also on a phone with the keyboard open. The Settings choosers open downward or upward, whichever has room; before, with many models their search field could be above the window. Settings no longer waits for every connection before showing models.
- Escape closes the picker even when the control that had the focus went away, for example the effort field while its change is saved.
- After you choose a default model or an embedding model in Settings, the keyboard focus returns to the chooser's button, so the next Tab continues from there. Before, it fell to the top of the page.

### Connection

- After a Core restart, Studio no longer reports Core as unreachable on every tab, clearing their live output, because one tab still held a request from the earlier Core.

### Settings

- The open Thread's model picker, its Thread settings and Rename Thread in the header keep working after Core updates the Thread index or applies the retention policy. Before, they refused changes until you reopened the Thread.

### Right panel and Analytics

- A count says how much of its list has been read. A list that has not been read yet shows no count, and a list read only in part that holds nothing yet shows “0+”, also on the held-messages row. A lost connection or a failed refresh no longer changes a count.
- For you shows Loading while the Thread's children are still loading, instead of a lower bound such as “1+”, and keeps its state while Direct children loads more. The Decisions badge is the sum of For you and Requests received as they are shown.
- In Analytics, the Events column of the detailed usage table shows a lower bound such as “3+” until all usage is read, like its Summary column. Before, it showed an exact number that could still grow.
- A metric's note, such as the cache rate's note on what it excludes, shows on its own line under the value, so the metric's name no longer wraps over several lines.

### For agents

- An App can give its headings the look of Studio's sidebar section headings with the `sb-group-label` class from `/_shellboy/ui.css`. The App guide shows how.

### Core pairing and verification

Requires Core v0.30.0 or later with an exact native IPC 132 match. [Core v0.30.1](https://github.com/tya5/shellboy/releases/tag/v0.30.1) (tag commit `95c3db1bd9ecc4f698ad05fd138e393114abdd32`) is recommended and is the Core the desktop packages include, paired with [Services v0.12.0](https://github.com/tya5/shellboy-services/releases/tag/v0.12.0).

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.17.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.16.0 からの変更点です。

- Studio v0.17.0 には、ネイティブ IPC 132 の Core v0.30.0 以降が必要です。Core v0.30.0 では外部エージェントが実行するスレッドのターンが止まることがあるため、Core v0.30.1 をおすすめします。Core と Studio を一緒に更新してください。デスクトップ版には Core v0.30.1 と Services v0.12.0 が同梱されています。

### 会話

- 何も起きていないときに、開いている会話が CPU を使い続けることはなくなりました。会話に作業のまとまりがあると、何も変わらなくても表示のフレームごとに会話を描き直していました。今は何かが変わったときだけ描きます。
- 作業は、保留中のメッセージを送った順（古い順）に並べます。これは Core が届ける順です。入力欄の上の保留中のメッセージの行は、最新のメッセージを表示します。
- サイドバーのメニュー、状態の行、入力欄、作業の「すべて止める」は、スレッドに対して同じ停止と再試行を示します。これまでは、復旧中のスレッドで状態の行には再試行があるのにメニューにはなかったり、待機中のスレッドでメニューには停止があるのに作業にはなかったりしました。

### 外部エージェントが実行するスレッド

- Services v0.12.0 では、Claude Code のスレッドの作業中に送ったメッセージが、そのターンのうちにエージェントに届きます。これまではターンが終わるまで保留されていました。
- このようなスレッドでは、入力欄にコンテキストのリングを表示せず、スレッド設定にも自動要約のしきい値と目標を表示しなくなりました。Core はこれらのスレッドを要約しません。リングはエージェントの課金対象の入力の合計をそのしきい値と比べていたため、ほとんど常にいっぱいでした。右パネルの使用量タブでは、引き続きスレッドの使用量を確認できます。接続が切れたり Core が再起動したりしても、リングと 2 つの設定が現れたり消えたりすることはありません。

### サイドバーと受信箱

- ほかの Studio を登録していないときは、サイドバーの「ピン留め」「すべて」「アーカイブ」の上に、折りたためる「この Studio」の行を表示しなくなりました。ほかの Studio を登録しているときは、Studio ごとの名前がそのセクションより 1 つ上の階層になり、セクションはその下に字下げして並びます。ほかの Studio を登録しているかがわかるまで一覧は「読み込み中」を表示するため、表示された後でサイドバーの形は変わりません。
- Core の再起動後も、サイドバーの「あなた待ち」の印、受信箱の質問とそのスレッド名、選んでいる質問、書きかけの回答は、再起動した Core が応答するまで画面に残ります。その間「回答」と「取り下げ」は使えず、下にメッセージを出す代わりに、ステータスバーの接続の状態を示します。あなたへの質問を読み込めなかったときは、受信箱に「再試行」を表示します。
- 折りたたんだ親スレッドの、下のスレッドがあなたを待っていることを示す印は、受信箱の質問に従うため、両者が一致します。サイドバーの「あなた待ち」のセクションにも、受信箱と同じく、アーカイブしたスレッドの質問を表示します。
- 分析、ローリングの概要、アプリ、返信の宛先は、サイドバーが読み込んだ行にないスレッドでも名前を表示します。
- 「親を設定」は、スレッドを独自のページで「さらに表示」とともに一覧するため、サイドバーが読み込んだスレッドだけでなく、アーカイブしていないどのスレッドも親に選べます。
- 「大きいスレッド」のアーカイブは、スレッドの子スレッドも一緒にアーカイブし、その注記にもそう書いています。

### モデルの選択

- スレッドのモデルの選択と、設定の既定のモデルと埋め込みの選択は、接続ごとに見出しを 1 つ、設定した順に表示し、その接続が示すモデルの数を添えます。モデルは接続が示す順に 1 つずつ幅いっぱいの行で表示し、選んだ行にチェックが付きます。まだ応答していない接続や失敗した接続は、その見出しの下にそのことを表示し、スクリーンリーダーは失敗を接続の名前とともに読み上げます。ほかの接続の行はそのまま使えます。
- 選択の画面は開いてから閉じるまで同じ大きさを保つため、一覧や通知が届いても検索欄が動かなくなりました。もう一度開くと、受け取り済みの一覧をすぐに表示し、新しい応答が届いた接続から順に入れ替えます。いま選んでいる行より上に一覧が届いても、その行は動きません。
- フォーカスを検索欄に置いたまま、矢印キーで行を移動できます。Enter は、矢印キーで移った行を選ぶか、入力した名前を使います。
- 選択の画面は、スマートフォンでキーボードを開いているときも、画面の見えている範囲に収まります。設定の選択の画面は、空きのある方向（下または上）に開きます。これまではモデルが多いと検索欄が画面の上にはみ出すことがありました。設定は、すべての接続の応答を待たずにモデルを表示します。
- フォーカスのあった部品がなくなった場合（推論の強さの欄を保存している間など）も、Escape で選択の画面を閉じられます。
- 設定で既定のモデルや埋め込みのモデルを選ぶと、キーボードのフォーカスは選択のボタンに戻り、次の Tab はそこから進みます。これまではページの先頭に戻っていました。

### 接続

- Core の再起動後、1 つのタブが以前の Core への要求を持っていたために、すべてのタブで Core に接続できないと表示してライブの出力を消すことはなくなりました。

### 設定

- Core がスレッドのインデックスを更新したり保持の方針を適用したりした後も、開いているスレッドのモデルの選択、スレッド設定、ヘッダーの「スレッドの名前を変更」がそのまま使えます。これまではスレッドを開き直すまで変更を拒否していました。

### 右パネルと分析

- 数は、その一覧をどこまで読んだかを示します。まだ読んでいない一覧には数を表示せず、一部だけ読んでまだ何もない一覧は、保留中のメッセージの行でも「0+」と表示します。接続が切れたり更新に失敗したりしても、数は変わりません。
- 「あなたへの依頼」は、スレッドの子をまだ読み込んでいる間、「1+」のような下限ではなく「読み込み中」と表示し、「直接の子スレッド」をさらに読み込んでいる間も状態を保ちます。判断のバッジは、表示している「あなたへの依頼」と「受けた依頼」の合計です。
- 分析の詳細な使用量の表で、イベントの列は、すべての使用量を読み終えるまで「3+」のような下限で表示します（要約の列と同じです）。これまでは、まだ増える可能性のある数を正確な数として表示していました。
- 指標の注記（キャッシュ率の対象外についての注記など）は、値の下の別の行に表示します。指標の名前が何行にも折り返されることはなくなりました。

### エージェント向け

- アプリは、`/_shellboy/ui.css` の `sb-group-label` クラスで、見出しを Studio のサイドバーのセクション見出しと同じ見た目にできます。アプリのガイドに使い方を載せています。

### Core の組み合わせと検証

Core v0.30.0 以降とのネイティブ IPC 132 の完全一致が必要です。おすすめは [Core v0.30.1](https://github.com/tya5/shellboy/releases/tag/v0.30.1)（タグのコミット `95c3db1bd9ecc4f698ad05fd138e393114abdd32`）で、デスクトップ版にはこの Core を [Services v0.12.0](https://github.com/tya5/shellboy-services/releases/tag/v0.12.0) と組み合わせて同梱します。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.17.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.16.0...v0.17.0
