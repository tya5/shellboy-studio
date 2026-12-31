import { composerHint } from "../../../ui-core/src/commands";
import type { ConversationBinding } from "../../../ui-core/src/conversation-binding";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { OpError } from "../../../data/src";
import { CorePathPicker } from "./CorePathPicker";
import { Icon } from "../system/components/Icon";
import { Menu, isMenuOpenKey } from "../system/components/Menu";
import { useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ACTION_PENDING, ConnectionStatus, LOST_CONNECTION, blocked, control } from "../system/connection-status";
import type { ComponentChildren, ComponentProps } from "preact";
import { draftControls, draftHasContent, draftMessageText, isComposerImage } from "../../../ui-core/src/page-drafts";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { ownSendAtTail } from "../../../ui-core/src/own-send-presentation";
import { isOpenSend, type OwnSend, type OwnSendEntry, type SendFailure } from "../../../ui-core/src/model";
import { Button } from "../system/components/Button";
import type { RowAction } from "../system/components/ConversationRow";
import { AreaNoteList, AreaNoteRow, Composer, ComposerAttachmentPicker, DraftFileChip, ImageThumbnail, ImageThumbnailStrip } from "../system/components/Composer";
import { Notice } from "../system/components/Notice";
import { ownerInfo, pathBrowseOwner, pathBrowseUnavailable } from "../../../ui-core/src/owner-connection";

export function ConversationComposer({ model, binding, composerId, textareaRef, focusHistory, start, context, allowStop = false, configurationRecovery, allowImages = false }: {
  model: AppModel; binding?: ConversationBinding; composerId?: string; focusHistory?: () => boolean; textareaRef?: ComponentProps<typeof Composer>["textareaRef"]; allowImages?: boolean; start?: ComponentChildren; context?: ComponentChildren;
  allowStop?: boolean; configurationRecovery?: ComponentChildren;
}) {
  const enabled = allowImages && model.data.localAttachments.value;
  const target = binding && { thread: binding.threadId };
  const owner = ownerInfo(model.data);
  const connected = model.connection.value === "connected";
  const local = owner?.operation_epoch && model.data.coreManagement.value ? pathBrowseOwner(model.data) : undefined;
  const cwd = binding?.handle.detail.value.value?.cwd;
  const interrupt = binding?.controls.value?.interruptTurn;
  const turn = interrupt && "turnId" in interrupt ? interrupt.turnId : undefined;
  return <ConversationComposerView t={model.t.value} connectionStatus={useContext(ConnectionStatus)} turn={turn} allowStop={allowStop} canStop={turn !== undefined}
    stopModel={turnId => void model.stopModel(binding, turnId)} record={model.ownSendIn(binding?.threadId)} composerId={composerId} textareaRef={textareaRef} focusHistory={focusHistory}
    connected={connected} attachmentOwner={model.data.canAttach.value} ownSendBlocked={connected && !!binding && model.ownSendBlocked(binding.threadId)}
    enabled={enabled} hasTarget={!!target} draft={model.pageDrafts.get(target)} local={!!local} coreBrowseReason={pathBrowseUnavailable(model.data)}
    corePicker={(close, returnFocus) => <CorePathPicker model={model} kind="file" {...(cwd ? { initial: cwd } : {})}
      onChoose={selected => { if (target && !selected.folder) model.pageDrafts.selectPath(target, selected, model.ops.localMutationKey()); }} onClose={close} returnFocus={returnFocus} />}
    pick={files => { if (target) model.pageDrafts.pick(target, files); }}
    remove={id => { if (target) model.pageDrafts.remove(target, id); }} removePath={() => { if (target) model.pageDrafts.removePath(target); }}
    read={() => model.pageDrafts.get(target).text} update={text => { if (target) model.pageDrafts.text(target, text); }}
    admission={text => binding ? model.localSendAdmission(text, binding) : "unavailable"} onSend={text => target ? model.sendComposer(binding, target, text) : Promise.resolve(false)}
    start={start} context={context} configurationRecovery={configurationRecovery} />;
}

