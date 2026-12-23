import type { OwnerView } from "../../../data/src/store";
import type { StorageFacts } from "../../../ui-core/src/resources";
import type { LauncherState } from "../../../data/src/protocol";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { maintenanceActive, type MaintenanceAction, type MaintenanceState } from "../../../data/src/protocol";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { Button } from "../system/components/Button";
import { StorageReview } from "./StorageActions";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

export function ManagedMaintenance({ model, action, label, children, fallback }: {
  model: AppModel; action: MaintenanceAction; label: string; children: ComponentChildren; fallback: ComponentChildren;
}) {
  const read = (peek: boolean): ReviewFacts => ({
    lifecycle: peek ? model.data.launcher.peek() : model.data.launcher.value,
    owner: peek ? peekOwnerScope(model.data) : ownerScope(model.data),
    readable: (peek ? model.connection.peek() : model.connection.value) === "connected",
    storage: peek ? model.insights.storage.peek() : model.insights.storage.value,
    enabled: peek ? model.data.coreManagement.peek() && model.data.rescue.peek() === null
      : model.data.coreManagement.value && model.data.rescue.value === null,
  });
  return <ManagedMaintenanceReview t={model.t.value} action={action} label={label} fallback={fallback} facts={read(false)}
    current={() => read(true)} start={() => model.data.link.launcherAction("start")}
    send={(intent, instance, canSend) => model.data.link.call("bridge.managed_maintenance", intent,
      { mutation: true, selectedInstance: instance, canSend }).promise.then(receipt =>
      receipt.ok ? (receipt.response.ok && typeof receipt.response.result === "object" && receipt.response.result !== null
        && "intent_id" in receipt.response.result && receipt.response.result.intent_id === intent.intent_id ? undefined : "uncertain")
        : receipt.error.kind === "unconfirmed" ? "uncertain" : "refused")}>
    {children}
  </ManagedMaintenanceReview>;
}

type ReviewFacts = { lifecycle: LauncherState | null; owner: OwnerView; readable: boolean; storage: ReadState<StorageFacts>; enabled: boolean };
type Refusal = "refused" | "uncertain";

export function ManagedMaintenanceReview({ t, facts, current: read, action, label, children, fallback, send, start }: {
  t: Translate; facts: ReviewFacts; current(): ReviewFacts; action: MaintenanceAction; label: string;
  children: ComponentChildren; fallback: ComponentChildren;
  send(intent: { action: MaintenanceAction; intent_id: string }, instance: string, canSend: () => boolean): Promise<Refusal | undefined>;
  start(): void;
}) {
  const { lifecycle, owner, readable, storage, enabled } = facts;
  const isCurrent = () => {
    const current = read();
    return current.owner === owner && current.lifecycle === lifecycle && current.enabled === enabled;
  };
  const current = lifecycle?.maintenance;
  const operation = current?.action === action ? current : undefined;
  type Submission = { id: string; owner: OwnerView; previous: string | undefined };
  const [pending, setPending] = useState<Submission>();
  const inFlight = useRef<Submission>();
  const [refused, setRefused] = useState<Refusal>();
  const disposition = (submitted: Submission, facts: ReviewFacts) => {
    const published = facts.lifecycle?.maintenance;
    if (published?.attempt_id === submitted.id && published.action === action) return "observed";
    if (facts.owner !== submitted.owner || !facts.enabled || published?.attempt_id !== submitted.previous) return "superseded";
    return "pending";
  };
  const status = pending && disposition(pending, facts);
  const waiting = status === "pending";
  useLayoutEffect(() => {
    if (pending && status !== "pending" && inFlight.current === pending) {
      inFlight.current = undefined;
      setPending(undefined);
      if (status === "superseded") setRefused("refused");
    }
  }, [pending, status]);
  const instance = scopeInfo(owner)?.instance_id;
  const managed = !!instance && lifecycle?.phase === "running" && lifecycle.instance_id === instance
    && enabled;
  const available = managed && qualifiedResource(storage) !== undefined;
  const [review, setReview] = useState<{ owner: typeof owner }>();
  const qualified = available && review?.owner === owner;
  const confirming = qualified && status !== "pending" && !maintenanceActive(current);
  const opener = useRef<HTMLButtonElement>(null);
  const focusedConfirm = useRef(false);
  useLayoutEffect(() => {
    if (!confirming && focusedConfirm.current) {
      const doc = opener.current?.ownerDocument;
      if (doc?.activeElement === doc?.body) opener.current?.focus();
      focusedConfirm.current = false;
    }
  }, [confirming]);
  const visible = available || waiting || !!operation;
  return <StorageReview label={label} opener={opener} forceOpen={!!operation} onToggle={open => {
    setReview(open && available ? { owner } : undefined);
    if (open) setRefused(undefined);
  }}>
    {children}
    {visible ? <>
      <p>{t("storage.maintenanceConfirm")}</p>
      {confirming ? <Button variant="stop-confirm" onFocus={() => { focusedConfirm.current = true; }}
        onBlur={() => { focusedConfirm.current = false; }} onClick={event => {
          if (!instance || inFlight.current || !isCurrent()) return;
          if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) opener.current?.focus();
          const submitted: Submission = { id: globalThis.crypto.randomUUID(), owner, previous: current?.attempt_id };
          inFlight.current = submitted;
          setReview(undefined);
          setPending(submitted);
          setRefused(undefined);
          void send({ action, intent_id: submitted.id }, instance, isCurrent).then(refusal => {
            if (inFlight.current !== submitted) return;
            if (disposition(submitted, read()) !== "pending") return;
            inFlight.current = undefined;
            setPending(undefined);
            if (refusal) setRefused(refusal);
          });
        }}>{t("storage.maintenanceRun")}</Button> : !waiting && !maintenanceActive(current) && available
          ? <p>{t("storage.maintenanceReviewAgain")}</p> : null}
      {waiting ? <p role="status">{t("storage.maintenanceWaiting")}</p> : null}
      {refused ? <p role="status">{t(refused === "uncertain" ? "storage.maintenanceResult.unknown" : "storage.maintenanceUnavailable")}</p> : null}
      {operation ? <MaintenanceResult t={t} operation={operation} /> : null}
      {operation?.phase === "start_failed" && lifecycle && (lifecycle.phase === "failed" || lifecycle.phase === "exited")
        && !readable ? <>
          {lifecycle.startup_diagnostic && <p>{lifecycle.startup_diagnostic}</p>}
          <Button variant="ghost" onClick={() => {
            if (isCurrent()) start();
          }}>{t("core.start")}</Button>
        </> : null}
    </> : fallback}
    {!managed && operation && !maintenanceActive(operation) ? fallback : null}
  </StorageReview>;
}

function MaintenanceResult({ t, operation }: { t: Translate; operation: MaintenanceState }) {
  const outcome = operation.outcome;
  const report = outcome?.kind === "exited" ? outcome.report : null;
  return <div role="status">
    <p>{t(`storage.maintenancePhase.${operation.phase}`)}</p>
    {outcome && outcome.kind !== "exited" ? <p>{t(`storage.maintenanceResult.${outcome.kind}`)}</p> : null}
    {outcome?.kind === "exited" ? <>
      <p>{t(outcome.success && report ? "storage.maintenanceSuccess" : !outcome.success ? "storage.maintenanceFailed" : "storage.maintenanceResult.unknown")} <code>{outcome.status}</code></p>
      {outcome.error && <p>{outcome.error}</p>}
      {outcome.truncated && <p>{t("storage.maintenanceTruncated")}</p>}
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
