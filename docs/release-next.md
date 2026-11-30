# Studio release notes draft

[日本語](#日本語)

## English

This draft is not a release. It separates changes on Studio main from changes planned for the Core v0.20.0 pairing. The planned pairing for this Studio release is Core v0.20.0.

### Changes since v0.6.1

- **Thread selection takes less space (#209).** Bulk actions share one toolbar. Less-used actions are in a keyboard-accessible menu, and phone navigation leaves room for the selection controls while selection is active.
- **Team deployments can route each signed-in person to their own Studio owner (#221).** In an opt-in deployment with a configured gateway, Studio uses the identity verified by that gateway. If your owner is not ready or cannot be reached, Studio still shows your signed-in identity and offers **Manage gateway session**. Only the unreachable state offers **Retry**. Personal Studio is unchanged.
- **Request details have one Back control (#222).** The control names the list it returns to, without a second heading repeating the same name.
- **Desktop startup errors open troubleshooting instead of stopping at a popup (#231).** When Studio can serve the page, troubleshooting opens in Studio. Otherwise, the launcher prepares a local report; if it cannot open the file, it shows the path. The report explains what happened and lets you copy details. If Studio starts but guide or recipe setup fails, it shows a warning with details and restart instructions; you can still use Studio.
- **Open a Thread's compaction details from Analytics.** The **By Thread** view links to the selected Thread in **Compaction**. That selection is part of the link, so it can be reopened directly. Token and model breakdowns also use simpler, flatter detail views.
- **App tabs and shared controls are easier to scan (#229).** Tabs no longer use an extra surrounding card, alerts line up with the page, and icon-only controls such as **Close** show tooltips without shrinking the phone touch target.

### Planned with the Core v0.20.0 pairing

- **Analytics reads the selected period instead of walking older history (#216; Core #502).** A short period no longer needs pages of unrelated history. Large periods can still take multiple pages. Details lists only exclusion counts actually reported by Core.
- **Earlier messages remain visible after compaction without a reload (#225; Core #511).** Studio uses the completed Turn reported with the saved conversation to clear its stale Working heading. Until the fix lands and is verified with the paired Core, the v0.6.1 known issue still applies: if an earlier message is missing after compaction, reload the page.
- **Sent messages and replies transition to saved rows without jumping or appearing twice (#223).** Studio preserves their order and keeps the visible text through the transition to the saved conversation. A saved reply is announced once.
- **The Studio guide and bundled recipes are registered before desktop startup reports ready (#227; Core #510).** Studio coordinates startup registration and guide selection for the current Core owner and respects earlier guide removals. This addresses a startup race that could leave the Studio guide missing.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you start Core separately, use Core v0.20.0 once the paired Studio release is available. Core may migrate data on startup; there is no automatic downgrade.

### Verification

Verification of the final pair is pending. Confirm the published Core tag, the packaged desktop upgrade, and the conversation and Analytics fixes on the paired build. Keep the #225 known issue until the fix lands and is verified; remove the known-issue sentence in both languages at that point. No timing result is claimed for Analytics.

## 日本語

これはリリースノートの草稿です。Studio の main に入った変更と、Core v0.20.0 との組み合わせで入る予定の変更を分けています。この Studio リリースで組み合わせる予定のバージョンは Core v0.20.0 です。

### v0.6.1 からの変更

- **スレッド選択時の操作欄がコンパクトになりました（#209）。** 一括操作を1つのツールバーにまとめました。使用頻度の低い操作はキーボードでも開けるメニューに入り、スマートフォンでは選択中の操作に必要な場所を確保します。
- **チーム構成では、サインインした利用者ごとに自分の Studio オーナーへ接続できます（#221）。** 管理者がゲートウェイを設定して有効にした場合に、ゲートウェイが確認したユーザー情報を使います。オーナーの準備ができていない場合や接続できない場合も、サインイン中のユーザー情報とゲートウェイのセッション管理へのリンクを表示します。**再試行** は接続できない場合にのみ表示します。個人用 Studio の使い方は変わりません。
- **依頼の詳細には、戻り先がわかるボタンだけを表示します（#222）。** 戻るボタンと同じ名前を隣の見出しに繰り返しません。
- **デスクトップ版の起動エラー時に、ポップアップだけで終わらず、問題解決の画面を開きます（#231）。** Studio がページを表示できない場合はローカルのレポートを用意し、ファイルを開けない場合はそのパスを案内します。レポートでは何が起きたかを確認し、詳細をコピーできます。Studio が起動してガイドやレシピの設定に失敗した場合は、詳細と再起動の手順を含む警告を表示し、Studio は引き続き使えます。
- **分析からスレッドの圧縮の詳細を開けます。** **スレッド別** から、選んだスレッドの **圧縮** を開けます。選択したスレッドはリンクに含まれるため、同じ詳細を直接開けます。トークンとモデルの内訳も、入れ子を減らして見やすくしました。
- **アプリのタブと共通の操作ボタンを見やすくしました（#229）。** アプリのタブを囲む余分な枠をなくし、通知をページの端にそろえました。**閉じる** などのアイコンだけのボタンにツールチップを表示し、スマートフォンでのタッチ領域は小さくしません。

### Core v0.20.0 との組み合わせで入る予定の変更

- **分析では、古い履歴をたどらず、選んだ期間の記録から読み込みます（#216、Core #502）。** 短い期間を選んだときに、期間外の履歴を何ページも読む必要がなくなります。対象の記録が多いときは引き続き複数ページを読み込みます。詳細には Core が報告した除外件数だけを表示します。
- **圧縮後も、再読み込みなしで前のメッセージが表示されます（#225、Core #511）。** 保存済みの会話と一緒に Core が報告する完了済み Turn を使い、残っていた作業中の見出しを消します。修正が取り込まれ、組み合わせた Core で検証されるまでは、v0.6.1 の既知の問題が残ります。圧縮後に前のメッセージが見えないときは、ページを再読み込みしてください。
- **送信したメッセージや応答が保存済みの行に切り替わるときに、表示が飛んだり重複したりしないようにしました（#223）。** 保存済みの会話に切り替わる間も、順序と表示中の本文が保たれます。応答の保存は一度だけ通知されます。
- **Studio のガイドと同梱レシピの登録が終わってから、デスクトップ版の起動準備が完了します（#227、Core #510）。** 現在の Core オーナーに対する起動時の登録とガイドの選択を順番に行い、以前に削除されたガイドは戻しません。起動時に Studio のガイドが見つからないことがあった問題を修正します。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は、Studio の対応リリースが公開されたら Core v0.20.0 を使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

最終的な組み合わせは未検証です。公開された Core のタグ、デスクトップ版パッケージからの更新、会話と分析の修正を、組み合わせたビルドで確認します。#225 の修正が取り込まれ、検証できた時点で、既知の問題についての記述を日英両方から削除します。分析の所要時間は未計測です。
