import { visibleFocusTarget } from "../system/focus";
import type { ThreadActions } from "../../../ui-core/src/branching";
import type { Ref, RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";
import { CAPABILITY_REPARENT, CAPABILITY_TAGS, folderName, statusLabel, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ConversationHeader } from "../system/components/ConversationHeader";
import { Field } from "../system/components/Field";
import { Icon } from "../system/components/Icon";
import { Notice } from "../system/components/Notice";
import { StatusMark } from "../system/components/StatusMark";
import { WorkSheet } from "../system/components/WorkSheet";
import type { MenuEntry } from "../system/components/Menu";
import { threadMenuEntries } from "../system/components/thread-menu";

export function ThreadHeader({ model, actions, titleButton, fallback, settings, onSettings, onList, listButtonRef, onDelete, onEditTags, onMove }: {
  model: AppModel; actions: ThreadActions; titleButton: RefObject<HTMLButtonElement>; fallback: () => HTMLElement | null; settings: boolean; onSettings: () => void; onList: () => void; listButtonRef: Ref<HTMLButtonElement>; onDelete: (id: string, opener: HTMLElement | null) => void; onEditTags: (id: string, opener: HTMLElement | null) => void; onMove: (id: string, title: string | undefined, parent: string | undefined, opener: HTMLElement | null) => void;
}) {
  const t = model.t.value;
  const selected = model.selectedRow.value;
  const row = selected?.summary;
  const details = model.details.value;
  const id = details?.thread_id ?? row?.thread_id;
  const title = details?.title ?? row?.title ?? "";
  const cwd = details?.cwd ?? row?.cwd;
  const status = selected?.status;
  const [edit, setDraft] = useState<{ threadId: string; opener: HTMLElement | null; kind: "title" | "cwd"; value: string; busy?: boolean; error?: string }>();
  const editor = edit?.kind;
  const value = edit?.value ?? "";
  const error = edit?.error;
  const busy = edit?.busy;
  const close = () => setDraft(undefined);
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 899px)").matches);
  useEffect(() => {
    const mq = matchMedia("(max-width: 899px)");
    const update = () => setPhone(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const open = (kind: NonNullable<typeof editor>, from?: HTMLElement | null) => {
    actions.scope.admit(() => {
      if (!id) return;
      setDraft({ threadId: id, opener: from ?? titleButton.current, kind, value: kind === "title" ? title : "" });
    });
  };
  const entries: MenuEntry[] = id ? [
    { key: "rename", icon: "thread.rename", label: t("header.rename"), onSelect: (focus) => open("title", focus) },
    ...(row ? threadMenuEntries(model, row, (target, opener) => onDelete(target.thread_id, opener), actions, { ...(model.data.capabilities.value.includes(CAPABILITY_TAGS) ? { onEditTags: opener => onEditTags(row.thread_id, opener) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => onMove(row.thread_id, row.title, row.parent_thread_id, opener) } : {}) }) : []),
  ] : [];
  if (phone) entries.push(
    ...(cwd ? [{ key: "cwd", icon: "thread.directory" as const, label: t("header.directory"), onSelect: (focus: HTMLElement | null) => open("cwd", focus) }] : []),
    { key: "settings", icon: "settings.applicationPanel", label: t("settings.open"), onSelect: onSettings },
  );
  const submit = async () => {
    if (!edit || edit.busy || edit.kind !== "title" || !edit.value.trim()) return;
    const attempt = { ...edit, busy: true, error: undefined };
    await actions.run(ops => {
      setDraft(attempt);
      return ops.threadSetTitle(attempt.threadId, attempt.value.trim());
    }, result => setDraft(current => current !== attempt ? current : result.ok ? undefined : { ...attempt, busy: false, error: result.error.message }));
  };
  const opener = edit?.opener;
  const editorLabel = t(editor === "cwd" ? "header.directory" : "header.rename");
  return <>
    <ConversationHeader folder={folderName(cwd)} label={t("thread.rowMenu")} entries={entries}
      title={id ? <Button buttonRef={titleButton} variant="ghost" title={t("header.rename")} onClick={() => open("title")}>{title}</Button> : <b>{title}</b>}
      status={status ? <StatusMark status={status} label={statusLabel(t, status)} word={!phone} /> : undefined}
      actions={<Button variant="ghost" icon label={t(settings ? "settings.close" : "settings.open")} aria-expanded={settings} data-settings-toggle onClick={onSettings}><Icon role="settings.applicationPanel" /></Button>}>
      <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={listButtonRef} onClick={onList}><Icon role="nav.openThreadList" /></Button></span>
    </ConversationHeader>
    {editor ? <WorkSheet open committedReturn title={editorLabel} closeLabel={t("common.close")} onClose={() => { if (!busy) close(); }} getReturnFocusTarget={() => visibleFocusTarget(opener) ?? visibleFocusTarget(titleButton.current) ?? fallback()}>
      {editor === "cwd" ? <code>{cwd}</code> : <form class="stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field ariaLabel={editorLabel} value={value} disabled={busy} onInput={event => { if (edit) setDraft({ ...edit, value: event.currentTarget.value }); }} />
        {error ? <Notice tone="bad">{error}</Notice> : null}
        <Button type="submit" variant="primary" disabled={busy || (editor === "title" && !value.trim())}>{t("model.save")}</Button>
      </form>}
    </WorkSheet> : null}
  </>;
}
