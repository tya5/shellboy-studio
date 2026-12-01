# Studio v0.7.2 (draft)

[日本語](#日本語)

## English

Core v0.20.0 (IPC 71) is the current Studio main baseline and the proposed pairing for v0.7.2. Publishing requires user approval and verification of the final release cut.

### Changes since v0.7.1

- **Activity counts and status no longer wait for excerpts (#240).** Activity shows the counts and rows from the accepted Work result first. Message excerpts fill in as they become available.
- **Activity and shell controls use the same shell state (#242).** For shells in the current Run, Activity and the shell controls use the same accepted Work status to determine which actions are available. The selected shell's output stays visible after it leaves the active Work list; this does not promise immediate updates to foreground status.
- **Connect a model service uses one form in personal and team mode (#220).** Choose a provider, enter an endpoint if needed and an API key, test the connection, choose a model, then save. Testing does not save the configuration or credentials.
- **Desktop guide setup follows the selected Core owner (#227).** The current owner's guide registration attempt finishes before desktop readiness is reported, even if the attempt reports a warning. If the owner changes before a pending write is sent, Studio does not send that write to the replacement owner.

- **Core management keeps work visible during refresh (#245).** Owner hints trigger a refresh without clearing the last accepted rows. **Stop Core** sends immediately; **Restart owner** still asks for confirmation when work is running.
- **The sidebar uses accepted Thread summaries for its Active section (#247).** Those summaries determine which Threads appear in Active.
- **Team mode supports OIDC sign-in (#246).** OIDC is a sign-in alternative to trusted-proxy identity and works with the existing forward-auth resolver for owner assignment.
- **Received requests show their reply state in Conversation (#244).** A request shows whether it is awaiting a reply, replied to, or withdrawn. Replied requests link to the reply when Studio has the reply state. With Core v0.20.0, a received request may show no reply state when the conversation first opens if its saved reply is in a different Thread from the request. Full coverage requires a released Core containing [Core #522](https://github.com/tya5/shellboy/issues/522) and verification on that exact Studio/Core pair.

- **Branches keeps deep links and expansion in sync with the current family (#250).** The graph waits for matching History before showing new paths. Show stays disabled while the graph view is being prepared.
- **The recovery bar explains what to do even when Retry is unavailable (#252).** It shows the saved reason and applicable controls above the composer, including Stop and the option to change the Thread’s model. It explains when Retry is unavailable and that a new message continues the Thread.
- **Sidebar, Analytics, and pane controls are easier to read and use (#255).** Sidebar band labels and localized dates and counts are more consistent, resize handles are easier to see, and scrolling the Work sheet does not scroll the layer beneath it.
- **Copy a message or a code block in Conversation (#256).** Message Copy copies the saved Markdown source; code-block Copy copies only its contents.
- **A live answer stays below the message it answers (#257).** Messages held for later delivery remain below the answer, and saving replaces the live rows without moving the exchange.
- **Desktop Quit moves to Settings > Core (#258).** It no longer appears in the status bar and asks for confirmation before quitting.
- **Analytics > Threads bars start at the same position and share a scale (#261).** Long names no longer shift the bars; the full name is available on hover or focus.
- **Two scripted checks wait for the right signals (#249, #253).** The headless browser check uses Chrome’s readiness signals, and the Windows named-ask History test waits for the real owner’s Run to end.

### Pending release inclusion

- **Pending: Simpler Apps, Analytics, and Awaiting you screens (#254).** Apps shows tabs only when an app is open and hides redundant IDs; Analytics puts weights behind Adjust weights; Awaiting you leads with the empty state when nothing awaits.
- **Pending: Bundle Shellboy Services v0.3.0 in the desktop app (#260).** Adds `shellboy-acp` and `shellboy-editor` to desktop packages and documents how to point Zed to the bundled bridge.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you start Core separately, use the version specified in the final, approved release notes. Core may migrate data on startup; there is no automatic downgrade.

### Verification

See the corresponding Issues for focused verification and [acceptance validation](validation/acceptance.md) for recorded scope and limitations. No real IdP or Zed acceptance is claimed. Desktop tests cover owner replacement before a guide write starts; same-instance epoch rollover on a real desktop remains unverified. Final release artifacts, installed upgrades, and all-platform acceptance are not verified by this draft. Run release CI and package checks on the exact release commit.

## 日本語

現在の Studio main は Core v0.20.0（IPC 71）を基準としており、v0.7.2 でもこの組み合わせを予定しています。公開には、最終リリース候補の検証とユーザーの承認が必要です。

### v0.7.1 からの変更

- **Activity の件数や状態を、抜粋の読み込みを待たずに表示します（#240）。** 受理した Work の結果から件数と行を先に表示し、メッセージの抜粋は取得でき次第追加します。
- **Activity とシェル操作が同じシェル状態を参照します（#242）。** 現在の Run のシェルについて、Activity とシェル操作は同じ受理済みの Work 状態を使って、利用できる操作を判断します。選択中のシェルが実行中の Work 一覧から外れても出力は表示したままになりますが、前面状態が即座に更新されるとは限りません。
- **個人モードとチームモードで、モデルサービスへの接続に共通のフォームを使います（#220）。** プロバイダーを選び、必要に応じてエンドポイントを指定し、API キーを入力します。接続をテストしてモデルを選んでから保存します。テストでは設定や認証情報を保存しません。
- **デスクトップ版のガイド設定は、選択中の Core オーナーに対して行います（#227）。** 現在のオーナーへのガイド登録処理が終わってから、デスクトップ版の準備完了を通知します。登録処理が警告を返した場合も同様です。書き込みの送信前にオーナーが切り替わった場合、その書き込みを切り替え先には送りません。

- **Core の管理画面は更新中も作業一覧を表示します（#245）。** オーナーからの通知で更新し、直前に受理した一覧は消しません。**Core を停止** はすぐに停止を要求します。作業が実行中の場合、**オーナーを再起動** では引き続き確認します。
- **サイドバーの Active 欄は、受理した Thread の要約に従います（#247）。** どの Thread を Active 欄に表示するかは、その要約に基づいて決まります。
- **チームモードで OIDC サインインを使えます（#246）。** 信頼済みプロキシによる認証の代わりに OIDC でサインインできます。オーナーの割り当てには既存の Forward Auth リゾルバーを引き続き使えます。
- **会話で受け取った依頼の返信状態を表示します（#244）。** 返信待ち、返信済み、取り下げ済みの状態を表示し、返信済みと確認できた依頼からは返信に移動できます。Core v0.20.0 では、受け取った依頼とは別の Thread に返信が保存されていると、会話を最初に開いたときに返信状態が表示されない場合があります。すべての場合に対応するには、[Core #522](https://github.com/tya5/shellboy/issues/522) を含む Core のリリースと、その Studio・Core の組み合わせでの検証が必要です。

- **Branches のディープリンクと表示範囲の拡張が、現在の分岐関係に従います（#250）。** グラフに新しい経路を表示するのは、対応する History を取得してからです。グラフの表示を準備している間は、表示ボタンを無効にします。
- **再試行できないときも、復旧バーで次にできることがわかります（#252）。** 入力欄の上に保存済みの理由と、停止や Thread のモデル変更など、その場で使える操作を表示します。再試行できない場合はその旨を示し、新しいメッセージで Thread を続けられることも案内します。
- **サイドバーや Analytics の表示とペイン操作を改善しました（#255）。** サイドバーの区分ラベルと日付・件数の言語別表記を揃え、サイズ変更ハンドルを見やすくしました。Work シートをスクロールしても背後はスクロールしません。
- **会話のメッセージやコードブロックをコピーできます（#256）。** メッセージは保存済みの Markdown 原文を、コードブロックはその内容だけをコピーします。
- **生成中の回答は、回答先のメッセージの下に表示されます（#257）。** 後で配信する保留メッセージは回答より下に並び、保存時もやり取りの位置は変わりません。
- **デスクトップ版の終了操作を「設定 > Core」に移しました（#258）。** ステータスバーからは取り除き、終了前に確認します。
- **Analytics の Threads では、棒の開始位置と尺度を揃えます（#261）。** 長い名前でも棒の位置はずれず、マウスを重ねるかフォーカスすると名前全体を確認できます。
- **2 件のスクリプトテストが実際の通知を待ちます（#249、#253）。** ヘッドレスブラウザーのテストは Chrome の準備完了を、Windows の名前付き依頼の履歴テストは実オーナーの Run 終了を待ちます。

### リリースへの収録待ち

- **収録待ち：Apps、Analytics、「あなたの対応待ち」の表示を整理します（#254）。** Apps はアプリを開いたときだけタブを表示し、名前と重複する ID は省きます。Analytics の重み設定は折りたたみ、対応待ちがなければ空の状態を最初に表示します。
- **収録待ち：デスクトップ版に Shellboy Services v0.3.0 を同梱します（#260）。** `shellboy-acp` と `shellboy-editor` をパッケージに追加し、同梱のブリッジを Zed で指定する方法を案内します。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は、承認済みの最終リリースノートで指定されたバージョンを使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

変更ごとの検証は対象 Issue を、検証範囲と制約は[受け入れ検証](validation/acceptance.md)を参照してください。実際の IdP や Zed での受け入れ確認は行っていません。デスクトップ版のテストでは、ガイドの書き込み開始前にオーナーが切り替わる場合を確認しています。同一インスタンス内での世代の切り替わりは、実機では未確認です。この下書きは、最終リリース成果物、インストール済み環境からの更新、全プラットフォームでの受け入れを証明するものではありません。リリース CI とパッケージ検証は、リリース用コミットそのもので実行してください。
