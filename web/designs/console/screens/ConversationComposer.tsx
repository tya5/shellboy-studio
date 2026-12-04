import { useComposerImages } from "./useComposerImages";
import type { ComponentChildren } from "preact";
import type { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Composer } from "../system/components/Composer";
import { Notice } from "../system/components/Notice";
import { OwnerDiagnostic } from "./OwnerDiagnostic";

export function ConversationComposer({ model, start, context, stop, recovery, configurationRecovery, allowImages = false }: {
  model: AppModel; allowImages?: boolean; start?: ComponentChildren; context?: ComponentChildren;
  stop?: { label: string; run: () => void }; recovery?: ComponentChildren; configurationRecovery?: ComponentChildren;
}) {
  const t = model.t.value;
  const send = model.sendState.value;
  const pending = model.pendingOwnMessage.value;
  const images = useComposerImages(model, allowImages);
  return <>
      {send.kind === "failed" ? <Notice tone="bad" actions={send.configuration ? configurationRecovery : undefined}><OwnerDiagnostic t={t} {...send.diagnostic} message={t("composer.failed", { message: send.message })} /></Notice> : null}
      {recovery}
      {images.status}
      <Composer label={t("composer.label")} placeholder={t("composer.placeholder")} shortcutHint={t("composer.hint")}
        feedback={pending ? t(`composer.pending.${pending.phase}`) : undefined}
        draftStatus={text => {
          const admission = model.localSendAdmission(text);
          return { blocked: admission !== "ready", feedback: admission === "slotsfull" ? t("composer.pending.slotsfull") : admission === "bytesfull" ? t("composer.pending.bytesfull") : undefined };
        }} start={<>{images.picker}{start}</>} context={context} stop={stop} sendLabel={t("composer.send")}
        canSend={model.connection.value === "connected" && !model.ownSendBlocked() && !images.blocked} busy={send.kind === "sending" || images.busy}
        draftScope={model.handle.value?.threadId}
        onPaste={images.paste} onDrop={images.drop} onDragOver={images.dragOver}
        onSend={images.send}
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