/** A refused send's diagnostic for the start-slot text's shared Tooltip: message, code, next action, operation ID. */
export function sendFailureDetails(t: AppModel["t"]["value"], failure: SendFailure, includeOwnerText = false) {
  const d = failure.diagnostic;
  return [includeOwnerText ? d?.diagnosticText : undefined, d?.code ? `${t("diagnostic.code")} ${d.code}` : undefined,
    includeOwnerText && d?.hint ? `${t("diagnostic.hint")} ${d.hint}` : undefined, d?.operationId ? `${t("diagnostic.operation")} ${d.operationId}` : undefined].filter(Boolean).join("\n");
}

/** A refused or lost draft image's reason, for its thumbnail Tooltip. */
const imageDetail = (t: Translate, image: { state: string; reason?: string | OpError }) =>
  (image.state === "refused" || image.state === "unconfirmed") && image.reason
    ? typeof image.reason === "string" ? image.reason : refusalWords(t, "draft.image", image.reason)
    : undefined;

export function ConversationComposerView({ composerId, textareaRef, focusHistory, t, connectionStatus, turn, allowStop, canStop, stopModel, record, enabled, hasTarget, draft, local, coreBrowseReason,
  connected, attachmentOwner, ownSendBlocked, corePicker, pick, remove: removeImage, removePath, read, update, admission, onSend,
  start, context, configurationRecovery }: {
  t: AppModel["t"]["value"]; connectionStatus?: string; turn: string | null | undefined; allowStop: boolean; canStop: boolean; stopModel(turn: string): void;
  /** This Thread's send that is not accepted (#618): it alone speaks in this composer. */
  record?: OwnSendEntry | undefined;
  enabled?: boolean; hasTarget?: boolean; draft: ReturnType<AppModel["pageDrafts"]["get"]>; local?: boolean; coreBrowseReason?: ReturnType<typeof pathBrowseUnavailable>;
  connected: boolean; attachmentOwner: boolean; ownSendBlocked: boolean;
  corePicker(close: () => void, returnFocus: () => HTMLButtonElement | null): ComponentChildren;
  pick(files: readonly File[]): void; remove(id: number): void; removePath(): void; read(): string; update(text: string): void;
  composerId?: string; focusHistory?: () => boolean; textareaRef?: ComponentProps<typeof Composer>["textareaRef"]; admission: AppModel["localSendAdmission"]; onSend: ComponentProps<typeof Composer>["onSend"];
  start?: ComponentChildren; context?: ComponentChildren; configurationRecovery?: ComponentChildren;
}) {
  const stop = {
    label: t("composer.stop"),
    disabledReason: t(turn ? "composer.stopUnavailable" : "composer.stopIdle"),
    run: turn && allowStop && canStop ? () => stopModel(turn) : undefined,
  };
  const controls = draftControls(draft);
  const failure = record?.state === "returned" ? record.failure : undefined;
  const picker = useRef<HTMLButtonElement>(null);
  const [sources, setSources] = useState<"pointer" | "keyboard">();
  const [picking, setPicking] = useState(false);
  const menuId = useId();
  const removers = useRef(new Map<number, HTMLButtonElement>());
  const focusAfterRemoval = useRef<number | "picker">();
  const removable = (image: (typeof draft.images)[number]) => image.state !== "accepted" && image.state !== "unconfirmed";
  useLayoutEffect(() => {
    const next = focusAfterRemoval.current;
    if (next === undefined) return;
    focusAfterRemoval.current = undefined;
    (next === "picker" ? picker.current : removers.current.get(next) ?? picker.current)?.focus();
  });
  const lost = draft.images.some(row => row.state === "unconfirmed");
  const disconnected = !connected;
  // Send and + keep their place; a lost connection wins over any other reason (#603).
  // The state of this Thread's open send decides the words of a blocked Send; the bound's words are only for a real bound (#618).
  const open = record && isOpenSend(record) ? record : undefined;
  const ownBlock = open?.state === "sending" ? "composer.pending.sending" : open?.state === "unconfirmed" ? "composer.pending.unconfirmed"
    : open ? "composer.pending.failed" : "composer.pending.capacity";
  const sendBlock = disconnected ? LOST_CONNECTION : ownSendBlocked ? ownBlock
    : lost ? "composer.images.lost" : !hasTarget ? "composer.chooseThread" : !controls.canSend ? "activity.actionPending" : undefined;
  const pickerBlock = disconnected || !attachmentOwner ? LOST_CONNECTION : !hasTarget ? "composer.chooseThread"
    : !controls.editable ? "activity.actionPending" : lost ? "composer.images.lost" : undefined;
  const pickerControl = control(blocked(pickerBlock, t), connectionStatus);
  // Send's own reason or the connection first; its Thread's own send while it runs, and its own images, dim it (Studio issues 603, 618, 624).
  const sending = record?.state === "sending" || !!draft.preparingImages;
  const sendControl = control(sendBlock === "composer.pending.sending" ? { kind: "running", words: t(sendBlock) }
    : sendBlock !== undefined ? blocked(sendBlock, t)
    : sending ? { kind: "running", words: t(ACTION_PENDING) } : undefined, connectionStatus);
  const corePickerBlock = pickerBlock ?? (!local ? (coreBrowseReason ?? "picker.unavailable") : draft.pathAttachment ? "picker.pathAlreadyStaged" : undefined);
  const toggleSources = (method: "pointer" | "keyboard") => {
    if (pickerBlock) return;
    setSources(method === "pointer" && sources ? undefined : method);
  };
  const removal = (image: (typeof draft.images)[number], index: number) => controls.editable && removable(image) ? {
    label: t("composer.images.remove", { name: image.name }), ref: (node: HTMLButtonElement | null) => { if (node) removers.current.set(image.id, node); else removers.current.delete(image.id); },
    run: () => {
      focusAfterRemoval.current = draft.images.slice(index + 1).find(removable)?.id ?? draft.images.slice(0, index).reverse().find(removable)?.id ?? "picker";
      removeImage(image.id);
    },
  } : undefined;
  const notes = draft.images.flatMap((image, index) => image.note ? [{ image, index, note: image.note }] : []);
  const files = draft.images.flatMap((image, index) => image.note ? [] : [{ image, index }]);
  return <>
      {picking && local && hasTarget && corePicker(() => setPicking(false), () => picker.current)}
      {failure && record?.kind !== "plain" && <Notice tone="bad" actions={failure.configuration ? configurationRecovery : undefined}>{[failure.message, sendFailureDetails(t, failure)].filter(Boolean).join("\n")}</Notice>}
      <Composer id={composerId} textareaRef={textareaRef} focusHistory={focusHistory} label={t("composer.label")} placeholder={t("composer.placeholder")} shortcutHint={composerHint(t)}
        feedback={failure && record?.kind === "plain" ? failure.message : record?.state === "unconfirmed" && record.kind !== "plain" ? t("composer.pending.unconfirmed") : record?.state === "sending" && record.kind !== "plain" && !ownSendAtTail(record) ? t("composer.pending.sending") : undefined}
        feedbackDetail={failure && record?.kind === "plain" ? [failure.message, sendFailureDetails(t, failure, true)].filter(Boolean).join("\n") : undefined}
        feedbackActions={failure?.configuration && record?.kind === "plain" ? configurationRecovery : undefined}
        draftStatus={text => {
          const readiness = admission(draftMessageText({ text, images: draft.images }));
          return { blocked: readiness !== "ready", feedback: readiness === "slotsfull" ? t("composer.pending.slotsfull") : readiness === "bytesfull" ? t("composer.pending.bytesfull") : undefined };
        }} start={<>{enabled && <ComposerAttachmentPicker label={t("composer.images.attach")} buttonRef={picker} {...pickerControl} onPick={pick} source={openDevice => <>
          <Button tooltipSlot icon buttonRef={picker} id={`${menuId}-trigger`} label={t("composer.images.attach")} actionTooltip={t("composer.images.attach")} variant="ghost" aria-haspopup="menu" aria-expanded={!!sources}
            {...pickerControl}
            onKeyDown={event => { if (isMenuOpenKey(event.key)) { event.preventDefault(); toggleSources("keyboard"); } }} onClick={() => toggleSources("pointer")}><Icon role="composer.addAttachment" /></Button>
          <Menu open={!!sources} anchor={picker.current} id={menuId} labelledBy={`${menuId}-trigger`} openMethod={sources ?? "pointer"} onClose={() => setSources(undefined)} entries={[
            { key: "device", icon: "composer.addAttachment", label: t("picker.device"), disabled: !!pickerBlock, disabledReason: pickerBlock ? t(pickerBlock) : undefined, onSelect: openDevice },
            { key: "core", icon: "thread.directory", label: t("picker.browse"), disabled: !!corePickerBlock, disabledReason: corePickerBlock ? t(corePickerBlock) : undefined, onSelect: () => setPicking(true) },
          ]} />
        </>} />}{start}</>} context={context} stop={stop} sendLabel={t("composer.send")}
        send={sendControl} emptyReason={t("composer.enterMessage")}
        controlledDraft={{ readonly: !hasTarget || !controls.editable, text: draft.text, read, update }}
        hasContent={hasTarget && draftHasContent(draft)}
        attachments={hasTarget && (draft.images.length || draft.pathAttachment) ? <>{notes.length ? <AreaNoteList heading={notes.length === 1 ? t("composer.notes.one") : t("composer.notes.many", { n: notes.length })}>
          {notes.map(({ image, index, note }) => <AreaNoteRow key={image.id} file={image.file} name={image.name} line={note}
            status={image.state === "ready" ? undefined : t(`composer.images.${image.state}`)} detail={imageDetail(t, image)} remove={removal(image, index)} />)}
        </AreaNoteList> : null}{files.length || draft.pathAttachment ? <ImageThumbnailStrip>{files.map(({ image, index }) => {
          const status = image.state === "ready" ? undefined : t(`composer.images.${image.state}`);
          const remove = removal(image, index);
          return image.kind === "image"
            ? <ImageThumbnail key={image.id} file={image.file} name={image.name} status={status} detail={imageDetail(t, image)} remove={remove} />
            : <DraftFileChip key={image.id} name={image.name} size={formatBytes(image.size)} status={status} detail={imageDetail(t, image)} remove={remove} />;
        })}{draft.pathAttachment && (() => {
          const item = draft.pathAttachment;
          const remove = controls.removePath ? { label: t("composer.images.remove", { name: item.name }),
            run: () => { removePath(); picker.current?.focus(); } } : undefined;
          return item.kind === "image"
            ? <ImageThumbnail name={item.name} status={t("composer.images.unavailable")} remove={remove} />
            : <DraftFileChip name={item.name} size={item.bytes === null ? undefined : formatBytes(item.bytes)} remove={remove} />;
        })()}</ImageThumbnailStrip> : null}</> : undefined}
        onPaste={enabled && !pickerBlock ? event => {
          const files = Array.from(event.clipboardData?.files ?? []).filter(isComposerImage);
          if (!files.length) return;
          if (!event.clipboardData?.getData("text/plain")) event.preventDefault();
          pick(files);
        } : undefined}
        onDragOver={enabled && !pickerBlock ? event => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); } : undefined}
        onDrop={enabled && !pickerBlock ? event => {
          if (!event.dataTransfer?.types.includes("Files")) return;
          event.preventDefault(); pick(Array.from(event.dataTransfer.files));
        } : undefined}
        onSend={onSend}
      />
  </>;
}

