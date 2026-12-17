# Studio v0.15.1

[日本語](#日本語)

## English

Changes since Studio v0.15.0.

- Studio v0.15.1 works with the same Core as Studio v0.15.0: Core v0.28.0 (native IPC 123). Update Studio only; no Core update is needed.

### Conversation

- On Windows, images you paste, attach or drop in the Composer could not be sent: Studio refused the send with “not allowed” or “draft submission requires managed attachments”. They now send. A message that contains only images, with no text, can now be sent on every OS ([#525](https://github.com/tya5/shellboy-studio/issues/525)).
- Choosing a model, connection or effort in the Conversation’s model picker now shows in the model chip as soon as Core answers. Before, the chip kept the old choice until something else re-read the Thread, and a second pick made in that time could fail ([#526](https://github.com/tya5/shellboy-studio/issues/526)).

### Settings

- In Thread Settings, changes to max output tokens, the auto-summary threshold, the retained share, max summary characters and spill now show as soon as Core answers. Before, the row stayed on “Reading” until the Thread was re-read. The Settings title row shows the same title as the header after a rename. The working folder row is unchanged: it still updates only after the Thread is re-read ([#527](https://github.com/tya5/shellboy-studio/issues/527)).

### Core pairing and verification

Requires an exact native IPC 123 match with [Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0) (tag commit `e60211c1663c58b6b98d38aeb84f7724bada9e40`). Desktop packages pair it with [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0).

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.15.1/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.15.0 からの変更点です。

- Studio v0.15.1 は Studio v0.15.0 と同じ Core（Core v0.28.0、ネイティブ IPC 123）で動作します。更新が必要なのは Studio だけで、Core の更新は不要です。

### 会話

- Windows で、入力欄に貼り付け・添付・ドロップした画像を送れず、「not allowed」や「draft submission requires managed …」と表示されて拒否されていました。送れるようになりました。また、テキストのない画像だけのメッセージも、どの OS でも送れます（[#525](https://github.com/tya5/shellboy-studio/issues/525)）。
- 会話のモデル選択でモデル・接続・推論の深さを選ぶと、Core が応答した時点でモデルのチップに反映されます。これまでは、別の操作でスレッドが読み直されるまでチップが古い選択のままで、その間に行った 2 回目の選択が失敗することがありました（[#526](https://github.com/tya5/shellboy-studio/issues/526)）。

### 設定

- スレッド設定で、最大出力トークン、自動要約の閾値、保持する割合、要約の最大文字数、退避の変更が、Core の応答後すぐに表示されます。これまでは、スレッドが読み直されるまで行が「読み込み中」のままでした。また、名前を変更した後、設定のタイトル行がヘッダーと同じタイトルを表示します。作業フォルダの行は変わらず、これまでどおりスレッドが読み直されたときに更新されます（[#527](https://github.com/tya5/shellboy-studio/issues/527)）。

### Core の組み合わせと検証

[Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0)（タグのコミット `e60211c1663c58b6b98d38aeb84f7724bada9e40`）とのネイティブ IPC 123 の完全一致が必要です。デスクトップ版では [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0) と組み合わせます。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.15.1/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.15.0...v0.15.1
