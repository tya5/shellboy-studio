# Studio v0.8.0

[日本語](#日本語)

## English

Publication of the final Studio v0.8.0 cut is user-approved (2026-12-01) and happens once Core v0.21.0 and Shellboy Services v0.4.0 are published, the cut passes CI on all OSes, and the tag’s release workflow passes its packaged smoke checks. Studio pairs with that Core version, and the desktop packages bundle that Services version.

### Changes since v0.7.2

- **All apps uses Core’s owner-wide list, and shell placement updates when a shell moves (#251).** All apps no longer needs to walk individual Threads. Foreground and background changes refresh the affected shell without waiting for an unrelated Work or History update.
- **Linux x86_64 gets a desktop AppImage with Core and Services bundled (#262).** It starts the managed Core and opens Studio in the system default browser, as on macOS and Windows.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you run Core separately, use Core v0.21.0. Core may migrate data at startup; there is no automatic downgrade.

### Verification

The release-tag smoke test for Linux checks the bundled tools and a headless launch. Real Linux desktop use has not been verified.

## 日本語

Studio v0.8.0 の最終リリースの公開は、2026-12-01 にユーザーの承認を得ています。Core v0.21.0 と Shellboy Services v0.4.0 が公開され、最終リリース候補がすべての OS の CI に合格し、タグのリリースワークフローでパッケージのスモークテストに合格した時点で公開します。Studio は上記の Core バージョンと組み合わせ、デスクトップ版には上記の Services バージョンを同梱します。

### v0.7.2 からの変更

- **All apps は Core のオーナー全体の一覧を使い、シェルが前面・背面を切り替えたときに表示を更新します（#251）。** All apps は Thread を一つずつ調べる必要がなくなります。シェルの前面・背面の表示は、無関係な Work や History の更新を待たずに更新されます。
- **Linux x86_64 向けに、Core と Services を同梱したデスクトップ版 AppImage を提供します（#262）。** macOS や Windows と同じように、Studio が Core を起動し、既定のブラウザーで Studio を開きます。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は、Core v0.21.0 を使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

Linux 向けのリリースタグのスモークテストでは、同梱ツールと画面を使わない起動を確認します。実際の Linux デスクトップ環境での利用は未確認です。
