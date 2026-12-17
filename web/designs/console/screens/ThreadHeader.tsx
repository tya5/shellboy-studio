import type { SavedSettingsAction } from "../../../data/src";
import { useThreadSettingsEntry } from "./thread-settings-destination";
import { visibleFocusTarget } from "../system/focus";
import type { ThreadActions } from "../../../ui-core/src/branching";
import type { ComponentChildren, Ref, RefObject } from "preact";
import { useEffect, useLayoutEffect, useImperativeHandle, useRef, useState } from "preact/hooks";
import { CAPABILITY_REPARENT, CAPABILITY_TAGS, folderName, statusLabel, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ConversationHeader } from "../system/components/ConversationHeader";
import { Field } from "../system/components/Field";
import { Icon } from "../system/components/Icon";
import { Notice } from "../system/components/Notice";
import { StatusMark } from "../system/components/StatusMark";
import { WorkSheet } from "../system/components/WorkSheet";
import type { MenuEntry } from "../system/components/Menu";
import { ThreadTrim } from "./ThreadTrim";
import { threadMenuEntries } from "../system/components/thread-menu";

type RenameAdmission = () => SavedSettingsAction | undefined;

type HeaderModel = Pick<AppModel, "t" | "selectedRow"> & { data: Pick<AppModel["data"], "capabilities"> };
type HeaderActions = Pick<ThreadActions, "run" | "claimFeedback"> & { scope: Pick<ThreadActions["scope"], "key" | "admit"> };

