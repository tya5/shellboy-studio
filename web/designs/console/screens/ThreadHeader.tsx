import { displayThreadTitle } from "../../../ui-core/src/threads";
import { conversationMergeEntry } from "./conversation-arrangement-menu";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { SavedSettingsAction } from "../../../data/src";
import { useThreadSettingsEntry } from "./thread-settings-destination";
import { visibleFocusTarget } from "../system/focus";
import type { ThreadActions } from "../../../ui-core/src/branching";
import type { ComponentChildren, Ref, RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useImperativeHandle, useRef, useState } from "preact/hooks";
import { CAPABILITY_REPARENT, CAPABILITY_TAGS, folderName, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { arrangementIds } from "../../../ui-core/src/arrangement";
import { openDocuments } from "./ConversationTabStrip";
import { ConversationHeader } from "../system/components/ConversationHeader";
import { Field } from "../system/components/Field";
import { Icon } from "../system/components/Icon";
import { OwnerStateMark, ownerStateView, StatusMark } from "../system/components/StatusMark";
import { SheetParts, threadFact, WorkSheet } from "../system/components/WorkSheet";
import type { MenuEntry } from "../system/components/Menu";
import { ThreadTrim } from "./ThreadTrim";
import { threadMenuEntries } from "../system/components/thread-menu";
import { peekOwnerInfo } from "../../../ui-core/src/owner-connection";
import { running } from "../system/connection-status";

type RenameAdmission = () => SavedSettingsAction | undefined;

type HeaderModel = Pick<AppModel, "t" | "lang" | "selectedRow" | "selectedId" | "controls" | "bandFeedback"> & { data: Pick<AppModel["data"], "capabilities"> };
type HeaderActions = Pick<ThreadActions, "run"> & { scope: Pick<ThreadActions["scope"], "key" | "admit"> };

export function ThreadHeader({ model, trimModel, actions, fallback, settings, onSettings, onList, listButtonRef, listFailure, phonePanelToggle, onDelete, onEditTags, onMove, renameRef }: {
  listFailure: string | undefined; renameRef?: Ref<(admit: RenameAdmission) => void>; phonePanelToggle?: ComponentChildren; model: HeaderModel; trimModel?: AppModel; actions: HeaderActions; fallback: () => HTMLElement | null; settings: boolean; onSettings: () => void; onList: () => void; listButtonRef: Ref<HTMLButtonElement>; onDelete: (id: string, title: string | undefined, opener: HTMLElement | null) => void; onEditTags: (id: string, opener: HTMLElement | null) => void; onMove: (id: string, title: string | undefined, parent: string | undefined, opener: HTMLElement | null) => void;
}) {
  const t = model.t.value;
  const selected = model.selectedRow.value;
  const row = selected?.summary;
  const id = row?.thread_id;
  const title = displayThreadTitle(t, row) ?? "";
  const cwd = row?.cwd;
  // The selected Thread keys this header. Keep only its rendered text, never a row or action target.
  const shown = useRef<{ title: string; folder?: string }>();
  const display = row ? { title, folder: folderName(cwd) } : shown.current;
  useLayoutEffect(() => { if (row) shown.current = { title, folder: folderName(cwd) }; }, [row, title, cwd]);
  const status = selected?.category;
  const trimInstance = trimModel?.guideSources.owner();
  const [trim, setTrim] = useState<{ threadId: string; instance: string; scope: number; opener: HTMLElement | null }>();
  const request = trimModel?.pendingTrimReview.value;
  useLayoutEffect(() => {
    if (!request || !trimModel) return;
    trimModel.pendingTrimReview.value = undefined;
    const owner = peekOwnerInfo(trimModel.data);
    if (request.threadId === id && request.instance === trimInstance && !!owner && owner.operation_epoch === request.epoch)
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
  const merge = !phone && trimModel ? conversationMergeEntry(trimModel) : undefined;
  // The phone has no tabs above the page: the other open documents are listed from here.
  const documents = phone && trimModel && arrangementIds(trimModel.arrangement.value).length > 1 ? openDocuments(trimModel, id ?? "", "push") : undefined;
  const entries: MenuEntry[] = [...(merge ? [merge] : []), ...(id ? [
    ...(settingsEntry ? [settingsEntry] : []),
    ...(row && trimInstance ? [{ key: "trim", modalHandoff: true, icon: "analytics.compaction" as const, label: t("thread.trim"),
      onSelect: (opener: HTMLElement | null) => setTrim({ threadId: row.thread_id, instance: trimInstance, scope: actions.scope.key, opener }) }] : []),
    ...(row ? threadMenuEntries(model, row, (target, opener) => onDelete(target.thread_id, displayThreadTitle(t, target) ?? target.thread_id, opener), actions, { ...(model.data.capabilities.value.includes(CAPABILITY_TAGS) ? { onEditTags: opener => onEditTags(row.thread_id, opener) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => onMove(row.thread_id, title, row.parent_thread_id, opener) } : {}) }) : []),
  ] : [])];
  return <>
    <ConversationHeader folder={display?.folder} label={t("thread.rowMenu")} documents={documents} entries={entries} phone={phone}
      title={<b>{display?.title ?? ""}</b>}
      status={status ? <StatusMark status={status.mark} label={t(status.word)} word={!phone} /> : undefined}
      phonePanelToggle={phonePanelToggle}
      settings={{ label: t("view.settings"), expanded: settings, toggle: onSettings }}>
      <ThreadListOpener t={t} failure={listFailure} buttonRef={listButtonRef} onClick={onList} />
    </ConversationHeader>
    {trimOpen && trim && trimModel ? <ThreadTrim model={trimModel} threadId={trim.threadId} threadTitle={title} instance={trim.instance}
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
  const formId = `thread-rename-${useId()}`;
  const value = edit?.value ?? "";
  const error = edit?.error;
  const busy = edit?.busy;
  // The draft the sheet shows now; a result for another one (the sheet closed, or reopened) goes to the band (Studio 635).
  const shown = useRef(edit);
  shown.current = edit;
  const close = () => { shown.current = undefined; setDraft(undefined); };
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
    const claim = model.bandFeedback.peek().claim();
    await actions.run(ops => {
      shown.current = attempt;
      setDraft(attempt);
      const title = reset ? "" : attempt.value.trim();
      return ops.threadSetTitle(attempt.threadId, title, undefined, receipt && { canSend: receipt.isCurrent, onSent() {} });
    }, result => {
      if (shown.current === attempt) {
        const next = result.ok ? undefined : { ...attempt, busy: false, error: refusalWords(model.t.peek(), "thread.rename", result.error) };
        shown.current = next;
        setDraft(next);
      } else if (!result.ok) claim.settle(refusalWords(model.t.peek(), "thread.rename", result.error, "band"));
    });
  };
  const opener = edit?.opener;
  const returnFocus = () => visibleFocusTarget(opener) ?? visibleFocusTarget(titleButton.current) ?? fallback();
  const pending = busy ? running(t("activity.actionPending")) : undefined;
  if (!edit) return null;
  if (edit.kind === "cwd") return <WorkSheet t={t} open committedReturn title={t("header.directory")} close={{}} onClose={close} getReturnFocusTarget={returnFocus}><code>{cwd}</code></WorkSheet>;
  // The field stays in the body; Reset and Apply stand in the footer after Cancel (Studio 660). A sent rename cannot be
  // stopped, so Cancel is running with it.
  return <WorkSheet t={t} open committedReturn title={t("header.rename")} close={{ placement: "compact-footer", cancel: { label: t("core.cancel"), state: pending } }}
    onClose={close} getReturnFocusTarget={returnFocus} outcome={error ? { kind: "refused", message: error } : undefined}
    footerActions={<Button variant="ghost" state={pending} onClick={() => void submit(true)}>{t("header.resetTitle")}</Button>}
    confirmation={{ label: t("sheet.apply"), visible: true, variant: "primary", form: formId, state: pending, reason: value.trim() ? undefined : t("header.titleRequired") }}>
    <SheetParts t={t} language={model.lang.value} title={t("header.rename")} facts={[threadFact(title, edit.threadId)]} />
    <form id={formId} class="stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Field autoFocus ariaLabel={t("sheet.rename.field")} value={value} disabled={busy} onInput={event => setDraft({ ...edit, value: event.currentTarget.value })} />
    </form>
  </WorkSheet>;
}

/**
 * The phone's Thread list opener. While the hidden list holds a failure it carries ShellToggle's error mark, and its name
 * says the failure (Studio 653); opening the list meets the whole Notice at its foot.
 */
export function ThreadListOpener({ t, failure, buttonRef, onClick }: { t: AppModel["t"]["value"]; failure: string | undefined; buttonRef: Ref<HTMLButtonElement>; onClick: () => void }) {
  return <span class="menu"><Button variant="ghost" icon label={failure ? `${t("threads.open")}: ${failure}` : t("threads.open")} buttonRef={buttonRef} onClick={onClick}>
    <Icon role="nav.openThreadList" />{failure ? <span class="st bad menu-error" aria-hidden="true"><span class="mark"><span class="dot" /></span></span> : null}
  </Button></span>;
}

/** Enrolled selection supplies title and status but no Thread commands. */
export function EnrolledConversationHeader({ route, owners, t, phone, settings, onSettings, onList, listButtonRef, listFailure }: {
  listFailure: string | undefined; route: import("../../../ui-core/src/route").EnrolledRoute; owners?: import("../../../ui-core/src/owner-switch").OwnerSwitch; t: AppModel["t"]["value"]; phone: boolean; settings: boolean;
  onSettings(): void; onList(): void; listButtonRef: Ref<HTMLButtonElement>;
}) {
  const { title, category: status } = owners?.conversationHeading(route, t) ?? {};
  const ownerState = ownerStateView(owners ? owners.conversationState(route) : "unavailable", t);
  return <ConversationHeader label={t("thread.rowMenu")} title={<b>{title}</b>} entries={[]}
    status={ownerState ? <OwnerStateMark state={ownerState} /> : status ? <StatusMark status={status.mark} label={t(status.word)} word={!phone} /> : undefined}
    settings={{ label: t("view.settings"), expanded: settings, toggle: onSettings }}>
    <ThreadListOpener t={t} failure={listFailure} buttonRef={listButtonRef} onClick={onList} />
  </ConversationHeader>;
}
