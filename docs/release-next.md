# Studio next release (draft)

[日本語](#日本語)

## English

This draft is based on Studio main, which pairs with Core v0.20.0 (IPC 71).

### Changes since v0.7.1

- **Activity counts and status no longer wait for excerpts (#240).** Activity shows the counts and rows from the accepted Work result first. Message excerpts fill in as they become available.
- **Activity and shell controls use the same shell state (#242).** Both reflect the same accepted execution status. The selected shell's output stays visible after the execution leaves the active Work list.
- **Connect a model service uses one form in personal and team mode (#220).** Choose a provider, enter an endpoint if needed and an API key, test the connection, choose a model, then save. Testing does not save the configuration or credentials.
- **Desktop guide setup follows the selected Core owner (#227).** Desktop readiness waits for guide registration for the current owner. If the owner changes before a pending write is sent, Studio does not send that write to the replacement owner.

### Pending release inclusion

- **Pending: Core management keeps work visible during refresh (#245).** Landed on main; listed here pending release inclusion. Owner hints trigger a refresh without clearing the last accepted rows. **Stop Core** sends immediately; **Restart owner** still asks for confirmation when work is running.
- **Pending: The sidebar and Branches share accepted Thread facts (#247).** The sidebar derives active membership from accepted Thread summaries. Conversation marks and Branches share family information, while the graph waits for matching History before showing the new paths.
- **Pending: Team mode supports OIDC sign-in (#246).** This adds the OIDC sign-in option alongside the existing forward-auth resolver path.
- **Pending: Received requests show their reply state in Conversation (#244).** A request shows whether it is awaiting a reply, replied to, or withdrawn. Replied requests link to the reply.

### Upgrade

Quit Studio and shut down Core before upgrading. Back up the entire Core data directory and any configuration stored outside it. If you start Core separately, use Core v0.20.0 with this pairing. Core may migrate data on startup; there is no automatic downgrade.

### Verification

See the corresponding Issues for focused verification of landed changes. Desktop tests cover owner replacement before a guide write starts; same-instance epoch rollover on a real desktop remains unverified. Final release artifacts, installed upgrades, and all-platform acceptance are not verified by this draft. Run release CI and package checks on the exact release commit.

## 日本語

この下書きは Studio の main を基にしています。組み合わせる Core は v0.20.0（IPC 71）です。

### v0.7.1 からの変更

- **Activity の件数や状態を、抜粋の読み込みを待たずに表示します（#240）。** 受理した Work の結果から件数と行を先に表示し、メッセージの抜粋は取得でき次第追加します。
- **Activity とシェル操作が同じシェル状態を参照します（#242）。** どちらにも同じ実行状態が反映されます。選択中のシェルが実行中の Work 一覧から外れても、その出力は表示したままになります。
- **個人モードとチームモードで、モデルサービスへの接続に共通のフォームを使います（#220）。** プロバイダーを選び、必要に応じてエンドポイントを指定し、API キーを入力します。接続をテストしてモデルを選んでから保存します。テストでは設定や認証情報を保存しません。
- **デスクトップ版のガイド設定は、選択中の Core オーナーに対して行います（#227）。** 現在のオーナーへのガイド登録が済んでから、デスクトップ版の準備完了を通知します。書き込みの送信前にオーナーが切り替わった場合、その書き込みを切り替え先には送りません。

### リリースへの収録待ち

- **収録待ち：Core の管理画面は更新中も作業一覧を表示します（#245）。** main には取り込み済みです。オーナーからの通知で更新し、直前に受理した一覧は消しません。**Core を停止** はすぐに停止を要求します。作業が実行中の場合、**オーナーを再起動** では引き続き確認します。
- **収録待ち：サイドバーと Branches は、受理した Thread 情報を共有します（#247）。** サイドバーは Thread の要約からアクティブな Thread を判断します。会話内の分岐マークと Branches は同じ分岐関係を参照し、グラフには対応する History が取得できてから新しい経路を表示します。
- **収録待ち：チームモードで OIDC サインインを使えます（#246）。** 既存の Forward Auth リゾルバーを使う構成に加え、OIDC でサインインする構成を選べます。
- **収録待ち：会話で受け取った依頼の返信状態を表示します（#244）。** 返信待ち、返信済み、取り下げ済みの状態が分かり、返信済みの依頼からは返信に移動できます。

### 更新時

更新前に Studio と Core を終了し、Core のデータディレクトリ全体と、その外にある設定ファイルをバックアップしてください。この組み合わせで Core を別に起動する場合は Core v0.20.0 を使ってください。Core は起動時にデータを移行する場合があり、自動では元に戻せません。

### 検証

取り込み済みの変更ごとの検証は、対象 Issue を参照してください。デスクトップ版のテストでは、ガイドの書き込み開始前にオーナーが切り替わる場合を確認しています。同一インスタンス内での世代の切り替わりは、実機では未確認です。この下書きは、最終リリース成果物、インストール済み環境からの更新、全プラットフォームでの受け入れを証明するものではありません。リリース CI とパッケージ検証は、リリース用コミットそのもので実行してください。
