import { isImeKeydown } from "../../../../../ui-core/src";
import { useInlineActionFocus } from "../inline-action-focus";
import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { useState } from "preact/hooks";
import type { AppModel, TagInvalid } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { ButtonGroup } from "../ButtonGroup";
import { Field } from "../Field";
import { Notice } from "../Notice";
import { Section } from "../Section";

/** Edits one Thread's tags from its existing row menu. */
export function ThreadTagEditor({ model, actions: org, threadId, opener, fallback }: { model: AppModel; actions: ThreadActions; threadId: string; opener: () => HTMLElement | null; fallback: () => HTMLElement | null }) {
  const panel = useInlineActionFocus(opener, fallback, () => model.threadActions.peek() !== org || !org.tagDraft.peek().open);
  const row = model.data.threadRows.value.get(threadId);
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
  return <div ref={panel} style={{ display: "contents" }}><Section title={t("org.tag.title", { n: 1 })} sub={t("org.tag.sub")} actions={<Button variant="ghost" onClick={() => org.openTags(false, draft.id)}>{t("common.close")}</Button>}>
    <div class="band">
      <Field ariaLabel={t("org.tag.add")} placeholder={t("org.tag.add")} value={text} disabled={applying} onInput={e => setText(e.currentTarget.value)} onKeyDown={e => { if (!isImeKeydown(e) && e.key === "Enter") add(text); }} />
      <Button variant="ghost" disabled={applying} disabledReason={t("activity.actionPending")} onClick={() => add(text)}>{t("org.tag.addButton")}</Button>
    </div>
    {problem ? <Notice tone="bad">{t(`org.tag.invalid.${problem}`)}</Notice> : null}
    {draft.add.length ? <ButtonGroup label={t("org.tag.toAdd")}>{draft.add.map(tag => <Button key={tag} disabled={applying} disabledReason={t("activity.actionPending")} aria-pressed onClick={() => org.unaddTag(tag, draft.id)}>{tag}</Button>)}</ButtonGroup> : null}
    {present.length ? <ButtonGroup label={t("org.tag.toRemove")}>{present.map(tag => <Button key={tag} disabled={applying} disabledReason={t("activity.actionPending")} aria-pressed={draft.remove.has(tag)} onClick={() => org.toggleRemoveTag(tag, draft.id)}>{tag}</Button>)}</ButtonGroup> : <div class="muted caption">{t("org.tag.noneToRemove")}</div>}
    <div class="band"><Button variant="primary" disabled={applying || (!draft.add.length && !draft.remove.size)} disabledReason={t(applying ? "activity.actionPending" : "org.noTagChanges")} onClick={() => void org.applyTags(draft.id)}>{t("org.tag.apply", { n: 1 })}</Button></div>
    {applying ? <p role="status">{t("org.tag.applying")}</p> : null}
    {action.kind === "failed" ? <Notice tone="bad">{t(action.limit ? "org.tag.limit" : "org.tag.failed", { message: action.message })}</Notice> : null}
    {action.kind === "missing" ? <Notice tone="wait">{t("org.tag.missing", { targets: action.targets.join(", ") })}</Notice> : null}
  </Section></div>;
}
