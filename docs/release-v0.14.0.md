# Studio v0.14.0

[日本語](#日本語)

## English

Changes since Studio v0.13.0.

- Update Studio and Shellboy Core together. Studio requires native IPC 123; it cannot connect to the IPC 111 owner paired with Studio v0.13.0 ([#508](https://github.com/tya5/shellboy-studio/issues/508)).
- Keep your place in Conversation when the managed Core connection drops or returns. Studio shows the connection state in its status area without inserting a banner above the conversation ([#493](https://github.com/tya5/shellboy-studio/issues/493)).
- Opening a Conversation no longer reads every branch in its History family; branch marks are read only for the History in view. Follow a branch link from the message it belongs to, even when the branch point has no visible row. Collapsed Work headings do not take those marks ([#491](https://github.com/tya5/shellboy-studio/issues/491)).
- When an action can’t be used, its reason appears once as a notice after its controls. This applies in Settings, the Thread list’s paging controls, Instructions, and Embeddings setup ([#507](https://github.com/tya5/shellboy-studio/issues/507)).

### Core pairing and verification

Requires an exact native IPC 123 match with [Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0) (tag commit `e60211c1663c58b6b98d38aeb84f7724bada9e40`). Desktop packages pair it with [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0).

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.14.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.13.0 からの変更点です。

- Studio と Shellboy Core は一緒に更新してください。Studio にはネイティブ IPC 123 が必要です。Studio v0.13.0 と組み合わせていた IPC 111 のオーナーには接続できません（[#508](https://github.com/tya5/shellboy-studio/issues/508)）。
- Studio が管理する Core との接続が切れたり復旧したりしても、会話を読んでいる位置がずれません。接続状態はステータス欄に表示され、会話の上にバナーは挿入されません（[#493](https://github.com/tya5/shellboy-studio/issues/493)）。
- 会話を開くときに、履歴の分岐をすべて読み込むことはなくなりました。分岐マークは、表示範囲内の履歴についてのみ読み込みます。分岐点に表示行がない場合も、対応するメッセージから分岐リンクを開けます。折りたたまれた **Work** の見出しにマークが付くことはありません（[#491](https://github.com/tya5/shellboy-studio/issues/491)）。
- 操作できないときは、その理由が操作欄の後に通知として一度だけ表示されます。Settings、スレッド一覧のページ切り替え、Instructions、Embeddings の設定が対象です（[#507](https://github.com/tya5/shellboy-studio/issues/507)）。

### Core の組み合わせと検証

[Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0)（タグのコミット `e60211c1663c58b6b98d38aeb84f7724bada9e40`）とのネイティブ IPC 123 の完全一致が必要です。デスクトップ版では [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0) と組み合わせます。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.14.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.13.0...v0.14.0
