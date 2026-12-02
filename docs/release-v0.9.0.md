<!--
Draft, not a release candidate. The published Studio v0.8.0 tag peels to
08cba4d82953e43bbfa70e365d0f4d0cb202896e, also main at drafting time.
No post-v0.8.0 changes were on main at drafting time.

- #269: pending landing; waits for user acceptance of the mock (reviewed with #272).
- #272: pending landing; mock only, awaiting user acceptance before implementation.
  Depends on Core #548. Recheck the final progress record and UI wording at the cut.
- #270: pending landing; in review. Recheck the final behavior and platform evidence.
- #259: pending landing; user mock acceptance still required. Add to the notes
  only if the pager-only change is in the release cut.

This release waits for Studio #272 to land and for the paired Core to include
Core #548. Do not cut the release without both. At the cut, remove only optional
items not included in the release and add other landed changes since v0.8.0. Confirm the released Core tag and peeled revision, the
bundled Services version, and the verification results before publication.
-->

# Studio v0.9.0

[日本語](#日本語)

## English

Studio, Core, and Shellboy Services are planned to release together after Core's safety changes land. The planned pairing is Core v0.22.0 (tag and revision not yet confirmed). The Services version bundled in desktop packages is still to be set at the release cut.

### Changes since v0.8.0

- **Desktop startup shows progress, not a troubleshooting screen (#269).** While Core is starting normally, Studio shows what it is doing. Troubleshooting and Retry appear only when startup actually fails or Core exits before it is ready.
- **See the whole startup sequence and what is happening now (#272).** The startup view shows which steps are done, current, or not yet started. It explains why a database check is needed, shows elapsed time, and labels any estimate as such. A database-check estimate is based on the last comparable check on this database; a first check has no estimate. The current step also explains what quitting means, and technical stage names are available in Copy details.
- **Desktop Quit lets the managed Core finish safely (#270).** If Core is still starting, quitting Studio leaves startup work running in the background and defers shutdown until Core is ready. Desktop Quit, TERM or HUP on macOS and Linux, and shutdown or sign-out on Windows use the same graceful shutdown path for the Core that Studio started. Studio does not stop a separately managed Core or force-stop a draining Core. If a clean shutdown cannot be confirmed, Studio records the exit as unconfirmed.

### Upgrade

Quit Studio and let Core finish shutting down before upgrading. If you manage Core separately, shut it down yourself. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. Use the confirmed Core version listed above if you run Core separately. Core may migrate data at startup; there is no automatic downgrade.

### Verification

Verification of the final release cut is pending. Check all supported OSes and the release-tag packaged smoke tests before publication. Browser mocks do not verify native startup, and packaged smoke tests do not by themselves verify a real Windows shutdown or sign-out.

## 日本語

Core の安全性に関する変更が取り込まれた後、Studio、Core、Shellboy Services を同時に公開する予定です。組み合わせる Core は v0.22.0 を予定していますが、タグとリビジョンは未確定です。デスクトップ版に同梱する Services のバージョンは、リリース対象の確定時に決まります。

### v0.8.0 からの変更

- **デスクトップの通常起動中は、トラブルシューティングではなく進捗を表示します（#269）。** Core の起動中は、何を処理しているかを表示します。起動に失敗した場合、または準備が整う前に Core が終了した場合にのみ、トラブルシューティングと再試行を表示します。
- **起動全体の手順と、現在の処理を確認できます（#272）。** 起動画面では、各手順が完了・実行中・未開始のどれかを表示します。データベースを確認する理由と経過時間を示し、見積もりを表示するときは目安であることを明記します。データベース確認の目安は同じデータベースでの前回の同種の確認に基づき、初回は表示しません。実行中の手順では、今終了するとどうなるかも説明します。技術的なステージ名は「詳細をコピー」で確認できます。
- **デスクトップ版を終了すると、Studio が起動した Core は安全に終了するための処理を行います（#270）。** Core の起動中に Studio を終了しても、起動処理はバックグラウンドで続き、Core の準備が整ってから終了処理を始めます。デスクトップ版の終了、macOS と Linux の TERM・HUP、Windows のシャットダウン・サインアウトでは、Studio が起動した Core に同じ終了処理を要求します。別途管理されている Core は停止せず、終了処理中の Core を強制終了しません。正常に終了したことを確認できない場合、その終了は未確認として記録します。

### 更新時

更新前に Studio を終了し、Core の終了処理が完了するまで待ってください。Core を別途管理している場合は、ご自身で終了してください。新しい Core を起動する前に、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。Core を別に起動する場合は、上記の組み合わせが確定してから、そのバージョンを使用してください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

最終リリース対象の検証は未完了です。公開前に、サポート対象の全 OS と、リリースタグで作成したパッケージのスモークテストを確認します。ブラウザーでのモック確認はネイティブ環境での起動を検証するものではなく、パッケージのスモークテストだけでは Windows の実際のシャットダウンやサインアウトは検証できません。
