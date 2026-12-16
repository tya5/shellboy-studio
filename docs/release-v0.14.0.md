# Studio v0.14.0

[日本語](#日本語)

## English

Changes since Studio v0.13.0.

- Update Studio and Shellboy Core together. Studio requires native IPC 123; it cannot connect to the IPC 111 owner paired with Studio v0.13.0 ([#508](https://github.com/tya5/shellboy-studio/issues/508)).

### Conversation

- Opening a Conversation no longer reads every branch in its History family; branch marks are read only for the History in view. Follow a branch link from the message it belongs to, even when the branch point has no visible row. Collapsed Work headings do not take those marks ([#491](https://github.com/tya5/shellboy-studio/issues/491)).
- An ongoing Turn keeps its last available group counts visible while they update, instead of cycling through counting and unknown states ([#454](https://github.com/tya5/shellboy-studio/issues/454)).
- Switching Threads no longer shows a spurious “message body unavailable” row ([#463](https://github.com/tya5/shellboy-studio/issues/463)).
- The “Composing reply” row no longer flashes when the next output is a tool call ([#469](https://github.com/tya5/shellboy-studio/issues/469)).

### Thread list and sidebar

- When you expand a parent Thread, a spinner takes the chevron’s place while its children load, without inserting a loading row ([#451](https://github.com/tya5/shellboy-studio/issues/451)).
- The Active list follows which Threads Core reports as active, and the “could not check every running Thread” notice no longer flickers during normal updates ([#458](https://github.com/tya5/shellboy-studio/issues/458), [#462](https://github.com/tya5/shellboy-studio/issues/462)).
- The open Thread’s header and its sidebar row show the same summary ([#459](https://github.com/tya5/shellboy-studio/issues/459)).
- A remote owner’s label and Refresh action no longer overlap in the sidebar group header ([#471](https://github.com/tya5/shellboy-studio/issues/471)).
- The sidebar’s child indicator agrees with Direct children in the right panel ([#475](https://github.com/tya5/shellboy-studio/issues/475)).

### Right panel and settings

- Right-panel tabs use consistent section headings, rows, and expand controls. Empty sections stay visible with a short message, including in Decisions and Activity ([#448](https://github.com/tya5/shellboy-studio/issues/448), [#457](https://github.com/tya5/shellboy-studio/issues/457), [#468](https://github.com/tya5/shellboy-studio/issues/468)).
- When an action can’t be used, its reason appears once as a notice after its controls. This applies in Settings, the Thread list’s paging controls, Instructions, and Embeddings setup ([#507](https://github.com/tya5/shellboy-studio/issues/507)).

### Inbox and Decisions

- New questions from enrolled remote owners appear in the Inbox without Refresh. The local and enrolled Inbox and the Decisions tab stay up to date as requests are asked, answered, or withdrawn ([#460](https://github.com/tya5/shellboy-studio/issues/460), [#470](https://github.com/tya5/shellboy-studio/issues/470)).
- The enrolled Inbox is an expandable band within the question list. It shows a lock and a short Read only label when applicable, and has a separate Refresh icon ([#478](https://github.com/tya5/shellboy-studio/issues/478), [#482](https://github.com/tya5/shellboy-studio/issues/482)).

### Connection and phone

- Opening Studio no longer leaves Conversation and the Thread list stuck on loading placeholders. Studio no longer reports History as unsupported before the connection is established ([#479](https://github.com/tya5/shellboy-studio/issues/479)).
- The visible Conversation and sidebar stay on screen when the managed Core connection drops or returns. Connection status stays in the status area instead of shifting Conversation with a banner; on phones, the footer shows the status and gives access to connection setup ([#489](https://github.com/tya5/shellboy-studio/issues/489), [#493](https://github.com/tya5/shellboy-studio/issues/493), [#494](https://github.com/tya5/shellboy-studio/issues/494)).

### Agent Guide

- The Agent Guide lists every available layout part and explains how to find an App’s ID to use in a layout ([#452](https://github.com/tya5/shellboy-studio/issues/452)).

### Core pairing and verification

Requires an exact native IPC 123 match with [Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0) (tag commit `e60211c1663c58b6b98d38aeb84f7724bada9e40`). Desktop packages pair it with [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0).

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.14.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.13.0 からの変更点です。

- Studio と Shellboy Core は一緒に更新してください。Studio にはネイティブ IPC 123 が必要です。Studio v0.13.0 と組み合わせていた IPC 111 のオーナーには接続できません（[#508](https://github.com/tya5/shellboy-studio/issues/508)）。

### 会話

- 会話を開くときに、履歴の分岐をすべて読み込むことはなくなりました。分岐マークは、表示範囲内の履歴についてのみ読み込みます。分岐点に表示行がない場合も、対応するメッセージから分岐リンクを開けます。折りたたまれた **Work** の見出しにマークが付くことはありません（[#491](https://github.com/tya5/shellboy-studio/issues/491)）。
- 進行中のターンでは、集計中と件数不明の表示を繰り返す代わりに、新しい件数が分かるまで直前の件数を表示します（[#454](https://github.com/tya5/shellboy-studio/issues/454)）。
- スレッドを切り替えたときに、不要な「メッセージ本文を取得できません」の行は表示されなくなりました（[#463](https://github.com/tya5/shellboy-studio/issues/463)）。
- 次の出力がツール呼び出しの場合に「回答メッセージ作成中」の行が一瞬表示されることはなくなりました（[#469](https://github.com/tya5/shellboy-studio/issues/469)）。

### スレッド一覧とサイドバー

- 親スレッドを展開すると、子スレッドの読み込み中は展開アイコンの位置にスピナーが表示され、読み込み中の行は追加されません（[#451](https://github.com/tya5/shellboy-studio/issues/451)）。
- 実行中の一覧は Core が報告する状態に沿って更新され、通常の更新で「実行中のスレッドの状態をすべて確認できませんでした」の通知が点滅しなくなりました（[#458](https://github.com/tya5/shellboy-studio/issues/458), [#462](https://github.com/tya5/shellboy-studio/issues/462)）。
- 開いているスレッドのヘッダーとサイドバーの行に、同じ概要が表示されます（[#459](https://github.com/tya5/shellboy-studio/issues/459)）。
- サイドバーのグループ見出しで、リモートオーナーの名前と更新操作が重ならなくなりました（[#471](https://github.com/tya5/shellboy-studio/issues/471)）。
- サイドバーの子スレッドマークと右パネルの「直接の子スレッド」の表示が一致します（[#475](https://github.com/tya5/shellboy-studio/issues/475)）。

### 右パネルと設定

- 右パネルの各タブで、セクションの見出し、行、展開操作の表示が統一されました。Decisions や Activity でも、空のセクションは短いメッセージを添えて表示されます（[#448](https://github.com/tya5/shellboy-studio/issues/448), [#457](https://github.com/tya5/shellboy-studio/issues/457), [#468](https://github.com/tya5/shellboy-studio/issues/468)）。
- 操作できないときは、その理由が操作欄の後に通知として一度だけ表示されます。Settings、スレッド一覧のページ切り替え、Instructions、Embeddings の設定が対象です（[#507](https://github.com/tya5/shellboy-studio/issues/507)）。

### Inbox と Decisions

- 登録済みのリモートオーナーからの新しい質問が、更新操作なしで Inbox に表示されます。ローカルと登録済みオーナーの Inbox、および Decisions は、質問の追加・回答・取り下げに合わせて更新されます（[#460](https://github.com/tya5/shellboy-studio/issues/460), [#470](https://github.com/tya5/shellboy-studio/issues/470)）。
- 登録済みオーナーの Inbox は、質問一覧の中で開閉できる帯になりました。読み取り専用の場合は鍵アイコンと短いラベルが表示され、更新は独立したアイコンから行えます（[#478](https://github.com/tya5/shellboy-studio/issues/478), [#482](https://github.com/tya5/shellboy-studio/issues/482)）。

### 接続とスマートフォン

- Studio を開いたときに、会話とスレッド一覧が読み込み中の表示のままになる問題を修正しました。接続が確立する前に、履歴が未対応だと表示されることもなくなりました（[#479](https://github.com/tya5/shellboy-studio/issues/479)）。
- Studio が管理する Core との接続が切れたり復旧したりしても、表示中の会話とサイドバーはそのまま残ります。接続状態はステータス欄に表示され、バナーで会話がずれることはありません。スマートフォンでは、フッターで状態を確認し、接続設定を開けます（[#489](https://github.com/tya5/shellboy-studio/issues/489), [#493](https://github.com/tya5/shellboy-studio/issues/493), [#494](https://github.com/tya5/shellboy-studio/issues/494)）。

### エージェントガイド

- エージェントガイドに、レイアウトで使えるすべてのパーツと、レイアウトに指定する App ID の調べ方を掲載しました（[#452](https://github.com/tya5/shellboy-studio/issues/452)）。

### Core の組み合わせと検証

[Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0)（タグのコミット `e60211c1663c58b6b98d38aeb84f7724bada9e40`）とのネイティブ IPC 123 の完全一致が必要です。デスクトップ版では [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0) と組み合わせます。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.14.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.13.0...v0.14.0
