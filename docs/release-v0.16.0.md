# Studio v0.16.0

[日本語](#日本語)

## English

Changes since Studio v0.15.1.

- Studio v0.16.0 requires Core v0.29.0 (native IPC 131). Update Core and Studio together; the desktop packages already include Core v0.29.0.

### Conversation

- The rows above the composer no longer appear, disappear or push the conversation up. The Thread's status and its held messages are two fixed rows above the composer, and queued messages show as compact rows instead of full messages. Notices that used to mount above the composer (an unconfirmed send, a failed send, an image problem, a stop that is still settling) now show in these rows. The alert strip between the header and the conversation is gone: its alerts show in the bottom band or in the place they belong to ([#539](https://github.com/tya5/shellboy-studio/issues/539), [#547](https://github.com/tya5/shellboy-studio/issues/547), [#552](https://github.com/tya5/shellboy-studio/issues/552)).
- The status row, the held-messages row, the composer and the bottom bar follow one spacing rule, and their open controls (›) line up. The left sidebar, the conversation and the right panel share one bottom band; between 900 and 1179 px wide, the right panel's toggle sits in that band instead of a row of its own ([#544](https://github.com/tya5/shellboy-studio/issues/544), [#550](https://github.com/tya5/shellboy-studio/issues/550), [#569](https://github.com/tya5/shellboy-studio/issues/569), [#572](https://github.com/tya5/shellboy-studio/issues/572)).
- A message body is shown formatted from the start; it no longer appears as plain text first ([#579](https://github.com/tya5/shellboy-studio/issues/579)).
- A reply being written appears at its place in the conversation as soon as Core announces it, without an extra history read ([#538](https://github.com/tya5/shellboy-studio/issues/538), [#562](https://github.com/tya5/shellboy-studio/issues/562)).
- An image inside a message keeps a fixed box, so the message no longer changes height when the image loads. An image that fails to load shows its alt text in the same box ([#582](https://github.com/tya5/shellboy-studio/issues/582)).
- The Conversation header keeps a long Thread title on one line, ending with an ellipsis. Its status mark is centred on the title ([#542](https://github.com/tya5/shellboy-studio/issues/542), [#570](https://github.com/tya5/shellboy-studio/issues/570)).
- On desktop, “Branch or rewind from here” is an icon button beside Copy, with its name in a tooltip ([#543](https://github.com/tya5/shellboy-studio/issues/543)).

### Threads run by an external agent

- Each tool the agent runs shows as its own row in the tool group, titled by the call's description, else its main argument (such as the command or file path), else the tool name. The row shows completed once its result is saved, with no exit code. Opening it shows the saved result in the same output box as a shell, and the full command with Copy when Core has it ([#571](https://github.com/tya5/shellboy-studio/issues/571)).
- While the agent works, text written after its tool calls streams as it arrives. Before, it appeared only when the Turn ended. The text of pending messages in Work no longer blanks while Work refreshes ([#529](https://github.com/tya5/shellboy-studio/issues/529)).
- When an agent's Turn fails, recovery shows Core's reason: the input is not supported, the agent stopped (with its stop reason), or an agent error (with its code). After the agent refuses by its own policy, Retry is not offered ([#566](https://github.com/tya5/shellboy-studio/issues/566)).

### Recovery

- The recovery details show the code, the reason and the next action as separate rows, instead of one run-together line ([#549](https://github.com/tya5/shellboy-studio/issues/549)).
- The Rescue conversation uses your language, and shows held messages as one fixed row instead of a banner above the composer ([#553](https://github.com/tya5/shellboy-studio/issues/553), [#555](https://github.com/tya5/shellboy-studio/issues/555)).

### Sidebar, Inbox and right panel

- In Studio v0.15.1, For you in the right panel and the questions for you in the Inbox always failed to load, and the question counts in the sidebar and on Inbox stayed empty. They load again ([#584](https://github.com/tya5/shellboy-studio/issues/584)).
- Question counts come from one place, so the sidebar, the Inbox badge and the Inbox “You” divider agree. A count that is not fully read shows as a lower bound, such as “1+ need you” on a collapsed parent ([#558](https://github.com/tya5/shellboy-studio/issues/558)).
- The Decisions tab is no longer blank when there is nothing to decide, and its badge also counts the requests this Thread owes a reply to ([#546](https://github.com/tya5/shellboy-studio/issues/546)).
- A held message's Cancel no longer shows “Could not confirm the current state” during every Work refresh, and For you no longer shows Loading on every re-read ([#530](https://github.com/tya5/shellboy-studio/issues/530)).
- In the right panel, text cut short by an ellipsis shows in full in a tooltip on hover and focus. Section heading counts line up in one column ([#541](https://github.com/tya5/shellboy-studio/issues/541), [#551](https://github.com/tya5/shellboy-studio/issues/551)).
- Short titles of direct children stay on one line at 1280 px ([#568](https://github.com/tya5/shellboy-studio/issues/568)).
- The side panels can be widened as long as the conversation keeps its minimum width; the fixed 420 and 480 px limits are gone. A saved width that no longer fits is shown narrower and kept ([#540](https://github.com/tya5/shellboy-studio/issues/540)).
- An App placed in the left sidebar has its own section frame, and the collapsed left sidebar no longer shows layout Apps at full size ([#575](https://github.com/tya5/shellboy-studio/issues/575), [#581](https://github.com/tya5/shellboy-studio/issues/581)).

### Settings and Instructions

- Settings, Instructions and storage cleanup stay usable while they re-read: rows no longer switch to “Reading” and buttons are no longer disabled each time. If the values changed meanwhile, Core refuses the change and Studio shows it ([#532](https://github.com/tya5/shellboy-studio/issues/532)).
- In Thread Settings, a new working folder now shows as soon as Core answers ([#531](https://github.com/tya5/shellboy-studio/issues/531)).
- Editing Instructions shows its Save button and the remove confirmation again. Turning a layer on or off, editing it and removing it fail with a conflict shown in place when the layer was changed elsewhere ([#536](https://github.com/tya5/shellboy-studio/issues/536), [#537](https://github.com/tya5/shellboy-studio/issues/537)).
- In Appearance, theme files and layout files are sections where you choose one row, marked with a check. The listed files stay when a re-read fails. The user guide describes layout files ([#557](https://github.com/tya5/shellboy-studio/issues/557)).
- A custom theme file that only changes colours no longer makes the header taller ([#556](https://github.com/tya5/shellboy-studio/issues/556), [#561](https://github.com/tya5/shellboy-studio/issues/561)).
- Quitting Studio from Settings > Core no longer leaves the page showing “Connecting to Core” ([#528](https://github.com/tya5/shellboy-studio/issues/528)).

### Phone and accessibility

- On a phone, the open sidebar drawer no longer shows a horizontal scrollbar under its list ([#583](https://github.com/tya5/shellboy-studio/issues/583)).
- With touch, conversation row buttons and menu items are 44 px high. At 390 px the recovery reason is no longer squeezed to a few characters ([#548](https://github.com/tya5/shellboy-studio/issues/548), [#559](https://github.com/tya5/shellboy-studio/issues/559)).
- Each screen has one main landmark and one page heading, and sidebar groups and Thread rows are named by the text they show, so screen readers and voice control match what you see. Headings follow one outline with no skipped levels, and the left sidebar's resize handle sits inside the sidebar landmark ([#559](https://github.com/tya5/shellboy-studio/issues/559), [#564](https://github.com/tya5/shellboy-studio/issues/564)).

### For agents

- Studio's agent guide (layouts, Apps and Studio's rules for agents) is in the `studio` docs source, so agents find it with `shellboy docs search` ([#573](https://github.com/tya5/shellboy-studio/issues/573)).
- An old copy of the agent guide that earlier Studio versions left in the data folder (`studio/agent-guide.md`) is removed when Studio starts, so an older Thread no longer reads an outdated guide ([#578](https://github.com/tya5/shellboy-studio/issues/578)).

### Core pairing and verification

Requires an exact native IPC 131 match with [Core v0.29.0](https://github.com/tya5/shellboy/releases/tag/v0.29.0) (tag commit `7a39fca3cf931f4b6a89d1b6289fabe1acf0ac33`). Desktop packages pair it with [Services v0.11.0](https://github.com/tya5/shellboy-services/releases/tag/v0.11.0).

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.16.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.15.1 からの変更点です。

- Studio v0.16.0 には Core v0.29.0（ネイティブ IPC 131）が必要です。Core と Studio を一緒に更新してください。デスクトップ版には Core v0.29.0 が同梱されています。

### 会話

- 入力欄の上の行が、現れたり消えたり、会話を押し上げたりしなくなりました。スレッドの状態と保留中のメッセージは、入力欄の上の 2 つの固定の行に表示し、送信待ちのメッセージはメッセージ全体ではなく 1 行ずつ表示します。これまで入力欄の上に現れていた通知（確認できていない送信、送信の失敗、画像の問題、完了待ちの停止）は、これらの行に表示します。ヘッダーと会話の間に出ていた警告の帯はなくなり、警告は下部の帯かそれぞれ関係する場所に表示します（[#539](https://github.com/tya5/shellboy-studio/issues/539)、[#547](https://github.com/tya5/shellboy-studio/issues/547)、[#552](https://github.com/tya5/shellboy-studio/issues/552)）。
- 状態の行、保留中のメッセージの行、入力欄、下部のバーの間隔が 1 つの規則にそろい、開くためのボタン（›）の位置もそろいました。左のサイドバー、会話、右パネルは 1 本の下部の帯を共有します。幅 900〜1179 px では、右パネルの切り替えボタンが専用の行ではなくこの帯に入ります（[#544](https://github.com/tya5/shellboy-studio/issues/544)、[#550](https://github.com/tya5/shellboy-studio/issues/550)、[#569](https://github.com/tya5/shellboy-studio/issues/569)、[#572](https://github.com/tya5/shellboy-studio/issues/572)）。
- メッセージの本文は最初から整形して表示します。先にプレーンテキストで表示されることはなくなりました（[#579](https://github.com/tya5/shellboy-studio/issues/579)）。
- 書き込み中の返答は、Core が通知した時点で会話の中の位置に表示します。履歴を読み直す必要はなくなりました（[#538](https://github.com/tya5/shellboy-studio/issues/538)、[#562](https://github.com/tya5/shellboy-studio/issues/562)）。
- メッセージ内の画像は決まった大きさの枠に表示するため、画像を読み込んだときにメッセージの高さが変わらなくなりました。読み込めなかった画像は、同じ枠に代替テキストを表示します（[#582](https://github.com/tya5/shellboy-studio/issues/582)）。
- 会話のヘッダーは、長いスレッド名を 1 行に収め、末尾を省略して表示します。状態のマークはタイトルの中央にそろえます（[#542](https://github.com/tya5/shellboy-studio/issues/542)、[#570](https://github.com/tya5/shellboy-studio/issues/570)）。
- デスクトップでは、「ここから分岐または巻き戻し」がコピーの隣のアイコンボタンになり、名前はツールチップで表示します（[#543](https://github.com/tya5/shellboy-studio/issues/543)）。

### 外部エージェントが実行するスレッド

- エージェントが実行するツールは、ツールのまとまりの中に 1 つずつ行として表示します。行の名前は呼び出しの説明、なければ主な引数（コマンドやファイルのパスなど）、なければツール名です。結果が保存されると完了と表示し、終了コードは表示しません。行を開くと、保存された結果をシェルと同じ出力の枠に表示し、Core が全文を持っている場合はコマンドの全文とコピーを表示します（[#571](https://github.com/tya5/shellboy-studio/issues/571)）。
- エージェントの作業中、ツール呼び出しの後に書かれたテキストが届いた順に表示されます。これまではターンが終わるまで表示されませんでした。作業の一覧を更新している間に、保留中のメッセージのテキストが消えることもなくなりました（[#529](https://github.com/tya5/shellboy-studio/issues/529)）。
- エージェントのターンが失敗したとき、復旧の画面に Core が示す理由を表示します。入力を受け付けられない、エージェントが停止した（停止の理由付き）、エージェントのエラー（エラーコード付き）のいずれかです。エージェントが自身の方針で拒否した場合は、再試行を表示しません（[#566](https://github.com/tya5/shellboy-studio/issues/566)）。

### 復旧

- 復旧の詳細は、コード、理由、次の操作を 1 行につなげず、別々の行に表示します（[#549](https://github.com/tya5/shellboy-studio/issues/549)）。
- 救出用の会話は利用者の言語で表示し、保留中のメッセージは入力欄の上の帯ではなく 1 つの固定の行に表示します（[#553](https://github.com/tya5/shellboy-studio/issues/553)、[#555](https://github.com/tya5/shellboy-studio/issues/555)）。

### サイドバー、受信箱、右パネル

- Studio v0.15.1 では、右パネルの「あなたへの依頼」と受信箱のあなた宛ての依頼が常に読み込めず、サイドバーと受信箱の依頼の数も表示されませんでした。再び読み込めるようになりました（[#584](https://github.com/tya5/shellboy-studio/issues/584)）。
- 質問の数は 1 か所から求めるため、サイドバー、受信箱のバッジ、受信箱の「あなた」の区切りの数が一致します。すべてを読み込んでいない数は「1+ 件があなたを待っています」のように下限として表示します（折りたたんだ親など）（[#558](https://github.com/tya5/shellboy-studio/issues/558)）。
- 判断タブは、判断することがないときも空白になりません。バッジは、このスレッドが返答すべき依頼も数えます（[#546](https://github.com/tya5/shellboy-studio/issues/546)）。
- 保留中のメッセージの取り消しが、作業の一覧を更新するたびに「現在の状態を確認できませんでした」と表示されることはなくなりました。「あなた宛て」も、読み直すたびに「読み込み中」になることはなくなりました（[#530](https://github.com/tya5/shellboy-studio/issues/530)）。
- 右パネルで省略表示になったテキストは、ポインターを合わせたときやフォーカスしたときにツールチップで全文を表示します。セクションの見出しの数は 1 列にそろえます（[#541](https://github.com/tya5/shellboy-studio/issues/541)、[#551](https://github.com/tya5/shellboy-studio/issues/551)）。
- 幅 1280 px で、直下の子スレッドの短いタイトルが折り返されなくなりました（[#568](https://github.com/tya5/shellboy-studio/issues/568)）。
- サイドパネルは、会話が最小の幅を保てる範囲で広げられます。420 px と 480 px の固定の上限はなくなりました。保存した幅が収まらない場合は、狭めて表示し、保存した値はそのまま残します（[#540](https://github.com/tya5/shellboy-studio/issues/540)）。
- 左のサイドバーに置いたアプリは独自のセクションの枠で囲まれます。左のサイドバーを折りたたんだとき、レイアウトのアプリが元の大きさのまま表示されることはなくなりました（[#575](https://github.com/tya5/shellboy-studio/issues/575)、[#581](https://github.com/tya5/shellboy-studio/issues/581)）。

### 設定と指示

- 設定、指示、ストレージの整理は、読み直している間も使えます。そのたびに行が「読み込み中」になったり、ボタンが無効になったりすることはなくなりました。その間に値が変わっていた場合は、Core が変更を拒否し、Studio がそれを表示します（[#532](https://github.com/tya5/shellboy-studio/issues/532)）。
- スレッド設定で、新しい作業フォルダを Core の応答後すぐに表示します（[#531](https://github.com/tya5/shellboy-studio/issues/531)）。
- 指示の編集で、保存ボタンと削除の確認が再び表示されます。レイヤーのオン・オフ、編集、削除は、別の場所でそのレイヤーが変更されていた場合、競合としてその場に表示します（[#536](https://github.com/tya5/shellboy-studio/issues/536)、[#537](https://github.com/tya5/shellboy-studio/issues/537)）。
- 外観で、テーマファイルとレイアウトファイルは、1 つの行を選ぶセクションになり、選んだ行にチェックが付きます。読み直しに失敗しても、一覧のファイルは残ります。ユーザーガイドにレイアウトファイルの説明を追加しました（[#557](https://github.com/tya5/shellboy-studio/issues/557)）。
- 色だけを変えるテーマファイルで、ヘッダーが高くなることはなくなりました（[#556](https://github.com/tya5/shellboy-studio/issues/556)、[#561](https://github.com/tya5/shellboy-studio/issues/561)）。
- 設定 > Core から Studio を終了したとき、画面が「Core に接続しています」のまま残ることはなくなりました（[#528](https://github.com/tya5/shellboy-studio/issues/528)）。

### スマートフォンとアクセシビリティ

- スマートフォンで開いたサイドバーの一覧の下に、横スクロールバーが表示されなくなりました（[#583](https://github.com/tya5/shellboy-studio/issues/583)）。
- タッチ操作では、会話の行のボタンとメニューの項目の高さを 44 px にします。幅 390 px で、復旧の理由が数文字に押しつぶされることはなくなりました（[#548](https://github.com/tya5/shellboy-studio/issues/548)、[#559](https://github.com/tya5/shellboy-studio/issues/559)）。
- 各画面にメインのランドマークとページの見出しを 1 つずつ置き、サイドバーのグループとスレッドの行は表示しているテキストで名前を付けます。スクリーンリーダーや音声操作で、見えているとおりに扱えます。見出しはレベルを飛ばさない 1 つの階層にそろえ、左のサイドバーの幅を変える境界はサイドバーのランドマークの中に置きます（[#559](https://github.com/tya5/shellboy-studio/issues/559)、[#564](https://github.com/tya5/shellboy-studio/issues/564)）。

### エージェント向け

- Studio のエージェント向けガイド（レイアウト、アプリ、エージェント向けの Studio の規則）を `studio` のドキュメントソースに入れたため、エージェントが `shellboy docs search` で見つけられます（[#573](https://github.com/tya5/shellboy-studio/issues/573)）。
- 以前の Studio がデータフォルダーに残したエージェント向けガイドの古いコピー（`studio/agent-guide.md`）は、Studio の起動時に削除されます。古いスレッドが更新されないガイドを読むことはなくなりました（[#578](https://github.com/tya5/shellboy-studio/issues/578)）。

### Core の組み合わせと検証

[Core v0.29.0](https://github.com/tya5/shellboy/releases/tag/v0.29.0)（タグのコミット `7a39fca3cf931f4b6a89d1b6289fabe1acf0ac33`）とのネイティブ IPC 131 の完全一致が必要です。デスクトップ版では [Services v0.11.0](https://github.com/tya5/shellboy-services/releases/tag/v0.11.0) と組み合わせます。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.16.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.15.1...v0.16.0
