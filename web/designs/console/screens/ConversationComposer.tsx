import { useLayoutEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { isComposerImage } from "../../../ui-core/src/page-drafts";
import type { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Composer, ComposerImagePicker, ImageThumbnail, ImageThumbnailStrip } from "../system/components/Composer";
import { Notice } from "../system/components/Notice";
import { OwnerDiagnostic } from "./OwnerDiagnostic";

export function ConversationComposer({ model, start, context, allowStop = false, recovery, configurationRecovery, allowImages = false }: {
  model: AppModel; allowImages?: boolean; start?: ComponentChildren; context?: ComponentChildren;
  allowStop?: boolean; recovery?: ComponentChildren; configurationRecovery?: ComponentChildren;
}) {
  const t = model.t.value;
  const turn = model.details.value?.turn_id;
  const stop = {
    label: t("composer.stop"),
    disabledReason: t(turn ? "composer.stopUnavailable" : "composer.stopIdle"),
    run: turn && allowStop && model.canStop.value ? () => void model.stopModel(turn) : undefined,
  };
  const send = model.sendState.value;
  const pending = model.pendingOwnMessage.value;
  const enabled = allowImages && model.data.desktop.value;
  const target = enabled ? model.composerTarget() : undefined;
  const draft = model.pageDrafts.get(target);
  const picker = useRef<HTMLButtonElement>(null);
  const removers = useRef(new Map<number, HTMLButtonElement>());
  const focusAfterRemoval = useRef<number | "picker">();
  const removable = (image: (typeof draft.images)[number]) => image.state !== "accepted" && image.state !== "unconfirmed";
  useLayoutEffect(() => {
    const next = focusAfterRemoval.current;
    if (next === undefined) return;
    focusAfterRemoval.current = undefined;
    (next === "picker" ? picker.current : removers.current.get(next) ?? picker.current)?.focus();
  });
  const pick = (files: readonly File[]) => { if (target) model.pageDrafts.pick(target, files); };
  const failure = draft.images.find(row => row.state === "refused" || row.state === "unconfirmed");
  const lost = draft.images.some(row => row.state === "unconfirmed");
  const status = (failure?.state === "unconfirmed" ? failure.reason ? `${t("composer.images.lost")} ${failure.reason}` : t("composer.images.lost") : failure?.reason);
  return <>
      {send.kind === "failed" ? <Notice tone="bad" actions={send.configuration ? configurationRecovery : undefined}><OwnerDiagnostic t={t} {...send.diagnostic} message={t("composer.failed", { message: send.message })} /></Notice> : null}
      {recovery}
      {draft.images.some(row => row.state === "uploading") && <Notice tone="wait">{t("composer.images.uploading")}</Notice>}
      {status && <Notice tone={lost ? "wait" : "bad"}>{status}</Notice>}
      <Composer label={t("composer.label")} placeholder={t("composer.placeholder")} shortcutHint={t("composer.hint")}
        feedback={pending ? t(`composer.pending.${pending.phase}`) : undefined}
        draftStatus={text => {
          const admission = model.localSendAdmission(text);
          return { blocked: admission !== "ready", feedback: admission === "slotsfull" ? t("composer.pending.slotsfull") : admission === "bytesfull" ? t("composer.pending.bytesfull") : undefined };
        }} start={<>{enabled && <ComposerImagePicker label={t("composer.images.attach")} buttonRef={picker} disabled={!target || model.connection.value !== "connected" || !!draft.busy || lost} onPick={pick} />}{start}</>} context={context} stop={stop} sendLabel={t("composer.send")}
        canSend={model.connection.value === "connected" && !model.ownSendBlocked() && !lost && (!enabled || !!target)} busy={send.kind === "sending" || !!draft.busy}
        draftScope={enabled ? undefined : model.handle.value?.threadId}
        controlledDraft={enabled ? { readonly: !target, text: draft.text, read: () => model.pageDrafts.get(target).text, update: text => { if (target) model.pageDrafts.text(target, text); } } : undefined}
        attachments={enabled && target && draft.images.length ? <ImageThumbnailStrip>{draft.images.map((image, index) => <ImageThumbnail key={image.id} file={image.file} name={image.name}
          status={image.state === "ready" ? undefined : t(`composer.images.${image.state}`)} remove={!draft.busy && removable(image) ? {
            label: t("composer.images.remove", { name: image.name }), ref: node => { if (node) removers.current.set(image.id, node); else removers.current.delete(image.id); },
            run: () => {
              focusAfterRemoval.current = draft.images.slice(index + 1).find(removable)?.id ?? draft.images.slice(0, index).reverse().find(removable)?.id ?? "picker";
              model.pageDrafts.remove(target, image.id);
            },
          } : undefined} />)}</ImageThumbnailStrip> : undefined}
        onPaste={enabled && target ? event => {
          const files = Array.from(event.clipboardData?.files ?? []).filter(isComposerImage);
          if (!files.length) return;
          if (!event.clipboardData?.getData("text/plain")) event.preventDefault();
          pick(files);
        } : undefined}
        onDragOver={enabled && target ? event => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); } : undefined}
        onDrop={enabled && target ? event => {
          if (!event.dataTransfer?.types.includes("Files")) return;
          event.preventDefault(); pick(Array.from(event.dataTransfer.files));
        } : undefined}
        onSend={(text, onReserved) => target ? model.sendComposer(target, text) : model.send(text, onReserved)}
      />
  </>;
}

export function UnconfirmedSendNotice({ model }: { model: AppModel }) {
  const t = model.t.value;
  const send = model.sendState.value;
  const pending = model.pendingOwnMessage.value;
  const hasReceipt = !!pending?.receiptId;
  const canResend = model.canResend(pending);
  return send.kind === "unconfirmed" ? <Notice tone="wait" actions={<>
      <Button variant="warn" disabled={!hasReceipt && !canResend} onClick={() => void (hasReceipt ? model.checkSendReceipt(pending) : model.resend(pending))}>{t(hasReceipt ? "composer.checkReceipt" : "composer.retry")}</Button>
      <Button variant="outline" onClick={() => model.discardUnconfirmed()}>{t("composer.discard")}</Button>
    </>}>
      {t("composer.unconfirmed")}{!hasReceipt && !canResend ? <div>{t("composer.retryUnavailable")}</div> : null}
    </Notice> : null;
}
