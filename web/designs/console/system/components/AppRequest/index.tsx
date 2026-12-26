import type { ComponentChildren, Ref } from "preact";
import { useState } from "preact/hooks";
import type { AppRequestSettlement } from "../../../../../ui-core/src/app-request";
import { ActionRow, Button } from "../Button";
import type { Control } from "../../connection-status";

export function AppRequest({ title, requestLabel, cwdLabel, reviewLabel, previewLabel, sendLabel, prompt, control, requestReason, folderReason, formatAccepted, folderField, defaultCwd, templates, templatesLabel, initialDraft, onSend, cancelLabel, onCancel, requestRef }: { /** The request field, for the caller that moves focus into the form when it opens it. */ requestRef?: Ref<HTMLTextAreaElement>; /** The ordinary Cancel beside the main action: it closes the form (Studio issue 658). */ cancelLabel: string; onCancel(): void; title: string; requestLabel: string; cwdLabel: string; reviewLabel: string; previewLabel: string; sendLabel: string; prompt: string; /** Send and Preview: the request runs, or the connection or an unconfirmed send blocks it (Studio issue 624). */ control: Control; requestReason: string; folderReason: string; formatAccepted: (thread: string) => string; folderField: (cwd: string, onChange: (cwd: string) => void) => ComponentChildren; defaultCwd: string; templates: readonly { id: string; title: string; draft: string }[]; templatesLabel: string; initialDraft: string; onSend: (text: string, cwd: string) => Promise<AppRequestSettlement> }) {
  const [draft, setDraft] = useState({ request: initialDraft, cwd: defaultCwd, review: false, revision: 0 });
  const [receipt, setReceipt] = useState<{ revision: number; result: AppRequestSettlement }>();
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
  // A partial result stands as the reason until the draft changes.
  const standing = partial ? result.message : control.reason;
  return <section class="sect app-request"><h3>{title}</h3>
    <label>{requestLabel}<textarea ref={requestRef} rows={4} value={request} onInput={(e) => { edit({ request: e.currentTarget.value }); }} /></label>
    <div>{templatesLabel}<div class="app-templates">{templates.map((item) => <Button key={item.id} variant="ghost" onClick={() => { edit({ request: item.draft }); }}>{item.title}</Button>)}</div></div>
    <fieldset><legend>{cwdLabel}</legend>
      {folderField(cwd, value => edit({ cwd: value }))}
    </fieldset>
    {review ? <label>{previewLabel}<textarea rows={4} readOnly value={full} /></label> : null}
    <ActionRow>{review ? <Button variant="primary" state={control.state} reasonSlot reason={standing} onClick={() => void send()}>{sendLabel}</Button> : <Button variant="primary" state={control.state} reasonSlot reason={standing ?? (!request.trim() ? requestReason : !cwd.trim() ? folderReason : undefined)} onClick={() => setDraft(current => ({ ...current, review: true }))}>{reviewLabel}</Button>}<Button variant="ghost" onClick={onCancel}>{cancelLabel}</Button></ActionRow>
    {result?.kind === "accepted" ? <div role="status">{formatAccepted(result.thread)}</div> : null}
    {result && "message" in result ? <div role="alert">{result.message}</div> : null}
  </section>;
}
