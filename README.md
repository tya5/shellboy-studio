# Studio #656 — Memory and Storage read refusals

[Assignment](https://github.com/tya5/shellboy-studio/issues/656#issuecomment-8101976996). Actual Analytics screens at `f6f5d8dd4f9c5f2c98f16073e0c9aa4d9a8befba`, Japanese/light, with a synthetic owner refusing the real model read. In retained cases the same owner first delivers a successful cut, then refuses a refresh. Before is unmodified; after is a placement preview using Section's existing inset bad Notice and trailing Retry, the same Notice/Button treatment as #672. Each frame is placed at native size. No product code or CSS is part of this branch.

| Read refusal | 1280 × 900 | 390 × 844 |
| --- | --- | --- |
| Memory: first read | [Desktop](memory-first-1280.png) | [Phone](memory-first-390.png) |
| Memory: older values retained | [Desktop](memory-stale-1280.png) | [Phone](memory-stale-390.png) |
| Storage: first read | [Desktop](storage-first-1280.png) | [Phone](storage-first-390.png) |
| Storage: older values retained | [Desktop](storage-stale-1280.png) | [Phone](storage-stale-390.png) |

| Read today | Sections it feeds today | Single refusal and Retry owner in the proposal |
| --- | --- | --- |
| `status {memory:true}` | Core のメモリ and 上限付きキャッシュ | Core のメモリ. No empty cache card solely to repeat the failure; keep the prior cache rows if a cut exists. |
| `bridge.memory {}` | Studio のプロセス | Its own Section, not the Core memory Notice. This companion read succeeded in both Memory cases. |
| `storage.status {}` | 保存領域の内訳, データベースファイル (composition), 論理使用量のしきい値, データベース外のファイル and ディスクの空き容量; also supplies facts/eligibility for storage controls and warnings | 保存領域の内訳. Keep the retained facts in the other cards without repeating the error. Retry only `storage.status`. |
| `status {limit:1}` | 操作レシート | Its own Section. This companion read succeeded in both Storage cases. |
| `index.status {}` | Index Review catalogue and the breakdown Index row's review status, not the Storage-size cut | Index Review's existing catalogue feedback, not a second breakdown read Notice. |

Related Pages are navigation. Consult and maintenance actions keep their own outcomes; disk-limit warnings are facts from the Storage cut, not another read error. Launcher-owned Studio Storage and its sheets are not the Core read.

First refusal uses the Section's named form of #666's 「読み込めませんでした。」. With a cut it uses Section's existing stale copy 「…を更新できませんでした。前回の結果を表示しています。」. The four pictured cases fit the form. An open implementation detail: the old loose Notices also show `ReadDiagnostic` (owner code/operation ID). Section's existing failed/stale Notice has no diagnostic prop; the pictures do not choose a new place or authorize dropping that information. Memory-specific busy, unsupported and invalid-response wording is not shown or decided by these frames.

All eight afters have one local Notice and no header Retry; actual click/tap dispatched exactly one owning read and did not reread its companion. All 16 page and document scroll widths equal their client widths. Analytics uses its existing 16 px page gap; Memory's existing captions retain their own margins. The Notice sits inside the card, not against a neighboring card. Checked enlarged whole-frame OCR, raster dimensions and DOM boxes, not eyes-on graphical review or installed-owner behavior.
