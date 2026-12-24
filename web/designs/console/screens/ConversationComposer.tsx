import { CorePathPicker } from "./CorePathPicker";
import { Icon } from "../system/components/Icon";
import { Menu, isMenuOpenKey } from "../system/components/Menu";
import { useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ACTION_PENDING, ConnectionStatus, LOST_CONNECTION, blocked, control } from "../system/connection-status";
import type { ComponentChildren, ComponentProps } from "preact";
import { draftControls, draftHasContent, draftMessageText, isComposerImage } from "../../../ui-core/src/page-drafts";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { AreaNoteList, AreaNoteRow, Composer, ComposerAttachmentPicker, DraftFileChip, ImageThumbnail, ImageThumbnailStrip } from "../system/components/Composer";
import { Notice } from "../system/components/Notice";
import { ownerInfo, pathBrowseOwner, pathBrowseUnavailable } from "../../../ui-core/src/owner-connection";

export function ConversationComposer({ model, start, context, allowStop = false, configurationRecovery, allowImages = false }: {
  model: AppModel; allowImages?: boolean; start?: ComponentChildren; context?: ComponentChildren;
  allowStop?: boolean; configurationRecovery?: ComponentChildren;
}) {
  const enabled = allowImages && model.data.desktop.value;
  const target = enabled ? model.composerTarget() : undefined;
  const local = ownerInfo(model.data)?.operation_epoch && model.data.coreManagement.value ? pathBrowseOwner(model.data) : undefined;
  const interrupt = model.controls.value?.interruptTurn;
  const turn = interrupt && "turnId" in interrupt ? interrupt.turnId : undefined;
  return <ConversationComposerView t={model.t.value} connectionStatus={useContext(ConnectionStatus)} turn={turn} allowStop={allowStop} canStop={turn !== undefined}
    stopModel={turnId => void model.stopModel(turnId)} send={ownFailure(model.sendState.value, model.handle.value?.threadId)} pending={model.pendingOwnMessage.value}
    connected={model.connection.value === "connected"} ownSendBlocked={model.connection.value === "connected" && model.ownSendBlocked()}
    enabled={enabled} hasTarget={!!target} draft={model.pageDrafts.get(target)} local={!!local} coreBrowseReason={pathBrowseUnavailable(model.data)}
    scope={enabled ? undefined : model.handle.value?.threadId}
    corePicker={(close, returnFocus) => <CorePathPicker model={model} kind="file" {...(model.details.value?.cwd ? { initial: model.details.value.cwd } : {})}
      onChoose={selected => { if (target && !selected.folder) model.pageDrafts.selectPath(target, selected, model.ops.localMutationKey()); }} onClose={close} returnFocus={returnFocus} />}
    pick={files => { if (target) model.pageDrafts.pick(target, files); }}
    remove={id => { if (target) model.pageDrafts.remove(target, id); }} removePath={() => { if (target) model.pageDrafts.removePath(target); }}
    read={() => model.pageDrafts.get(target).text} update={text => { if (target) model.pageDrafts.text(target, text); }}
    admission={text => model.localSendAdmission(text)} onSend={(text, onReserved) => target ? model.sendComposer(target, text) : model.send(text, onReserved)}
    start={start} context={context} configurationRecovery={configurationRecovery} />;
}

/** A failed send shows only in the composer of the Thread whose send it was (#613). */
const ownFailure = (send: AppModel["sendState"]["value"], thread: string | undefined): AppModel["sendState"]["value"] =>
  send.kind === "failed" && send.threadId !== thread ? { kind: "idle" } : send;

/** The failed send's diagnostic for the start-slot text's shared Tooltip: message, code, next action, operation ID. */
function failedSendDetail(t: AppModel["t"]["value"], send: Extract<AppModel["sendState"]["value"], { kind: "failed" }>) {
  const d = send.diagnostic;
  return [t("composer.failed", { message: send.message }), d?.code ? `${t("diagnostic.code")} ${d.code}` : undefined,
    d?.hint ? `${t("diagnostic.hint")} ${d.hint}` : undefined, d?.operationId ? `${t("diagnostic.operation")} ${d.operationId}` : undefined].filter(Boolean).join("\n");
}

/** A refused or lost draft image's reason, for its thumbnail Tooltip. */
const imageDetail = (image: { state: string; reason?: string }) => (image.state === "refused" || image.state === "unconfirmed") && image.reason ? image.reason : undefined;

