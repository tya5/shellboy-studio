import { visibleFocusTarget } from "../system/focus";
import type { ThreadActions } from "../../../ui-core/src/branching";
import type { ComponentChildren, Ref, RefObject } from "preact";
import { useEffect, useImperativeHandle, useRef, useState } from "preact/hooks";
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

export function ThreadHeader({ model, actions, fallback, settings, onSettings, onList, listButtonRef, phonePanelToggle, onDelete, onEditTags, onMove, renameRef }: {
  renameRef?: Ref<() => void>; phonePanelToggle?: ComponentChildren; model: AppModel; actions: ThreadActions; fallback: () => HTMLElement | null; settings: boolean; onSettings: () => void; onList: () => void; listButtonRef: Ref<HTMLButtonElement>; onDelete: (id: string, opener: HTMLElement | null) => void; onEditTags: (id: string, opener: HTMLElement | null) => void; onMove: (id: string, title: string | undefined, parent: string | undefined, opener: HTMLElement | null) => void;
}) {
  const t = model.t.value;
  const selected = model.selectedRow.value;
  const row = selected?.summary;
  const details = model.details.value;
  const id = details?.thread_id ?? row?.thread_id;
  const title = details?.title ?? row?.title ?? "";
  const cwd = details?.cwd ?? row?.cwd;
  const status = selected?.status;
  const titleButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HeaderEditorHandle>(null);
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 899px)").matches);
  useEffect(() => {
    const mq = matchMedia("(max-width: 899px)");
    const update = () => setPhone(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const open = (kind: EditorKind, from?: HTMLElement | null) => {
    let established = false;
    actions.scope.admit(() => {
      if (!id || !editor.current) return;
      editor.current.open(kind, id, kind === "title" ? title : "", from ?? titleButton.current);
      established = true;
    });
    return established;
  };
  useImperativeHandle(renameRef ?? null, () => () => open("title"));
  const entries: MenuEntry[] = id ? [
    { key: "rename", selectionFocus: "transfer" as const, icon: "thread.rename", label: t("header.rename"), onSelect: (focus) => open("title", focus) },
    ...(row ? threadMenuEntries(model, row, (target, opener) => onDelete(target.thread_id, opener), actions, { ...(model.data.capabilities.value.includes(CAPABILITY_TAGS) ? { onEditTags: opener => onEditTags(row.thread_id, opener) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => onMove(row.thread_id, row.title, row.parent_thread_id, opener) } : {}) }) : []),
  ] : [];
  if (phone) entries.push(
    ...(cwd ? [{ key: "cwd", selectionFocus: "transfer" as const, icon: "thread.directory" as const, label: t("header.directory"), onSelect: (focus: HTMLElement | null) => open("cwd", focus) }] : []),
    { key: "settings", icon: "settings.applicationPanel", label: t("settings.open"), onSelect: onSettings },
  );
  return <>
    <ConversationHeader folder={folderName(cwd)} label={t("thread.rowMenu")} entries={entries}
      title={id ? <Button buttonRef={titleButton} variant="ghost" title={t("header.rename")} onClick={() => open("title")}>{title}</Button> : <b>{title}</b>}
      status={status ? <StatusMark status={status} label={statusLabel(t, status)} word={!phone} /> : undefined}
      phonePanelToggle={phonePanelToggle}
      actions={<Button variant="ghost" icon label={t(settings ? "settings.close" : "settings.open")} aria-expanded={settings} data-settings-toggle onClick={onSettings}><Icon role="settings.applicationPanel" /></Button>}>
      <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={listButtonRef} onClick={onList}><Icon role="nav.openThreadList" /></Button></span>
    </ConversationHeader>
    <HeaderEditor key={actions.scope.key} handle={editor} cwd={cwd} title={title} model={model} actions={actions} titleButton={titleButton} fallback={fallback} />
  </>;
}

type EditorKind = "title" | "cwd";
type HeaderEditorHandle = { open: (kind: EditorKind, threadId: string, value: string, opener: HTMLElement | null) => void };

// The header's invoking controls survive owner replacement; only this draft and sheet retire.
function HeaderEditor({ handle, cwd, title, model, actions, titleButton, fallback }: { handle: Ref<HeaderEditorHandle>; cwd?: string; title: string; model: AppModel; actions: ThreadActions; titleButton: RefObject<HTMLButtonElement>; fallback: () => HTMLElement | null }) {
  const t = model.t.value;
  const [edit, setDraft] = useState<{ threadId: string; opener: HTMLElement | null; kind: EditorKind; value: string; busy?: boolean; error?: string }>();
  const editor = edit?.kind;
  const value = edit?.value ?? "";
  const error = edit?.error;
  const busy = edit?.busy;
  const close = () => setDraft(undefined);
  useImperativeHandle(handle, () => ({ open: (kind, threadId, value, opener) => setDraft({ kind, threadId, value, opener }) }), []);
  const submit = async (reset = false) => {
    if (!edit || edit.busy || edit.kind !== "title" || (!reset && !edit.value.trim())) return;
    if (!reset && edit.value.trim() === title.trim()) { close(); return; }
    const attempt = { ...edit, busy: true, error: undefined };
    await actions.run(ops => {
      setDraft(attempt);
      return ops.threadSetTitle(attempt.threadId, reset ? "" : attempt.value.trim());
    }, result => setDraft(current => current !== attempt ? current : result.ok ? undefined : { ...attempt, busy: false, error: result.error.message }));
  };
  const opener = edit?.opener;
  const editorLabel = t(editor === "cwd" ? "header.directory" : "header.rename");
  return editor ? <WorkSheet open committedReturn title={editorLabel} close={{ label: t("common.close") }} onClose={() => { if (!busy) close(); }} getReturnFocusTarget={() => visibleFocusTarget(opener) ?? visibleFocusTarget(titleButton.current) ?? fallback()}>
    {editor === "cwd" ? <code>{cwd}</code> : <form class="stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Field autoFocus ariaLabel={editorLabel} value={value} disabled={busy} onInput={event => { if (edit) setDraft({ ...edit, value: event.currentTarget.value }); }} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div class="band end">
        <Button variant="ghost" disabled={busy} disabledReason={t("activity.actionPending")} onClick={() => void submit(true)}>{t("header.resetTitle")}</Button>
        <Button type="submit" variant="primary" disabled={busy || !value.trim()} disabledReason={t(busy ? "activity.actionPending" : "header.titleRequired")}>{t("model.save")}</Button>
      </div>
    </form>}
  </WorkSheet> : null;
}
