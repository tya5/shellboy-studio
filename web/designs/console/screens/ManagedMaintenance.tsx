import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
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
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [refused, setRefused] = useState<"refused" | "uncertain">();
  const waiting = pending && !maintenanceActive(operation);
  const storage = model.insights.storage.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const managed = !!instance && lifecycle?.phase === "running" && lifecycle.instance_id === instance
    && model.data.coreManagement.value && model.data.rescue.value === null;
  const available = managed && qualifiedResource(storage) !== undefined;
  const [review, setReview] = useState<{ owner: typeof owner; storage: typeof storage }>();
  const qualified = available && review?.owner === owner && review.storage === storage;
  const visible = available || waiting || !!operation;
  return <StorageReview label={label} forceOpen={!!operation} onToggle={open => {
    setReview(open && available ? { owner, storage } : undefined);
    if (open) setRefused(undefined);
  }}>
    {children}
    {visible ? <>
      <p>{t("storage.maintenanceConfirm")}</p>
      <Button variant="stop-confirm" reasonSlot disabled={!qualified || waiting || maintenanceActive(current)}
        disabledReason={!qualified || waiting || maintenanceActive(current) ? t(available && !waiting && !maintenanceActive(current) ? "storage.maintenanceReviewAgain" : "storage.maintenanceUnavailable") : ""}
        onClick={() => {
          if (!qualified || !instance || inFlight.current || maintenanceActive(current) || model.data.launcher.peek() !== lifecycle
            || model.data.owner.peek() !== owner || model.insights.storage.peek() !== storage) return;
          inFlight.current = true;
          setReview(undefined);
          setPending(true);
          setRefused(undefined);
          void model.data.link.call("bridge.managed_maintenance", action, { mutation: true, selectedInstance: instance,
            canSend: () => model.data.launcher.peek() === lifecycle && model.data.owner.peek() === owner
              && model.insights.storage.peek() === storage,
          }).promise.then(receipt => {
            inFlight.current = false;
            setPending(false);
            if (!receipt.ok) setRefused(receipt.error.kind === "unconfirmed" ? "uncertain" : "refused");
          });
        }}>{t("storage.maintenanceRun")}</Button>
      {waiting ? <p role="status">{t("storage.maintenanceWaiting")}</p> : null}
      {refused ? <p role="status">{t(refused === "uncertain" ? "storage.maintenanceResult.unknown" : "storage.maintenanceUnavailable")}</p> : null}
      {operation ? <MaintenanceResult model={model} operation={operation} /> : null}
      {operation?.phase === "start_failed" && lifecycle && (lifecycle.phase === "failed" || lifecycle.phase === "exited")
        && owner.state !== "connected" ? <>
          {lifecycle.startup_diagnostic && <p>{lifecycle.startup_diagnostic}</p>}
          <Button variant="ghost" onClick={() => {
            if (model.data.launcher.peek() === lifecycle && model.data.owner.peek() === owner) model.data.link.launcherAction("start");
          }}>{t("core.start")}</Button>
        </> : null}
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
