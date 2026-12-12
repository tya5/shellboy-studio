# Studio v0.12.0

[日本語](#日本語)

## English

Studio v0.12.0 pairs with [Shellboy Core v0.26.0](https://github.com/tya5/shellboy/releases/tag/v0.26.0) (IPC 110, exact match) and bundles [Shellboy Services v0.8.0](https://github.com/tya5/shellboy-services/releases/tag/v0.8.0) in the desktop packages.

### Changes since v0.11.0

- **Find large Threads and review cleanup options (#379).** Open **Analytics > Storage > History** to measure selected Threads or work through the list. You can stop a measurement pass and review what has finished. Open a Thread to review its history, export it, or choose an available archive, delete, or Trim action. The sizes shown are not estimates of how much disk space deletion will free.
- **Set up and use external agents (#380, #388, #394, #397, #403).** Add an external agent in **Settings > Connections**, check the connection, and try a reply separately. If connection settings change while an action is open, review the current settings before trying again. The Conversation picker shows the agent's models in the order it reports them, offers effort choices when available, and checks for models when you open an empty list. When an agent reports a known reason it could not finish, Studio explains it in plain language.
- **Keep features available with `--no-auth` (#398).** Turning off sign-in no longer turns off otherwise available Studio features, such as agent connection checks and supported image and file actions. The no-auth warning stays visible, and local-only actions still require a local setup.
- **See and open child Threads in the sidebar (#392, #393).** Collapsed parents again show how many direct children they have and whether a child is running. Expanding the parent loads its children, including after reconnecting.
- **Keep queued messages in order in Conversation (#395).** Notices from a new turn no longer jump past your pending message when it is saved.
- **Navigate on a phone without closing the drawer yourself (#396).** Choosing Conversation, Inbox, Apps, or another destination closes the drawer and shows the selected screen.
- **More stable Conversation rows (#402).** Messages stay **Queued** until they are taken up. **Writing** clears when an answer is saved, and the conversation keeps your place when you are reading older messages.
- **See how an external agent says it is signed in (#404).** See the agent's reported label, such as subscription or API key, in the **Check** result under **Settings > Connections**. If the agent provides no label, nothing is shown.

- **Consistent Thread activity (#407).** The Conversation and Thread list use the same activity state, so Conversation no longer reports processing while the Thread is waiting for background work.

Test and internal changes: #405 and #406 update startup and CI tests. #409 records the design-reuse investigation and shares usage label formatting, without a new UI or desktop shell. #412 moves Conversation viewport planning into shared UI code without a new setting or layout.

### Upgrade

Before upgrading, quit Studio and let Core finish shutting down. If you manage Core yourself, shut it down separately and upgrade Studio and Core together. Back up the entire Core data directory and any configuration stored outside it. Core upgrades the database from schema 90 to 92; the first start can take longer on large databases. To roll back, restore the pre-upgrade data and configuration before starting the older Core.

### Verification and notices

The CLI archives and desktop bundles include third-party license notices for Studio, Core, and Services. See the [notice requirements](development/third-party-notices.md).

## 日本語

Studio v0.12.0 は [Shellboy Core v0.26.0](https://github.com/tya5/shellboy/releases/tag/v0.26.0) に対応します（IPC 110 の完全一致が必要です）。デスクトップ版には [Shellboy Services v0.8.0](https://github.com/tya5/shellboy-services/releases/tag/v0.8.0) を同梱します。

### v0.11.0 からの変更点

- **容量の大きいスレッドを探して整理できます（#379）。** **Analytics > Storage > History** から、選んだスレッドや一覧全体の容量を計測できます。途中で止めても、計測済みの結果を確認できます。スレッドごとに履歴の確認やエクスポートを行い、利用できるアーカイブ、削除、Trim を選べます。表示される容量は、削除で空くディスク容量の見積もりではありません。
- **外部エージェントを設定して会話で使えます（#380、#388、#394、#397、#403）。** **Settings > Connections** で外部エージェントを追加し、接続確認と返信の試行を別々に行えます。操作中に接続設定が変わった場合は、現在の設定を確認してからやり直せます。会話のモデル選択にはエージェントが報告した順にモデルが並び、対応していれば推論の強さも選べます。一覧が空の状態で開くと、モデルを確認します。エージェントが返信を完了できなかった理由を報告した場合は、Studio が分かりやすい文で表示します。
- **`--no-auth` でも利用できる機能はそのまま使えます（#398）。** サインインを無効にしても、エージェントへの接続確認や、対応している画像・ファイル操作まで無効にはなりません。認証なしの警告は引き続き表示され、ローカル専用の操作にはローカル環境が必要です。
- **サイドバーで子スレッドを確認して開けます（#392、#393）。** 親スレッドを折りたたんでいても、直下の子スレッド数と、実行中の子があるかが分かります。再接続後も、親を展開すると子スレッドが表示されます。
- **会話で送信待ちのメッセージの順序が安定します（#395）。** メッセージが保存されたときに、新しいターンのお知らせがそのメッセージを追い越すことがなくなります。
- **スマートフォンで移動先を選ぶとメニューが閉じます（#396）。** 会話、Inbox、Apps などを選ぶと、引き出しメニューが閉じて選んだ画面が表示されます。
- **会話の表示位置が安定します（#402）。** 処理が始まるまではメッセージを送信待ちに表示し、回答が保存されたら「作成中」の表示を終了します。過去のメッセージを読んでいるときも、会話の更新で読んでいる位置がずれないようにします。
- **外部エージェントの認証方法を確認できます（#404）。** サブスクリプションや API キーなど、エージェントが報告した表示名を **Settings > Connections** の接続確認結果に表示します。報告がなければ何も表示しません。

- **スレッドの動作状態がそろいます（#407）。** 会話とスレッド一覧が同じ状態を参照するため、バックグラウンド処理を待っている間に会話だけが処理中と表示されることはありません。

テストと内部変更：#405 と #406 は起動・CI テストの変更です。#409 は設計の再利用に関する調査と使用量ラベルの書式の共通化で、新しい UI やデスクトップシェルは追加していません。#412 は会話の表示範囲とスクロール位置の計算を共通化した内部変更で、設定やレイアウトは変わりません。

### 更新時

更新前に Studio を終了し、Core の終了処理が終わるまで待ってください。Core を別途管理している場合はご自身で終了し、Studio と Core を対応するバージョンへ同時に更新してください。Core のデータディレクトリ全体と、その外に置いた設定をバックアップしてください。Core はデータベースのスキーマを 90 から 92 に更新します。大きなデータベースでは初回起動に時間がかかることがあります。元に戻す場合は、古い Core を起動する前に更新前のデータと設定を復元してください。

### 検証とライセンス通知

CLI アーカイブとデスクトップ版には Studio、Core、Services のサードパーティライセンス通知を同梱します。詳しくは[ライセンス通知の要件](development/third-party-notices.md)を参照してください。
