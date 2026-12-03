<!--
Release cut checklist: #281 is pending landing; rebase onto main after it
lands. Verify the final cut with Core v0.22.0 and bundled Services v0.5.0
before publication.
-->

# Studio v0.9.0

[日本語](#日本語)

## English

Studio v0.9.0 pairs with Core v0.22.0 (tag `v0.22.0`, commit `5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c`). Desktop packages bundle [Shellboy Services v0.5.0](https://github.com/tya5/shellboy-services/releases/tag/v0.5.0) (tag commit `9b9f009356146cb087a120c0a8558331ac866a02`).

The detailed startup progress view (#272) follows in the next release, Studio v0.9.1.

### Changes since v0.8.0

- **Desktop startup shows progress, not a troubleshooting screen (#269).** While Core is starting normally, Studio shows what it is doing. Troubleshooting and Retry appear only when startup actually fails or Core exits before it is ready.
- **Find every child Thread under its expanded parent (#259).** Expanding a parent loads its own child pages, including older or re-parented Threads outside the loaded top-level pages. Use Show more in that group for further children. Collapsed parents do not fetch children. The Show more styling follow-up (#275) is not included.
- **A fresh desktop installation opens connection setup on first launch (#278).** Studio starts with an empty configuration instead of creating an example connection. Existing configurations are left untouched: a `proxy` placeholder created by an earlier version remains until you delete it separately in Settings or with `config unset`.
- **Import your `config.toml` directly from Settings (#277).** No edits are needed. Import merges the named connections and fields the file supplies, including `default_connection` and `default_model` when set in the file. Settings go through Core's own configuration writer, with no separate Studio allowlist. This includes headers, `ssl_verify`, `shell.executable`, `extra_instructions`, and per-connection settings. API keys still come from the key store or environment, not from the imported file. The preview lists every proposed change and still asks for confirmation if a change affects how existing credentials are routed. Confirm to apply the changes in one atomic batch. If Core refuses, nothing is applied; Studio shows Core's reason and the field when Core names it. A leading UTF-8 BOM is accepted, and TOML syntax errors report the line and column.
- **Pending landing — Concurrent desktop opens reuse the running Studio instance (#281).** Studio releases its running-lock probe before starting the instance, fixing a `WouldBlock` error that could occur when opening Studio concurrently.
- **Desktop Quit lets the managed Core finish safely (#270).** If Core is still starting, quitting Studio leaves startup work running in the background and defers shutdown until Core is ready. Desktop Quit, TERM or HUP on macOS and Linux, and shutdown or sign-out on Windows use the same graceful shutdown path for the Core that Studio started. Studio does not stop a separately managed Core or force-stop a draining Core. Studio confirms a clean stop only after the child exits successfully and Core reports a successful stop for the same instance; otherwise it records the outcome as unconfirmed.

### Upgrade

Quit Studio and let Core finish shutting down before upgrading. If you manage Core separately, shut it down yourself. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. If you run Core separately with Studio v0.9.0, use Core v0.22.0. Core may migrate data at startup; there is no automatic downgrade.

### Verification

**Hosted CI:** [Run 47012158433](https://github.com/tya5/shellboy-studio/actions/runs/47012158433) ran on the earlier candidate `1ebb63d`. The three exact-pair owner jobs passed against Core v0.22.0 on Linux, macOS, and Windows. The Linux Checks job separately verified the pinned Services v0.5.0 assets; the owner acceptance jobs did not test Core with bundled Services. That run does not verify the final cut or the tagged release packages.

**Real-machine checks still pending:** Startup on the work PC, Windows sign-out and shutdown, and importing settings on Windows.

## 日本語

Studio v0.9.0 と組み合わせるのは Core v0.22.0（タグ `v0.22.0`、コミット `5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c`）です。デスクトップ版には [Shellboy Services v0.5.0](https://github.com/tya5/shellboy-services/releases/tag/v0.5.0)（タグのコミット `9b9f009356146cb087a120c0a8558331ac866a02`）を同梱します。

詳しい起動進捗の表示（#272）は、次のリリースの Studio v0.9.1 で追加予定です。

### v0.8.0 からの変更

- **デスクトップの通常起動中は、トラブルシューティングではなく進捗を表示します（#269）。** Core の起動中は、何を処理しているかを表示します。起動に失敗した場合、または準備が整う前に Core が終了した場合にのみ、トラブルシューティングと再試行を表示します。
- **親 Thread を展開して、すべての子 Thread をたどれます（#259）。** 親ごとに子 Thread をページ単位で読み込むため、親を付け替えた古い Thread など、読み込み済みの最上位ページにない子も表示できます。続きはそのグループ内の「さらに表示」から読み込みます。折りたたんだ親の子は取得しません。「さらに表示」の見た目の改善（#275）は今回の対象外です。
- **新規インストールしたデスクトップ版を初めて起動すると、接続設定が開きます（#278）。** Studio はサンプル接続を作らず、空の設定で起動します。既存の設定は変更しません。以前のバージョンで作成されたサンプル接続 `proxy` は、設定画面または `config unset` で別途削除するまで残ります。
- **設定画面から `config.toml` をそのままインポートできます（#277）。** ファイルを事前に編集する必要はありません。インポートでは、ファイルに記載された接続と項目だけを追加・更新します。`default_connection` と `default_model` も、ファイルに記載されている場合に更新します。ヘッダー、`ssl_verify`、`shell.executable`、`extra_instructions`、接続ごとの設定も含め、Studio 独自の許可リストではなく Core の設定書き込み処理で検証します。API キーは引き続きキーストアまたは環境変数から取得し、インポートするファイルからは読み込みません。プレビューには変更予定の項目がすべて表示され、既存の認証情報の送信先や送信方法が変わる場合は、従来どおり確認が必要です。適用を確定すると、すべての変更を一括で書き込みます。Core が拒否した場合は何も適用せず、Core が返した理由と、項目名が示された場合はその名前を表示します。先頭に UTF-8 BOM があっても読み込めます。TOML の構文エラーには行番号と列番号を表示します。
- **取り込み待ち — デスクトップ版を同時に開いても、同じ Studio インスタンスを使います（#281）。** Studio の起動前に確認用のロックを解放し、同時に開いたときに発生することがあった `WouldBlock` エラーを修正します。
- **デスクトップ版を終了すると、Studio が起動した Core は安全に終了するための処理を行います（#270）。** Core の起動中に Studio を終了しても、起動処理はバックグラウンドで続き、Core の準備が整ってから終了処理を始めます。デスクトップ版の終了、macOS と Linux の TERM・HUP、Windows のシャットダウン・サインアウトでは、Studio が起動した Core に同じ終了処理を要求します。別途管理されている Core は停止せず、終了処理中の Core を強制終了しません。子プロセスが正常に終了し、同じ Core インスタンスから正常停止の報告を得られた場合だけ正常停止と確認します。それ以外は未確認として記録します。

### 更新時

更新前に Studio を終了し、Core の終了処理が完了するまで待ってください。Core を別途管理している場合は、ご自身で終了してください。新しい Core を起動する前に、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Studio v0.9.0 で Core を別に起動する場合は、Core v0.22.0 を使用してください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

**ホスト CI:** 先行候補 `1ebb63d` の [実行 47012158433](https://github.com/tya5/shellboy-studio/actions/runs/47012158433) では、Linux、macOS、Windows の 3 つのオーナー受け入れジョブが、組み合わせ対象の Core v0.22.0 を使って通過しました。固定バージョンの Services v0.5.0 の配布ファイルは、Linux の Checks ジョブで別途検証しました。オーナー受け入れジョブでは、同梱の Services と組み合わせたテストは実施していません。この結果は、最終リリース対象やタグ付きの配布パッケージの検証結果ではありません。

**未確認の実機チェック:** 業務用 PC での起動、Windows のサインアウトとシャットダウン、Windows での設定インポート。
