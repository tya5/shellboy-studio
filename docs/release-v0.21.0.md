# Studio v0.21.0

[日本語](#日本語)

## English

Changes since Studio v0.20.0.

- The desktop bundle includes Studio v0.21.0, Core v0.34.0, and Services v0.16.0. Use the same set when installing separately. The minimum Core version is v0.34.0 (native IPC 148; Core CLI contract 2).
- Quit Studio and [confirm Core has exited](https://github.com/tya5/shellboy/blob/v0.34.0/docs/guides/user-guide.md#stop-core-and-confirm-it-exited). Back up the entire Core data directory and any configuration stored elsewhere. Replace Core, Services, and Studio together, then reload every open Studio tab. The Core database stays at schema 108. Restore the pre-upgrade Core backup before running the old version again.
- If another Studio is enrolled, update both. Before updating, verify any unconfirmed remote answer on the Studio that owns the question rather than sending it again.
- For team deployments, update the Studio front and all team backends together; a new backend refuses connections from an older front.

### A Home of your own

- Ask in a conversation for a Home, and choose what it shows and in which order: questions waiting for your reply, today’s schedule of that Thread, and today’s usage. “Try Home” appears under the answer and opens it with your own data in place of the conversation. The message box stays, so you can ask for a change right away.
- Choose “Keep as Home” and Home appears in the navigation, on your phone too, and opens when you start Studio. A link, Back, or a notification still takes you where it points.
- To go back, open Settings > Home and choose “Restore default.”
- Those three sections are all a Home can show for now. You open questions and schedules from it; you do not answer or change them there. Home is not available with Team sign-in.

### Apps beside your conversation

- An App now opens as a tab next to your conversations. Open the list at the end of the tab strip and choose “Open to the right” from the App’s menu, or drag its tab to the right edge. You can then look at the App at full height and ask for changes at the same time. This needs a desktop-width window with room for both; Studio never splits the view by itself.
- The same menu has Reload, “Open standalone,” and the App’s errors, which you can send to its Thread. When an App has an error, its tab shows a circle with an exclamation mark. On a phone, the sign is at the top right, with the number of errors. “Apps” in the navigation still lists every App.
- When you choose a Thread while an App is shown, the App keeps its tab.
- What you typed into an App tab stays when the connection drops for a moment or Core restarts. After a restart, choose “Reopen” from the App’s menu to make it work again. This loads a new page, so copy any text you need first. An App opened with “Open standalone,” or placed by a layout, does not keep what you typed.
- App tabs are not restored when you reload Studio. Only the App in the address bar opens again, from its start.
- On a phone, an App fills the page between the header and the bottom menu. “Back” returns to the screen you came from, or to Apps, and leaves the App open. The menu at the top right has “Open tabs,” Reload, “Open standalone,” and “Close tab.” There is no side-by-side view on a phone.

### See it, then choose

- When an agent asks you to choose among two to four things that look different, each choice can show its picture. Press a picture to enlarge it, and choose with the row below it.
- A question can also hold a working App above its choices. The App starts once you select the question; if Studio selected it for you, press “Open app.” Buttons inside the App never answer the question, and you can still answer if the App does not open.
- Both work in the Inbox and under Decisions in the right panel. Questions from another Studio do not run Apps.
- An open question now shows its whole text, with links and lists. Before, you saw only its first line. Questions from another Studio still show only an excerpt.
- Your answer to a question with choices or fields now appears in the conversation in the words of the form, such as “Lunch” and “Pizza,” instead of `{"food":"pizza"}`. This includes earlier answers when Studio can read their question. “Copy message” still copies the original data.
- On a phone, a question you open from the Inbox now has the screen to itself. “Inbox” at the top takes you back to the list, and so does sending your answer.

### Your own keyboard shortcuts

- Settings > Shortcuts shows the keys Studio uses. To find what a key does, select “Press a key to search” and press it.
- Ask an agent for different keys, or for a whole set like the ones you know from another editor. Choose “Try shortcuts” under the answer to use them right away, then “Use these shortcuts” to keep them. “Restore default” in Settings > Shortcuts brings the standard keys back.
- A shortcut can be one key or two in a row: a character, Alt with a number, or Ctrl+X as the first of two. You can also ask for a key that opens the next question in your Inbox; it has none by default.
- Esc now moves from the message box to the conversation and keeps your draft.
- Studio’s shortcuts do not run while you type or while an App has the focus. Your own set does not apply to another Studio’s conversations and is not available with Team sign-in.

### First launch

- Studio starts in Japanese when your browser is set to Japanese, and in English otherwise. The language you choose in Settings > Appearance is kept in that browser. A language saved by an earlier version is kept too.
- After you save your first connection, “New thread” takes you straight to the message box. Before, you landed on an empty page.

### Conversations

- While a reply arrives, the conversation holds still for as long as you press a mouse button or a finger on it, then catches up. App links, file links, and copy buttons in the arriving reply now respond. A press held at the exact moment the reply finishes can still be lost.
- A group of tool calls you open stays open while the agent keeps working, and one you close stays closed.
- While the model is still writing a shell command, its row reads “Shell execution” with the terminal icon instead of the bare word `shell`.
- Studio does less work while a reply arrives.
- A question that another Thread sent with choices or fields now shows its “Request” caption and reply state.
- In Japanese, Threads without a name now read 名称未設定 or 未送信 instead of “Untitled” or “Unsent.” A few places, such as the Thread names on the Apps page, can still show the English word.
- If you go to another screen while a new Thread is being created, Studio no longer pulls you back to it.

### Apps, layouts, and appearance

- When you ask an agent for “a screen,” the bundled guide now tells it to make an App and put the link in its answer, rather than leave you an HTML file or a server to start.
- A message an App sends to its Thread is signed with the App’s title instead of a long ID, and the model sees that title too. The guide now tells agents to handle such messages as ordinary requests, and to ask you before deleting, publishing, or spending. Messages already saved keep the ID.
- An App opened with options is named by the words you chose, not by their internal values.
- An App opened with “Open standalone” now gives the browser its own name and icon, which Chrome needs to install it.
- Pages with many Apps or pictures no longer leave some of them unavailable until you reload. Studio now waits up to 10 seconds for each file instead of refusing it at once.
- An App made in Studio sometimes opened with “The backend failed” although its server had answered. Studio now uses that answer when the server states its length, or closes the connection normally at its end, with no need to rebuild the App. If an older App still shows the message, or its server sends `Transfer-Encoding`, which Studio now refuses, ask its agent to update the App’s server to match the bundled guide.
- When a layout file is refused, the notice names the entry and the field to correct. Pass that line to the agent that wrote it.
- Panels stacked in the right sidebar no longer cover each other; the sidebar scrolls.
- Panels placed side by side in a sidebar keep their headings. They share a row only while each has at least 260 px; the others move to the next row.
- The hint text in the message box follows your theme, so it stays readable on custom themes.
- One press of Esc closes only what is on top, so closing the quick settings no longer leaves Settings as well. Page shortcuts do not run while a menu or dialog is open.

CLI archives and desktop bundles include [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.21.0/docs/development/third-party-notices.md). Verify downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.20.0 からの変更点です。

- デスクトップ版には Studio v0.21.0、Core v0.34.0、Services v0.16.0 が同梱されます。個別にインストールする場合も同じ組み合わせを使ってください。必要な Core の最小バージョンは v0.34.0（ネイティブ IPC 148、Core CLI 契約 2）です。
- Studio を終了し、[Core が終了したことを確認](https://github.com/tya5/shellboy/blob/v0.34.0/docs/guides/user-guide.ja.md#core-を停止して終了を確認する)してから、Core のデータディレクトリ全体と、別の場所にある設定をバックアップしてください。Core、Services、Studio を一緒に入れ替え、開いている Studio のタブをすべて読み込み直してください。Core のデータベースはスキーマ 108 のままです。旧版に戻すときは、起動前に更新前の Core のバックアップを復元してください。
- ほかの Studio を登録している場合は、両方を更新してください。結果が未確認の回答は、送り直すのではなく、更新前に質問のある Studio で確認してください。
- チームで共有して使っている場合は、入口の Studio と、各メンバーの Studio をすべて同時に更新してください。新しい版は、古い入口からの接続を受け付けません。

### 自分用のホーム

- 会話で「ホームを作って」と頼めます。載せられるのは「未回答の質問」、そのスレッドの「今日の予定」、「今日の使用量」の 3 つで、どれをどの順に並べるかを選べます。回答の下の「ホームを試す」を押すと、会話の代わりに、自分のデータが入ったホームが表示されます。入力欄は残るので、そのまま直しを頼めます。
- 「ホームにする」を押すと、メニューに「ホーム」が加わり、次から Studio を起動したときに開きます。スマホでも同じです。リンクや通知、ブラウザーの戻る操作では、これまでどおりその行き先が開きます。
- 元に戻すには、「設定」の「ホーム」で「既定に戻す」を選びます。
- ホームから質問や予定を開けますが、回答や変更はそれぞれの画面で行います。チームのサインインを使う Studio では、ホームは利用できません。

### 会話の横にアプリを開く

- アプリが、会話と並ぶタブで開くようになりました。タブの列の右端にある一覧でアプリのメニューから「右に並べて開く」を選ぶか、タブを右端へドラッグすると、会話の横に並びます。アプリを見ながら、直してほしいところを頼めます。並べられるのは、両方が入る幅のあるデスクトップの画面だけです。自動で分割されることはありません。
- 同じメニューに「再読み込み」と「単独で開く」があります。アプリでエラーが起きると、タブに丸い「!」の印が出ます。スマホでは右上に、件数と一緒に出ます。メニューで内容を確かめて、関連付けられたスレッドに送れます。すべてのアプリは、これまでどおりメニューの「アプリ」に並びます。
- アプリを表示しているときに別のスレッドを選んでも、アプリのタブは残ります。
- 接続が一瞬切れたり、Core が再起動したりしても、タブで開いているアプリに入力した内容は消えません。再起動のあとは、アプリのメニューから「開き直す」を選ぶと、また使えるようになります。ページは新しく読み込まれるので、必要な文章は先にコピーしてください。「単独で開く」で開いたアプリと、レイアウトで配置したアプリでは、入力した内容は残りません。
- Studio を読み込み直すと、アプリのタブは元に戻りません。アドレスバーに表示されていたアプリだけが、最初の状態で開きます。
- スマホでは、アプリがヘッダーと下のメニューの間いっぱいに表示されます。「戻る」で前の画面か「アプリ」に戻っても、アプリは開いたままです。右上のメニューに「開いている一覧」「再読み込み」「単独で開く」「タブを閉じる」があります。スマホでは、会話と並べて表示することはできません。

### 見てから選べる質問

- 見た目の違う 2〜4 個の案から選ぶ質問で、選択肢ごとに絵を表示できるようになりました。絵を押すと拡大し、その下の行を押すと選べます。
- 選択肢の上で、アプリをそのまま動かせる質問もあります。アプリは、質問を選ぶと動き始めます。はじめから表示されていた質問では「アプリを開く」を押してください。アプリの中のボタンを押しても、質問への回答にはなりません。アプリが開かなくても回答できます。
- どちらも、受信箱と、右パネルの「判断」で使えます。別の Studio の質問では、アプリは動きません。
- 質問を開くと、リンクや箇条書きも含めて全文を読めます。これまでは最初の 1 行しか表示されませんでした。別の Studio の質問は、今回も抜粋だけです。
- 選択肢や入力欄のある質問に答えると、会話には `{"food":"pizza"}` ではなく、「昼食」「ピザ」のように回答欄の言葉で表示されます。以前の回答も、元の質問を読み取れれば同じように表示されます。メッセージをコピーすると、これまでどおり元のデータがコピーされます。
- スマホでは、受信箱で質問を選ぶと、その質問だけが画面に表示されます。上の「受信箱」を押すか、回答を送ると、一覧に戻ります。

### 自分用のショートカット

- 「設定」の「ショートカット」で、Studio のキー操作を確かめられます。「キーを押して検索」の欄を選んでキーを押すと、そのキーの働きを調べられます。
- キーの変更は、エージェントに頼めます。使い慣れたエディター風に、まとめて変えることもできます。回答の下の「ショートカットを試す」を押すとすぐに使え、「この設定を使う」で保存されます。元に戻すには、「設定」の「ショートカット」で「既定に戻す」を選びます。
- 割り当てられるのは、1 つのキーか、続けて押す 2 つのキーです。使えるのは、文字のキー、Alt と数字、2 つ続けるときの最初の Ctrl+X です。受信箱の「次の質問を開く」にもキーを割り当てられます。はじめは割り当てがありません。
- 入力欄で Esc を押すと、書きかけの本文を残したまま会話に移動します。
- 文字を入力している間と、アプリを操作している間は、Studio のショートカットは働きません。変更したキーは、別の Studio の会話では使えません。チームのサインインを使う Studio でも変更できません。

### 初回起動

- ブラウザーの言語が日本語なら、Studio は最初から日本語で開きます。それ以外の言語では英語です。「設定」の「外観」で選んだ言語は、そのブラウザーに保存されます。以前の版で保存された言語も、そのまま使われます。
- 最初の接続を保存したあと、「新しいスレッド」を押すと、すぐに入力欄が開きます。これまでは、何も選ばれていない会話の画面に移っていました。

### 会話

- 返信が届いている間も、会話の上でマウスのボタンや指を押しているうちは画面が動かず、離すと最新の位置に追いつきます。届いている途中の返信でも、アプリやファイルのリンク、コピーのボタンを押せるようになりました。ただし、返信が終わるちょうどその瞬間に押していると、反応しないことがあります。
- 開いたツールのまとまりは、エージェントが作業を続けても開いたままです。閉じたものは閉じたままです。
- モデルがシェルのコマンドを書いている途中の行は、`shell` という文字ではなく、ターミナルのアイコンと「シェルの実行」で表示されます。
- 返信が届いている間の余分な処理を減らしました。
- 選択肢や入力欄の付いた質問をほかのスレッドから受け取ったとき、「リクエスト」の表示と返信の状態が出るようになりました。
- 名前のないスレッドは、日本語の画面では「Untitled」「Unsent」ではなく「名称未設定」「未送信」と表示されます。「アプリ」の画面のスレッド名など、一部には英語が残ることがあります。
- 新しいスレッドを作っている間に別の画面へ移っても、作成後にそのスレッドへ引き戻されなくなりました。

### アプリ、レイアウト、表示

- 「画面を作って」と頼むと、エージェントがアプリを作り、回答にリンクを付けるよう、同梱のガイドで案内するようになりました。HTML ファイルだけを渡されたり、サーバーの起動を求められたりすることを減らすためです。
- アプリがスレッドに送ったメッセージには、長い ID の代わりにアプリの名前が付きます。この名前はモデルにも伝わります。エージェント向けのガイドでは、こうしたメッセージを普通の依頼として扱い、削除、公開、支払いの前には本人に確認するよう案内しています。保存済みのメッセージの表示は ID のままです。
- 項目を選んで開いたアプリの名前には、内部の値ではなく、選んだ項目の名前が付きます。
- 「単独で開く」で開いたアプリの名前とアイコンが、ブラウザーに伝わるようになりました。Chrome でアプリとしてインストールするために必要な情報です。
- アプリや画像の多い画面で、一部が読み込み直すまで表示されないことがありました。混み合っているときは、すぐに断らず、ファイルごとに最大 10 秒待つようにしました。
- Studio で作ったアプリを開くと、アプリのサーバーが応答しているのに「The backend failed」と表示されることがありました。サーバーが応答の長さを伝えているか、応答のあとで接続を正常に閉じていれば、その応答を使うようにしました。この場合、アプリを作り直す必要はありません。以前に作ったアプリでまだ表示されるときや、サーバーが `Transfer-Encoding` を送っているとき（今回から受け付けません）は、同梱のガイドに合わせてサーバーを直すよう、エージェントに頼んでください。
- レイアウトファイルが使えないとき、どの部分のどの項目を直せばよいかが通知に表示されます。その行を、作ったエージェントに伝えてください。
- 右サイドバーに縦に積んだパネルが重ならなくなりました。入りきらない分はスクロールして見られます。
- レイアウトでサイドバーに横並びに置いたパネルの見出しが、狭い幅でも消えなくなりました。1 枚に 260px 以上取れるときだけ横に並び、入らないパネルは次の段に移ります。
- 入力欄の案内の文字がテーマの色に合うようになり、カスタムテーマでも読みやすくなりました。
- Esc を 1 回押して閉じるのは、いちばん手前のものだけです。クイック設定を閉じたときに、設定画面まで閉じることはなくなりました。メニューやダイアログを開いている間、画面のショートカットは働きません。

CLI アーカイブとデスクトップ版には[サードパーティーの通知](https://github.com/tya5/shellboy-studio/blob/v0.21.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルを開く前に `SHA256SUMS` で確認してください。
