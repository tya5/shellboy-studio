import type { Ref } from "preact";
import { formatBytes } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import type { ManagedFacts, ManagedIntent, ManagedState } from "./managed-attachment-state";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { WorkSheet } from "../system/components/WorkSheet";
import { OwnerDiagnostic } from "./OwnerDiagnostic";

export function ManagedAttachmentStorageView({ view, onIntent, opener, description, returnFocus, inline }: {
  view: { state: ManagedState; facts: ManagedFacts; t: Translate };
  onIntent(intent: ManagedIntent): void;
  opener?: Ref<HTMLButtonElement>;
  description: string;
  inline?: boolean;
  returnFocus(): HTMLElement | null;
}) {
  const { state, facts, t } = view;
  const { bytes, allowed, instance } = facts;
  const { selected } = state;
  const pending = !!state.request;
  const report = state.report?.instance === instance ? state.report : undefined;
  const label = t("storage.managedAttachments");
  return <Section title={label}>
    <SettingRow label={label} read={bytes === undefined ? t(facts.loading ? "common.loading" : "config.cardUnavailable") : formatBytes(bytes)}
      control={allowed && bytes !== undefined ? <Button buttonRef={opener} variant="ghost" disabled={pending} onClick={() => onIntent({ type: "select" })}>{t("storage.reclaimNow")}</Button> : null} />
    {facts.error !== undefined && <Notice tone="bad">{facts.error}</Notice>}
    {report?.error && <Notice tone="bad"><OwnerDiagnostic t={t} message={report.error.message} code={"code" in report.error ? report.error.code : undefined}
      hint={report.error.kind === "owner" ? report.error.hint : undefined} /></Notice>}
    {!!report?.count && <Notice tone="bad" title={t("storage.reclaimFailures", { count: String(report.count) })}>
      {report.refusals?.map((reason, index) => <p key={index}>{reason}</p>)}
    </Notice>}
    {inline && report?.removed !== undefined && <p role="status">{t("storage.cleanupManagedResult", { count: report.removed })}</p>}
    {report?.deferred && <Notice tone="wait">{t("storage.reclaimDeferred")}</Notice>}
    {report?.truncated && <Notice tone="wait">{t("storage.reclaimTruncated")}</Notice>}
    {inline && allowed && selected && instance === selected && <div aria-label={t("storage.reclaimNow")}>
      <p>{t("storage.cleanupManagedReported", { amount: bytes === undefined ? t("storage.cleanupUnknown") : formatBytes(bytes) })}</p>
      <p>{t("storage.reclaimConfirm")}</p>
      <Button variant="ghost" disabled={pending} onClick={() => { onIntent({ type: "close" }); returnFocus()?.focus(); }}>{t("common.close")}</Button>
      <Button variant="stop-confirm" disabled={pending} onClick={() => onIntent({ type: "reclaim" })}>{t("storage.reclaimNow")}</Button>
    </div>}
    {!inline && allowed && selected && instance === selected && <WorkSheet open role="alertdialog" title={t("storage.reclaimNow")} describedBy={description}
      close={{ label: t("thread.deleteCancel"), placement: "compact-footer", focus: "initial" }} dismissOnOutside={false}
      onClose={() => onIntent({ type: "close" })} getReturnFocusTarget={returnFocus}
      footerActions={<Button variant="stop-confirm" disabled={pending} onClick={() => onIntent({ type: "reclaim" })}>{t("storage.reclaimNow")}</Button>}>
      <p id={description}>{t("storage.reclaimConfirm")}</p>
    </WorkSheet>}
  </Section>;
}
