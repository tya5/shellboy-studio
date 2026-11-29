# Draft release notes after Studio v0.5.0

**Draft only:** These changes are not on Studio main and are not included in v0.5.0. This is not a release candidate or a release-pair announcement.

## Changes since v0.5.0 (draft)

- **Analytics shares a rolling 24-hour window (#188).** Tokens, Compaction, and By Thread can show real usage data for the last 24 hours. The same selected window is used across these sections, so switching sections does not start a different period.
- **A queued message identifies the shell holding it (#159).** When your own message is waiting for a shell to finish, the row shows **Waiting for the shell to finish** and a link that opens that shell in Activity.
- **Sidebar filters work together (#175).** Combine **Awaiting you** with search, tags, and directory filters. Filtered results follow creation order. Archive and Unarchive apply on one press; Delete keeps its preview. These combined sidebar filters require a Core newer than v0.18.0.
- **Guides match current behavior.** The user guide explains the held-message link, shared Analytics window, and combined sidebar filters. Its Japanese retained-data section now matches the English explanation of the per-tab budget, in-use data, and eviction. The Archive guidance also says Archive and Unarchive take one press while Delete keeps its preview.

## 日本語

**ドラフトのみ:** 以下の変更は Studio main にはまだ反映されておらず、v0.5.0 にも含まれません。リリース候補やリリースペアの告知ではありません。

### v0.5.0 以降の変更（ドラフト）

- **分析で直近24時間の期間を共有できます (#188)。** トークン、圧縮、スレッド別で、直近24時間の実際の使用データを確認できます。これらの画面では同じ期間を使うため、画面を切り替えても別の期間にはなりません。
- **シェルの終了待ちメッセージから対象を開けます (#159)。** 自分が送ったメッセージがシェルの終了を待っている場合、行に **シェルの終わりを待っています** と表示され、**動作タブでシェルを開く** リンクから対象を開けます。
- **サイドバーの絞り込みを組み合わせられます (#175)。** **あなた待ち** と検索、タグ、ディレクトリを組み合わせられます。絞り込み中の結果は作成順に並びます。**アーカイブ** と **アーカイブ解除** は1回押すと適用され、**削除** ではプレビューを確認します。このサイドバー絞り込みには v0.18.0 より新しい Core が必要です。
- **ガイドを現在の動作に合わせました。** ユーザーガイドに、終了待ちメッセージのリンク、Analytics の共有期間、組み合わせ可能なサイドバー絞り込みを記載しました。日本語の保持データの説明を英語版に合わせ、タブごとの上限、使用中データ、破棄の動作を説明しています。**アーカイブ** と **アーカイブ解除** は1回、**削除** はプレビューを表示することも明記しました。
