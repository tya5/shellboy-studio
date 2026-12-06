# Studio v0.11.0

[日本語](#日本語)

## English

Core pairing: **v0.25.0** (tag commit `f97f064a3dc1417df0604fc059f4ed1a32d2082b`, native IPC **100**). The desktop bundle pins Shellboy Services **v0.7.0** (tag commit `6f4f4317de176d1fe4dd694b79f88769975e5ef7`, Core CLI contract **1**). A Core with a different IPC protocol will not connect. See the [readiness record](development/release-v0.11.0-readiness.md) for verification status.

### Changes since v0.10.0

- **Manage Instructions in Settings and Thread settings (#372).** Settings lists global instructions in Core's order and lets you preview, add, edit, enable, or remove them. Thread settings shows which instructions are applied, pending the next reply, or off, and offers controls for that Thread where supported. Global instructions are edited in Settings. The former Agent settings pages are gone; Docs remains separate.
- **Find editable settings, safer Connections actions, and folders more easily (#369, #370, #378).** Editable picker values have a chevron; read-only values do not. Connections keeps the connection test separate from removal actions, which retain their confirmations. The shared folder picker, also used when adding apps, shows a breadcrumb and an Up button, with path suggestions while typing.
- **Launch apps with parameters and open them outside the Studio frame (#375, #377).** Apps can declare text, folder, and choice fields. Different parameter values open separate tabs; a bookmark can reopen the same values. Studio does not save parameter recents or restore those tabs after restart. **Open standalone** opens the same app full-window in a browser tab. On supported phones, a Home Screen shortcut starts the app without saved launch values; it does not work offline.
- **Open app and file links from Conversation (#382, #386).** An app link looks up the registered folder name when clicked, then opens or focuses the matching tab. If there are duplicate names, choose the app before opening it. Explicit Markdown file links use the saved message working directory when present, otherwise the current Thread working directory. On supported local desktops, open the file or show it in its folder. Studio can offer downloads for supported files when native opening is not available. If Studio attempts to open a document natively, it falls back to downloading only after a confirmed refusal. If the result cannot be confirmed, Studio shows a notice and does not download the file. A remote Core's local files are not opened or downloaded by Studio.
- **Open files, saved diffs, and tables in viewer apps (#376).** Studio provides copyable starters for Markdown, UTF-8 text, raster images, saved diffs, and CSV or JSON tables. Copy and register a starter as an app, then open it with a file path. It can read only the file selected at launch, up to 8 MiB, and only with a local Core. It cannot edit files or run Git. See the [viewer starter guide](https://github.com/tya5/shellboy-studio/blob/23140533945062e295cd4b1c0e82ab4f5df7357d/src/apps/README.md#viewer-starters) for setup.
- **See images inline in Conversation (#385).** Local PNG, JPEG, GIF, and WebP files up to 8 MiB can display when the selected Core is local. Click an image to open its own destination. If a local image cannot display, use the ordinary file-link action. HTTPS images load directly from their sites without a referrer; turn off external images in **Settings > Appearance** to see a link instead, without loading the image. Remote Core file images do not load.
- **Review Storage cleanup and run supported maintenance (#379 partial, #383).** Analytics > Storage puts reviews for reclaimable storage and individual Index sources next to the usage figures, with confirmation and an option to ask a Thread for advice. These controls are inline; a separate cleanup screen, a largest-Threads view, and bulk history cleanup are not included. On supported desktops where Studio manages Core, it can stop Core, clear logs or shrink the database file, show the result, and restart Core. For an attached Core, Studio shows CLI instructions instead.
- **See where Core stores its files (#384).** Settings > General shows Core's reported configuration file and data folder. Copy either path, or use **Show in folder** when local access is supported.
- **Use more screen space on phones (#387).** Apps, Settings, and Analytics put the section opener in the first toolbar instead of giving it a row of its own. Desktop and tablet layouts are unchanged.
- **Reliability and release checks (#381).** Studio handles refreshed Thread and resource facts without discarding accepted data unnecessarily. Analytics groups usage and resources, including memory and storage. Token summaries show compact figures with exact values available. Compaction tables distinguish pending or unreadable input from missing input; Conversation panels use a compact empty state. Candidate workflow syntax is checked before release preparation; that check does not qualify packages for release.

- **Trim one Thread after review (#379).** Preview eligible originals before confirming Trim. You can export retained history as JSONL first. With a save picker, Studio reports Saved only after the file closes; with an ordinary download, it reports handoff to the browser, not a verified save. Export never confirms Trim. Import creates a new Thread, subject to Core's import limits.
- **Keep local actions available in no-auth mode (#373, #390).** Direct same-origin loopback browser requests can use the supported local folder and file actions. Cross-site requests stay refused; extra allowed hosts do not gain native local access.
- **Clearer Connections and app controls (#371, #374).** Connection key state uses consistent labels, and the old named-instance action is gone. External-agent settings and picker controls landed as groundwork (#388); this pairing does not ship Core agent delegation.

### Upgrade

Quit Studio and let Core finish shutting down before upgrading. If you manage Core yourself, shut it down separately and use the exact supported Core release (**v0.25.0**, native IPC 100). Back up the entire Core data directory and any configuration stored outside it before starting the new Core. Replacing the binary does not undo a data migration.

### Verification and notices

Release qualification is pending. CLI archives and desktop bundles are intended to carry the Studio, Core, and Services third-party license notices. The [notice requirements](development/third-party-notices.md) describe how the files are generated and verified.

## 日本語

Core の組み合わせは **v0.25.0**（タグのコミット `f97f064a3dc1417df0604fc059f4ed1a32d2082b`、ネイティブ IPC **100**）です。デスクトップ版には Shellboy Services **v0.7.0**（タグのコミット `6f4f4317de176d1fe4dd694b79f88769975e5ef7`、Core CLI 契約 **1**）を固定して同梱します。IPC プロトコルが異なる Core には接続できません。検証の状況は[リリース準備記録](development/release-v0.11.0-readiness.md)を参照してください。

### v0.10.0 からの変更

- **設定と Thread 設定で指示を管理できます（#372）。** 設定では、グローバル指示を Core の適用順に表示し、プレビュー、追加、編集、オン・オフ、削除ができます。Thread 設定では「適用済み」「次の応答から」「オフ」を確認でき、対象の Thread で変更できるものを切り替えられます。グローバル指示の編集は設定で行います。従来の「エージェント」設定は廃止し、Docs は独立した機能として残ります。
- **変更できる設定やフォルダを見つけやすくし、接続の削除操作を分けました（#369、#370、#378）。** 選択して変更できる値には矢印が付き、読み取り専用の値には付きません。接続テストと削除操作の表示を分け、削除前の確認は維持しました。アプリの追加でも使う共通のフォルダ選択画面にパンくずと親フォルダへ移動するボタンがあり、入力中には候補が表示されます。
- **起動パラメータ付きでアプリを開き、Studio の枠なしでも使えます（#375、#377）。** アプリはテキスト、フォルダ、選択肢を入力項目として指定できます。値が異なれば別のタブで開き、ブックマークから同じ値で開き直せます。Studio は最近使ったパラメータを保存せず、再起動後にアプリのタブを復元することもありません。単独で開く操作は、新しいブラウザタブの全体にアプリを表示します。対応するスマートフォンではホーム画面に追加できますが、そのショートカットは保存済みの起動値を使わず、オフラインでは利用できません。
- **会話からアプリやファイルを開けます（#382、#386）。** アプリリンクを押すと登録済みのフォルダ名を検索し、該当するアプリを開くか、そのタブに切り替えます。同名の候補が複数ある場合は、開く前に選択します。Markdown の明示的なファイルリンクの相対パスは、メッセージに記録された作業フォルダがあればそこを、なければ現在の Thread の作業フォルダを基準に解決します。対応するローカルのデスクトップでは、ファイルを開くかフォルダで表示できます。ネイティブで開く機能が利用できない環境では、対応ファイルをダウンロードできます。Studio がネイティブで文書を開こうとした場合は、拒否されたことを確認できたときに限り、ダウンロードに切り替えます。結果を確認できないときは、その旨を表示し、ダウンロードは行いません。リモート Core のローカルファイルは Studio から開いたりダウンロードしたりできません。
- **ファイル、保存済みの差分、表をビューアーアプリで開けます（#376）。** Markdown、UTF-8 テキスト、ラスター画像、保存済みの差分、CSV や JSON の表を表示するサンプルを用意しました。サンプルをコピーしてアプリとして登録し、ファイルのパスを指定して開きます。ローカルの Core に限り、起動時に指定したファイルだけを最大 8 MiB まで読み取れます。ファイルの編集や Git の実行はできません。設定方法は[ビューアーのサンプルガイド](https://github.com/tya5/shellboy-studio/blob/23140533945062e295cd4b1c0e82ab4f5df7357d/src/apps/README.md#viewer-starters)を参照してください。
- **会話内に画像を表示できます（#385）。** 選択中の Core がローカルなら、8 MiB 以下の PNG、JPEG、GIF、WebP を表示できます。画像を押すと、その画像自体のリンク先を開きます。ローカル画像を表示できない場合は通常のファイルリンクを利用できます。HTTPS 画像はリファラーを送らず配信元から直接読み込みます。**設定 > 外観** で外部画像をオフにすると、読み込みを行わずリンクを表示します。リモート Core 上のファイル画像は読み込みません。
- **ストレージの整理内容を確認し、対応するメンテナンスを実行できます（#379 の一部、#383）。** 分析のストレージ画面では、使用量の近くで回収可能な領域や個別のインデックスソースの整理内容を確認でき、確認を経て実行したり、Thread に相談したりできます。操作は分析画面内にあり、独立した整理画面、サイズ順の Thread 一覧、履歴の一括整理は含まれません。Studio が Core を管理する対応デスクトップでは、Core を停止し、ログの削除やデータベースファイルの縮小を実行して結果を表示し、Core を再起動できます。別途起動した Core には CLI の手順を表示します。
- **Core のファイルの場所を確認できます（#384）。** **設定 > 一般** に Core が報告した設定ファイルとデータフォルダを表示します。パスをコピーでき、ローカルでの操作に対応している場合は **フォルダで表示** を使えます。
- **スマートフォンで表示領域が広がります（#387）。** アプリ、設定、分析のセクション切り替えボタンを、専用の行ではなく最初のツールバーに配置しました。デスクトップとタブレットの配置は変わりません。
- **信頼性とリリースチェックを改善しました（#381）。** Thread やリソースの情報を更新するときに、取得済みの結果を不必要に破棄しません。分析では使用量とメモリ・ストレージなどのリソースをまとめて表示します。トークン数は簡潔な表記と正確な値を確認できます。圧縮の一覧では入力待ち、読み取れない入力、入力なしを区別し、会話パネルの空欄表示は簡潔になりました。リリース準備前に候補ビルドのワークフロー構文を検査します。この検査だけで配布物の検証が完了するわけではありません。

- **確認してから個別の Thread の履歴を整理できます（#379）。** 対象となる原文をプレビューしてから確定します。先に保持されている履歴を JSONL でエクスポートできます。保存先を選べる場合はファイルが閉じられた後に保存済みと表示し、通常のダウンロードではブラウザーに引き渡したことだけを表示します。エクスポートで履歴整理が確定することはありません。インポートでは Core の制限内で新しい Thread が作成されます。
- **認証なしでもローカル操作を利用できます（#373、#390）。** 同一オリジンのループバック接続では、対応するローカルのフォルダやファイルの操作が利用できます。別オリジンからの要求は引き続き拒否し、追加で許可したホストにローカル操作の権限は付与しません。
- **接続とアプリの操作を整理しました（#371、#374）。** 接続のキー状態の表示を統一し、名前付きインスタンスの操作を削除しました。外部エージェントの設定と選択 UI の準備も入りましたが（#388）、この組み合わせには Core のエージェント委任は含まれません。

### 更新時

更新前に Studio を終了し、Core の終了処理が終わるまで待ってください。Core を別途管理している場合はご自身で終了し、対応する正確な Core リリース（**v0.25.0**、ネイティブ IPC 100）を使用してください。新しい Core の起動前に、データディレクトリ全体と、その外にある設定ファイルをバックアップしてください。バイナリを戻すだけではデータ移行は取り消せません。

### 検証とライセンス通知

リリースの検証は完了していません。CLI アーカイブとデスクトップ版には Studio、Core、Services のサードパーティライセンス通知を同梱する予定です。生成と検証の手順は[ライセンス通知の要件](development/third-party-notices.md)を参照してください。