/** Check outcome, Send again and Discard for an unconfirmed own send: the held row actions in Conversation and in Rescue. A files send has no Send again (#618). */
export function unconfirmedSendActions(model: AppModel, binding: ConversationBinding | undefined, record: OwnSend, composer: () => HTMLElement | null): { list: RowAction[]; menuLabel: string; focusAfterMenu: () => HTMLElement | null } {
  const t = model.t.value;
  const receipt = record.state === "unconfirmed" ? () => model.checkSendReceipt(record) : undefined;
  const retry = !binding ? undefined : model.canReplayPathSend(record, binding) ? () => model.replayPathSend(record, binding)
    : model.canResend(record, binding) ? () => model.resend(record, binding) : undefined;
  const list: RowAction[] = [
    ...(receipt ? [{ key: "receipt", label: t("composer.checkReceipt"), icon: "action.refresh" as const, variant: "warn" as const, run: () => void receipt() }] : []),
    ...(record.kind !== "files" && (!receipt || retry) ? [{ key: "retry", label: t("composer.retry"), icon: "action.retry" as const, variant: "warn" as const,
      run: () => void retry?.(), ...(!retry && { state: { kind: "unavailable" as const }, reason: t("composer.retryUnavailable") }) }] : []),
    { key: "discard", label: t("composer.discard"), icon: "action.delete", variant: "ghost", destructive: true, run: () => { model.discardSend(record); } },
  ];
  // The composer takes focus when the overflow leaves while open: the send ended or its actions changed (#618).
  return { list, menuLabel: t("nav.more"), focusAfterMenu: composer };
}
