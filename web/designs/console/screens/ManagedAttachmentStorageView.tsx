import type { Ref } from "preact";
import { formatBytes } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import type { ManagedFacts, ManagedIntent, ManagedState } from "./managed-attachment-state";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { OwnerDiagnostic } from "./OwnerDiagnostic";

export function ManagedAttachmentStorageView({ view, onIntent, opener }: {
  view: { state: ManagedState; facts: ManagedFacts; t: Translate };
  onIntent(intent: ManagedIntent): void;
  opener?: Ref<HTMLButtonElement>;
}) {
  const { state, facts, t } = view;
  const { bytes, allowed, instance } = facts;
  const { selected } = state;
  const pending = !!state.request && state.request.owner === facts.owner;
  const report = state.report?.instance === instance && state.report?.owner === facts.owner ? state.report : undefined;
  const open = allowed && !!selected && instance === selected && state.selectedOwner === facts.owner;
  return <>
    {allowed && <Button buttonRef={opener} variant="ghost" aria-expanded={open} disabled={pending} onClick={() => onIntent({ type: open ? "close" : "select" })}>{t("storage.reclaimNow")}</Button>}
    {facts.error !== undefined && <Notice tone="bad">{facts.error}</Notice>}
    {report?.error && <Notice tone="bad"><OwnerDiagnostic t={t} message={report.error.message} code={"code" in report.error ? report.error.code : undefined}
      hint={report.error.kind === "owner" ? report.error.hint : undefined} /></Notice>}
    {!!report?.count && <Notice tone="bad" title={t("storage.reclaimFailures", { count: String(report.count) })}>
      {report.refusals?.map((reason, index) => <p key={index}>{reason}</p>)}
    </Notice>}
    {report?.removed !== undefined && <p role="status">{t("storage.cleanupManagedResult", { count: report.removed })}</p>}
    {report?.deferred && <Notice tone="wait">{t("storage.reclaimDeferred")}</Notice>}
    {report?.truncated && <Notice tone="wait">{t("storage.reclaimTruncated")}</Notice>}
    {open && <div role="group" aria-label={t("storage.reclaimNow")}>
      <p>{t("storage.cleanupManagedReported", { amount: bytes === undefined ? t("storage.cleanupUnknown") : formatBytes(bytes) })}</p>
      <p>{t("storage.cleanupManagedUnknown")}</p><p>{t("storage.reclaimConfirm")}</p>
      <Button variant="ghost" disabled={pending} onClick={() => onIntent({ type: "close" })}>{t("common.close")}</Button>
      <Button variant="stop-confirm" disabled={pending} onClick={() => onIntent({ type: "reclaim" })}>{t("storage.reclaimNow")}</Button>
    </div>}
  </>;
}
