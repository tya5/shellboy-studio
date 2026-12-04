import { useId, useRef, useState } from "preact/hooks";
import type { OpError } from "../../../data/src";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { WorkSheet } from "../system/components/WorkSheet";
import { OwnerDiagnostic } from "./OwnerDiagnostic";

export function ManagedAttachmentStorage({ model }: { model: AppModel }) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const storage = model.insights.storage.value;
  const bytes = storage.value?.managedFileBytes;
  const allowed = model.data.coreManagement.value && !!instance && model.connection.value === "connected";
  const opener = useRef<HTMLButtonElement>(null);
  const description = useId();
  const [selected, select] = useState<string>();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ instance: string; error?: OpError; refusals?: string[]; deferred?: boolean; truncated?: boolean; count?: number }>();
  const report = feedback?.instance === instance ? feedback : undefined;

  async function reclaim() {
    if (!selected || !allowed || selected !== instance || pending) return;
    const current = () => {
      const owner = model.data.owner.peek();
      return owner.state === "connected" && owner.info.instance_id === selected;
    };
    setPending(true); setFeedback(undefined);
    const out = await model.ops.collectManagedImages({ selectedInstance: selected, canSend: current, onSent() {} });
    setPending(false); select(undefined);
    if (!current()) return;
    if (!out.ok) { setFeedback({ instance: selected, error: out.error }); return; }
    const value = out.value;
    const refusals = Array.isArray(value.managed_failures) ? value.managed_failures.flatMap(row =>
      Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string" ? [`${row[0]}: ${row[1]}`] : []) : [];
    setFeedback({ instance: selected, refusals, count: typeof value.managed_failure_count === "number" ? value.managed_failure_count : undefined,
      deferred: value.deferred === true, truncated: value.managed_details_truncated === true });
    // The collection receipt does not include bytes. Reuse the existing Storage status read.
    if (model.route.peek().view === "settings" && model.route.peek().section === "storage") model.insights.refreshRead("storage");
  }

  const label = t("storage.managedAttachments");
  return <Section title={label}>
    <SettingRow label={label} read={bytes === undefined ? t(storage.loading ? "common.loading" : "config.cardUnavailable") : formatBytes(bytes)}
      control={allowed && bytes !== undefined ? <Button buttonRef={opener} variant="ghost" disabled={pending} onClick={() => select(instance)}>{t("storage.reclaimNow")}</Button> : null} />
    {storage.error && <Notice tone="bad">{storage.error.message}</Notice>}
    {report?.error && <Notice tone="bad"><OwnerDiagnostic t={t} message={report.error.message} code={"code" in report.error ? report.error.code : undefined}
      hint={report.error.kind === "owner" ? report.error.hint : undefined} /></Notice>}
    {!!report?.count && <Notice tone="bad" title={t("storage.reclaimFailures", { count: String(report.count) })}>
      {report.refusals?.map((reason, index) => <p key={index}>{reason}</p>)}
    </Notice>}
    {report?.deferred && <Notice tone="wait">{t("storage.reclaimDeferred")}</Notice>}
    {report?.truncated && <Notice tone="wait">{t("storage.reclaimTruncated")}</Notice>}
    {allowed && selected && instance === selected && <WorkSheet open role="alertdialog" title={t("storage.reclaimNow")} describedBy={description}
      close={{ label: t("thread.deleteCancel"), placement: "compact-footer", focus: "initial" }} dismissOnOutside={false}
      onClose={() => { if (!pending) select(undefined); }} getReturnFocusTarget={() => opener.current}
      footerActions={<Button variant="stop-confirm" disabled={pending} onClick={() => void reclaim()}>{t("storage.reclaimNow")}</Button>}>
      <p id={description}>{t("storage.reclaimConfirm")}</p>
    </WorkSheet>}
  </Section>;
}