export function ThreadHeader({ model, trimModel, actions, fallback, settings, onSettings, onList, listButtonRef, phonePanelToggle, onDelete, onEditTags, onMove, renameRef }: {
  renameRef?: Ref<(admit: RenameAdmission) => void>; phonePanelToggle?: ComponentChildren; model: HeaderModel; trimModel?: AppModel; actions: HeaderActions; fallback: () => HTMLElement | null; settings: boolean; onSettings: () => void; onList: () => void; listButtonRef: Ref<HTMLButtonElement>; onDelete: (id: string, opener: HTMLElement | null) => void; onEditTags: (id: string, opener: HTMLElement | null) => void; onMove: (id: string, title: string | undefined, parent: string | undefined, opener: HTMLElement | null) => void;
}) {
  const t = model.t.value;
  const selected = model.selectedRow.value;
  const row = selected?.summary;
  const id = row?.thread_id;
  const title = row?.title ?? "";
  const cwd = row?.cwd;
  // The selected Thread keys this header. Keep only its rendered text, never a row or action target.
  const shown = useRef<{ title: string; folder?: string }>();
  const display = row ? { title, folder: folderName(cwd) } : shown.current;
  useLayoutEffect(() => { if (row) shown.current = { title, folder: folderName(cwd) }; }, [row, title, cwd]);
  const status = selected?.status;
  const trimInstance = trimModel?.guideSources.owner();
  const [trim, setTrim] = useState<{ threadId: string; instance: string; scope: number; opener: HTMLElement | null }>();
  const request = trimModel?.pendingTrimReview.value;
  useLayoutEffect(() => {
    if (!request || !trimModel) return;
    trimModel.pendingTrimReview.value = undefined;
    const owner = trimModel.data.owner.peek();
    if (request.threadId === id && request.instance === trimInstance && owner.state === "connected" && owner.info.operation_epoch === request.epoch)
      setTrim({ threadId: request.threadId, instance: request.instance, scope: actions.scope.key, opener: null });
  }, [request, trimModel, id, trimInstance, actions.scope.key]);
  const trimOpen = trim && trimInstance === trim.instance && id === trim.threadId && actions.scope.key === trim.scope;
  useEffect(() => { if (trim && !trimOpen) setTrim(undefined); }, [trim, trimOpen]);
  const titleButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HeaderEditorHandle>(null);
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 899px)").matches);
  useEffect(() => {
    const mq = matchMedia("(max-width: 899px)");
    const update = () => setPhone(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const open = (kind: EditorKind, from?: HTMLElement | null, admit?: RenameAdmission) => {
    actions.scope.admit(() => {
      if (id) editor.current?.open(kind, id, kind === "title" ? title : "", from ?? titleButton.current, admit);
    });
  };
  useImperativeHandle(renameRef ?? null, () => admit => open("title", undefined, admit));
  const settingsEntry = useThreadSettingsEntry(t, id);
  const entries: MenuEntry[] = id ? [
    ...(settingsEntry ? [settingsEntry] : []),
    ...(row && trimInstance ? [{ key: "trim", modalHandoff: true, icon: "analytics.compaction" as const, label: t("thread.trim"),
      onSelect: (opener: HTMLElement | null) => setTrim({ threadId: row.thread_id, instance: trimInstance, scope: actions.scope.key, opener }) }] : []),
    ...(row ? threadMenuEntries(model, row, (target, opener) => onDelete(target.thread_id, opener), actions, { ...(model.data.capabilities.value.includes(CAPABILITY_TAGS) ? { onEditTags: opener => onEditTags(row.thread_id, opener) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => onMove(row.thread_id, row.title, row.parent_thread_id, opener) } : {}) }) : []),
  ] : [];
  if (phone) entries.push({ key: "settings", icon: "settings.applicationPanel", label: t("settings.open"), onSelect: onSettings });
  return <>
    <ConversationHeader folder={display?.folder} label={t("thread.rowMenu")} entries={entries}
      title={<b>{display?.title ?? ""}</b>}
      status={status ? <StatusMark status={status} label={statusLabel(t, status)} word={!phone} /> : undefined}
      phonePanelToggle={phonePanelToggle}
      actions={<Button variant="ghost" icon label={t(settings ? "settings.close" : "settings.open")} aria-expanded={settings} data-settings-toggle onClick={onSettings}><Icon role="settings.applicationPanel" /></Button>}>
      <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={listButtonRef} onClick={onList}><Icon role="nav.openThreadList" /></Button></span>
    </ConversationHeader>
    {trimOpen && trim && trimModel ? <ThreadTrim model={trimModel} threadId={trim.threadId} instance={trim.instance}
      onClose={() => setTrim(undefined)} getReturnFocusTarget={() => visibleFocusTarget(trim.opener) ?? visibleFocusTarget(titleButton.current) ?? fallback()} /> : null}
    <HeaderEditor key={actions.scope.key} handle={editor} cwd={cwd} title={title} model={model} actions={actions} titleButton={titleButton} fallback={fallback} />
  </>;
}

type EditorKind = "title" | "cwd";
type HeaderEditorHandle = { open: (kind: EditorKind, threadId: string, value: string, opener: HTMLElement | null, admit?: RenameAdmission) => void };

// The header's invoking controls survive owner replacement; only this draft and sheet retire.
function HeaderEditor({ handle, cwd, title, model, actions, titleButton, fallback }: { handle: Ref<HeaderEditorHandle>; cwd?: string; title: string; model: HeaderModel; actions: HeaderActions; titleButton: RefObject<HTMLButtonElement>; fallback: () => HTMLElement | null }) {
  const t = model.t.value;
  const [edit, setDraft] = useState<{ threadId: string; opener: HTMLElement | null; kind: EditorKind; value: string; admit?: RenameAdmission; busy?: boolean; error?: string }>();
  const editor = edit?.kind;
  const value = edit?.value ?? "";
  const error = edit?.error;
  const busy = edit?.busy;
  const close = () => setDraft(undefined);
  useImperativeHandle(handle, () => ({ open: (kind, threadId, value, opener, admit) => setDraft({ kind, threadId, value, opener, admit }) }), []);
  const submit = async (reset = false) => {
    if (!edit || edit.busy || edit.kind !== "title" || (!reset && !edit.value.trim())) return;
    const receipt = edit.admit?.();
    if (edit.admit && (receipt?.threadId !== edit.threadId || !receipt.isCurrent())) {
      setDraft({ ...edit, error: t("threadSettings.saveNotReady") });
      return;
    }
    if (!reset && edit.value.trim() === title.trim()) { close(); return; }
    const attempt = { ...edit, busy: true, error: undefined };
    await actions.run(ops => {
      setDraft(attempt);
      const title = reset ? "" : attempt.value.trim();
      return ops.threadSetTitle(attempt.threadId, title, undefined, receipt && { canSend: receipt.isCurrent, onSent() {} });
    }, result => {
      // The committed answer is the saved title; no re-read is needed to show it (#527).
      if (result.ok && result.value.thread_id === attempt.threadId) receipt?.commit(result.value);
      setDraft(current => current !== attempt ? current : result.ok ? undefined : { ...attempt, busy: false, error: result.error.message });
    });
  };
  const opener = edit?.opener;
  const editorLabel = t(editor === "cwd" ? "header.directory" : "header.rename");
  return editor ? <WorkSheet open committedReturn title={editorLabel} close={{ label: t("common.close") }} onClose={() => { if (!busy) close(); }} getReturnFocusTarget={() => visibleFocusTarget(opener) ?? visibleFocusTarget(titleButton.current) ?? fallback()}>
    {editor === "cwd" ? <code>{cwd}</code> : <form class="stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Field autoFocus ariaLabel={editorLabel} value={value} disabled={busy} onInput={event => { if (edit) setDraft({ ...edit, value: event.currentTarget.value }); }} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div class="band end">
        <Button variant="ghost" disabled={busy} reasonSlot disabledReason={t("activity.actionPending")} onClick={() => void submit(true)}>{t("header.resetTitle")}</Button>
        <Button type="submit" variant="primary" disabled={busy || !value.trim()} reasonSlot disabledReason={t(busy ? "activity.actionPending" : "header.titleRequired")}>{t("model.save")}</Button>
      </div>
    </form>}
  </WorkSheet> : null;
}
