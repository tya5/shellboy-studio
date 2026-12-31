import { refusalWords } from "../../../../../ui-core/src/refusal-words";
import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { useContext, useLayoutEffect, useMemo, useState } from "preact/hooks";
import { displayThreadTitle, rowsOf } from "../../../../../ui-core/src/threads";
import { type AppModel } from "../../../../../ui-core/src";
import { ParentCandidates } from "../../../../../ui-core/src/parent-candidates";
import { pageContinuationBlock } from "../../../../../data/src/page-run";
import { Button } from "../Button";
import { ConnectionStatus, control, pageBlock, running } from "../../connection-status";
import { Field } from "../Field";
import { LoadingRows } from "../LoadingRows";
import { Notice } from "../Notice";
import { Picker, PickerOption } from "../Picker";

/** Shared Thread parent picker for the conversation header and sidebar row menus. */
export function ThreadMovePicker({ model, actions: org, opener, fallback }: { model: AppModel; actions: ThreadActions; opener: () => HTMLElement | null; fallback: () => HTMLElement | null }) {
  const t = model.t.value;
  const connectionStatus = useContext(ConnectionStatus);
  const move = org.move.value;
  const [filter, setFilter] = useState("");
  const [choice, setChoice] = useState<{ id: string; title: string }>();
  const [candidates] = useState(() => new ParentCandidates(model.data));
  useLayoutEffect(() => candidates.observe(), [candidates]);
  // The moved Thread and its new parent, by ID (Studio issue 612).
  const named = move.kind === "idle" ? [] : [move.threadId, ...("parent" in move && move.parent ? [move.parent] : [])], key = JSON.stringify(named);
  const rows = useMemo(() => rowsOf(model.data, () => named), [model.data, key]);
  if (move.kind === "idle") return null;
  const page = candidates.state.value;
  const titleOf = (id: string) => (choice?.id === id ? choice.title : displayThreadTitle(t, rows.value.get(id)?.summary)) ?? id.slice(0, 8);
  const title = move.kind === "picking" ? move.title ?? titleOf(move.threadId) : titleOf(move.threadId);
  const noParent = t("org.noParent");
  const parent = choice?.id;
  const preview = move.kind === "picking" ? undefined : {
    body: move.kind === "moved" ? <Notice>{t("org.moved", { title })}</Notice> : <>
      <p>{move.parent === "" ? t("org.previewDetach", { title }) : t("org.previewUnder", { title, parent: titleOf(move.parent) })}</p>
      <p class="muted caption">{t("org.previewNote")}</p>
      {move.kind === "refused" ? <Notice tone="bad">{refusalWords(t, "thread.move", move.error)}</Notice> : null}
    </>,
    actions: move.kind === "moved" || move.kind === "refused" ? undefined : <Button variant="primary" state={move.kind === "moving" ? running(t("activity.actionPending")) : undefined} onClick={() => {
      const claim = move.place === "list" ? org.deleteOutcome.claimAction("thread.move", [move.threadId]) : model.bandFeedback.peek().claim();
      void org.confirmMove(move, error => claim.settle(refusalWords(model.t.peek(), "thread.move", error, "band")), () => claim.settle(undefined));
    }}>{t("org.confirmMove")}</Button>,
  };
  return <Picker title={t("org.moveTitle", { title })} t={t}
    cancel={move.kind === "moved" || move.kind === "refused" ? undefined : { label: t("thread.deleteCancel"), state: move.kind === "moving" ? running(t("activity.actionPending")) : undefined }}
    chooseLabel={t("picker.choose")} chooseDisabled={parent === undefined || (move.kind === "picking" && parent !== "" && parent === move.parentId)}
    onClose={() => org.cancelMove(move)} onChoose={() => { if (move.kind === "picking" && parent !== undefined && (parent === "" || parent !== move.parentId)) org.previewMove(move, parent); }}
    returnFocus={() => opener() ?? fallback()} preview={preview} committedReturn
    choice={choice && <span role="status">{choice.title}</span>}
    input={<Field autoFocus ariaLabel={t("org.moveFilter")} placeholder={t("org.moveFilter")} value={filter} onInput={event => { setFilter(event.currentTarget.value); candidates.search(event.currentTarget.value); }} />}
    results={<><PickerOption title={noParent} result selected={parent === ""} onSelect={() => setChoice({ id: "", title: noParent })} />
      {page.items.filter(row => row.thread_id !== move.threadId).map(row => {
        const candidate = { id: row.thread_id, title: displayThreadTitle(t, row) ?? row.thread_id };
        return <PickerOption key={candidate.id} title={candidate.title} result disabled={move.kind === "picking" && move.parentId === candidate.id} selected={parent === candidate.id} onSelect={() => setChoice(candidate)} />;
      })}
      {page.loading && !page.loaded ? <LoadingRows label={t("common.loadingRows")} /> : null}
      {page.error ? <Notice tone="bad" actions={<Button variant="retry" onClick={() => candidates.retry()}>{t("action.retry")}</Button>}>{refusalWords(t, "read", page.error)}</Notice>
        : page.cursor !== undefined ? <Button variant="list-action" {...control(pageBlock(pageContinuationBlock(page), t("common.loadingRows")), connectionStatus)} onClick={() => candidates.more()}>{t("threads.more")}</Button> : null}</>} />;
}
