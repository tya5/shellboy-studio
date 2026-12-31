import { refusalWords } from "../../../../../ui-core/src/refusal-words";
import { isImeKeydown } from "../../../../../ui-core/src";
import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { useMemo, useState } from "preact/hooks";
import { displayThreadTitle, rowsOf } from "../../../../../ui-core/src/threads";
import type { AppModel, TagInvalid } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { ButtonGroup } from "../ButtonGroup";
import { Field } from "../Field";
import { Notice } from "../Notice";
import { SheetParts, threadFact, WorkSheet } from "../WorkSheet";
import { running } from "../../connection-status";

/** Edits one Thread's tags from its existing row menu. */
export function ThreadTagEditor({ model, actions: org, threadId, opener, fallback }: { model: AppModel; actions: ThreadActions; threadId: string; opener: () => HTMLElement | null; fallback: () => HTMLElement | null }) {
  // The edited Thread's row by ID (Studio issue 612).
  const own = useMemo(() => rowsOf(model.data, () => [threadId]), [model.data, threadId]);
  const row = own.value.get(threadId)?.summary;
  if (!row) return null;
  const t = model.t.value;
  const draft = org.tagDraft.value;
  const action = draft.action;
  const applying = action.kind === "running";
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<TagInvalid | undefined>();
  if (!draft.open) return null;
  const present = row.tags ?? [];
  const add = (raw: string) => {
    if (applying) return;
    const why = org.addTag(raw, draft.id);
    setProblem(why);
    if (!why) setText("");
  };
  const pending = applying ? running(t("activity.actionPending")) : undefined;
  const apply = () => {
    const list = draft.place === "list";
    const claim = list ? org.deleteOutcome.claimAction("thread.tag", [threadId]) : model.bandFeedback.peek().claim();
    void org.applyTags(draft.id, error => claim.settle(refusalWords(model.t.peek(), "thread.tag", error, "band")), () => claim.settle(undefined),
      ids => claim.settle(t("org.tag.missing", { targets: ids.join(", ") })));
  };
  const refusal = action.kind === "failed" ? refusalWords(t, "thread.tag", action.error)
    : action.kind === "missing" ? t("org.tag.missing", { targets: action.targets.join(", ") }) : undefined;
  // The Thread first; the entry and the toggles stay in the body, Apply stands in the footer after Cancel (Studio 660).
  return <WorkSheet t={t} open committedReturn title={t("sheet.title.tags")} close={{ placement: "compact-footer", cancel: { label: t("core.cancel"), state: pending } }}
    onClose={() => org.closeTags(draft.id)} getReturnFocusTarget={() => opener() ?? fallback()} outcome={refusal ? { kind: "refused", message: refusal } : undefined}
    confirmation={{ label: t("sheet.apply"), visible: true, variant: "primary", state: pending, reason: !draft.add.length && !draft.remove.size ? t("org.noTagChanges") : undefined, activate: apply }}>
    <SheetParts t={t} language={model.lang.value} title={t("sheet.title.tags")} facts={[threadFact(displayThreadTitle(t, row), threadId)]} />
    <p class="muted caption">{t("org.tag.sub")}</p>
    <div class="band">
      <Field autoFocus ariaLabel={t("org.tag.add")} placeholder={t("org.tag.add")} value={text} disabled={applying} onInput={e => setText(e.currentTarget.value)} onKeyDown={e => { if (!isImeKeydown(e) && e.key === "Enter") add(text); }} />
      <Button variant="ghost" state={pending} onClick={() => add(text)}>{t("org.tag.addButton")}</Button>
    </div>
    {problem ? <Notice tone="bad">{t(`org.tag.invalid.${problem}`)}</Notice> : null}
    {draft.add.length ? <ButtonGroup label={t("org.tag.toAdd")}>{draft.add.map(tag => <Button variant="outline" key={tag} state={pending} aria-pressed onClick={() => org.unaddTag(tag, draft.id)}>{tag}</Button>)}</ButtonGroup> : null}
    {present.length ? <ButtonGroup label={t("org.tag.toRemove")}>{present.map(tag => <Button variant="outline" key={tag} state={pending} aria-pressed={draft.remove.has(tag)} onClick={() => org.toggleRemoveTag(tag, draft.id)}>{tag}</Button>)}</ButtonGroup> : <div class="muted caption">{t("org.tag.noneToRemove")}</div>}
  </WorkSheet>;
}
