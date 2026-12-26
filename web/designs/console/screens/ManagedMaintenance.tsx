import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { StorageFacts } from "../../../ui-core/src/resources";
import type { LauncherState } from "../../../data/src/protocol";

import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { maintenanceActive, type MaintenanceAction, type MaintenanceState } from "../../../data/src/protocol";
import { type AppModel, type Translate } from "../../../ui-core/src";
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { SheetParts, WorkSheet, type SheetOutcome } from "../system/components/WorkSheet";
import { sheetFact, sheetSize, sheetText, storageLocation, storageStep, type StorageOpening } from "./StorageActions";
import { ownerScope, peekOwnerScope, scopeInfo, type OwnerScope } from "../../../ui-core/src/owner-connection";

export function useManagedMaintenance({ model, action, label, opening }: {
  model: AppModel; action: MaintenanceAction; label: string; opening?: StorageOpening;
}) {
  const read = (peek: boolean): ReviewFacts => ({
    lifecycle: peek ? model.data.launcher.peek() : model.data.launcher.value,
    owner: peek ? peekOwnerScope(model.data) : ownerScope(model.data),
    readable: (peek ? model.connection.peek() : model.connection.value) === "connected",
    storage: peek ? model.insights.storage.peek() : model.insights.storage.value,
    enabled: peek ? model.data.coreManagement.peek() && model.data.rescue.peek() === null
      : model.data.coreManagement.value && model.data.rescue.value === null,
  });
  return useManagedMaintenanceReview({ t: model.t.value, action, label, opening, location: storageLocation(model), language: model.lang.value, facts: read(false),
    current: () => read(true), start: () => model.data.bridge.launcherAction("start"),
    send: (intent, instance, canSend) => model.data.bridge.managedMaintenance(intent, instance, canSend).then(receipt =>
      receipt.ok ? (receipt.response.ok && typeof receipt.response.result === "object" && receipt.response.result !== null
        && "intent_id" in receipt.response.result && receipt.response.result.intent_id === intent.intent_id ? undefined : "uncertain")
        : receipt.error.kind === "unconfirmed" ? "uncertain" : "refused") });
}

type ReviewFacts = { lifecycle: LauncherState | null; owner: OwnerScope; readable: boolean; storage: ReadState<StorageFacts>; enabled: boolean };
type Refusal = "refused" | "uncertain";

