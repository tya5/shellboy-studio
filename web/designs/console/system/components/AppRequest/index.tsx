import { useState } from "preact/hooks";
import { Button } from "../Button";

export function AppRequest({ title, requestLabel, cwdLabel, reviewLabel, previewLabel, sendLabel, prompt, busy, disabled, blockedReason, requestReason, folderReason, error, accepted, folders, defaultCwd, templates, templatesLabel, filterLabel, listLabel, manualLabel, initialDraft, onSend }: { title: string; requestLabel: string; cwdLabel: string; reviewLabel: string; previewLabel: string; sendLabel: string; prompt: string; busy: boolean; disabled: boolean; blockedReason: string; requestReason: string; folderReason: string; error?: string | undefined; accepted?: string | undefined; folders: readonly string[]; defaultCwd: string; templates: readonly { id: string; title: string; draft: string }[]; templatesLabel: string; filterLabel: string; listLabel: string; manualLabel: string; initialDraft: string; onSend: (text: string, cwd: string) => Promise<boolean> }) {
  const [request, setRequest] = useState(initialDraft);
  const [cwd, setCwd] = useState(defaultCwd);
  const [filter, setFilter] = useState("");
  const [manual, setManual] = useState(false);
  const [review, setReview] = useState(false);
  const full = `${prompt}\n\n${request}`;
  const send = async () => {
    if (!await onSend(full, cwd)) return;
    setRequest(current => current === request ? "" : current);
    setReview(false);
  };
  return <section class="sect app-request"><h3>{title}</h3>
    <label>{requestLabel}<textarea rows={4} value={request} onInput={(e) => { setRequest(e.currentTarget.value); setReview(false); }} /></label>
    <div>{templatesLabel}<div class="app-templates">{templates.map((item) => <Button key={item.id} variant="ghost" onClick={() => { setRequest(item.draft); setReview(false); }}>{item.title}</Button>)}</div></div>
    <fieldset><legend>{cwdLabel}</legend>
      <label>{filterLabel}<input value={filter} onInput={(e) => setFilter(e.currentTarget.value)} /></label>
      <label>{listLabel}<select value={manual ? "" : cwd} onChange={(e) => { setCwd(e.currentTarget.value); setManual(false); setReview(false); }}><option value="">{listLabel}</option>{[...new Set([...(defaultCwd ? [defaultCwd] : []), ...folders])].filter((folder) => folder.toLowerCase().includes(filter.toLowerCase())).map((folder) => <option key={folder} value={folder}>{folder}</option>)}</select></label>
      <Button variant="ghost" onClick={() => { setManual(true); setCwd(""); setReview(false); }}>{manualLabel}</Button>
      {manual ? <label>{cwdLabel}<input value={cwd} onInput={(e) => { setCwd(e.currentTarget.value); setReview(false); }} /></label> : null}
    </fieldset>
    {review ? <><label>{previewLabel}<textarea rows={4} readOnly value={full} /></label><Button variant="primary" disabled={disabled || busy} disabledReason={blockedReason} onClick={() => void send()}>{sendLabel}</Button></> : <Button variant="primary" disabled={disabled || busy || !request.trim() || !cwd.trim()} disabledReason={disabled || busy ? blockedReason : !request.trim() ? requestReason : folderReason} onClick={() => setReview(true)}>{reviewLabel}</Button>}
    {accepted ? <div role="status">{accepted}</div> : null}
    {error ? <div role="alert">{error}</div> : null}
  </section>;
}
