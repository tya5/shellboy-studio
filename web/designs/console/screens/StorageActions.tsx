import { refusalWords, type RefusalOperation } from "../../../ui-core/src/refusal-words";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { CleanupResult } from "../../../data/src";
import { Cancel } from "../../../data/src/operations";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { scratchGroups, type IndexFacts, type StorageFacts } from "../../../ui-core/src/resources";
import { SheetParts, WorkSheet, type SheetOutcome, type SheetStep } from "../system/components/WorkSheet";
import { Section } from "../system/section/Section";
import { lastAcceptedPage, SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import type { FormViewSpec, ListRowSpec, PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { OwnerDiagnostic } from "./OwnerDiagnostic";
import { canConfirm, indexPreview, indexReviewKey, matchesEvidence, StorageReviewSession, type Attempt, type Evidence, type PreviewRequest, type ReviewAction } from "./storage-review-state";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";
import { ACTION_PENDING, READY, UNAVAILABLE } from "../system/connection-status";

function amount(t: Translate, n: unknown): string {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? formatBytes(n) : t("storage.cleanupUnknown");
}

export function storageLocation(model: AppModel) {
  const path = model.data.dataDir.value;
  if (model.connection.value !== "connected" || !path || /[\x00-\x1f\x7f]/.test(path)) return;
  const posix = path.startsWith("/");
  const windows = /^[A-Za-z]:[\\/]/.test(path) && !/["\u2018\u2019\u201c\u201d]/.test(path);
  if (!posix && !windows) return;
  const quoted = posix ? `'${path.replaceAll("'", "'\\''")}'` : `'${path.replaceAll("'", "''")}'`;
  return { path, shell: posix ? "POSIX shell" : "PowerShell", command: (args: string) => `shellboy --data-dir ${quoted} ${args}` };
}

export function storageStep(t: Translate, id: string, text: string, command?: string): SheetStep {
  return { id, text, command: command === undefined ? undefined : { text: command, copyLabel: t("output.copyCommand"), copiedLabel: t("code.copied") } };
}

export function StorageScratchReview({ model, group, facts, opening, reference }: { model: AppModel; group: (typeof scratchGroups)[number]; facts: StorageFacts["scratch"][typeof group]; opening?: StorageOpening; reference: string }) {
  if (!opening) return null;
  const t = model.t.value;
  const title = t(`storage.cleanupGroup.${group}`);
  const location = storageLocation(model);
  const rollback = group === "rollbacks";
  const steps = rollback ? location ? [storageStep(t, "verify", t("storage.sheet.pathStep")), storageStep(t, "clear", t("storage.sheet.rollbackStep"), location.command("storage clear rollbacks"))]
    : [storageStep(t, "no-location", t("storage.cleanupProfileMissing"))]
    : [storageStep(t, group, t(`storage.sheet.scratchStep.${group}`))];
  return <WorkSheet t={t} open title={title} dismissOnOutside={false} close={{ placement: "compact-footer" }} onClose={opening.close} getReturnFocusTarget={() => opening.opener}>
    <SheetParts t={t} language={model.lang.value} title={title} facts={[
      sheetFact("items", t("storage.sheet.items"), sheetCount(facts.count)), sheetFact("total", t("storage.sheet.total"), sheetSize(facts.bytes)),
      ...(facts.failures ? [sheetFact("failures", t("storage.sheet.failures"), sheetCount(facts.failures))] : []),
      ...(facts.omittedItems ? [sheetFact("omitted", t("storage.sheet.omittedItems"), sheetCount(facts.omittedItems))] : []),
      ...(facts.omittedFailures ? [sheetFact("omitted-failures", t("storage.sheet.omittedFailures"), sheetCount(facts.omittedFailures))] : []),
      ...(rollback && location ? [sheetFact("path", t("storage.sheet.path"), { kind: "path", path: location.path }), sheetFact("shell", t("storage.sheet.shell"), sheetText(location.shell))] : []),
    ]} effect={t(`storage.sheet.scratch.${group}`)} steps={steps} reference={!rollback ? { href: reference, label: t("storage.cleanupCliReference") } : undefined} />
  </WorkSheet>;
}

function useCleanupOwner(model: AppModel) {
  const owner = ownerScope(model.data);
  const allowed = model.connection.value === "connected" && model.data.coreManagement.value && model.data.rescue.value === null;
  const instance = allowed ? scopeInfo(owner)?.instance_id : undefined;
  const canSend = () => !!instance && peekOwnerScope(model.data) === owner && model.connection.peek() === "connected"
    && model.data.coreManagement.peek() && model.data.rescue.peek() === null;
  return { owner, instance, canSend };
}

type ReviewPort = {
  t: Translate;
  session: StorageReviewSession;
  owner: object;
  available: boolean;
  qualifies(publication: ReadState<unknown>): boolean;
  send(attempt: Attempt): void;
};

export type StorageOpening = { readonly opener: HTMLButtonElement; close(): void };
export const sheetFact = (id: string, label: string, value: PropertyValue): PropertyRowSpec => ({ family: "property", id, label, value });
export const sheetSize = (bytes?: number, lowerBound?: boolean): PropertyValue => bytes === undefined ? { kind: "unreported-resource" } : { kind: "size", bytes, lowerBound };
export const sheetCount = (n?: number): PropertyValue => n === undefined ? { kind: "unreported-resource" } : { kind: "exact", n };
export const sheetText = (name: string): PropertyValue => ({ kind: "scope", name });

function useReviewOpening(opening: StorageOpening | undefined, session: StorageReviewSession) {
  useEffect(() => {
    if (!opening) return;
    session.accept({ type: "open" });
    return () => { session.accept({ type: "close" }); };
  }, [opening, session]);
}

function submit(port: ReviewPort, request: PreviewRequest, publication: ReadState<unknown>, mode: Attempt["mode"], current: Evidence = { owner: port.owner }) {
  if (!port.available || !port.qualifies(publication)) return;
  const previous = port.session.state.peek().attempt;
  const { attempt } = port.session.accept({ type: "confirm", request, current, mode });
  if (attempt && attempt !== previous) port.send(attempt);
}

function useReviewPort<T>(model: AppModel, read: { value: ReadState<T>; peek(): ReadState<T> }, index?: { key(value: T): string; admits(value: T, attempt: Attempt): boolean }): ReviewPort {
  const { owner, instance, canSend } = useCleanupOwner(model);
  const [session] = useState(() => new StorageReviewSession());
  const qualifies: ReviewPort["qualifies"] = publication => canSend() && (index ? lastAcceptedPage(publication) : qualifiedResource(publication)) !== undefined;
  const send = (attempt: Attempt) => {
    if (!instance) return;
    const dispatch = { selectedInstance: instance, canSend: () => {
      const publication = read.peek();
      return qualifies(publication) && (!index || publication.value !== undefined && index.admits(publication.value, attempt))
        && session.admitsSend(attempt, { owner: peekOwnerScope(model.data), index: index && publication.value !== undefined ? index.key(publication.value) : undefined });
    }, onSent() {} };
    const action = attempt.action;
    const requeue = attempt.requeue;
    const call = action.kind === "raw" ? model.ops.collectRawStorage(dispatch)
      : action.kind === "managed" ? model.ops.collectManagedImages(dispatch)
      : action.kind === "remove" ? model.ops.removeIndexSpace(action.space, dispatch)
      : action.kind === "revert" ? requeue && model.ops.changeIndexShrink({ revert: requeue }, dispatch)
      : model.ops.changeIndexShrink(attempt.mode === "cancel" ? "cancel" : "run", dispatch);
    void call?.then(receipt => session.accept({ type: "result", attempt, owner: peekOwnerScope(model.data), receipt }));
  };
  return { t: model.t.value, session, owner, available: !!instance, qualifies, send };
}

export function useStorageCollection(model: AppModel) {
  return useReviewPort(model, model.insights.storage);
}

function reviewOperation(action: ReviewAction, mode: Attempt["mode"]): RefusalOperation {
  switch (action.kind) {
    case "remove": return "index.remove";
    case "run": return mode === "cancel" ? "index.cancel" : "index.shrink";
    case "revert": return "index.revert";
    default: return "storage.collect";
  }
}

function currentReceipt({ session, owner }: ReviewPort) {
  const result = session.state.value.result;
  return result?.owner === owner ? result.receipt : undefined;
}

function indexResult(t: Translate, kind: string) {
  return t(kind === "remove" ? "storage.cleanupIndexQueued" : kind === "cancel" ? "storage.cleanupIndexCancelled" : "storage.cleanupIndexAccepted");
}

export function storageRowStatus(port: ReviewPort, catalogue?: { conversion?: IndexFacts["conversion"] }) {
  const { t, session, owner } = port;
  const { attempt } = session.state.value;
  const receipt = currentReceipt(port);
  if (attempt?.owner === owner) return t(ACTION_PENDING);
  if (catalogue?.conversion) return t(catalogue.conversion.failed ? "storage.cleanupIndexState.failed" : "storage.cleanupIndexState.running");
  if (receipt?.ok === false) return catalogue ? undefined : refusalWords(t, "storage.collect", receipt.error);
  if (receipt?.ok) {
    const value = receipt.value;
    return value.kind === "raw" ? t("storage.sheet.rawCollected", { amount: amount(t, value.bytes) })
      : value.kind === "managed" ? t("storage.sheet.managedCollected", { count: value.deleted }) : indexResult(t, value.kind);
  }
  return undefined;
}

function collectionRefusal(t: Translate, error: Extract<NonNullable<ReturnType<typeof currentReceipt>>, { ok: false }>["error"], operation: RefusalOperation = "storage.collect"): SheetOutcome {
  return { kind: "refused", message: refusalWords(t, operation, error),
    diagnostic: error.kind === "owner" || error.kind === "bridge"
      ? <OwnerDiagnostic t={t} code={error.code} hint={error.kind === "owner" ? error.hint : undefined} /> : undefined };
}

export function StorageCollectionReviewView({ port, publication, category, locale, opening }: { locale: string; port: ReviewPort; publication: ReadState<StorageFacts>; category: "raw" | "managed"; opening?: StorageOpening }) {
  const { session, t, owner, available } = port;
  const { review, attempt } = session.state.value;
  const facts = publication.value;
  const accepted = port.qualifies(publication);
  const managed = category === "managed";
  const title = t(managed ? "res.files" : "storage.sheet.raw");
  const request = review?.request && accepted && matchesEvidence(review.request, { owner }) ? review.request : undefined;
  const receipt = currentReceipt(port);
  const arm = () => { if (port.qualifies(publication)) session.accept({ type: "review", request: { owner, action: { kind: category } } }); };
  useEffect(() => {
    if (!opening) return;
    session.accept({ type: "open" });
    if (!session.state.peek().attempt) arm();
    return () => { session.accept({ type: "close" }); };
  }, [opening, session]);
  useLayoutEffect(() => {
    if (review && !request) session.accept({ type: "retire-review", request: review.request });
    if (opening && accepted && !request && !attempt && !receipt) arm();
  }, [opening, accepted, session, review, request, attempt, receipt]);
  const value = receipt?.ok ? receipt.value : undefined;
  const resultFacts: PropertyRowSpec[] = value?.kind === "managed" ? [
    sheetFact("deleted", t("storage.sheet.filesDeleted"), sheetCount(value.deleted)),
    sheetFact("failures", t("storage.sheet.filesNotDeleted"), sheetCount(value.failures)),
    ...value.refusals.map((reason, i) => sheetFact(`refusal-${i}`, t("storage.sheet.deletionReason"), sheetText(reason))),
    ...(value.truncated ? [sheetFact("truncated", t("storage.sheet.state"), sheetText(t("storage.reclaimTruncated")))] : []),
  ] : value?.kind === "raw" ? [sheetFact("bytes", t("storage.sheet.reclaim"), sheetSize(value.bytes)), sheetFact("nodes", t("storage.sheet.items"), sheetCount(value.nodes))] : [];
  if ((value?.kind === "raw" || value?.kind === "managed") && value.deferred) resultFacts.push(sheetFact("deferred", t("storage.sheet.state"), sheetText(t("storage.reclaimDeferred"))));
  const outcome: SheetOutcome | undefined = receipt?.ok === false ? collectionRefusal(t, receipt.error)
    : resultFacts.length ? { kind: "result", t, language: locale, title: t("storage.sheet.result"), facts: resultFacts } : undefined;
  if (!opening) return null;
  const confirm = available && !!request;
  return <WorkSheet t={t} open title={title} dismissOnOutside={false} close={{ placement: "compact-footer", focus: "initial", cancel: confirm ? { label: t("core.cancel") } : undefined }}
    onClose={opening.close} getReturnFocusTarget={() => opening.opener} outcome={outcome}
    confirmation={{ visible: confirm, label: t("storage.sheet.collect"), activate: () => { if (request) submit(port, request, publication, "apply"); } }}>
    <SheetParts t={t} language={locale} title={title} facts={outcome?.kind === "result" ? undefined : [
      ...(managed ? [sheetFact("total", t("storage.sheet.total"), sheetSize(facts?.managedFileBytes))] : []),
      sheetFact("reclaim", t("storage.sheet.reclaim"), managed ? { kind: "unknown-until-run" } : sheetSize(facts?.reclaimableBytes, facts?.reclaimableIsLowerBound)),
      ...(attempt ? [sheetFact("pending", t("storage.sheet.state"), sheetText(t(ACTION_PENDING)))] : []),
      ...(!request && !attempt && !outcome && !accepted ? [sheetFact("status", t("storage.sheet.state"), sheetText(publication.error ? refusalWords(t, "read", publication.error) : t(!publication.value && available ? "common.loading" : "config.cardUnavailable")))] : []),
    ]}
      effect={request ? t(managed ? "storage.sheet.managedEffect" : "storage.sheet.rawEffect") : undefined} />
  </WorkSheet>;
}

export function useStorageIndex(model: AppModel) {
  return useReviewPort(model, model.insights.index, { key: indexReviewKey, admits: (facts, { action }) => action.kind !== "remove" || facts.spaces.some(space => space.id === action.space && space.retained && !space.selected) });
}

export function StorageIndexReview({ model, opening, port }: { model: AppModel; opening?: StorageOpening; port: ReviewPort }) {
  const catalogue = model.insights.index.value;
  const request = port.session.state.value.review;
  const accepted = port.qualifies(catalogue) && catalogue.value ? indexReviewKey(catalogue.value) : undefined;
  useEffect(() => { if (opening) model.insights.ensureIndexReview(); }, [model, opening]);
  useEffect(() => {
    if (!request || request.preview || request.expired || !accepted || !matchesEvidence(request.request, { owner: port.owner, index: accepted })) return;
    const { action } = request.request;
    const owner = peekOwnerScope(model.data);
    const info = scopeInfo(owner);
    if (action.kind === "raw" || action.kind === "managed" || !info || owner !== port.owner) return;
    const instance = info.instance_id;
    if (!instance) return;
    const cancel = new Cancel();
    const call = action.kind === "remove" ? model.ops.previewIndexRemoval(action.space, instance, cancel)
      : model.ops.previewIndexShrink(action.kind === "revert", instance, cancel);
    void call.then(receipt => {
      const current = model.insights.index.peek();
      if (!cancel.cancelled && port.qualifies(current) && matchesEvidence(request.request, { owner: peekOwnerScope(model.data), index: current.value && indexReviewKey(current.value) }))
        port.session.accept({ type: "preview", request: request.request, receipt: indexPreview(action, receipt) });
    });
    return () => cancel.cancel();
  }, [model, request, port.available, port.owner, port.session, accepted]);
  return <StorageIndexReviewView port={port} catalogue={catalogue} opening={opening} retryCatalogue={() => model.insights.refreshRead("index")} locale={model.lang.value} />;
}

export function StorageIndexReviewView({ port, catalogue, opening, retryCatalogue, locale }: { port: ReviewPort; catalogue: ReadState<IndexFacts>; opening?: StorageOpening; retryCatalogue?: () => void; locale: string }) {
  const { t, session, owner, available } = port;
  const { review, result, attempt, open } = session.state.value;
  useReviewOpening(opening, session);
  const facts = catalogue.value;
  const accepted = port.qualifies(catalogue) && facts ? indexReviewKey(facts) : undefined;
  const spaces = facts?.spaces.filter(space => space.retained && !space.selected) ?? [];
  const reviewed = review?.request.action;
  const usable = review && !review.expired && accepted && matchesEvidence(review.request, { owner, index: accepted }) && (reviewed?.kind !== "remove" || spaces.some(space => space.id === reviewed.space)) ? review : undefined;
  const receipt = result?.owner === owner ? result.receipt : undefined;
  useEffect(() => {
    const state = session.state.peek();
    if (open && opening && accepted && !state.review && !state.attempt && !state.result) session.accept({ type: "review", request: { owner, index: accepted, action: { kind: "run" } } });
  }, [open, opening, accepted, owner, session]);
  useLayoutEffect(() => {
    if (review && (review.request.owner !== owner || catalogue.error || accepted && !matchesEvidence(review.request, { owner, index: accepted })))
      session.accept({ type: "expire-index-review", request: review.request });
  }, [review, owner, accepted, catalogue.error, session]);
  const preview = usable?.preview;
  const v = preview?.ok ? preview.value : undefined;
  const apply = available && !!usable && canConfirm(usable, "apply");
  const stop = available && !!usable && canConfirm(usable, "cancel");
  const title = t("res.cat.index");
  const resultText = receipt?.ok && indexResult(t, receipt.value.kind);
  const select = (action: ReviewAction) => {
    if (accepted) session.accept({ type: "review", request: { owner, index: accepted, action } });
  };
  const expired = !!review && !usable;
  const failure = expired ? t("storage.cleanupPreviewExpired") : preview?.ok === false ? refusalWords(t, "read", preview.error) : undefined;
  const blocked = v?.kind === "remove" ? v.blocked ?? (!v.removable ? t("storage.cleanupNoIndexes") : undefined)
    : v?.state && !apply && !stop ? t(`storage.cleanupIndexState.${v.state}`) : undefined;
  const choice = (id: string, name: string, action: ReviewAction): ListRowSpec => {
    const selected = reviewed?.kind === action.kind && (action.kind !== "remove" || reviewed.kind === "remove" && action.space === reviewed.space);
    return { family: "list", id, title: name, selected,
      target: { kind: "choose", disabled: !!attempt || !accepted, reason: selected ? failure ?? blocked : undefined, choose: () => select(action) } };
  };
  const retry = failure && reviewed && accepted && (reviewed.kind !== "remove" || spaces.some(space => space.id === reviewed.space)) ? reviewed : undefined;
  const catalogueError = available && catalogue.error;
  const outcome: SheetOutcome | undefined = catalogueError ? { kind: "refused", message: refusalWords(t, "read", catalogueError), action: retryCatalogue && { run: retryCatalogue } }
    : retry ? { kind: "refused", message: failure!, action: { run: () => select(retry) } }
    : receipt?.ok === false ? collectionRefusal(t, receipt.error, result ? reviewOperation(result.action, result.mode) : "read")
    : resultText && !usable ? { kind: "result", t, language: locale, title: t("storage.sheet.result"), facts: [sheetFact("status", t("storage.sheet.state"), sheetText(resultText))] } : undefined;
  if (!opening) return null;
  const state = catalogueError ? undefined : available && !accepted && !review ? t("common.loading") : !available ? t("config.cardUnavailable") : expired && !facts ? failure : attempt || usable && !preview ? t("common.loading")
    : v?.kind !== "remove" && v?.state && (apply || stop) ? t(`storage.cleanupIndexState.${v.state}`) : undefined;
  const details = [ ...(facts?.truncated || facts && facts.spaces.length < facts.spacesTotal ? [sheetFact("partial", t("storage.sheet.state"), sheetText(t("storage.cleanupIndexPartial")))] : []), ...(state ? [sheetFact("state", t("storage.sheet.state"), sheetText(state))] : []),
    ...(v?.kind === "run" ? [sheetFact("added", t("storage.sheet.added"), sheetSize(v.addedBytes))] : []),
    ...(v?.kind === "remove" ? [sheetFact("bytes", t("storage.sheet.indexVectors"), sheetSize(v.vectorBytes))] : []),
    ...(v?.kind === "revert" ? [sheetFact("missing", t("storage.sheet.missing"), sheetCount(v.missingSegments)), sheetFact("requeue", t("storage.sheet.indexRequeue"), sheetText(t(v.requeue === "automatic" ? "storage.sheet.indexAutomatic" : v.requeue ? `storage.cleanupRequeue.${v.requeue}` : "storage.cleanupRequeueUnknown")))] : []),
  ];
  return <WorkSheet t={t} open title={title} dismissOnOutside={false} outcome={outcome} close={{ placement: "compact-footer", cancel: apply && !stop ? { label: t("core.cancel") } : undefined }}
    onClose={opening.close} getReturnFocusTarget={() => opening.opener}
    confirmation={{ visible: stop || apply, variant: stop ? "ghost" : v?.kind === "remove" ? undefined : "primary",
      label: t(stop ? "storage.cleanupIndexCancel" : v?.kind === "remove" ? "studioStorage.delete" : v?.kind === "revert" ? "storage.sheet.confirmRevert" : "storage.sheet.startShrink"),
      activate: () => { if (usable) submit(port, usable.request, catalogue, stop ? "cancel" : "apply", { owner, index: accepted }); } }}>
    <SheetParts t={t} language={locale} title={title} choices={facts && [choice("run", t("storage.sheet.shrink"), { kind: "run" }), choice("revert", t("storage.sheet.revert"), { kind: "revert" }), ...spaces.map(space => choice(space.id, t("storage.sheet.remove", { name: space.model ?? space.id }), { kind: "remove", space: space.id }))]}
      facts={details} effect={v && t(v.kind === "run" ? "storage.sheet.indexShrink" : v.kind === "revert" ? "storage.sheet.indexRevert" : "storage.sheet.indexRemove")} />
  </WorkSheet>;
}

export function storageConsultDraft(facts: StorageFacts, goal: string) {
  return {
    goal: goal.trim() || undefined,
    amounts: [
      ...facts.categories.map(category => [`res.cat.${category.name}`, category.bytes] as const),
      ["res.logicalSubtotal", facts.liveBytes], ["res.db", facts.dbBytes], ["res.wal", facts.walBytes],
      ["res.files", facts.managedFileBytes], ["res.logs", facts.logBytes], ["storage.cleanupRotated", facts.rotatedLogBytes],
      ...scratchGroups.map(group => [`storage.cleanupGroup.${group}`, facts.scratch[group].bytes] as const),
      ["res.reusable", facts.reusableBytes], ["res.free", facts.freeBytes],
    ] as const,
    reclaimable: { bytes: facts.reclaimableBytes, lowerBound: facts.reclaimableIsLowerBound },
    threadSizes: "unmeasured",
    safeguards: ["preview_first", "confirm_destructive"],
  } as const;
}

type ConsultDraft = ReturnType<typeof storageConsultDraft>;
const safeguardCopy = { preview_first: "storage.cleanupConsultPreview", confirm_destructive: "storage.cleanupConsultConfirm" } as const;

export function startStorageConsult(owner: Pick<AppModel["storageConsult"], "create">, t: Translate, draft: ConsultDraft) {
  const reported = t(draft.reclaimable.lowerBound ? "storage.cleanupReportedLower" : "storage.cleanupReported", { amount: amount(t, draft.reclaimable.bytes) });
  const text = [t("storage.cleanupConsultRequest"), ...draft.safeguards.map(rule => t(safeguardCopy[rule])),
    ...(draft.goal ? [`${t("storage.cleanupGoal")}: ${draft.goal}`] : []), "",
    ...draft.amounts.map(([label, value]) => `${t(label)}: ${value === undefined ? t("storage.cleanupUnknown") : `${value} B`}`),
    reported, ...(draft.threadSizes === "unmeasured" ? [t("storage.cleanupUnmeasured")] : [])].join("\n");
  return owner.create(text);
}

export function useStorageConsultForm({ t, enabled, scope, submit }: {
  t: Translate; enabled: boolean; scope: object; submit(goal: string): Promise<string | undefined>;
}): FormViewSpec {
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<{ scope: object; text: string }>();
  return { kind: "form", field: { label: t("storage.cleanupGoal"), value: goal, maxLength: 1000, change: setGoal },
    action: { label: t("storage.cleanupConsult"), state: enabled ? READY : UNAVAILABLE },
    refusal: error?.scope === scope ? error.text : undefined,
    submit: () => {
      if (!enabled) return;
      setError(undefined);
      void submit(goal).then(text => { if (text) setError({ scope, text }); });
    } };
}

export function StorageConsult({ model }: { model: AppModel }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const state = model.storageConsult.view.value;
  const facts = qualifiedResource(model.insights.storage.value);
  const view = useStorageConsultForm({ t, scope: owner, enabled: !!instance && !!facts && state === "ready", submit: async goal => {
    if (!canSend() || model.storageConsult.view.peek() !== "ready" || !facts || qualifiedResource(model.insights.storage.peek()) !== facts) return;
    const out = await startStorageConsult(model.storageConsult, t, storageConsultDraft(facts, goal));
    if ("message" in out && canSend()) return out.message;
  } });
  return <Section t={t} subject="resource-consult" spec={{ title: t("storage.cleanupConsult"), state: SUBJECT_READY, view }} />;
}
