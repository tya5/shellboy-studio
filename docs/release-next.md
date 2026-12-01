# Studio v0.8.0 (draft)

[日本語](#日本語)

## English

The user approved the plan to pair Studio v0.8.0 with Core v0.21.0 and bundle Shellboy Services v0.4.0 in the desktop packages. The release is pending publication of both upstream versions and verification of the exact Studio/Core pair and desktop packages.

### Changes since v0.7.2 — pending release inclusion

- **Pending: All apps uses Core’s owner-wide list, and shell placement updates when a shell moves (#251).** All apps no longer needs to walk individual Threads. Foreground and background changes refresh the affected shell without waiting for an unrelated Work or History update.
- **Pending: Expanded parents show their child Threads even when they were not on a loaded page (#259).** Studio reads children directly for each expanded parent and shows **Show more** when more children are available. Collapsed parents are not prefetched. This depends on released Core support for listing children by parent ([Core #529](https://github.com/tya5/shellboy/issues/529)).
- **Pending: Linux x86_64 gets a desktop AppImage with Core and Services bundled (#262).** It starts the managed Core and opens Studio in the system default browser, as on macOS and Windows.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you run Core separately, wait for the final Studio release and use the Core version specified in its release notes. Core may migrate data at startup; there is no automatic downgrade.

### Verification

The Linux package check is intended to verify bundled tools and a headless launch. Real Linux desktop use has not been verified.

## 日本語

Studio v0.8.0 を Core v0.21.0 と組み合わせ、デスクトップ版に Shellboy Services v0.4.0 を同梱する計画は、ユーザーの承認を得ています。Studio の公開には、Core と Services の両方の公開と、実際にリリースする Studio と Core の組み合わせおよびデスクトップ版パッケージの検証が必要です。

### v0.7.2 からの変更（リリースへの収録待ち）

- **収録待ち：All apps は Core のオーナー全体の一覧を使い、シェルが前面・背面を切り替えたときに表示を更新します（#251）。** All apps は Thread を一つずつ調べる必要がなくなります。シェルの前面・背面の表示は、無関係な Work や History の更新を待たずに更新されます。
- **収録待ち：親を展開すると、読み込み済みのページになかった子 Thread も表示します（#259）。** 展開した親ごとに子 Thread を取得し、続きがある場合は **さらに表示** を出します。折りたたまれた親の子 Thread は先読みしません。親を指定して子 Thread を取得できる Core のリリースが必要です（[Core #529](https://github.com/tya5/shellboy/issues/529)）。
- **収録待ち：Linux x86_64 向けに、Core と Services を同梱したデスクトップ版 AppImage を提供します（#262）。** macOS や Windows と同じように、Studio が Core を起動し、既定のブラウザーで Studio を開きます。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は、Studio の正式リリースを待ち、そのリリースノートで指定された Core のバージョンを使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

Linux パッケージの検証は、同梱ツールと画面を使わない起動の確認を目的とします。実際の Linux デスクトップ環境での利用は未確認です。
