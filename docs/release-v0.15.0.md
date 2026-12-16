# Studio v0.15.0

[日本語](#日本語)

## English

Changes since Studio v0.14.0.

- Studio v0.15.0 works with the same Core as Studio v0.14.0: Core v0.28.0 (native IPC 123). Update Studio only; no Core update is needed.

### Conversation

- While you read above the newest messages, content appended below, including Work groups, no longer moves the row you are reading ([#432](https://github.com/tya5/shellboy-studio/issues/432)).
- A Work group’s summary row keeps one look whether it is open or closed, and shows a chevron that rotates when it opens ([#516](https://github.com/tya5/shellboy-studio/issues/516)).
- Images in a reply, saved attachments and Outputs previews open in an image viewer with previous and next, zoom, and fit. Several images in one reply show as a thumbnail grid. In the desktop app you can mark an area of a local image, or the whole image, and add a note: the cropped area is attached to your draft, and the note is sent as a line naming the file and the area ([#522](https://github.com/tya5/shellboy-studio/issues/522)).
- Images you send from the Composer (Attach images, paste or drop) now show in the conversation after sending. Before, they showed “Image unavailable” once the message was saved ([#521](https://github.com/tya5/shellboy-studio/issues/521)).
- A saved attachment image or local Markdown image that is already shown stays shown when the connection drops and returns, or when unrelated content is appended. A failed load is no longer remembered across a new connection, so the image is tried again after reconnecting ([#521](https://github.com/tya5/shellboy-studio/issues/521)).
- A file link in a reply opens the file, and a separate **Show in folder** button next to it reveals it. The button appears on hover or keyboard focus, and is always visible on touch screens. A successful open or reveal shows no notice. A failure shows a notice that you can close with its close button or with Escape while focus is in that file action ([#523](https://github.com/tya5/shellboy-studio/issues/523)).

### Work

- Background shells owned by a Thread stay under **Running** until they end, including after the Turn has finished ([#519](https://github.com/tya5/shellboy-studio/issues/519)).
- The pending-input row in Work shows its title in full and names the shell or Run that holds it. The Conversation caption “Waiting for the shell to finish” is replaced by this row ([#466](https://github.com/tya5/shellboy-studio/issues/466), [#512](https://github.com/tya5/shellboy-studio/issues/512)).
- Section lists give rows without a menu their full width. In narrow lists, titles can use two lines, and Schedule keeps its status beside the timestamp ([#513](https://github.com/tya5/shellboy-studio/issues/513), [#514](https://github.com/tya5/shellboy-studio/issues/514)).

### Sidebar

- On PCs with a touch screen or pen, the child mark’s hover area no longer covers the start of the parent Thread’s title ([#515](https://github.com/tya5/shellboy-studio/issues/515)).
- Child marks and counts stay visible while the Thread list reloads after Core is replaced ([#518](https://github.com/tya5/shellboy-studio/issues/518)).
- A child list that does not answer now settles instead of waiting forever: a failed read shows its error with Retry, and a sent change whose reply is lost is shown as unconfirmed. The report from another PC, where clicking the child mark did nothing, is still open ([#392](https://github.com/tya5/shellboy-studio/issues/392)).

### Settings and Storage

- Setup Embeddings no longer shows literal backticks around the connection name in the unsupported-connection reason ([#511](https://github.com/tya5/shellboy-studio/issues/511)).
- In Storage, a delete confirmation you reopen is not affected by the result of a delete you dismissed earlier, and its blocked reason appears below the dialog actions ([#510](https://github.com/tya5/shellboy-studio/issues/510)).

### Long-open tabs

- Studio keeps less memory in a tab that stays open for a long time, because rendered screens from earlier updates are no longer kept alive ([#144](https://github.com/tya5/shellboy-studio/issues/144)).

### Core pairing and verification

Requires an exact native IPC 123 match with [Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0) (tag commit `e60211c1663c58b6b98d38aeb84f7724bada9e40`). Desktop packages pair it with [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0).

CLI archives and desktop bundles include the [third-party notices](https://github.com/tya5/shellboy-studio/blob/v0.15.0/docs/development/third-party-notices.md) for Studio, Core, and Services. Verify the downloads against `SHA256SUMS` before opening them.

## 日本語

Studio v0.14.0 からの変更点です。

- Studio v0.15.0 は Studio v0.14.0 と同じ Core（Core v0.28.0、ネイティブ IPC 123）で動作します。更新が必要なのは Studio だけで、Core の更新は不要です。

### 会話

- 最新のメッセージより上を読んでいるとき、下に追加される内容（作業のグループを含む）で、読んでいる行が動かなくなりました。（[#432](https://github.com/tya5/shellboy-studio/issues/432)）
- 作業グループの要約行は、開いていても閉じていても同じ見た目になり、開閉を示す矢印が表示されます。開くと矢印が回転します。（[#516](https://github.com/tya5/shellboy-studio/issues/516)）
- 返信内の画像、保存済みの添付画像、成果物のプレビューを、画像ビューアで開けるようになりました。前後の移動・拡大・全体表示ができます。1 つの返信に複数の画像があるときは、サムネイルの一覧で表示します。デスクトップ版では、ローカルの画像の範囲、または画像全体に印を付けてメモを追加できます。切り出した範囲は下書きに添付され、メモはファイル名と範囲を示す 1 行として送られます（[#522](https://github.com/tya5/shellboy-studio/issues/522)）。
- 入力欄から送った画像（画像の添付・貼り付け・ドロップ）が、送信後も会話に表示されるようになりました。これまでは、メッセージが保存されると「画像を表示できません」と表示されていました（[#521](https://github.com/tya5/shellboy-studio/issues/521)）。
- すでに表示されている保存済みの添付画像とローカルの Markdown 画像は、接続が切れて戻ったときや、無関係な内容が追加されたときも表示されたままになります。読み込みの失敗は新しい接続をまたいで記憶されなくなり、再接続後にもう一度読み込みます（[#521](https://github.com/tya5/shellboy-studio/issues/521)）。
- 返信内のファイルリンクはファイルを開き、隣の **フォルダで表示** ボタンで場所を表示します。ボタンはホバーまたはキーボードフォーカス時に表示され、タッチ画面では常に表示されます。開く・表示が成功したときに通知は出ません。失敗したときは通知が表示され、閉じるボタン、またはそのファイル操作にフォーカスがあるときの Escape で閉じられます。（[#523](https://github.com/tya5/shellboy-studio/issues/523)）

### 作業

- スレッドが持つバックグラウンドのシェルは、ターンが終わった後も、終了するまで **実行中** に表示されます。（[#519](https://github.com/tya5/shellboy-studio/issues/519)）
- 作業の保留中の入力の行は、タイトルが読める幅で表示され、保留しているシェルまたは Run を示します。会話の「シェルの終わりを待っています」という表示は、この行に置き換わりました。（[#466](https://github.com/tya5/shellboy-studio/issues/466), [#512](https://github.com/tya5/shellboy-studio/issues/512)）
- セクションの一覧で、メニューのない行が全幅を使えるようになりました。幅の狭い一覧ではタイトルを2行まで表示でき、スケジュールでは状態が日時の横に並びます。（[#513](https://github.com/tya5/shellboy-studio/issues/513), [#514](https://github.com/tya5/shellboy-studio/issues/514)）

### サイドバー

- タッチ画面やペンのある PC で、子スレッドマークのホバー領域が親スレッド名の先頭を隠さなくなりました。（[#515](https://github.com/tya5/shellboy-studio/issues/515)）
- Core が入れ替わってスレッド一覧を再読み込みする間も、子スレッドのマークと件数は表示されたままになります。（[#518](https://github.com/tya5/shellboy-studio/issues/518)）
- 子スレッド一覧の読み込みに応答がない場合に、待ち続けず結果が確定するようになりました。読み込みの失敗はエラーと再試行で表示され、送信済みの変更の応答が失われた場合は「未確認」と表示されます。別の PC で子スレッドマークを押しても何も起きなかった報告は、引き続き対応中です。（[#392](https://github.com/tya5/shellboy-studio/issues/392)）

### 設定とストレージ

- 埋め込みの設定で、対応していない接続の理由に表示される接続名の前後に、バッククォートがそのまま表示されなくなりました。（[#511](https://github.com/tya5/shellboy-studio/issues/511)）
- ストレージで、閉じた削除の結果が、開き直した削除の確認に影響しなくなりました。操作できない理由はダイアログの操作ボタンの下に表示されます。（[#510](https://github.com/tya5/shellboy-studio/issues/510)）

### 長時間開いたタブ

- 長時間開いたままのタブで、以前の更新で描画した画面が保持されなくなり、Studio が使うメモリが減ります。（[#144](https://github.com/tya5/shellboy-studio/issues/144)）

### Core の組み合わせと検証

[Core v0.28.0](https://github.com/tya5/shellboy/releases/tag/v0.28.0)（タグのコミット `e60211c1663c58b6b98d38aeb84f7724bada9e40`）とのネイティブ IPC 123 の完全一致が必要です。デスクトップ版では [Services v0.10.0](https://github.com/tya5/shellboy-services/releases/tag/v0.10.0) と組み合わせます。

CLI アーカイブとデスクトップ版には Studio、Core、Services の[サードパーティのライセンス通知](https://github.com/tya5/shellboy-studio/blob/v0.15.0/docs/development/third-party-notices.md)を同梱します。ダウンロードしたファイルは、開く前に `SHA256SUMS` で照合してください。

**Full Changelog**: https://github.com/tya5/shellboy-studio/compare/v0.14.0...v0.15.0
