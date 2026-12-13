import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { useState } from "preact/hooks";
import type { AppModel } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { Field } from "../Field";
import { PickerListRow } from "../ListRow";
import { Notice } from "../Notice";
import { Picker } from "../Picker";

/** Shared Thread parent picker for the conversation header and sidebar row menus. */
export function ThreadMovePicker({ model, actions: org, opener, fallback }: { model: AppModel; actions: ThreadActions; opener: () => HTMLElement | null; fallback: () => HTMLElement | null }) {
  const t = model.t.value;
  const move = org.move.value;
  const [filter, setFilter] = useState("");
  const [choice, setChoice] = useState<string>();
  if (move.kind === "idle") return null;
  const rows = [...model.data.threadRows.value.values()];
  const titleOf = (id: string) => rows.find(row => row.thread_id === id)?.title ?? id.slice(0, 8);
  const title = move.kind === "picking" ? move.title ?? titleOf(move.threadId) : titleOf(move.threadId);
  const noParent = t("org.noParent");
  const selected = choice === "" ? noParent : rows.find(row => row.thread_id === choice)?.title;
  const candidates = rows.filter(row => row.thread_id !== move.threadId && row.title.toLowerCase().includes(filter.trim().toLowerCase())).slice(0, 50);
  const preview = move.kind === "picking" ? undefined : {
    body: move.kind === "moved" ? <Notice>{t("org.moved", { title })}</Notice> : <>
      <p>{move.parent === "" ? t("org.previewDetach", { title }) : t("org.previewUnder", { title, parent: titleOf(move.parent) })}</p>
      <p class="muted caption">{t("org.previewNote")}</p>
      {move.kind === "refused" ? <Notice tone="bad">{t("org.moveRefused", { message: move.message })}</Notice> : null}
    </>,
    actions: move.kind === "moved" || move.kind === "refused" ? undefined : <Button variant="primary" disabled={move.kind === "moving"} disabledReason={t("activity.actionPending")} onClick={() => void org.confirmMove(move)}>{t("org.confirmMove")}</Button>,
  };
  return <Picker title={t("org.moveTitle", { title })} cancelLabel={t(move.kind === "moved" ? "common.close" : "thread.deleteCancel")}
    chooseLabel={t("picker.choose")} chooseDisabled={choice === undefined || selected === undefined || (move.kind === "picking" && choice !== "" && choice === move.parentId)}
    onClose={() => org.cancelMove(move)} onChoose={() => { if (move.kind === "picking" && selected !== undefined && choice !== undefined && (choice === "" || choice !== move.parentId)) org.previewMove(move, choice); }}
    returnFocus={() => opener() ?? fallback()} preview={preview} ghostCancel committedReturn
    choice={selected === undefined ? undefined : <span role="status">{selected}</span>}
    input={<Field autoFocus ariaLabel={t("org.moveFilter")} placeholder={t("org.moveFilter")} value={filter} onInput={event => setFilter(event.currentTarget.value)} />}
    results={<><PickerListRow id="no-parent" title={noParent} pickerResult selected={choice === ""} onSelect={() => setChoice("")} />
      {candidates.map(row => <PickerListRow key={row.thread_id} id={row.thread_id} title={row.title} pickerResult disabled={move.kind === "picking" && move.parentId === row.thread_id} selected={choice === row.thread_id} onSelect={() => setChoice(row.thread_id)} />)}</>} />;
}
