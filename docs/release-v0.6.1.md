# Studio v0.6.1

[日本語](#日本語)

## English

Studio v0.6.1 pairs with Core v0.19.0 (IPC 61), the same Core version as Studio v0.6.0.

### Changes since v0.6.0

- **Sent messages and replies settle without a reload (#154).** The saved message replaces its pending row, and **Composing** clears when the saved reply appears. Sending no longer causes the erroneous **Could not load the conversation** message. When a foreground shell holds a pending message, **Waiting for the shell to finish** explains the wait but is no longer a link. To move or stop the shell, use its row menu or details in **Activity**.
- **After compaction, earlier loaded conversation rows that belong in the current view appear without scrolling or reloading (#225).** The Working heading clears when Core reports the saved answer for that Turn.
- **Request lists say who answers whom (#206, #207, #213).** **Received** shows requests this Thread answers; **Sent** shows requests it sent. **Requests by recipient** groups pending requests by name. Answer requests under **You**; other named groups are read-only. In the **From → To** detail, an available Thread title links to its conversation. Named parties are plain text.
- **The macOS and Windows desktop ZIPs include Shellboy Services v0.1.0 tools and recipes (#218).** Studio adds the tools to the PATH of Core it starts, not to the PATH of Core already running. Ask a Thread to search the `recipes` Docs source. Studio does not configure or start these services.
- **Apps remain usable without a Thread title (#219).** Open an app or load more even if its owning Thread title cannot be read.
- **Schedule actions use the current Thread (#215).** The row menu and removal confirmation have not changed.
- **Analytics shows hourly values for Today and the rolling 24 hours (#188).** Longer periods use daily values. Overview, Tokens, Compaction, and By Thread use the same selected time window. Requests without recorded usage are listed as exclusions alongside the usage totals, not counted as zero.
- **Menus work inside the phone's Thread drawer (#224).** Thread actions and filters open inside the drawer. Pressing `Escape` closes only the open menu and returns focus to its trigger; the drawer stays open.
- **The status above the composer stays on one line again while tools run (#228).** Long tool descriptions end in an ellipsis; hover or focus to see the full text. The running tool count and elapsed time stay visible.
- **The [user guide](guides/user-guide.md) is updated in English and Japanese.** It covers downloads and Core pairing, the request tabs and party links, and where to find the bundled tools and recipes.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you start Core separately, use v0.19.0 for this Studio release. Core may migrate data on startup; there is no automatic downgrade.

### Verified

- On 2026-11-30 UTC, seven [exact-pair browser scenarios](https://github.com/tya5/shellboy-studio/issues/154#issuecomment-7266840511) passed on an earlier build of the hotfix with Core v0.19.0: idle, queued Turn, foreground shell, reconnect, compaction, scroll away and return, and streaming. On macOS arm64 with headless Chrome, rebuilt Studio, and a loopback test model, the live message sequence matched a fresh reload in all seven.
- The later hotfix branch passed [Ubuntu 22.04 exact-pair owner CI](https://github.com/tya5/shellboy-studio/actions/runs/46342634969). That run is separate from the seven browser scenarios and does not verify the final release build.

**Not verified:** The final tagged build, desktop package installation or upgrade, Windows and Linux browser behavior, physical devices, and use with real data or a live model provider.

## 日本語

Studio v0.6.1 は Core v0.19.0（IPC 61）と組み合わせます。Studio v0.6.0 と同じ Core です。

### v0.6.0 からの変更

- **再読み込みしなくても送信と応答の表示が切り替わります（#154）。** 保存したメッセージが送信待ちの行に置き換わり、保存した応答が表示されると **応答作成中** の表示が消えます。送信後に誤って会話を読み込めない旨が表示される問題を修正しました。**シェルの終わりを待っています** は、前面のシェルが送信を待たせていることを示す案内で、リンクではありません。シェルを裏に移すか停止するには、**動作** の行メニューまたは詳細を使います。
- **圧縮後も、現在の表示範囲に入る読み込み済みの会話行が、スクロールや再読み込みなしで表示されます（#225）。** Core がその Turn の保存済み回答を報告すると、作業中の見出しが消えます。
- **どちらが返答する依頼かがわかります（#206、#207、#213）。** **受けた依頼** はこのスレッドが返答する依頼、**出した依頼** はこのスレッドが送った依頼です。**宛先ごとの依頼** は返答待ちの依頼を宛先の名前ごとにまとめます。**あなた** 宛てには回答でき、ほかは閲覧のみです。詳細の **送信元 → 宛先** にスレッド名が表示されていれば、リンクから会話を開けます。名前で指定された相手にはリンクがありません。
- **macOS と Windows のデスクトップ ZIP に Shellboy Services v0.1.0 のツールとレシピが入ります（#218）。** ツールが PATH に追加されるのは Studio が起動した Core だけです。レシピを探すには、スレッドに Docs の `recipes` ソースを検索するよう頼みます。Studio はサービスの設定や起動を行いません。
- **スレッド名を読み込めなくてもアプリを使えます（#219）。** 所有スレッドの名前が取得できない場合でも、アプリを開いたり一覧の続きを読み込んだりできます。
- **スケジュールの操作は現在のスレッドを確認してから行います（#215）。** 行メニューと削除時の確認は変わりません。
- **分析では「今日」と直近 24 時間を時間別に表示します（#188）。** それより長い期間は日別です。概要、トークン、圧縮、スレッド別は、選択した同じ期間を表示します。使用量が記録されていないリクエストはゼロとして数えず、集計値のそばに対象外として表示します。
- **スマートフォンのスレッド一覧を開いたまま、メニューを操作できます（#224）。** スレッドの操作メニューやフィルターは一覧の内側で開きます。`Escape` を押すとメニューだけが閉じ、開いたボタンにフォーカスが戻ります。スレッド一覧は開いたままです。
- **ツールの実行中も、入力欄の上の状態表示が再び1行に収まります（#228）。** 長いツールの説明は末尾を省略し、マウスを重ねるかフォーカスを当てると全文を表示します。実行中のツール数と経過時間はそのまま表示されます。
- **[ユーザーガイド](guides/user-guide.md#日本語)を日英両方で更新しました。** 入手先と Core の組み合わせ、依頼タブと詳細のリンク、同梱のツールとレシピの場所を説明します。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は、この Studio には v0.19.0 を使います。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証済み

- 2026-11-30（UTC）、修正ブランチの途中のビルドと Core v0.19.0 の組み合わせで、[ブラウザー試験](https://github.com/tya5/shellboy-studio/issues/154#issuecomment-7266840511)が 7 件成功しました。待機中、Turn への送信待ち、前面のシェル、再接続、圧縮、末尾から離れて戻る操作、ストリーミングです。macOS arm64 のヘッドレス Chrome で、ビルドし直した Studio とループバックの試験用モデルを使い、すべてで再読み込み前後のメッセージの並びが一致しました。
- その後の修正ブランチは [Ubuntu 22.04 での Core との組み合わせ試験](https://github.com/tya5/shellboy-studio/actions/runs/46342634969)に合格しました。上記のブラウザー試験とは別で、最終リリースのビルドを検証したものではありません。

**未検証:** 最終タグのビルド、デスクトップ版のインストールと更新、Windows と Linux のブラウザーでの動作、物理デバイス、実データや実際のモデルプロバイダーでの利用。
