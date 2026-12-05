import { useState } from "preact/hooks";
import type { AppRequestSettlement } from "../../../../../ui-core/src/app-request";
import { Button } from "../Button";

export function AppRequest({ title, requestLabel, cwdLabel, reviewLabel, previewLabel, sendLabel, prompt, busy, disabled, blockedReason, requestReason, folderReason, formatAccepted, folders, defaultCwd, templates, templatesLabel, filterLabel, listLabel, manualLabel, initialDraft, onSend }: { title: string; requestLabel: string; cwdLabel: string; reviewLabel: string; previewLabel: string; sendLabel: string; prompt: string; busy: boolean; disabled: boolean; blockedReason: string; requestReason: string; folderReason: string; formatAccepted: (thread: string) => string; folders: readonly string[]; defaultCwd: string; templates: readonly { id: string; title: string; draft: string }[]; templatesLabel: string; filterLabel: string; listLabel: string; manualLabel: string; initialDraft: string; onSend: (text: string, cwd: string) => Promise<AppRequestSettlement> }) {
  const [draft, setDraft] = useState({ request: initialDraft, cwd: defaultCwd, review: false, revision: 0 });
  const [receipt, setReceipt] = useState<{ revision: number; result: AppRequestSettlement }>();
  const [filter, setFilter] = useState("");
  const [manual, setManual] = useState(false);
  const { request, cwd, review, revision } = draft;
  const edit = (patch: Partial<Pick<typeof draft, "request" | "cwd">>) =>
    setDraft(current => ({ ...current, ...patch, review: false, revision: current.revision + 1 }));
  const full = `${prompt}\n\n${request}`;
  const send = async () => {
    const result = await onSend(full, cwd);
    if (result.kind === "not_started") return;
    setReceipt({ revision, result });
    if (result.kind === "accepted") setDraft(current => current.revision === revision
      ? { ...current, request: "", review: false, revision: revision + 1 } : current);
  };
  const result = receipt?.result;
  const partial = result?.kind === "partial" && receipt?.revision === revision;
  const blocked = disabled || busy || partial;
  const blockedMessage = partial ? result.message : blockedReason;
  return <section class="sect app-request"><h3>{title}</h3>
    <label>{requestLabel}<textarea rows={4} value={request} onInput={(e) => { edit({ request: e.currentTarget.value }); }} /></label>
    <div>{templatesLabel}<div class="app-templates">{templates.map((item) => <Button key={item.id} variant="ghost" onClick={() => { edit({ request: item.draft }); }}>{item.title}</Button>)}</div></div>
    <fieldset><legend>{cwdLabel}</legend>
      <label>{filterLabel}<input value={filter} onInput={(e) => setFilter(e.currentTarget.value)} /></label>
      <label>{listLabel}<select value={manual ? "" : cwd} onChange={(e) => { edit({ cwd: e.currentTarget.value }); setManual(false); }}><option value="">{listLabel}</option>{[...new Set([...(defaultCwd ? [defaultCwd] : []), ...folders])].filter((folder) => folder.toLowerCase().includes(filter.toLowerCase())).map((folder) => <option key={folder} value={folder}>{folder}</option>)}</select></label>
      <Button variant="ghost" onClick={() => { setManual(true); edit({ cwd: "" }); }}>{manualLabel}</Button>
      {manual ? <label>{cwdLabel}<input value={cwd} onInput={(e) => { edit({ cwd: e.currentTarget.value }); }} /></label> : null}
    </fieldset>
    {review ? <><label>{previewLabel}<textarea rows={4} readOnly value={full} /></label><Button variant="primary" disabled={blocked} disabledReason={blockedMessage} onClick={() => void send()}>{sendLabel}</Button></> : <Button variant="primary" disabled={blocked || !request.trim() || !cwd.trim()} disabledReason={blocked ? blockedMessage : !request.trim() ? requestReason : folderReason} onClick={() => setDraft(current => ({ ...current, review: true }))}>{reviewLabel}</Button>}
    {result?.kind === "accepted" ? <div role="status">{formatAccepted(result.thread)}</div> : null}
    {result && "message" in result ? <div role="alert">{result.message}</div> : null}
  </section>;
}
