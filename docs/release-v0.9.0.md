<!--
Release cut checklist: #272 (startup progress), #278 (first-launch setup),
and #277 (settings import) are pending landing. Omit optional items that miss
the cut. Do not release without Studio #272 and a released Core that includes
Core #548. Verify the Core v0.22.0 pin from #272 and the exact release pairing
with bundled Services v0.5.0 before publication.
-->

# Studio v0.9.0

[日本語](#日本語)

## English

Studio v0.9.0 pairs with Core v0.22.0 (tag `v0.22.0`, commit `5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c`). Desktop packages bundle [Shellboy Services v0.5.0](https://github.com/tya5/shellboy-services/releases/tag/v0.5.0) (tag commit `9b9f009356146cb087a120c0a8558331ac866a02`).

The entries marked **Pending landing** are not in Studio main at this preparation cut. Release requires Studio #272 and a released Core with #548; Studio #272 owns the Core pin change.

### Changes since v0.8.0

- **Desktop startup shows progress, not a troubleshooting screen (#269).** While Core is starting normally, Studio shows what it is doing. Troubleshooting and Retry appear only when startup actually fails or Core exits before it is ready.
- **Pending landing:** **See the current step in the startup sequence (#272).** Studio shows available activity, when progress was last reported, and elapsed time. It labels a fraction or remaining time as an estimate only when Core supplies it; a prior duration is shown as history, not an estimate. If the record lacks a fact, Studio uses neutral wording rather than guessing why a check is running, what steps will run, or whether progress has stalled (Core #550). The view explains what quitting Studio does and what happens if Core startup is interrupted. Technical stage names are available in Copy details.
- **Find every child Thread under its expanded parent (#259).** Expanding a parent loads its own child pages, including older or re-parented Threads outside the loaded top-level pages. Use Show more in that group for further children. Collapsed parents do not fetch children. The Show more styling follow-up (#275) is not included.
- **Pending landing:** **A fresh desktop launch opens connection setup once (#278).** An existing installation keeps its `proxy` placeholder connection. Remove that connection or import your own `config.toml`.
- **Pending landing:** **Import your `config.toml` directly from Settings (#277).** No need to edit the file first. Review the proposed changes and confirm; Studio submits them in a single batch.
- **Desktop Quit lets the managed Core finish safely (#270).** If Core is still starting, quitting Studio leaves startup work running in the background and defers shutdown until Core is ready. Desktop Quit, TERM or HUP on macOS and Linux, and shutdown or sign-out on Windows use the same graceful shutdown path for the Core that Studio started. Studio does not stop a separately managed Core or force-stop a draining Core. Studio confirms a clean stop only after the child exits successfully and Core reports a successful stop for the same instance; otherwise it records the outcome as unconfirmed.

### Upgrade

Quit Studio and let Core finish shutting down before upgrading. If you manage Core separately, shut it down yourself. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. If you run Core separately with Studio v0.9.0, use Core v0.22.0. Core may migrate data at startup; there is no automatic downgrade.

### Verification

[Hosted CI](https://github.com/tya5/shellboy-studio/actions/runs/46958296593) passed on main `45f8a43d6`, including owner acceptance on Linux, macOS, and Windows with the then-pinned Core. The pending UI mock evidence is not native startup evidence. The final cut, exact release pairing, and tagged package smoke tests are not yet qualified. Startup on the work PC and real Windows sign-out or shutdown have not been verified.

## 日本語

Studio v0.9.0 と組み合わせるのは Core v0.22.0（タグ `v0.22.0`、コミット `5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c`）です。デスクトップ版には [Shellboy Services v0.5.0](https://github.com/tya5/shellboy-services/releases/tag/v0.5.0)（タグのコミット `9b9f009356146cb087a120c0a8558331ac866a02`）を同梱します。

**取り込み待ち**の項目は、準備時点の Studio main に含まれていません。リリースには Studio #272 と #548 を含む公開済みの Core が必要です。Core の固定バージョンの変更は Studio #272 で行います。

### v0.8.0 からの変更

- **デスクトップの通常起動中は、トラブルシューティングではなく進捗を表示します（#269）。** Core の起動中は、何を処理しているかを表示します。起動に失敗した場合、または準備が整う前に Core が終了した場合にのみ、トラブルシューティングと再試行を表示します。
- **取り込み待ち:** **起動全体の流れと現在の手順を確認できます（#272）。** Core の記録にある処理量、最後に進捗が記録された時点、経過時間を表示します。進捗割合や残り時間は Core が提供する場合だけ目安として表示し、前回の所要時間は実績として区別します。記録にない検査理由や今後の手順、処理が止まったかどうかは推測しません（Core #550）。Studio を終了した場合と、Core の起動が中断された場合に何が起こるかを説明します。技術的なステージ名は「詳細をコピー」で確認できます。
- **親 Thread を展開して、すべての子 Thread をたどれます（#259）。** 親ごとに子 Thread をページ単位で読み込むため、親を付け替えた古い Thread など、読み込み済みの最上位ページにない子も表示できます。続きはそのグループ内の「さらに表示」から読み込みます。折りたたんだ親の子は取得しません。「さらに表示」の見た目の改善（#275）は今回の対象外です。
- **取り込み待ち:** **デスクトップ版の初回起動時に、接続設定が一度だけ開きます（#278）。** 既存の環境ではサンプル接続 `proxy` が残ります。その接続を削除するか、ご自身の `config.toml` をインポートしてください。
- **取り込み待ち:** **設定画面から `config.toml` をそのままインポートできます（#277）。** ファイルを事前に編集する必要はありません。変更内容を確認して適用すると、Studio が変更を一括で送信します。
- **デスクトップ版を終了すると、Studio が起動した Core は安全に終了するための処理を行います（#270）。** Core の起動中に Studio を終了しても、起動処理はバックグラウンドで続き、Core の準備が整ってから終了処理を始めます。デスクトップ版の終了、macOS と Linux の TERM・HUP、Windows のシャットダウン・サインアウトでは、Studio が起動した Core に同じ終了処理を要求します。別途管理されている Core は停止せず、終了処理中の Core を強制終了しません。子プロセスが正常に終了し、同じ Core インスタンスから正常停止の報告を得られた場合だけ正常停止と確認します。それ以外は未確認として記録します。

### 更新時

更新前に Studio を終了し、Core の終了処理が完了するまで待ってください。Core を別途管理している場合は、ご自身で終了してください。新しい Core を起動する前に、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Studio v0.9.0 で Core を別に起動する場合は、Core v0.22.0 を使用してください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

main の `45f8a43d6` は [ホスト CI](https://github.com/tya5/shellboy-studio/actions/runs/46958296593) を通過しました。Linux、macOS、Windows で当時の固定バージョンの Core を使った受け入れテストも含みます。取り込み待ちの画面モックはネイティブ起動の検証ではありません。最終リリース対象、実際に組み合わせるバージョン、タグ付きパッケージのスモークテストは未検証です。業務用 PC での起動と、実機での Windows のサインアウトやシャットダウンも確認していません。
