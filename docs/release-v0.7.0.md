# Studio v0.7.0

[日本語](#日本語)

## English

Studio v0.7.0 pairs with Core v0.20.0 (IPC 71).

### Changes since v0.6.1

- **Thread selection takes less space (#209).** Bulk actions share one toolbar. Less-used actions are in a keyboard-accessible menu, and phone navigation leaves room for the selection controls while selection is active.
- **Team deployments can route each signed-in person to their own Studio owner (#221).** In an opt-in deployment with a configured gateway, Studio uses the identity verified by that gateway. If your owner is not ready or cannot be reached, Studio still shows your signed-in identity and offers **Manage gateway session**. Only the unreachable state offers **Retry**. Personal Studio is unchanged.
- **Request details have one Back control (#222).** The control names the list it returns to, without a second heading repeating the same name.
- **Desktop startup errors open troubleshooting instead of stopping at a popup (#231).** When Studio can serve the page, troubleshooting opens in Studio. Otherwise, the launcher prepares a local report; if it cannot open the file, it shows the path. The report explains what happened and lets you copy details. If Studio starts but guide or recipe setup fails, it shows a warning with details and restart instructions; you can still use Studio.
- **Open a Thread's compaction details from Analytics.** The **By Thread** view links to the selected Thread in **Compaction**. That selection is part of the link, so it can be reopened directly. Token and model breakdowns also use simpler, flatter detail views.
- **App tabs and shared controls are easier to scan (#229).** Tabs no longer use an extra surrounding card, alerts line up with the page, and icon-only controls such as **Close** show tooltips without shrinking the phone touch target.

- **The composer keeps the one-line tool status from v0.6.1 (#228).** Long descriptions are truncated with the full text available on hover or keyboard focus; the running count and elapsed time stay visible.

### Core pairing and related changes

- **Analytics reads the selected period directly (#216; Core #502).** Short periods no longer require scanning unrelated older history. Larger periods can still take multiple pages. Details shows only the exclusion counts Core reports.

- **Conversation acceptance tests follow the paired Core contract (#223).** The shared fixtures check exact Thread ordering and availability, identifier limits, and History excerpt rules against Core. This is a verification change, not a new conversation feature.

- **Earlier messages that belong in the current view appear after compaction without a reload (#225; Core #511).** Studio clears the stale **Working** heading when the live History tail confirms that the same Turn ended, even if Work data arrives later.

### Test coverage

- **Exact-pair CI (#217).** The WebSocket operation-epoch test isolates receipt pressure from guide registration. The browser test harness also reports Chrome exit before it reports teardown complete. These changes affect tests, not app behavior.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you start Core separately, use Core v0.20.0. Core may migrate data on startup; there is no automatic downgrade.

### Verification

The published Core tag matches the revision used for the #230 checks. The #230 build passed Ubuntu exact-pair owner CI and a macOS real-owner rerun. These checks do not verify the final Studio release build, packaged upgrades, or physical-device behavior. No timing result is claimed for Analytics.

## 日本語

Studio v0.7.0 と組み合わせる Core のバージョンは v0.20.0（IPC 71）です。

### v0.6.1 からの変更

- **スレッド選択時の操作欄がコンパクトになりました（#209）。** 一括操作を1つのツールバーにまとめました。使用頻度の低い操作はキーボードでも開けるメニューに入り、スマートフォンでは選択中の操作に必要な場所を確保します。
- **チーム構成では、サインインした利用者ごとに自分の Studio オーナーへ接続できます（#221）。** 管理者がゲートウェイを設定して有効にした場合に、ゲートウェイが確認したユーザー情報を使います。オーナーの準備ができていない場合や接続できない場合も、サインイン中のユーザー情報とゲートウェイのセッション管理へのリンクを表示します。**再試行** は接続できない場合にのみ表示します。個人用 Studio の使い方は変わりません。
- **依頼の詳細には、戻り先がわかるボタンだけを表示します（#222）。** 戻るボタンと同じ名前を隣の見出しに繰り返しません。
- **デスクトップ版の起動エラー時に、ポップアップだけで終わらず、問題解決の画面を開きます（#231）。** Studio がページを表示できない場合はローカルのレポートを用意し、ファイルを開けない場合はそのパスを案内します。レポートでは何が起きたかを確認し、詳細をコピーできます。Studio が起動してガイドやレシピの設定に失敗した場合は、詳細と再起動の手順を含む警告を表示し、Studio は引き続き使えます。
- **分析からスレッドの圧縮の詳細を開けます。** **スレッド別** から、選んだスレッドの **圧縮** を開けます。選択したスレッドはリンクに含まれるため、同じ詳細を直接開けます。トークンとモデルの内訳も、入れ子を減らして見やすくしました。
- **アプリのタブと共通の操作ボタンを見やすくしました（#229）。** アプリのタブを囲む余分な枠をなくし、通知をページの端にそろえました。**閉じる** などのアイコンだけのボタンにツールチップを表示し、スマートフォンでのタッチ領域は小さくしません。

- **ツール実行中も、入力欄の上にある v0.6.1 の1行表示を維持します（#228）。** 長い説明は省略されますが、マウスを重ねるかキーボードでフォーカスすると全文を確認できます。実行中の件数と経過時間は引き続き表示されます。

### Core との組み合わせと関連する変更

- **分析では選んだ期間の記録を直接読み込みます（#216、Core #502）。** 短い期間を選んだときに、期間外の古い履歴をたどる必要がなくなります。対象の記録が多い場合は、引き続き複数ページを読み込みます。詳細には Core が報告した除外件数だけを表示します。

- **会話の受け入れテストを、組み合わせる Core の仕様に合わせました（#223）。** 共通のテストデータを使い、スレッドの順序と利用可否、ID の上限、履歴の抜粋ルールを Core と照合します。会話の機能追加ではなく、検証の変更です。

- **圧縮後も、現在の表示範囲に含まれる過去のメッセージが再読み込みなしで表示されます（#225、Core #511）。** 最新の履歴から同じ Turn の終了を確認すると、作業の情報が後から届いても、残っていた **処理中** の見出しを消します。

### テストの変更

- **組み合わせる Core を使った CI（#217）。** WebSocket の操作エポックを検証するテストでは、操作の受付記録に負荷をかける処理をガイド登録から分離しました。また、ブラウザーのテストでは Chrome の終了を確認してから後処理の完了を報告します。アプリの動作は変わりません。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は Core v0.20.0 を使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

公開された Core のタグは #230 の検証に使ったリビジョンと一致しています。#230 のビルドでは、組み合わせる Core を使った Ubuntu の CI と macOS での再検証が通りました。Studio の最終ビルド、パッケージからの更新、実機での動作はこの検証の対象外です。分析の所要時間は未計測です。
