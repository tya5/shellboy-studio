import type { ComponentChildren } from "preact";
import type { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Composer } from "../system/components/Composer";
import { Notice } from "../system/components/Notice";
import { OwnerDiagnostic } from "./OwnerDiagnostic";

export function ConversationComposer({ model, embedded, start, context, stop, recovery, configurationRecovery }: {
  model: AppModel; embedded?: boolean; start?: ComponentChildren; context?: ComponentChildren;
  stop?: { label: string; run: () => void }; recovery?: ComponentChildren; configurationRecovery?: ComponentChildren;
}) {
  const t = model.t.value;
  const send = model.sendState.value;
  const pending = model.pendingOwnMessage.value;
  const hasReceipt = !!pending?.receiptId;
  const canResend = model.canResend(pending);
  const Dock = embedded ? EmbeddedComposer : ConversationDock;
  return <>
    {send.kind === "unconfirmed" ? <Notice tone="wait" actions={<>
      <Button variant="warn" disabled={!hasReceipt && !canResend} onClick={() => void (hasReceipt ? model.checkSendReceipt(pending) : model.resend(pending))}>{t(hasReceipt ? "composer.checkReceipt" : "composer.retry")}</Button>
      <Button variant="outline" onClick={() => model.discardUnconfirmed()}>{t("composer.discard")}</Button>
    </>}>
      {t("composer.unconfirmed")}{!hasReceipt && !canResend ? <div>{t("composer.retryUnavailable")}</div> : null}
    </Notice> : null}
    <Dock>
      {send.kind === "failed" ? <Notice tone="bad" actions={send.configuration ? configurationRecovery : undefined}><OwnerDiagnostic t={t} {...send.diagnostic} message={t("composer.failed", { message: send.message })} /></Notice> : null}
      {recovery}
      <Composer label={t("composer.label")} placeholder={t("composer.placeholder")} shortcutHint={t("composer.hint")}
        feedback={pending ? t(`composer.pending.${pending.phase}`) : undefined}
        draftStatus={text => {
          const admission = model.localSendAdmission(text);
          return { blocked: admission !== "ready", feedback: admission === "slotsfull" ? t("composer.pending.slotsfull") : admission === "bytesfull" ? t("composer.pending.bytesfull") : undefined };
        }} start={start} context={context} stop={stop} sendLabel={t("composer.send")}
        canSend={model.connection.value === "connected" && !model.ownSendBlocked()} busy={send.kind === "sending"}
        draftScope={model.handle.value?.threadId}
        onSend={(text, onReserved) => model.send(text, onReserved)}
      />
    </Dock>
  </>;
}

function EmbeddedComposer({ children }: { children: ComponentChildren }) { return <>{children}</>; }
function ConversationDock({ children }: { children: ComponentChildren }) { return <div class="dock">{children}</div>; }
