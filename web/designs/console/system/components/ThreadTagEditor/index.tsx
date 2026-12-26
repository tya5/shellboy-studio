import { isImeKeydown } from "../../../../../ui-core/src";
import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { useMemo, useState } from "preact/hooks";
import { rowsOf } from "../../../../../ui-core/src/threads";
import type { AppModel, TagInvalid } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { ButtonGroup } from "../ButtonGroup";
import { Field } from "../Field";
import { Notice } from "../Notice";
import { WorkSheet } from "../WorkSheet";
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
  return <WorkSheet t={t} open committedReturn title={t("org.tag.title", { n: 1 })} close={{}}
    onClose={() => org.openTags(false, draft.id)} getReturnFocusTarget={() => opener() ?? fallback()}>
    <p class="muted caption">{t("org.tag.sub")}</p>
    <div class="band">
      <Field autoFocus ariaLabel={t("org.tag.add")} placeholder={t("org.tag.add")} value={text} disabled={applying} onInput={e => setText(e.currentTarget.value)} onKeyDown={e => { if (!isImeKeydown(e) && e.key === "Enter") add(text); }} />
      <Button variant="ghost" state={applying ? running(t("activity.actionPending")) : undefined} onClick={() => add(text)}>{t("org.tag.addButton")}</Button>
    </div>
    {problem ? <Notice tone="bad">{t(`org.tag.invalid.${problem}`)}</Notice> : null}
    {draft.add.length ? <ButtonGroup label={t("org.tag.toAdd")}>{draft.add.map(tag => <Button variant="outline" key={tag} state={applying ? running(t("activity.actionPending")) : undefined} aria-pressed onClick={() => org.unaddTag(tag, draft.id)}>{tag}</Button>)}</ButtonGroup> : null}
    {present.length ? <ButtonGroup label={t("org.tag.toRemove")}>{present.map(tag => <Button variant="outline" key={tag} state={applying ? running(t("activity.actionPending")) : undefined} aria-pressed={draft.remove.has(tag)} onClick={() => org.toggleRemoveTag(tag, draft.id)}>{tag}</Button>)}</ButtonGroup> : <div class="muted caption">{t("org.tag.noneToRemove")}</div>}
    <div class="band"><Button variant="primary" state={applying ? running(t("activity.actionPending")) : undefined} reasonSlot reason={!draft.add.length && !draft.remove.size ? t("org.noTagChanges") : undefined} onClick={() => {
      const claim = model.bandFeedback.peek().claim();
      void org.applyTags(draft.id, error => claim.settle(model.t.peek()(error.kind === "owner" && error.code === "input_limit" ? "org.tag.limit" : "org.tag.failed", { message: error.message })));
    }}>{t("org.tag.apply", { n: 1 })}</Button></div>
    {applying ? <p role="status">{t("org.tag.applying")}</p> : null}
    {action.kind === "failed" ? <Notice tone="bad">{t(action.limit ? "org.tag.limit" : "org.tag.failed", { message: action.message })}</Notice> : null}
    {action.kind === "missing" ? <Notice tone="wait">{t("org.tag.missing", { targets: action.targets.join(", ") })}</Notice> : null}
  </WorkSheet>;
}
