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

### Core pairing and related changes

TODO #230 — Core v0.20.0 pin not yet on Studio main.

TODO #216 — Not yet on Studio main.
- **Analytics reads the selected period directly (#216; Core #502).** Short periods no longer require scanning unrelated older history. Larger periods can still take multiple pages. Details shows only the exclusion counts Core reports.

TODO #223 — Not yet on Studio main; confirm the final landed scope.
- **Conversation acceptance tests follow the paired Core contract (#223).** The shared fixtures check exact Thread ordering and availability, identifier limits, and History excerpt rules against Core. This is a verification change, not a new conversation feature.

TODO #225 — Not yet on Studio main.
- **Earlier messages that belong in the current view appear after compaction without a reload (#225; Core #511).** Studio clears the stale **Working** heading when the live History tail confirms that the same Turn ended, even if Work data arrives later.

TODO #227 — Not yet on Studio main.
- **Desktop guide and recipe registration follows the current Core owner (#227; Core #510).** Successful registration reports ready only for that owner. A replacement owner cannot receive a stale registration write, and user removal of the Studio guide is respected.

TODO #220 — Include only if it lands on Studio main.
- **Connect a model service in one form (#220).** In personal and team mode, choose a provider, enter an endpoint when needed and a masked key, test the connection, and choose a model. Studio writes settings and credentials only when you select **Save**.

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

### Core との組み合わせと関連する変更

TODO #230 — Core v0.20.0 への固定は Studio の main に未反映です。

TODO #216 — Studio の main に未反映です。
- **分析では選んだ期間の記録を直接読み込みます（#216、Core #502）。** 短い期間を選んだときに、期間外の古い履歴をたどる必要がなくなります。対象の記録が多い場合は、引き続き複数ページを読み込みます。詳細には Core が報告した除外件数だけを表示します。

TODO #223 — Studio の main に未反映です。取り込まれた変更の範囲を確認してください。
- **会話の受け入れテストを、組み合わせる Core の仕様に合わせました（#223）。** 共通のテストデータを使い、スレッドの順序と利用可否、ID の上限、履歴の抜粋ルールを Core と照合します。会話の機能追加ではなく、検証の変更です。

TODO #225 — Studio の main に未反映です。
- **圧縮後も、現在の表示範囲に含まれる過去のメッセージが再読み込みなしで表示されます（#225、Core #511）。** 最新の履歴から同じ Turn の終了を確認すると、作業の情報が後から届いても、残っていた **処理中** の見出しを消します。

TODO #227 — Studio の main に未反映です。
- **デスクトップ版のガイドとレシピは、現在の Core オーナーに登録されます（#227、Core #510）。** 登録の完了は、対象のオーナーが現在も有効な場合にだけ通知します。切り替わったオーナーには古い登録処理を書き込まず、利用者が削除した Studio ガイドは復元しません。

TODO #220 — Studio の main に取り込まれた場合にのみ掲載してください。
- **1つのフォームでモデルサービスに接続できます（#220）。** 個人用とチーム用のどちらでも、プロバイダーを選び、必要に応じてエンドポイントを入力し、伏せ字のキーを使って接続をテストしてからモデルを選びます。設定と認証情報は **保存** を選んだときにだけ書き込みます。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は Core v0.20.0 を使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

公開された Core のタグは #230 の検証に使ったリビジョンと一致しています。#230 のビルドでは、組み合わせる Core を使った Ubuntu の CI と macOS での再検証が通りました。Studio の最終ビルド、パッケージからの更新、実機での動作はこの検証の対象外です。分析の所要時間は未計測です。
