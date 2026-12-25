# Studio v0.18.0

[日本語](#日本語)

## English

Changes since Studio v0.17.0.

- Update Core, Services and Studio together. The desktop package includes all three. If you install them separately, pair Studio v0.18.0 with Core CORE_VERSION and Services SERVICES_VERSION. Core v0.30.x does not connect.
- After the update, reload every open Studio tab. A tab that was open before the update cannot show saved images.
- If another Studio is enrolled, update both. Before you update, settle any answer that is still unconfirmed with “Check outcome”. Between the old and new versions, “Check outcome” does not work.

### Conversation

- While the page stays open, the composer keeps what you typed, the images you attached and the path you chose when Core restarts.
- You can keep typing while a plain-text message is sending.
- From the moment you press Send, your message stays visible while Studio waits for the result, even if Core restarts. If the message is saved, the saved row takes its place. If Core refuses it, the text goes back into the composer, or the row says “Not sent” and offers “Send again” and “Discard”.
- After reconnecting, Studio checks unconfirmed messages, including messages with attachments. If Studio still cannot confirm a message, use “Check outcome” on its row to check again without resending. You can still send in another Thread unless Studio has no room to hold another message.
- The conversation now shows supported image files attached by a model if the files are still on disk. A paired phone can show them if it has permission to view files. Windows image paths with underscores now work in Markdown.
- Branch marks no longer disappear for a moment and come back when the page redraws.
- With no Thread selected, the empty status row under the empty conversation is gone.
- On a Thread run by an external agent, the context ring shows how much context the agent reports using and the size it reports. If either is missing, the ring says “Unknown”. Core’s summary settings are not offered on those Threads.

### Buttons and forms

- Actions shown only as words now look like text buttons. Every Retry has the same look and icon.
- A button whose action runs keeps its label and size; no “Saving” or “Reading running work…” line appears under it. While a form's action runs, its controls dim.
- You can now close sheets such as Trim and Remove connection while their actions are running, using Close or Escape; clicking outside closes only sheets that allow it. Closing a sheet does not cancel a change already sent. A failure that comes back after closing can appear in the bottom bar or on the screen where you started the action.
- When a failed Turn's row cannot offer an action, the action stays in its place and its reason shows when you point at it.
- On a phone, the row of a held message and the failed-Turn row show one or two buttons and put the rest in a menu. A tap anywhere on the bottom bar opens the status with its full text.

### Inbox

- When Core restarts, the status bar shows the connection change without adding an error box or shifting the lists in the sidebar or Inbox.
- While the page stays open, a half-written answer stays with its question when the connection drops, when Core restarts and when you leave the Inbox and come back. The question stays until Core closes it.
- A question you open right after Core restarts keeps its card, your text and the focus while Studio reads it again. Before, it could show “Reading” for a moment and the focus left the answer.
- In this Studio’s own Inbox, when Core does not take an answer, the question says “Answer not accepted” (or “Withdrawal not accepted”) once Studio has read the question again, instead of showing Core's message. When Studio cannot tell whether it was taken, it says so.
- Studio keeps up to 128 unsent answers; past that, it asks you to send or clear one. In the enrolled Studio’s Inbox, an answer that is too long shows “This answer is too long to send.”

### Sidebar

- In the All and Archive trees, child Threads no longer appear as top-level rows just because their parent is pinned or hasn’t loaded.
- A Thread that moves from one section to another moves in one step; it no longer shows twice or goes missing for a moment.
- Unread marks you set by hand are kept. Before, the oldest mark could be dropped when there were many.
- When a parent's child Threads fail to load, the failure line starts at the children's indent.

### Another Studio enrolled

These apply when you have enrolled another Studio, that is, a Studio on another computer whose Threads and questions you also see here.

- The sidebar's “Awaiting you” section stands below the search field, the filter and the New button, so they no longer move down when the sidebar first learns that another Studio is enrolled.
- The Inbox and sidebar show “Unavailable” or “Sign-in needed” as an icon beside the other Studio’s name. In the Inbox, its questions stay visible but cannot be used while that Studio is unreachable. If it requires sign-in, the questions are removed until you sign in again.

### Model picker

- The model picker keeps showing the last saved model while Core restarts.
- For a Thread run by an external agent, each model row shows the name the agent reports for it at the row's end, and the search finds a model by that name. Long model names wrap before the model ID has to break.

### Right panel, Settings and Analytics

- If a supported right-panel section fails to load while connected, Retry appears on its status line. It stays in place if the connection drops. A control that only a lost connection blocks points to the connection status in the status bar.
- In Large Threads, each row has the same columns: the check, the title, the archived word, the size and one Review action. If the title doesn’t have a separate action, pressing it toggles the row’s checkbox.
- Index settings show settings only. Look for index counts in Analytics and Storage. Counts Core does not report show “Not reported” instead of 0.

### Several tabs

- With two tabs running this version, one tab no longer undoes what you changed in the other, such as unread marks.
- If Core rejects one tab’s request for updates to questions for a specific recipient, only that tab refreshes its Inbox list. The other tabs keep working.

### Core pairing and verification

Requires Core CORE_VERSION (tag commit CORE_TAG_COMMIT) with an exact native IPC 136 match. The desktop packages include that Core, paired with Services SERVICES_VERSION, which needs Core’s CLI contract 2.

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.18.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.17.0 からの変更点です。

- Core、Services、Studio は一緒に更新してください。デスクトップ版には 3 つとも含まれています。個別にインストールする場合は、Studio v0.18.0 を Core CORE_VERSION と Services SERVICES_VERSION と組み合わせてください。Core v0.30.x には接続できません。
- 更新したら、開いている Studio のタブをすべて読み込み直してください。更新前から開いていたタブは、保存した画像を表示できません。
- ほかの Studio を登録している場合は、両方を更新してください。更新の前に、結果が未確認の回答は「結果を確認」で決着させてください。古い版と新しい版の間では、「結果を確認」が使えません。

### 会話

- ページを開いたままなら、Core が再起動しても、入力欄に書いた文、添付した画像、選んだパスは残ります。
- テキストだけのメッセージを送信している間も、入力を続けられます。
- 「送信」を押してから結果がわかるまで、途中で Core が再起動しても、メッセージは表示されたままです。保存されると、保存済みの行に切り替わります。Core が受け付けなかった場合は、文が入力欄に戻るか、その行に「送信できませんでした」と表示され、「もう一度送る」と「破棄」が出ます。
- 再接続後、Studio は添付の有無にかかわらず、未確認のメッセージの送信結果を調べます。それでも結果がわからなければ、その行の「結果を確認」で、送り直さずに再確認できます。Studio にもう 1 件のメッセージを保持する空きがあれば、別のスレッドでも送信できます。
- モデルが添付した画像ファイルは、対応する形式でディスクに残っていれば、会話に表示します。ペアリングしたスマートフォンでも、ファイルを表示する権限があれば見ることができます。アンダースコアを含む Windows の画像パスを Markdown で使えるようになりました。
- 枝分かれの印が、ページを描き直したときに一瞬消えて戻ることはなくなりました。
- スレッドを選んでいないとき、空の会話の下に出ていた空の状態の行はなくなりました。
- 外部エージェントが実行するスレッドでは、リングにエージェントが報告したコンテキストの使用量とサイズを表示します。どちらかがわからないときは「不明」と表示します。このようなスレッドには Core の要約設定を表示しません。

### ボタンとフォーム

- 文字だけで表示していた操作は、テキストボタンの見た目になりました。「再試行」はどこでも同じ見た目とアイコンです。
- 実行中のボタンはラベルと大きさを保ち、その下に「保存中」や「実行中の作業を取得中…」の行は出ません。フォームの操作を実行している間は、その入力部品が薄く表示されます。
- トリムや接続の削除では、操作中も「閉じる」や Esc でシートを閉じられます。外側を押して閉じる操作は、対応しているシートでのみ使えます。シートを閉じても、送信済みの変更は取り消されません。閉じた後に操作の失敗がわかった場合は、下のバーや、操作を始めた画面に表示されることがあります。
- 失敗したターンの行で使えない操作は、その場所に残り、指すと理由を表示します。
- スマートフォンでは、保留中のメッセージの行と失敗したターンの行は、ボタンを 1 つか 2 つにし、残りをメニューにまとめます。下のバーのどこを押しても、状態を全文で表示します。

### 受信箱

- Core が再起動すると、接続状態の変化はステータスバーに表示されます。サイドバーや受信箱にエラーの枠が追加されることはなく、一覧の位置もずれません。
- ページを開いたままなら、接続が切れても、Core が再起動しても、受信箱を離れて戻っても、書きかけの回答はその質問とともに残ります。質問は Core が閉じるまで残ります。
- Core の再起動直後に開いた質問は、Studio が読み直す間も、カード・入力中の文章・フォーカスがそのまま残ります。これまでは一瞬「読み込み中」と表示され、フォーカスが回答欄から外れることがありました。
- この Studio 自身の受信箱では、Core が回答を受け付けなかったときに、Studio が質問を読み直した後で「回答は受け付けられていません」（取り消しなら「取り消しは受け付けられていません」）と表示し、Core のメッセージは表示しません。受け付けられたかわからないときは、そう表示します。
- 未送信の回答は 128 件まで残せます。それを超えると、どれかを送るか消すように求めます。登録した Studio の受信箱では、回答が長すぎると「回答が長すぎて送れません。」と表示します。

### サイドバー

- 「すべて」と「アーカイブ」のツリーでは、親が固定されていたり、まだ読み込まれていなかったりしても、子スレッドが最上位に出ることはありません。
- あるセクションから別のセクションへ移るスレッドは一度に移り、一瞬 2 回表示されたり消えたりすることはなくなりました。
- 手で付けた未読の印は残ります。これまでは、印が多いと古いものから消えることがありました。
- 親スレッドの子を読み込めなかったときの失敗の行は、子の字下げの位置から始まります。

### ほかの Studio を登録しているとき

ほかの Studio（別のコンピューターの Studio で、そのスレッドや質問をここでも見られるもの）を登録しているときの変更です。

- サイドバーの「あなた待ち」のセクションは、検索欄・絞り込み・「新規」ボタンの下にあるため、ほかの Studio が登録されているとサイドバーが最初に認識したときも、これらは下に動きません。
- 受信箱とサイドバーでは、ほかの Studio の名前の横に「利用できません」または「サインインが必要です」のアイコンを表示します。その Studio に接続できない間も、受信箱の質問は表示されますが、操作はできません。サインインが必要な場合は、再びサインインするまで質問を表示しません。

### モデルの選択

- Core が再起動している間も、モデルの選択欄には最後に保存されたモデルが表示されたままです。
- 外部エージェントが実行するスレッドでは、モデルの行の端に、エージェントがそのモデルについて報告する名前を表示し、その名前でも検索できます。モデル名が長い場合は、まず名前を折り返し、それでも収まらないときだけモデル ID を途中で折り返します。

### 右パネル、設定、分析

- 右パネルの対応するセクションを接続中に読み込めなかった場合は、状態の行に「再試行」が出ます。接続が切れても「再試行」はその位置に残ります。接続が切れたことだけで使えない操作は、ステータスバーの接続の状態を示します。
- 「大きいスレッド」の行は、チェック、タイトル、アーカイブ済みの表示、大きさ、「確認」の操作の同じ列で並びます。タイトルに別の操作が割り当てられていない行では、タイトルを押すとチェックのオン・オフが切り替わります。
- インデックス設定には設定項目だけを表示します。インデックスの件数は分析とストレージで確認できます。Core が報告しない件数は、0 ではなく「報告なし」と表示します。

### 複数のタブ

- 2 つのタブでこの版を使っている場合、一方のタブがもう一方での変更（未読の印など）を元に戻すことはなくなりました。
- 特定の宛先への質問の更新を受け取る要求が Core に拒否された場合は、そのタブだけが受信箱の一覧を読み直します。ほかのタブはそのまま使えます。

### Core の組み合わせと検証

Core CORE_VERSION（タグのコミット CORE_TAG_COMMIT）とのネイティブ IPC 136 の完全一致が必要です。デスクトップ版には、この Core と Services SERVICES_VERSION を同梱します。この Services には Core の CLI 契約 2 が必要です。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.18.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.17.0...v0.18.0
