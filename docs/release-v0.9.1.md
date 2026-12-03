# Studio v0.9.1

[日本語](#日本語)

## English

Studio v0.9.1 pairs with Core v0.23.0 (IPC 85). Desktop packages bundle that Core version and Shellboy Services v0.5.1.

### Changes since v0.9.0

- **Bundled guides are supplied when Studio starts Core (#279).** With bundled guides enabled in **Settings > Agent**, Studio passes the available instructions file and the available guide and recipe folders. The folders are exposed as Docs sources named `studio-guide` and `studio-recipes`. Turning the setting off takes effect on the next Studio-managed start. Studio does not rewrite Core configuration for these guides or remove existing registrations. If you start Core yourself, see the [manual setup instructions](guides/user-guide.md).
- **See which step Core is working on at startup (#272).** When Studio receives detailed progress for the Core instance it started, it shows the operation and marks the current step if it can identify one. Activity and time since the last report are shown when available. Progress and estimates describe the operation, not startup as a whole. Without a matching progress record, Studio shows the ordinary startup view.
- **Your message stays above the notification and answer it triggered (#257).** When Core identifies the message that started the Turn, Studio shows it ahead of the Turn-start notification and streaming answer, and keeps that order when History replaces the pending message. A different held send is not moved ahead of the current answer.
- **IME confirmation does not act as a Studio shortcut (#284).** While composing text, confirmation keys do not send a message or dismiss guarded editors. Studio also ignores the composition keydown that can arrive after composition ends; a subsequent ordinary Enter can still send the message.
- **Packages include third-party license notices (#285).** CLI archives and desktop packages carry Studio's Rust and bundled npm notices, along with the notices from the pinned Core and Services releases.
- **Remove an editable connection from Settings (#283).** Studio asks for confirmation before removing the connection. If it cannot confirm the write result, it reports the outcome as unconfirmed rather than treating the connection as removed.
- **The Conversation header menu is easier to tap at phone widths (#267).** Its overflow button has a 44 × 44 CSS pixel slot at phone widths. The desktop layout is unchanged.

### Upgrade

Quit Studio and let Core finish shutting down before upgrading. If you manage Core separately, shut it down yourself and use Core v0.23.0 with this Studio release. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. Core may migrate data on startup; replacing the binary does not undo a migration.

### Verification

[Hosted checks](https://github.com/tya5/shellboy-studio/actions/runs/47206408734) passed on Studio main `38ff71f`, including exact-pair owner acceptance on Linux, macOS, and Windows and the Linux AppImage smoke test. This run covers the landed source with the pinned pair, not the final tagged packages or physical-device testing.

## 日本語

Studio v0.9.1 は Core v0.23.0（IPC 85）と組み合わせます。デスクトップ版には、このバージョンの Core と Shellboy Services v0.5.1 を同梱します。

### v0.9.0 からの変更

- **Studio が Core を起動するときに同梱ガイドを渡します（#279）。** **設定 > エージェント**で同梱ガイドを有効にすると、利用できる指示ファイルとガイド・レシピのフォルダを渡します。フォルダは `studio-guide` と `studio-recipes` という名前の Docs ソースになります。無効にした設定は、次回 Studio が Core を起動するときに反映します。Studio はガイドのために Core の設定を書き換えたり、既存の登録を削除したりしません。Core を自分で起動する場合は、[手動設定の手順](guides/user-guide.md)を参照してください。
- **Core の起動中に、現在の工程を確認できます（#272）。** Studio が自分で起動した Core の詳しい進捗を受け取ると、処理内容を表示し、工程を特定できる場合はその工程に印を付けます。処理量や最後の進捗報告からの経過時間は、情報がある場合に表示します。進捗や見積もりは対象の処理についてのもので、起動全体についてではありません。該当する進捗記録がない場合は、通常の起動画面を表示します。
- **送信したメッセージが、そのメッセージによって始まった通知と応答の上に表示されます（#257）。** Core が Turn のきっかけとなったメッセージを特定すると、Studio はそのメッセージを開始通知とストリーミング中の応答より先に表示します。保留表示が履歴のメッセージに置き換わっても、順序は変わりません。先送りされた別のメッセージが、現在の応答より前に移動することはありません。
- **IME の確定キーが Studio のショートカットとして動作しません（#284）。** 変換中の確定キーでメッセージを送信したり、変換入力に対応した編集画面を閉じたりしません。変換終了後に届く場合がある変換用のキー入力も無視します。その後に通常の Enter を押せば、メッセージを送信できます。
- **配布パッケージにサードパーティのライセンス通知を同梱します（#285）。** CLI アーカイブとデスクトップ版には、Studio の Rust 依存関係と同梱 npm パッケージの通知に加え、固定したバージョンの Core と Services が公開した通知も収録します。
- **設定から編集可能な接続を削除できます（#283）。** Studio は削除前に確認を求めます。書き込み結果を確認できない場合は、接続を削除済みとして扱わず、結果が未確認であることを伝えます。
- **スマートフォン幅で会話ヘッダーのメニューをタップしやすくなります（#267）。** スマートフォン幅では、その他の操作を開くボタンに 44 × 44 CSS ピクセルの領域を確保します。デスクトップのレイアウトは変わりません。

### 更新時

更新前に Studio を終了し、Core の終了処理が完了するまで待ってください。Core を別途管理している場合は、ご自身で終了し、この Studio リリースには Core v0.23.0 を使用してください。新しい Core の起動前に、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core は起動時にデータを移行する場合があり、バイナリを戻しても移行は取り消されません。

### 検証

Studio main `38ff71f` の[ホスト CI](https://github.com/tya5/shellboy-studio/actions/runs/47206408734)は、Linux・macOS・Windows で固定バージョンの組み合わせによるオーナー受け入れテストと、Linux AppImage のスモークテストに合格しました。この結果は取り込み済みのソースと固定した組み合わせの検証であり、最終タグの配布パッケージや実機の検証ではありません。
