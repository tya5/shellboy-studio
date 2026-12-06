import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { maintenanceActive, type MaintenanceAction, type MaintenanceState } from "../../../data/src/protocol";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { qualifiedResource } from "../../../ui-core/src/insights";
import { Button } from "../system/components/Button";
import { StorageReview } from "./StorageActions";

export function ManagedMaintenance({ model, action, label, children, fallback }: {
  model: AppModel; action: MaintenanceAction; label: string; children: ComponentChildren; fallback: ComponentChildren;
}) {
  const t = model.t.value;
  const lifecycle = model.data.launcher.value;
  const owner = model.data.owner.value;
  const current = lifecycle?.maintenance;
  const operation = current?.action === action ? current : undefined;
  const [sent, setSent] = useState<{ snapshot: typeof lifecycle; error: ReturnType<typeof model.data.bridgeError.peek> }>();
  const error = model.data.bridgeError.value;
  const waiting = sent !== undefined && lifecycle === sent.snapshot && error === sent.error;
  const refused = sent !== undefined && lifecycle === sent.snapshot && error !== sent.error;
  const storage = model.insights.storage.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const managed = !!instance && lifecycle?.phase === "running" && lifecycle.instance_id === instance
    && model.data.coreManagement.value && model.data.rescue.value === null;
  const available = managed && qualifiedResource(storage) !== undefined;
  const visible = available || waiting || !!operation;
  return <StorageReview label={label} forceOpen={!!operation}>
    {children}
    {visible ? <>
      <p>{t("storage.maintenanceConfirm")}</p>
      <Button variant="stop-confirm" disabled={!available || waiting || maintenanceActive(current)}
        disabledReason={!available || waiting || maintenanceActive(current) ? t("storage.maintenanceUnavailable") : ""}
        onClick={() => {
          if (!available || !instance || waiting || maintenanceActive(current) || model.data.launcher.peek() !== lifecycle
            || model.data.owner.peek() !== owner || model.insights.storage.peek() !== storage) return;
          if (model.data.link.launcherAction(action, instance)) setSent({ snapshot: lifecycle, error });
        }}>{t("storage.maintenanceRun")}</Button>
      {waiting ? <p role="status">{t("storage.maintenanceWaiting")}</p> : null}
      {refused ? <p role="status">{t("storage.maintenanceUnavailable")}</p> : null}
      {operation ? <MaintenanceResult model={model} operation={operation} /> : null}
    </> : fallback}
    {!managed && operation && !maintenanceActive(operation) ? fallback : null}
  </StorageReview>;
}

function MaintenanceResult({ model, operation }: { model: AppModel; operation: MaintenanceState }) {
  const t = model.t.value;
  const outcome = operation.outcome;
  const report = outcome?.kind === "exited" ? outcome.report : null;
  return <div role="status">
    <p>{t(`storage.maintenancePhase.${operation.phase}`)}</p>
    {outcome && outcome.kind !== "exited" ? <p>{t(`storage.maintenanceResult.${outcome.kind}`)}</p> : null}
    {outcome?.kind === "exited" ? <>
      <p>{t(outcome.success && report ? "storage.maintenanceSuccess" : !outcome.success ? "storage.maintenanceFailed" : "storage.maintenanceResult.unknown")} <code>{outcome.status}</code></p>
      {outcome.error && <p>{outcome.error}</p>}
      {outcome.stderr && <p>{outcome.stderr}</p>}
    </> : null}
    {report?.kind === "vacuum" ? <p>{t("storage.maintenanceBytes", { freed: formatBytes(report.bytes_freed), before: formatBytes(report.db_file_bytes_before), after: formatBytes(report.db_file_bytes_after) })}{report.quick_check && <> <code>quick_check: {report.quick_check}</code></>}</p> : null}
    {report?.kind === "logs" ? <>
      <p>{t("storage.maintenanceNoBytes")}</p>
      {report.removed.length ? <ul aria-label={t("storage.maintenanceRemoved")}>{report.removed.map(path => <li key={path}><code>{path}</code></li>)}</ul> : null}
      {report.failures.length ? <ul aria-label={t("storage.maintenanceRemovalFailures")}>{report.failures.map(row => <li key={row.path}><code>{row.path}</code>: {row.reason}</li>)}</ul> : null}
    </> : null}
  </div>;
}
