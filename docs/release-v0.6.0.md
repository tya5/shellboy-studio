# Studio v0.6.0 — draft

## English

Planned release pairing: Core v0.19.0 (IPC 61). The Studio candidate has not been frozen or verified against this pairing.

### Changes since v0.5.0

- **Queued messages can point to the shell they are waiting for (#159).** When Core identifies the blocking foreground shell, the message says **Waiting for the shell to finish** and links to that shell in Activity, where you can move it to the background.
- **Analytics uses the same 24-hour window across usage sections (#188).** Tokens, Compaction, and By Thread now follow the rolling period selected in Overview. Switching sections keeps the window; **Refresh** updates it. Storage, Memory, and Index do not use the period control.
- **Thread sidebar filters and archive actions are more consistent (#175).** Search, tags, directory, and **Awaiting you** can be combined across Pinned, All, and Archived. Archived Threads appear only in Archived, and the sidebar selection bar archives the selected Threads in one press. Fold preferences reset once and then remember your choices.
- **Empty lists and unavailable data are easier to tell apart (#196).** Awaiting you labels idle Threads, Settings avoids repeating the same unavailable message, and Activity distinguishes an empty result from a failed read. Context commands, Services, and Schedules use consistent failure guidance.
- **The user guide clarifies shell input and message delivery.** Studio sends messages at the next safe boundary, not directly to a running shell. The English and Japanese guides explain the available shell and Run controls.
- **Quieter Analytics loading and diagnostics (#194).** Overview cards use a subdued placeholder while loading; technical read details move into a closed **Details** disclosure.
- **Clearer conversation status and controls (#195 A3/B3/B7/P).** The run strip separates state, current work, count, and elapsed time. The run strip uses `+` for lower-bound counts; B4 work summary rows do not. The footer distinguishes connection states without repeating paths, and the send shortcut moves to the Send tooltip. The model control stays unchanged.
- **Expanded Work groups read as one list (#200 C).** Opening a group turns its heading into a muted subheading with a divider. Member rows keep their appearance, and the collapsed heading is unchanged.
- **Icons align with single-line labels (#204).** Icon and label pairs align to the visible letters; multiline layouts and the icon-only rail keep their existing alignment.
- **Guide registration recovers after the owner operation epoch changes (#192).** Studio uses Core's current registration ID, and registering an already registered guide is a no-op.
- **Thread and shell actions are easier to find (#199).** The sidebar overflow opens Thread selection. Running shell rows put **Move to background** and **Stop this shell** in their own menu; stopping still asks for confirmation. Shell detail tooltips show the current wrap and formatting options.
- **Saved timestamps show a date when it isn't today (#201).** Today's entries still show just the time.
- **One app guide is available over HTTP and in Docs (#203).** Both expose the same text; agents can find it as `studio/app-guide.md`.
- **Studio uses standard glyphs across the interface (#205).** Labels and actions keep their meaning; the stop glyph stays filled.
- **Apps, Settings and Analytics distinguish first reads from settled results (#209).** The audit also removes duplicate controls and gives charts clearer accessible headings.
- **History tests use deterministic fixtures (#210).** The web tests no longer rely on wall-clock ordering or oversized setup for these checks.
- **Work summary rows show exact counts (#195 B4 V1).** Counts can span history pages and remain pending until known. Interrupted work and unreadable items appear separately, and running groups keep their running indicator and word.

### Pending landing

- **Easier navigation and touch controls (#197, including A8 D).** The narrow Thread drawer manages and restores keyboard focus, the header and drawer respect safe areas, wider touch layouts have larger targets, and long app names truncate beside a fixed Reload label. Dock and sheet count badges no longer shift tab labels or icons.
- **Consistent right-panel sections (#198 C).** Activity, Possessions, and the two request tabs share the section design without changing Analytics or Settings. **Stop everything…** moves into Running’s menu and explains its scope in the confirmation before you stop the Run and its shells.
- **Refreshes keep the last result visible (#202).** An in-flight read leaves rows, counts, and empty messages in place. A failed refresh is shown beside the retained result. Background hints do not silently swallow **Show more**; actions with unavailable facts explain why they cannot proceed.
- **Reply tabs show who sent the request (#206).** **Received** uses an inbox icon for requests this Thread answers, and **Sent** uses a paper plane for requests sent by this Thread. The per-message **Awaiting reply** status is unchanged.
- **Conversation stays steady during activity (#208).** The fix is intended to preserve scroll position and extent when tools update, model output streams, or both occur together, whether you follow the bottom or read earlier messages.
- **Requests are grouped by named recipient (#207).** You can answer requests to you as before and inspect requests to other names without answering on their behalf.
- **Schedule rows put actions in their menu (#211).** Rows show the next run and On/Off state; the menu toggles the schedule or opens the existing removal confirmation. Startup is unchanged.
- **Request detail shows sender and recipient (#213).** Thread parties link to their conversations; named recipients are plain text.

### Verification

- **Verified on draft base only (2026-11-29):** [Hosted Checks](https://github.com/tya5/shellboy-studio/actions/runs/46269582052) passed on Ubuntu 22.04, macOS 15 and Windows for `772ab68b987272bafee11682343629f5cb7e67e1`, including exact-pair owner tests with Core `3637440a95e2509ea268444ecefe1673b3c63e4a` (IPC 60). This is not evidence for Core v0.19.0 or IPC 61.
- **Not verified:** the Studio/Core release pairing, packages, upgrade and physical devices. The #202 panel refresh and #208 Conversation flicker fixes have not been verified on a real host. Synthetic captures do not count as real-host verification.

### Upgrade

Quit both Studio and Core before upgrading. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. Startup may migrate data; an automatic downgrade is not provided.

## 日本語

リリースの組み合わせ（予定）: Core v0.19.0（IPC 61）。Studio の候補はまだ確定しておらず、この組み合わせは未検証です。

### v0.5.0 からの変更

- **送信待ちのメッセージから、待機先のシェルを開けます (#159)。** Core が待機先のフォアグラウンドシェルを特定できる場合は、**シェルの終わりを待っています** と表示します。リンクから動作パネルの該当シェルを開き、バックグラウンドへ移せます。
- **分析の利用状況で同じ直近24時間を使います (#188)。** トークン、圧縮、スレッド別にも概要で選んだ期間が適用されます。画面を切り替えても期間は変わらず、**更新** で集計範囲を更新します。ストレージ、メモリー、インデックスには期間の切り替えはありません。
- **スレッド一覧の絞り込みとアーカイブ操作をそろえました (#175)。** 検索、タグ、ディレクトリー、**あなたの対応待ち** を組み合わせて、ピン留め、すべて、アーカイブを絞り込めます。アーカイブ済みのスレッドはアーカイブにのみ表示され、一覧から選んだスレッドは一度の操作でアーカイブできます。開閉状態は一度初期化し、その後は選択を記憶します。
- **空の一覧と取得できなかった情報を区別しやすくしました (#196)。** 対応待ちの休止行にラベルを表示し、設定では同じ取得不可の説明を繰り返しません。動作パネルは空の結果と読み取り失敗を区別し、コンテキストコマンド、サービス、スケジュールで案内をそろえました。
- **シェル入力とメッセージの送信について、ガイドを明確にしました。** Studio は実行中のシェルに直接入力せず、次の安全な区切りでメッセージを送ります。日英のガイドに、シェルと Run に対して使える操作を記載しています。
- **分析の読み込み表示と詳細情報を整理します (#194)。** 概要カードは読み込み中に控えめな表示を使い、技術的な読み取り情報は初期状態で閉じた **詳細** にまとめます。
- **会話の状態表示と操作を分かりやすくします (#195 A3/B3/B7/P)。** 実行欄で状態、実行内容、件数、経過時間を区切り、実行欄の下限の件数には `+` を付けますが、B4 の作業の要約行には付けません。フッターはパスを繰り返さずに接続状態を区別し、送信キーの案内は送信ボタンのツールチップに移します。モデルの操作は変わりません。
- **展開した作業グループを一つの一覧として見せます (#200 C)。** 開くと見出しが区切り線付きの控えめな小見出しになります。中の行と、閉じているときの見出しは変わりません。
- **1行のラベルとアイコンの位置をそろえます (#204)。** 表示される文字にアイコンの高さを合わせます。複数行のレイアウトとアイコンだけのレールは変わりません。
- **オーナーの操作世代が変わってもガイドを登録できます (#192)。** Core が現在通知している登録 ID を使い、登録済みのガイドは再登録しません。
- **スレッドとシェルの操作を見つけやすくしました (#199)。** サイドバーのメニューからスレッド選択を開始できます。実行中のシェルの行にはバックグラウンドへの移動と停止のメニューがあり、停止には引き続き確認が必要です。シェル詳細のツールチップは折り返しと整形の状態を示します。
- **今日以外の保存時刻には日付を表示します (#201)。** 今日の項目は引き続き時刻だけを表示します。
- **アプリガイドを HTTP と Docs で読めます (#203)。** 同じ内容を提供し、エージェントは `studio/app-guide.md` から参照できます。
- **Studio のアイコンを標準の図柄にそろえました (#205)。** ラベルと操作の意味は変わらず、停止には塗りつぶしたアイコンを使います。
- **アプリ、設定、分析で初回の読み込みと取得済みの結果を区別します (#209)。** 重複する操作を整理し、グラフに分かりやすい見出しを付けました。
- **履歴のウェブテストを安定させました (#210)。** 実時刻の順序や過大なテストデータに依存しません。
- **作業の要約行に正確な件数を表示します (#195 B4 V1)。** 履歴の複数ページにまたがる件数を集計し、確定まで集計中と表示します。中断と読み取れない項目は別々に示し、処理中の印とラベルは残します。

### main への反映待ち

- **狭い画面の操作とタッチ操作を改善します (#197、A8 D を含む)。** スレッドのドロワーはキーボードフォーカスを受け取り、閉じたときに元へ戻します。ヘッダーとドロワーはセーフエリアを避け、幅の広いタッチ画面では操作領域を広げます。長いアプリ名は省略し、再読み込みボタンのラベルは固定します。ドックとシートでは、件数によってタブのアイコンやラベルがずれません。
- **右パネルのセクションをそろえます (#198 C)。** 動作、所持品、依頼の2つのタブで同じ形式を使います。分析と設定は変わりません。すべてを停止する操作は実行中セクションのメニューに移し、確認画面で Run とそのシェルが停止することを説明します。
- **更新中も前回の結果を表示します (#202)。** 読み取り中は行、件数、空の案内を残し、更新に失敗した場合は前回の結果と一緒に失敗を表示します。バックグラウンド更新の通知で追加読み込みが黙って失われることはなく、操作に必要な情報が取得できない場合は理由を表示します。
- **依頼タブで送受信の向きが分かります (#206)。** **受けた依頼** は受信トレイ、**出した依頼** は紙飛行機のアイコンで示します。メッセージ単位の **返信待ち** は変わりません。
- **動作中の会話表示を安定させます (#208)。** ツールの更新やモデルの応答が流れているとき、または両方が同時に起きるときに、末尾を追っていても過去の発言を読んでいても、スクロール位置と範囲が保たれるようにします。
- **名前付き宛先ごとに依頼をまとめます (#207)。** 自分宛ての依頼には従来どおり回答でき、他の宛先の依頼は閲覧のみできます。
- **スケジュールの操作を行のメニューにまとめます (#211)。** 次回実行とオン・オフを表示し、メニューから切り替えや削除の確認ができます。起動設定は変わりません。
- **依頼の詳細に送信元と宛先を表示します (#213)。** スレッドは会話へのリンク、名前付き宛先は文字で表示します。

### 検証

- **草案の基準コミットのみ確認済み（2026-11-29）:** `772ab68b987272bafee11682343629f5cb7e67e1` の [ホスト CI](https://github.com/tya5/shellboy-studio/actions/runs/46269582052) が Ubuntu 22.04、macOS 15、Windows で成功しました。Core `3637440a95e2509ea268444ecefe1673b3c63e4a`（IPC 60）とのオーナーテストを含みますが、Core v0.19.0 や IPC 61 の検証ではありません。
- **未検証:** Studio と Core のリリースの組み合わせ、配布物、アップグレード、物理デバイス。#202 のパネル更新と #208 の会話のちらつきの修正は実環境では未検証です。合成データのキャプチャーは実環境での確認に含みません。

### アップグレード

アップグレード前に Studio と Core の両方を終了してください。新しい Core を起動する前に、Core のデータディレクトリー全体と、そこに含まれない設定ファイルをバックアップしてください。起動時にデータが移行される場合があり、自動で元のバージョンに戻すことはできません。
