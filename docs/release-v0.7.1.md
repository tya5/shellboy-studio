# Studio v0.7.1

[日本語](#日本語)

## English

Studio v0.7.1 pairs with Core v0.20.0 (IPC 71).

### Changes since v0.7.0

- **The desktop app restores `--version` and `--help` (#233).** The macOS app entry prints the same information as the CLI before desktop startup. The Windows launcher and its accepted options are unchanged.
- **Analytics no longer rereads saved history on live activity (#234).** Each Analytics view reads when opened or when its period or section changes, and shows when the displayed data was read. On returning to the view, only the currently open time bucket is reread; completed buckets remain as shown. A request that starts in one bucket and is saved later may appear in its start-time bucket on the next full read.
- **All apps is independent of the last Conversation (#235).** Opening All apps no longer carries an unrelated Thread scope; an explicitly selected Thread remains scoped. Core v0.20.0 supplies the app ordering, archived-app exclusion, and continuation.
- **Desktop packages include the app icon (#236).** Windows packages embed the icon and the macOS bundle points Finder and user-pinned Dock items to the packaged icon. The macOS app remains an agent app (`LSUIElement=true`); it does not gain a running-app Dock icon. Package tests verify the embedded resources. Explorer/shortcut and Finder/pinned-Dock appearance have not been checked on a real machine.
- **The conversation menu can set a Thread's parent (#239).** The shared picker is available from the menu and sidebar. The owner event confirms the move; closing a pending picker does not let a late reply reopen it.
- **Activity removes a pending row when its message is saved (#237).** Studio joins accepted Conversation publication with Thread Work, so a saved message leaves pending Activity even while a Work refresh is outstanding; unrelated pending rows remain.
- **Held messages keep their placement during unrelated History updates (#241).** Studio retains qualified hold facts per message until relevant owner evidence replaces them.
- **Team request identity is resolved through the configured front resolver (#232).** For each new request, the resolver maps Studio’s verified identity to its current owner and active status; unavailable resolver means the request is refused. There is no file-map or watcher fallback, answer cache, or retry. Scripted tests cover resolver behavior and setup-budget forwarding; no real company gateway or IdP acceptance is claimed.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you start Core separately, use Core v0.20.0. Core may migrate data on startup; there is no automatic downgrade.

### Verification

The landed changes have focused, scripted witnesses; their acceptance reports are linked from the corresponding Issues. These do not establish final release-artifact, installed-upgrade, or all-platform user acceptance. The desktop icon has not been visually accepted on a real Windows or macOS machine, and the team resolver has not been accepted against a real company gateway or IdP. Release CI and packaging checks must run on the exact release commit; this candidate document/version change is not itself a release or tag.

## 日本語

Studio v0.7.1 は Core v0.20.0（IPC 71）と組み合わせます。

### v0.7.0 からの変更

- **デスクトップ版で `--version` と `--help` が使えるようになりました（#233）。** macOS アプリの起動前に、CLI と同じ情報を表示します。Windows ランチャーの動作と受け付ける引数は変更していません。
- **Analytics は動作中の履歴を繰り返し読み直しません（#234）。** Analytics の各画面を開いたとき、期間やセクションを変えたときに読み込み、表示中データの読み込み時刻を表示します。画面に戻ったときは現在進行中の時間区分だけを読み直し、終了した区分の表示は維持します。ある区分で始まった依頼が後から保存された場合、次回の全体読み込みで開始時刻の区分に現れることがあります。
- **「すべてのアプリ」は最後に開いた会話の影響を受けません（#235）。** 「すべてのアプリ」を開いても無関係な Thread の範囲を引き継がず、Thread を明示して選んだ場合はその範囲を維持します。アプリの順序、アーカイブ済みアプリの除外、続きの読み込みは Core v0.20.0 が担います。
- **デスクトップ版にアプリアイコンを含めました（#236）。** Windows パッケージにはアイコンを埋め込み、macOS バンドルでは Finder とユーザーが Dock に追加した項目からパッケージ内のアイコンを参照します。macOS アプリは引き続きエージェントアプリ（`LSUIElement=true`）であり、起動中アプリ用の Dock アイコンは表示しません。パッケージテストでは埋め込みリソースを確認しています。Windows Explorer／ショートカットおよび Finder／Dock の実機での表示は未確認です。
- **会話メニューから Thread の親を設定できます（#239）。** メニューとサイドバーから共通のピッカーを開けます。移動はオーナーイベントで確定し、処理中に閉じたピッカーを遅れて届いた応答が再表示することはありません。
- **メッセージが保存されると Activity の保留行から消えます（#237）。** 受理済み Conversation の公開状態と Thread Work を結合するため、Work の更新中でも保存済みメッセージは消え、無関係な保留行は残ります。
- **無関係な History 更新中も保留メッセージの配置を維持します（#241）。** 関連するオーナー情報が更新されるまで、メッセージごとに確認済みの保留情報を保持します。
- **チームへの依頼者 ID は設定済みのフロントリゾルバーで解決します（#232）。** 新しいリクエストごとに、Studio が検証した ID から現在のオーナーと有効状態を確認し、リゾルバーが利用できない場合は拒否します。ファイルマップや監視処理へのフォールバック、回答のキャッシュ、再試行はありません。スクリプトテストではリゾルバーの動作とセットアップ予算の転送を確認しています。実際の企業ゲートウェイや IdP での受け入れ確認は行っていません。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は Core v0.20.0 を使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

各変更には対象 Issue に記録されたスクリプトテストがあります。これらは最終リリース成果物、インストール済み環境からの更新、全プラットフォームでの利用者受け入れを証明するものではありません。デスクトップアイコンの実機での見た目（Windows／macOS）と、実際の企業ゲートウェイまたは IdP を使ったリゾルバーの受け入れ確認は未実施です。リリース CI とパッケージ検証はリリース用コミットそのもので実行する必要があります。この候補の文書・バージョン変更自体はリリースやタグではありません。