export function useManagedMaintenanceReview({ t, facts, current: read, action, label, opening, location, language, send, start }: {
  t: Translate; facts: ReviewFacts; current(): ReviewFacts; action: MaintenanceAction; label: string;
  opening?: StorageOpening; location?: ReturnType<typeof storageLocation>; language: string;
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
  type Submission = { id: string; owner: OwnerScope; previous: string | undefined };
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
  const preparing = useRef(false);
  useLayoutEffect(() => {
    preparing.current = !!opening && !waiting && !maintenanceActive(current);
    setReview(undefined);
    if (opening) setRefused(undefined);
  }, [opening]);
  useLayoutEffect(() => {
    if (review && !qualified) setReview(undefined);
    if (opening && preparing.current && available && !waiting && !maintenanceActive(current) && !qualified) setReview({ owner });
  }, [opening, available, owner, waiting, current, review, qualified]);
  const phase = operation ? t(`storage.maintenancePhase.${operation.phase}`) : undefined;
  const refusal = refused ? t(refused === "uncertain" ? "storage.maintenanceResult.unknown" : "storage.maintenanceUnavailable") : undefined;
  const rowStatus = waiting ? t("storage.maintenanceWaiting") : refusal ?? phase;
  if (!opening) return { rowStatus, sheet: undefined };
  const vacuum = action === "vacuum";
  const amount = vacuum ? storage.value?.reusableBytes : storage.value?.rotatedLogBytes;
  const canStart = operation?.phase === "start_failed" && lifecycle && (lifecycle.phase === "failed" || lifecycle.phase === "exited") && !readable;
  const managedView = managed || waiting || !!operation;
  const run = () => {
    if (!instance || inFlight.current || !isCurrent() || qualifiedResource(read().storage) === undefined || !confirming) return;
    const submitted: Submission = { id: globalThis.crypto.randomUUID(), owner, previous: current?.attempt_id };
    preparing.current = false;
    inFlight.current = submitted;
    setReview(undefined);
    setPending(submitted);
    setRefused(undefined);
    void send({ action, intent_id: submitted.id }, instance, () => isCurrent() && qualifiedResource(read().storage) !== undefined).then(refusal => {
      if (inFlight.current !== submitted || disposition(submitted, read()) !== "pending") return;
      inFlight.current = undefined;
      setPending(undefined);
      if (refusal) setRefused(refusal);
    });
  };
  const outcome: SheetOutcome | undefined = confirming || waiting ? undefined : refusal ? { kind: "refused", message: refusal }
    : operation ? { kind: "result", t, language, title: t("storage.sheet.result"), facts: maintenanceFacts(t, operation) } : undefined;
  const steps = managedView ? undefined : !location ? [storageStep(t, "no-path", t("storage.cleanupProfileMissing"))]
    : vacuum ? [storageStep(t, "stop", t("storage.sheet.stopStep")), storageStep(t, "preview", t("storage.sheet.previewStep"), location.command("storage vacuum --dry-run")),
      storageStep(t, "vacuum", t("storage.sheet.shrinkStep"), location.command("storage vacuum")), storageStep(t, "verify", t("storage.sheet.verifyStep"))]
    : [storageStep(t, "logs", t("storage.sheet.logsStep"), location.command("storage clear --logs"))];
  return { rowStatus, sheet: { t, opening, label, outcome, confirming, canStart, run, start: () => { if (isCurrent()) start(); },
    language, vacuum, managedView, amount, location, waiting, available, managed, readError: storage.error && refusalWords(t, "read", storage.error),
    startupDiagnostic: lifecycle?.startup_diagnostic, steps } };
}

export function ManagedMaintenanceSheet({ view }: { view: ReturnType<typeof useManagedMaintenanceReview>["sheet"] }) {
  if (!view) return null;
  const { t, opening, label, outcome, confirming, canStart, run, start, language, vacuum, managedView, amount, location,
    waiting, available, managed, readError, startupDiagnostic, steps } = view;
  return <WorkSheet t={t} open title={label} dismissOnOutside={false} outcome={outcome} close={{ placement: "compact-footer", focus: "initial", cancel: confirming ? { label: t("core.cancel") } : undefined }}
    onClose={opening.close} getReturnFocusTarget={() => opening.opener}
    confirmation={canStart ? { visible: true, label: t("core.start"), variant: "primary", activate: start }
      : { visible: confirming, label: t(vacuum ? "storage.sheet.startShrink" : "studioStorage.delete"), variant: vacuum ? "primary" : undefined, activate: run }}>
    <SheetParts t={t} language={language} title={label} facts={outcome?.kind === "result" && !confirming ? undefined : [
      sheetFact("amount", t(vacuum ? "storage.sheet.reusable" : "storage.sheet.deletable"), sheetSize(amount)),
      ...(location ? [sheetFact("path", t("storage.sheet.path"), { kind: "path", path: location.path }), ...(!managedView ? [sheetFact("shell", t("storage.sheet.shell"), sheetText(location.shell))] : [])] : []),
      ...(waiting ? [sheetFact("status", t("storage.sheet.state"), sheetText(t("storage.maintenanceWaiting")))]
        : managed && !available ? [sheetFact("status", t("storage.sheet.state"), sheetText(readError ?? t("storage.maintenanceReviewAgain")))] : []),
      ...(canStart && startupDiagnostic ? [sheetFact("startup", t("storage.sheet.state"), sheetText(startupDiagnostic))] : []),
    ]} effect={outcome || managedView && !confirming ? undefined : t(vacuum ? managedView ? "storage.sheet.vacuumManaged" : "storage.sheet.vacuumManual" : managedView ? "storage.sheet.logsManaged" : "storage.sheet.logsManual")} steps={steps} />
  </WorkSheet>;
}

function maintenanceFacts(t: Translate, operation: MaintenanceState) {
  const facts = [sheetFact("phase", t("storage.sheet.state"), sheetText(t(`storage.maintenancePhase.${operation.phase}`)))];
  const outcome = operation.outcome;
  if (!outcome) return facts;
  if (outcome.kind !== "exited") return [...facts, sheetFact("outcome", t("storage.sheet.result"), sheetText(t(`storage.maintenanceResult.${outcome.kind}`)))];
  const report = outcome.report;
  facts.push(sheetFact("exit", t("storage.sheet.result"), sheetText(`${t(outcome.success && report ? "storage.maintenanceSuccess" : !outcome.success ? "storage.maintenanceFailed" : "storage.maintenanceResult.unknown")} ${outcome.status}`)));
  if (outcome.error) facts.push(sheetFact("error", t("storage.sheet.result"), sheetText(outcome.error)));
  if (outcome.truncated) facts.push(sheetFact("truncated", t("storage.sheet.result"), sheetText(t("storage.maintenanceTruncated"))));
  if (outcome.stderr) facts.push(sheetFact("stderr", t("storage.sheet.result"), sheetText(outcome.stderr)));
  if (report?.kind === "vacuum") facts.push(sheetFact("freed", t("storage.sheet.reclaim"), sheetSize(report.bytes_freed)),
    sheetFact("before", t("storage.sheet.before"), sheetSize(report.db_file_bytes_before)), sheetFact("after", t("storage.sheet.after"), sheetSize(report.db_file_bytes_after)),
    ...(report.quick_check ? [sheetFact("integrity", "quick_check", sheetText(report.quick_check))] : []));
  if (report?.kind === "logs") facts.push(sheetFact("freed", t("storage.sheet.reclaim"), sheetText(t("storage.maintenanceNoBytes"))),
    ...report.removed.map((path, i) => sheetFact(`removed-${i}`, t("storage.maintenanceRemoved"), { kind: "path", path })),
    ...report.failures.map((row, i) => sheetFact(`failed-${i}`, t("storage.maintenanceRemovalFailures"), sheetText(`${row.path}: ${row.reason}`))));
  return facts;
}