export function ConversationComposerView({ t, connectionStatus, turn, allowStop, canStop, stopModel, send, pending, enabled, hasTarget, draft, local, coreBrowseReason,
  connected, ownSendBlocked, scope, corePicker, pick, remove: removeImage, removePath, read, update, admission, onSend,
  start, context, configurationRecovery }: {
  t: AppModel["t"]["value"]; connectionStatus?: string; turn: string | null | undefined; allowStop: boolean; canStop: boolean; stopModel(turn: string): void;
  send: AppModel["sendState"]["value"]; pending?: AppModel["pendingOwnMessage"]["value"];
  enabled?: boolean; hasTarget?: boolean; draft: ReturnType<AppModel["pageDrafts"]["get"]>; local?: boolean; coreBrowseReason?: ReturnType<typeof pathBrowseUnavailable>;
  connected: boolean; ownSendBlocked: boolean; scope?: string | undefined;
  corePicker(close: () => void, returnFocus: () => HTMLButtonElement | null): ComponentChildren;
  pick(files: readonly File[]): void; remove(id: number): void; removePath(): void; read(): string; update(text: string): void;
  admission: AppModel["localSendAdmission"]; onSend: ComponentProps<typeof Composer>["onSend"];
  start?: ComponentChildren; context?: ComponentChildren; configurationRecovery?: ComponentChildren;
}) {
  const stop = {
    label: t("composer.stop"),
    disabledReason: t(turn ? "composer.stopUnavailable" : "composer.stopIdle"),
    run: turn && allowStop && canStop ? () => stopModel(turn) : undefined,
  };
  const controls = draftControls(draft);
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
  const sendBlock = disconnected ? LOST_CONNECTION : ownSendBlocked ? "composer.pending.capacity"
    : lost ? "composer.images.lost" : enabled && !hasTarget ? "composer.chooseThread" : enabled && !controls.canSend ? "activity.actionPending" : undefined;
  const pickerBlock = disconnected ? LOST_CONNECTION : !hasTarget ? "composer.chooseThread"
    : !controls.editable ? "activity.actionPending" : lost ? "composer.images.lost" : undefined;
  const pickerControl = control(blocked(pickerBlock, t), connectionStatus);
  // Send's own reason or the connection first; then its own send while it runs (Studio issues 603, 624).
  const sending = send.kind === "sending" || !!draft.preparingImages;
  const sendControl = control(sendBlock !== undefined ? blocked(sendBlock, t) : sending ? { kind: "running", words: t(ACTION_PENDING) } : undefined, connectionStatus);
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
      <Composer label={t("composer.label")} placeholder={t("composer.placeholder")} shortcutHint={t("composer.hint")}
        feedback={pending ? t(`composer.pending.${pending.phase}`) : send.kind === "failed" ? t("composer.failed", { message: send.message }) : undefined}
        feedbackDetail={send.kind === "failed" ? failedSendDetail(t, send) : undefined}
        feedbackActions={send.kind === "failed" && send.configuration ? configurationRecovery : undefined}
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
        draftScope={scope}
        controlledDraft={enabled ? { readonly: !hasTarget || !controls.editable, text: draft.text, read, update } : undefined}
        hasContent={enabled && hasTarget && draftHasContent(draft)}
        attachments={enabled && hasTarget && (draft.images.length || draft.pathAttachment) ? <>{notes.length ? <AreaNoteList heading={notes.length === 1 ? t("composer.notes.one") : t("composer.notes.many", { n: notes.length })}>
          {notes.map(({ image, index, note }) => <AreaNoteRow key={image.id} file={image.file} name={image.name} line={note}
            status={image.state === "ready" ? undefined : t(`composer.images.${image.state}`)} detail={imageDetail(image)} remove={removal(image, index)} />)}
        </AreaNoteList> : null}{files.length || draft.pathAttachment ? <ImageThumbnailStrip>{files.map(({ image, index }) => {
          const status = image.state === "ready" ? undefined : t(`composer.images.${image.state}`);
          const remove = removal(image, index);
          return image.kind === "image"
            ? <ImageThumbnail key={image.id} file={image.file} name={image.name} status={status} detail={imageDetail(image)} remove={remove} />
            : <DraftFileChip key={image.id} name={image.name} size={formatBytes(image.size)} status={status} detail={imageDetail(image)} remove={remove} />;
        })}{draft.pathAttachment && (() => {
          const item = draft.pathAttachment;
          const remove = controls.removePath ? { label: t("composer.images.remove", { name: item.name }),
            run: () => { removePath(); picker.current?.focus(); } } : undefined;
          return item.kind === "image"
            ? <ImageThumbnail name={item.name} status={t("composer.images.unavailable")} remove={remove} />
            : <DraftFileChip name={item.name} size={item.bytes === null ? undefined : formatBytes(item.bytes)} remove={remove} />;
        })()}</ImageThumbnailStrip> : null}</> : undefined}
        onPaste={enabled && hasTarget ? event => {
          const files = Array.from(event.clipboardData?.files ?? []).filter(isComposerImage);
          if (!files.length) return;
          if (!event.clipboardData?.getData("text/plain")) event.preventDefault();
          pick(files);
        } : undefined}
        onDragOver={enabled && hasTarget ? event => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); } : undefined}
        onDrop={enabled && hasTarget ? event => {
          if (!event.dataTransfer?.types.includes("Files")) return;
          event.preventDefault(); pick(Array.from(event.dataTransfer.files));
        } : undefined}
        onSend={onSend}
      />
  </>;
}

/** Check receipt, Retry and Discard for an unconfirmed own send: the held row actions in Conversation and in Rescue. */
export function UnconfirmedSendActions({ model }: { model: AppModel }) {
  const t = model.t.value;
  const pending = model.pendingOwnMessage.value;
  const receipt = pending?.phase === "unconfirmed" && pending.receiptId ? () => model.checkSendReceipt(pending) : undefined;
  const retry = model.canReplayPathSend(pending) ? () => model.replayPathSend(pending)
    : model.canResend(pending) ? () => model.resend(pending) : undefined;
  return <>
    {receipt && <Button variant="warn" onClick={() => void receipt()}>{t("composer.checkReceipt")}</Button>}
    {(!receipt || retry) && <Button variant="warn" reason={!retry ? t("composer.retryUnavailable") : undefined} reasonSlot onClick={() => void retry?.()}>{t("composer.retry")}</Button>}
    <Button variant="ghost" onClick={() => model.discardUnconfirmed()}>{t("composer.discard")}</Button>
  </>;
}
