import { useInlineActionFocus } from "../inline-action-focus";
import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { useState } from "preact/hooks";
import type { AppModel } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { Field } from "../Field";
import { Notice } from "../Notice";
import { Section } from "../Section";

/** Shared Thread parent picker for the conversation header and sidebar row menus. */
export function ThreadMovePicker({ model, actions: org, opener, fallback }: { model: AppModel; actions: ThreadActions; opener: () => HTMLElement | null; fallback: () => HTMLElement | null }) {
  const panel = useInlineActionFocus(opener, fallback, () => model.threadActions.peek() !== org || org.move.peek().kind === "idle");
  const t = model.t.value;
  const move = org.move.value;
  const [filter, setFilter] = useState("");
  if (move.kind === "idle") return null;
  const rows = [...model.data.threadRows.value.values()];
  const titleOf = (id: string) => rows.find(r => r.thread_id === id)?.title ?? id.slice(0, 8);
  const self = rows.find(r => r.thread_id === move.threadId);
  const title = move.kind === "picking" ? (move.title ?? titleOf(move.threadId)) : titleOf(move.threadId);
  const close = <Button variant="ghost" onClick={() => org.cancelMove(move)}>{t("common.close")}</Button>;
  if (move.kind === "picking") {
    const shown = rows.filter(r => r.thread_id !== move.threadId && r.title.toLowerCase().includes(filter.trim().toLowerCase())).slice(0, 50);
    return <div ref={panel} style={{ display: "contents" }}><Section title={t("org.moveTitle", { title })} actions={close}>
      <Field ariaLabel={t("org.moveFilter")} placeholder={t("org.moveFilter")} value={filter} onInput={e => setFilter(e.currentTarget.value)} />
      <div class="thread-move-list"><div class="band"><Button onClick={() => org.previewMove(move, "")}>{t("org.noParent")}</Button>
        {shown.map(r => <Button key={r.thread_id} disabled={move.kind === "picking" && move.parentId === r.thread_id} disabledReason={t("common.loadingRows")} aria-pressed={self?.parent_thread_id === r.thread_id} onClick={() => org.previewMove(move, r.thread_id)}>{r.title}</Button>)}
      </div></div>
    </Section></div>;
  }
  const text = move.parent === "" ? t("org.previewDetach", { title }) : t("org.previewUnder", { title, parent: titleOf(move.parent) });
  if (move.kind === "moved") return <div ref={panel} style={{ display: "contents" }}><Notice actions={close}>{t("org.moved", { title })}</Notice></div>;
  return <div ref={panel} style={{ display: "contents" }}><Section title={text} sub={t("org.previewNote")} actions={close}>
    {move.kind === "refused" ? <Notice tone="bad">{t("org.moveRefused", { message: move.message })}</Notice> : null}
    {move.kind !== "refused" ? <div class="band"><Button variant="warn" disabled={move.kind === "moving"} disabledReason={t("activity.actionPending")} onClick={() => void org.confirmMove(move)}>{t("org.confirmMove")}</Button></div> : null}
  </Section></div>;
}
