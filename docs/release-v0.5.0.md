# Studio v0.5.0

## English

Pairing: Core v0.18.0 (`4268f4796b885c7f24a4693d4920820265bb8554`, IPC 58).

### Changes since v0.4.4

- **Analytics offers rolling 24-hour usage on Overview (#187).** Overview shows hourly requests across all Threads and can compare them with the previous 24 hours. Tokens, Compaction and By Thread continue to use the selected N-day range; the 24 hours control is available only on Overview. Large token values use compact notation, and lower-bound counts round down so they do not overstate what is known.
- **Interrupted writes can be checked without creating a duplicate (#185).** If Studio cannot confirm whether a message or action reached Core, it retains the original attempt and offers **Check outcome** when a receipt can be checked; it does not silently retry under a new operation ID.
- **Saved Context commands are visible in Activity (#182).** The **Context commands** group appears after **Schedules**, including in the phone sheet. Open a row to read its saved command and timeout; this panel does not run or edit commands.
- **Studio guides are available through Core docs (#183).** Studio registers its bundled guides as the `studio` docs source during setup, so they can be found with `shellboy docs list` and read with `shellboy docs get`. If you remove the source, Studio does not add it back automatically.
- **Apps open as separate pages and can update from their Thread (#176).** Open an app from its Thread's **Possessions** or from the Apps catalogue. App pages can redraw when their Thread or one of its services changes files in the app's `data/` folder. Review an app before using it: its Thread may have started a service that runs as a program on the owner's machine. See [Apps, guides, and troubleshooting](guides/user-guide.md#apps-guides-and-troubleshooting).
- **Apps can call named services of their Thread (#177).** Use `shellboy.call("tracker", "/issues")` to call a named Core service registered to the app's owning Thread. Multiple app pages can use the same service, and a page can call more than one. The page cannot start a service itself. See [Apps, guides, and troubleshooting](guides/user-guide.md#apps-guides-and-troubleshooting).
- **Studio accounts for reusable data with one byte budget (#184).** **Retained data budget (MiB)** in Settings controls how much reusable history, shell output, app pages and other retained data each Studio tab keeps. Under pressure, Studio evicts the least-recently-used data not in use first. See [Studio retained data](guides/user-guide.md#studio-retained-data).
- **Activity and Apps listings report bounded results accurately (#186).** Activity shows sections in a fixed order and reports incomplete reads instead of claiming empty results. Apps names appear in the catalogue; its list refreshes after changes and avoids repeating pages when Core returns the same cursor.

### Upgrade

Quit both Studio and Core before upgrading. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. Startup may migrate data; an automatic downgrade is not provided.

## 日本語

組み合わせ: Core v0.18.0 (`4268f4796b885c7f24a4693d4920820265bb8554`、IPC 58)。

### v0.4.4 からの変更

- **分析の概要で直近24時間の利用状況を確認できます (#187)。** 全スレッドのリクエスト数を1時間ごとに表示し、その前の24時間と比較できます。24時間の切り替えは概要にのみ表示され、トークン、圧縮、スレッド別は引き続き選択した日数を集計します。大きなトークン数は省略表記にし、下限値は実際より大きく見えないように切り捨てます。
- **結果が不明な操作を、重複送信せずに確認できます (#185)。** メッセージや操作が Core に届いたか確認できない場合、Studio は元の試行を保持します。受付結果を照会できる場合は **結果を確認** を表示し、新しい操作 ID で自動的に再試行することはありません。
- **動作パネルで保存済みのコンテキストコマンドを確認できます (#182)。** **スケジュール** の次に **コンテキストコマンド** が表示されます。スマホのシートでも同じ位置です。行を開いて保存済みのコマンドとタイムアウトを確認できますが、実行や編集はできません。
- **Core の docs から Studio のガイドを読めます (#183)。** 初期設定時に同梱のガイドを `studio` ドキュメントソースとして登録します。`shellboy docs list` で探し、`shellboy docs get` で読めます。ソースを削除しても自動では再登録されません。
- **アプリは個別のページで開き、スレッドから更新できます (#176)。** スレッドの所持品またはアプリ一覧から開けます。スレッドやそのサービスがアプリの `data/` フォルダー内のファイルを変更すると、ページの表示を更新できます。スレッドがオーナーのマシン上でサービスを起動している場合があるため、利用前にアプリを確認してください。
- **アプリから、そのスレッドの名前付きサービスを呼び出せます (#177)。** `shellboy.call("tracker", "/issues")` で、アプリを所有するスレッドに登録された Core サービスを呼び出せます。複数のページから同じサービスを利用でき、1つのページから複数のサービスを呼び出せます。ページ自体はサービスを起動できません。
- **再利用するデータに共通の容量上限を設けました (#184)。** 設定の **保持データの上限 (MiB)** で、タブごとに履歴、シェル出力、アプリのページなど、再利用のために保持するデータ量を設定できます。上限を超える場合は、使用中でないデータを、最後に使った時刻が古い順に破棄します。
- **動作とアプリの一覧で、取得できた範囲を正しく表示します (#186)。** 動作の各グループは決まった順序で表示され、読み取りが不完全な場合は空とは表示しません。アプリ一覧には名前が表示され、変更後に更新されます。Core が同じカーソルを返しても同じページを繰り返し表示しません。

### アップグレード

アップグレード前に Studio と Core の両方を終了してください。新しい Core を起動する前に、Core のデータディレクトリー全体と、そこに含まれない設定ファイルをバックアップしてください。起動時にデータが移行される場合があり、自動で元のバージョンに戻すことはできません。
