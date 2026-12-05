# Studio v0.10.0

[日本語](#日本語)

## English

Studio v0.10.0 requires native Core IPC protocol 95 and pairs with Core v0.24.0. A newer Core using a different IPC protocol will not connect. The desktop bundle pins Core v0.24.0 and Shellboy Services v0.6.0. See the [readiness record](development/release-v0.10.0-readiness.md) for the current verification status.

### Changes since v0.9.1

- **Preview a configured instruction file (#319).** In Thread Settings, open the saved project instruction file as read-only Markdown. Studio shows it only after receiving the complete file. Changing the path still uses the existing editor; the preview cannot open arbitrary files.
- **Find pinned Threads and Settings controls in one place (#193 C3, C5, C9).** A pinned Thread appears and highlights only in **Pinned**; the order of the remaining **All** entries is unchanged. Settings drops the duplicate breadcrumb and close button. Theme selection stays in **Settings > Appearance**, not in the header.
- **More room in Conversation on phones (#193 C7, #354).** Open the panel from the header and find Branch or rewind in the existing message menu. Desktop controls are unchanged.
- **See what the right panel actually knows (#325–#328).** Activity marks a partial Work count as a lower bound. **Waiting for history** and **Summary tokens** show read failures in the affected section, and **Summary tokens** can keep the last accepted usage during a failed refresh. Recent compactions distinguishes a known empty result from an incomplete read. If a pending item can no longer be cancelled, Studio shows the local reason once without sending the request.
- **Reliability and test coverage (#332, #350, #321).** Studio separates screen rendering from state updates and Core requests; that redesign does not change the interface on its own. The Conversation tail check no longer hangs at the compaction-to-scroll transition, and frontend tests reject real timers so they verify the intended event or receipt rather than waiting on elapsed time.

### Upgrade

Quit Studio and let Core finish shutting down before upgrading. If you manage Core yourself, shut it down separately and use Core v0.24.0. Back up the entire Core data directory and any configuration stored outside it before starting the new Core. Replacing the binary does not undo a data migration.

### Verification and notices

Release qualification is pending. CLI archives and desktop bundles are intended to carry the Studio, Core, and Services third-party license notices. The [notice requirements](development/third-party-notices.md) describe how the files are generated and verified.

## 日本語

Studio v0.10.0 にはネイティブの Core IPC プロトコル 95 が必要です。組み合わせる Core リリースは v0.24.0 です。より新しい Core でも、IPC プロトコルが異なる場合は接続できません。デスクトップ版は Core v0.24.0 と Shellboy Services v0.6.0 を固定して同梱します。検証の状況は[リリース準備記録](development/release-v0.10.0-readiness.md)を参照してください。

### v0.9.1 からの変更

- **設定済みの指示ファイルをプレビューできます（#319）。** Thread 設定から、保存済みのプロジェクト指示ファイルを読み取り専用の Markdown として開けます。ファイル全体を受信してから表示します。パスの変更には従来の編集画面を使います。任意のファイルは開けません。
- **ピン留めと設定の重複表示をなくしました（#193 C3、C5、C9）。** ピン留めした Thread は **ピン留め** にだけ表示し、選択時もそこで強調します。**すべて** の残りの項目の順序は変わりません。設定画面の重複したパンくずと閉じるボタンを削除しました。テーマはヘッダーではなく **設定 > 外観** で選択します。
- **スマートフォンの会話画面を広く使えます（#193 C7、#354）。** パネルはヘッダーから開き、分岐や巻き戻しは既存のメッセージメニューから操作します。デスクトップの操作は変わりません。
- **右パネルで取得結果を正確に伝えます（#325〜#328）。** **動作** は不完全な Work 件数を下限として表示します。**履歴追加待ち** と **要約のトークン** は該当する欄に読み取りエラーを表示し、**要約のトークン** は更新に失敗しても直前に取得した使用量を保持できます。最近のコンパクションでは、結果が空と確認できた場合と読み取りが不完全な場合を区別します。すでにキャンセルできない項目にはリクエストを送らず、その理由を一度だけ表示します。
- **信頼性とテストの改善（#332、#350、#321）。** 画面描画を状態更新や Core へのリクエストから分離しました。この設計変更自体による画面の変更はありません。会話末尾のテストではコンパクション後のスクロール待ちで停止する問題を解消し、フロントエンドテストでは実タイマーではなく、対象のイベントや応答を確認します。

### 更新時

更新前に Studio を終了し、Core の終了処理が終わるまで待ってください。Core を別途管理している場合はご自身で終了し、Core v0.24.0 を使用してください。新しい Core の起動前に、データディレクトリ全体と、その外にある設定ファイルをバックアップしてください。バイナリを戻すだけではデータ移行は取り消せません。

### 検証とライセンス通知

リリースの検証は完了していません。CLI アーカイブとデスクトップ版には Studio、Core、Services のサードパーティライセンス通知を同梱する予定です。生成と検証の手順は[ライセンス通知の要件](development/third-party-notices.md)を参照してください。
