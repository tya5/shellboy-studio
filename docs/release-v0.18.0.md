# Studio v0.18.0

[日本語](#日本語)

## English

Changes since Studio v0.17.0.

- Studio v0.18.0 requires Core CORE_VERSION with native IPC 136. Core v0.30.x does not connect. Update Core and Studio together; the desktop packages include Core CORE_VERSION and Services SERVICES_VERSION.

### Conversation

- The composer keeps what you typed, the images you attached and the path you chose when Core restarts.
- You can keep typing while a message is being sent. A message Core refused puts its text back, or its row offers Send again and Discard; the row says “Not sent” instead of “Message could not be confirmed”.
- Images a model attached by itself now show in the conversation. Before, they showed “Image could not be shown”. Saved images also show on a paired phone.
- Branch marks no longer disappear for a moment and come back when the page redraws.
- With no Thread selected, the empty status row under the empty conversation is gone.
- On a Thread run by an external agent, the composer shows the context ring again, filled by the amount the agent itself reports as used of its context. When the agent reports nothing, the ring says Unknown. Thread settings of such a Thread no longer offer the summary length.

### Buttons and forms

- Actions shown only as words now look like buttons, and every Retry has the same look with its icon.
- A button whose action runs keeps its label and size; no “Saving” or “Reading running work…” line appears under it. While a form's action runs, its controls dim.
- A dialog always closes with its close button, Escape or a press outside. If its action fails after it closed, the failure shows in the bottom bar.
- When a failed Turn's row cannot offer an action, the action stays in its place and its reason shows when you point at it.
- On a phone, the row of a held message and the failed-Turn row show one or two buttons and put the rest in a menu, so no label is cut. A tap anywhere on the bottom bar opens the status with its full text.

### Inbox

- A half-written answer stays with its question when the connection drops, when Core restarts and when you leave the Inbox and come back. The question stays until Core closes it.
- A question you open right after Core restarts keeps its card, your text and the focus while Studio reads it again. Before, it could show “Reading” for a moment and the focus left the answer.
- When Core does not take an answer, the question says “Answer not accepted” (or “Withdrawal not accepted”) once Studio has read the question again, instead of showing Core's message. When Studio cannot tell whether it was taken, it says so.
- Studio keeps up to 128 unsent answers; past that, it asks you to send or clear one. An answer longer than Core accepts says “This answer is too long to send.”

### Sidebar

- A child Thread shows under its parent in All and Archive, also when its parent is pinned or not yet loaded. Before, it could show as a top-level row.
- A Thread that moves from one section to another moves in one step; it no longer shows twice or goes missing for a moment.
- Unread marks you set by hand are kept. Before, the oldest mark could be dropped when there were many.
- When a parent's child Threads fail to load, the failure line starts at the children's indent.

### Another Studio enrolled

These apply when you have enrolled another Studio, that is, a Studio on another computer whose Threads and questions you also see here.

- The sidebar's “Awaiting you” section stands below the search field, the filter and the New button, so they no longer move down when the other Studio first answers.
- When the other Studio is unavailable or needs sign-in, an icon named “Unavailable” or “Sign-in needed” stands beside its name in the Inbox and in the sidebar, and its questions stay in place. Before, a notice above them pushed them down.

### Model picker

- For a Thread run by an external agent, each model row shows the name the agent reports for it at the row's end, and the search finds a model by that name.

### Right panel, Settings and Analytics

- When a right-panel section fails to load, its status line offers Retry. A control that only a lost connection blocks points to the connection status in the status bar.
- In Large Threads, each row has the same columns: the check, the title, the archived word, the size and one Review action. Pressing the title checks the row.
- A count of the Thread index that Core does not report shows “Not reported” instead of 0.

### Several tabs

- With two tabs open, one tab no longer undoes what you changed in the other, such as unread marks.
- When Core refuses one tab's request, only that tab reloads; the other tabs keep working.

### Core pairing and verification

Requires Core CORE_VERSION (tag commit CORE_TAG_COMMIT) with an exact native IPC 136 match. The desktop packages include that Core, paired with Services SERVICES_VERSION.

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.18.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.17.0 からの変更点です。

- Studio v0.18.0 には、ネイティブ IPC 136 の Core CORE_VERSION が必要です。Core v0.30.x には接続できません。Core と Studio を一緒に更新してください。デスクトップ版には Core CORE_VERSION と Services SERVICES_VERSION を同梱します。

### 会話

- Core が再起動しても、入力欄に書いた文、添付した画像、選んだパスは残ります。
- メッセージを送っている間も入力を続けられます。Core が受け付けなかったメッセージは、文が入力欄に戻るか、その行に「もう一度送る」と「破棄」が出ます。その行は「送信を確認できませんでした」ではなく「送信できませんでした」と表示します。
- モデルが自分で添付した画像も会話に表示します。これまでは「画像を表示できません」と表示していました。保存した画像は、ペアリングしたスマートフォンでも表示します。
- 枝分かれの印が、ページを描き直したときに一瞬消えて戻ることはなくなりました。
- スレッドを選んでいないとき、空の会話の下に出ていた空の状態の行はなくなりました。
- 外部エージェントが実行するスレッドでは、入力欄にコンテキストのリングを再び表示します。リングは、エージェント自身が報告するコンテキストの使用量で満ちます。エージェントが何も報告しないときは「不明」と表示します。このようなスレッドのスレッド設定には、要約の長さも表示しなくなりました。

### ボタンとフォーム

- 文字だけで表示していた操作もボタンの見た目になり、「再試行」はどこでもアイコン付きの同じ見た目です。
- 実行中のボタンはラベルと大きさを保ち、その下に「保存中」や「実行中の作業を取得中…」の行は出ません。フォームの操作を実行している間は、その入力部品が薄く表示されます。
- ダイアログは、閉じるボタン、Escape、外側を押すことで必ず閉じます。閉じた後で操作が失敗したときは、下のバーに表示します。
- 失敗したターンの行で使えない操作は、その場所に残り、指すと理由を表示します。
- スマートフォンでは、保留中のメッセージの行と失敗したターンの行は、ボタンを 1 つか 2 つにし、残りをメニューにまとめるため、ラベルが切れません。下のバーのどこを押しても、状態を全文で表示します。

### 受信箱

- 書きかけの回答は、接続が切れても、Core が再起動しても、受信箱を離れて戻っても、その質問とともに残ります。質問は Core が閉じるまで残ります。
- Core の再起動直後に開いた質問は、Studio が読み直す間も、カード・入力中の文章・フォーカスがそのまま残ります。これまでは一瞬「読み込み中」と表示され、フォーカスが回答欄から外れることがありました。
- Core が回答を受け付けなかったときは、Studio が質問を読み直した後に「回答は受け付けられていません」（取り消しなら「取り消しは受け付けられていません」）と表示し、Core のメッセージは表示しません。受け付けられたかわからないときは、そう表示します。
- 未送信の回答は 128 件まで残せます。それを超えると、どれかを送るか消すように求めます。Core が受け付ける長さを超える回答には「回答が長すぎて送れません。」と表示します。

### サイドバー

- 「すべて」と「アーカイブ」では、親が固定されていても、まだ読み込まれていなくても、子スレッドを親の下に表示します。これまでは最上位の行として表示されることがありました。
- あるセクションから別のセクションへ移るスレッドは一度に移り、一瞬 2 回表示されたり消えたりすることはなくなりました。
- 手で付けた未読の印は残ります。これまでは、印が多いと古いものから消えることがありました。
- 親スレッドの子を読み込めなかったときの失敗の行は、子の字下げの位置から始まります。

### ほかの Studio を登録しているとき

ほかの Studio（別のコンピューターの Studio で、そのスレッドや質問をここでも見られるもの）を登録しているときの変更です。

- サイドバーの「あなた待ち」のセクションは、検索欄・絞り込み・「新規」ボタンの下にあるため、ほかの Studio が最初に応答したときにそれらが下に動くことはなくなりました。
- ほかの Studio が使えないときやサインインが必要なときは、受信箱とサイドバーでその名前の横に「利用できません」または「サインインが必要です」という名前のアイコンを表示し、その質問は動きません。これまでは上に出る通知がそれらを押し下げていました。

### モデルの選択

- 外部エージェントが実行するスレッドでは、モデルの行の端に、エージェントがそのモデルについて報告する名前を表示し、その名前でも検索できます。

### 右パネル、設定、分析

- 右パネルのセクションを読み込めなかったときは、その状態の行に「再試行」を表示します。接続が切れたことだけで使えない操作は、ステータスバーの接続の状態を示します。
- 「大きいスレッド」の行は、チェック、タイトル、アーカイブ済みの表示、大きさ、「確認」の操作の同じ列で並びます。タイトルを押すと、その行にチェックが付きます。
- Core が報告しないスレッドのインデックスの数は、0 ではなく「報告なし」と表示します。

### 複数のタブ

- 2 つのタブを開いているとき、一方のタブがもう一方での変更（未読の印など）を元に戻すことはなくなりました。
- Core が 1 つのタブの要求を拒否したときは、そのタブだけを読み込み直し、ほかのタブはそのまま使えます。

### Core の組み合わせと検証

Core CORE_VERSION（タグのコミット CORE_TAG_COMMIT）とのネイティブ IPC 136 の完全一致が必要です。デスクトップ版にはこの Core を Services SERVICES_VERSION と組み合わせて同梱します。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.18.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.17.0...v0.18.0
