import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { CleanupResult } from "../../../data/src";
import { Cancel } from "../../../data/src/operations";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { scratchGroups, type IndexFacts, type StorageFacts } from "../../../ui-core/src/resources";
import { Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { SheetParts, WorkSheet, type SheetOutcome, type SheetStep } from "../system/components/WorkSheet";
import type { ListRowSpec, PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { Notice } from "../system/components/Notice";
import { canConfirm, indexPreview, matchesEvidence, StorageReviewSession, type Attempt, type PreviewRequest, type ReviewAction } from "./storage-review-state";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";
import { ACTION_PENDING, UNAVAILABLE } from "../system/connection-status";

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

function submit(port: ReviewPort, request: PreviewRequest, publication: ReadState<unknown>, mode: Attempt["mode"]) {
  if (!port.available || !port.qualifies(publication)) return;
  const previous = port.session.state.peek().attempt;
  const { attempt } = port.session.accept({ type: "confirm", request, current: { owner: port.owner }, mode });
  if (attempt && attempt !== previous) port.send(attempt);
}

function useReviewPort<T>(model: AppModel, read: { value: ReadState<T>; peek(): ReadState<T> }, relevant?: (value: T, attempt: Attempt) => boolean): ReviewPort {
  const { owner, instance, canSend } = useCleanupOwner(model);
  const [session] = useState(() => new StorageReviewSession());
  const qualifies: ReviewPort["qualifies"] = publication => canSend() && qualifiedResource(publication) !== undefined;
  const send = (attempt: Attempt) => {
    if (!instance) return;
    const dispatch = { selectedInstance: instance, canSend: () => {
      const publication = read.peek();
      return qualifies(publication) && (!relevant || publication.value !== undefined && relevant(publication.value, attempt))
        && session.admitsSend(attempt, { owner: peekOwnerScope(model.data) });
    }, onSent() {} };
    const action = attempt.action;
    const call = action.kind === "raw" ? model.ops.collectRawStorage(dispatch)
      : action.kind === "managed" ? model.ops.collectManagedImages(dispatch)
      : action.kind === "remove" ? model.ops.removeIndexSpace(action.space, dispatch)
      : model.ops.changeIndexShrink(attempt.mode === "cancel" ? "cancel" : action.kind, dispatch);
    void call.then(receipt => session.accept({ type: "result", attempt, owner: peekOwnerScope(model.data), receipt }));
  };
  return { t: model.t.value, session, owner, available: !!instance, qualifies, send };
}

export function StorageCollectionReview({ model, category, opening, status }: { model: AppModel; category: "raw" | "managed"; opening?: StorageOpening; status: (words: string | undefined) => void }) {
  return <StorageCollectionReviewView opening={opening} status={status} category={category} locale={model.lang.value} port={useReviewPort(model, model.insights.storage)} publication={model.insights.storage.value} />;
}

function useRowStatus(status: ((words: string | undefined) => void) | undefined, words: string | undefined) {
  useEffect(() => { status?.(words); }, [words, status]);
}

export function StorageCollectionReviewView({ port, publication, category, locale = "en", opening, status }: { locale?: string; port: ReviewPort; publication: ReadState<StorageFacts>; category: "raw" | "managed"; opening?: StorageOpening; status?: (words: string | undefined) => void }) {
  const { session, t, owner, available } = port;
  const { review, attempt, result } = session.state.value;
  const facts = publication.value;
  const accepted = port.qualifies(publication);
  const managed = category === "managed";
  const title = t(managed ? "res.files" : "storage.sheet.raw");
  const request = review?.request && accepted && matchesEvidence(review.request, { owner }) ? review.request : undefined;
  const receipt = result?.owner === owner ? result.receipt : undefined;
  useEffect(() => {
    if (!opening) return;
    session.accept({ type: "open" });
    if (accepted && !session.state.peek().attempt) session.accept({ type: "review", request: { owner, action: { kind: category } } });
    return () => { session.accept({ type: "close" }); };
  }, [opening, session]);
  const value = receipt?.ok ? receipt.value : undefined;
  const resultFacts: PropertyRowSpec[] = value?.kind === "managed" ? [
    sheetFact("deleted", t("storage.sheet.filesDeleted"), sheetCount(value.deleted)),
    sheetFact("failures", t("storage.sheet.filesNotDeleted"), sheetCount(value.failures)),
    ...value.refusals.map((reason, i) => sheetFact(`refusal-${i}`, t("storage.sheet.failures"), sheetText(reason))),
    ...(value.truncated ? [sheetFact("truncated", t("storage.sheet.state"), sheetText(t("storage.reclaimTruncated")))] : []),
  ] : value?.kind === "raw" ? [sheetFact("bytes", t("storage.sheet.reclaim"), sheetSize(value.bytes)), sheetFact("nodes", t("storage.sheet.items"), sheetCount(value.nodes))] : [];
  if ((value?.kind === "raw" || value?.kind === "managed") && value.deferred) resultFacts.push(sheetFact("deferred", t("storage.sheet.state"), sheetText(t("storage.reclaimDeferred"))));
  const outcome: SheetOutcome | undefined = receipt?.ok === false ? { kind: "refused", message: receipt.error.message }
    : resultFacts.length ? { kind: "result", t, language: locale, title: t("storage.sheet.result"), facts: resultFacts } : undefined;
  useRowStatus(status, attempt ? t(ACTION_PENDING) : receipt?.ok === false ? receipt.error.message : value?.kind === "raw" ? t("storage.cleanupCollected", { amount: amount(t, value.bytes) }) : value?.kind === "managed" ? t("storage.cleanupManagedResult", { count: value.deleted }) : undefined);
  if (!opening) return null;
  const confirm = available && !!request;
  return <WorkSheet t={t} open title={title} dismissOnOutside={false} close={{ placement: "compact-footer", focus: "initial", cancel: confirm ? { label: t("core.cancel") } : undefined }}
    onClose={opening.close} getReturnFocusTarget={() => opening.opener} outcome={outcome}
    confirmation={{ visible: confirm, label: t("storage.sheet.collect"), activate: () => { if (request) submit(port, request, publication, "apply"); } }}>
    <SheetParts t={t} language={locale} title={title} facts={outcome?.kind === "result" ? undefined : [
      ...(managed ? [sheetFact("total", t("storage.sheet.total"), sheetSize(facts?.managedFileBytes))] : []),
      sheetFact("reclaim", t("storage.sheet.reclaim"), managed ? { kind: "unknown-until-run" } : sheetSize(facts?.reclaimableBytes, facts?.reclaimableIsLowerBound)),
      ...(attempt ? [sheetFact("pending", t("storage.sheet.state"), sheetText(t(ACTION_PENDING)))] : []),
      ...(review && !request ? [sheetFact("expired", t("storage.sheet.state"), sheetText(t("storage.cleanupRawExpired")))] : []),
    ]} effect={outcome ? undefined : t(managed ? "storage.sheet.managedEffect" : "storage.sheet.rawEffect")} />
  </WorkSheet>;
}

export function StorageIndexReview({ model, opening, status }: { model: AppModel; opening?: StorageOpening; status: (words: string | undefined) => void }) {
  const port = useReviewPort(model, model.insights.index, (facts, { action }) => action.kind !== "remove" || facts.spaces.some(space => space.id === action.space && space.retained && !space.selected));
  const catalogue = model.insights.index.value;
  const request = port.session.state.value.review;
  const qualified = port.qualifies(catalogue);
  useEffect(() => {
    if (!request || request.preview || !qualified || !matchesEvidence(request.request, { owner: port.owner })) return;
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
      if (!cancel.cancelled && port.qualifies(model.insights.index.peek()) && matchesEvidence(request.request, { owner: peekOwnerScope(model.data) }))
        port.session.accept({ type: "preview", request: request.request, receipt: indexPreview(action, receipt) });
    });
    return () => cancel.cancel();
  }, [model, request, port.available, port.owner, port.session, qualified]);
  return <StorageIndexReviewView port={port} catalogue={catalogue} opening={opening} status={status} locale={model.lang.value} />;
}

export function StorageIndexReviewView({ port, catalogue, opening, status, locale = "en" }: { port: ReviewPort; catalogue: ReadState<IndexFacts>; opening?: StorageOpening; status?: (words: string | undefined) => void; locale?: string }) {
  const { t, session, owner, available } = port;
  const { review, result, attempt, open } = session.state.value;
  useReviewOpening(opening, session);
  const facts = port.qualifies(catalogue) ? catalogue.value : undefined;
  const spaces = facts?.spaces.filter(space => space.retained && !space.selected) ?? [];
  const reviewed = review?.request.action;
  const current = review && facts && matchesEvidence(review.request, { owner }) && (reviewed?.kind !== "remove" || spaces.some(space => space.id === reviewed.space)) ? review : undefined;
  const receipt = result?.owner === owner ? result.receipt : undefined;
  useEffect(() => {
    const state = session.state.peek();
    if (open && opening && facts && !state.review && !state.attempt && !state.result) session.accept({ type: "review", request: { owner, action: { kind: "run" } } });
  }, [open, opening, facts, owner, session]);
  const [retired, setRetired] = useState<PreviewRequest>();
  useLayoutEffect(() => {
    if (review && !current) setRetired(review.request);
  }, [review, current]);
  const usable = current?.request === retired ? undefined : current;
  const preview = usable?.preview;
  const v = preview?.ok ? preview.value : undefined;
  const apply = available && !!usable && canConfirm(usable, "apply");
  const stop = available && !!usable && canConfirm(usable, "cancel");
  const title = t("res.cat.index");
  const resultText = receipt?.ok && t(receipt.value.kind === "remove" ? "storage.cleanupIndexQueued" : receipt.value.kind === "cancel" ? "storage.cleanupIndexCancelled" : "storage.cleanupIndexAccepted");
  const outcome: SheetOutcome | undefined = receipt?.ok === false ? { kind: "refused", message: receipt.error.message }
    : resultText && !current ? { kind: "result", t, language: locale, title: t("storage.sheet.result"), facts: [sheetFact("status", t("storage.sheet.state"), sheetText(resultText))] } : undefined;
  useRowStatus(status, attempt ? t(ACTION_PENDING) : v?.kind === "run" && v.state === "running" ? t("storage.cleanupIndexState.running") : resultText || (receipt?.ok === false ? receipt.error.message : undefined));
  if (!opening) return null;
  const select = (action: ReviewAction) => {
    if (port.qualifies(catalogue)) session.accept({ type: "review", request: { owner, action } });
  };
  const expired = !!review && !usable;
  const failure = expired ? t("storage.cleanupPreviewExpired") : preview?.ok === false ? preview.error.message : undefined;
  const blocked = v?.kind === "remove" ? v.blocked ?? (!v.removable ? t("storage.cleanupNoIndexes") : undefined)
    : v?.state && !apply && !stop ? t(`storage.cleanupIndexState.${v.state}`) : undefined;
  const choice = (id: string, name: string, action: ReviewAction): ListRowSpec => {
    const selected = reviewed?.kind === action.kind && (action.kind !== "remove" || reviewed.kind === "remove" && action.space === reviewed.space);
    return { family: "list", id, title: name, selected,
      target: { kind: "choose", disabled: !!attempt, reason: selected ? failure ?? blocked : undefined, choose: () => select(action) } };
  };
  const retry = failure && reviewed && facts && (reviewed.kind !== "remove" || spaces.some(space => space.id === reviewed.space)) ? reviewed : undefined;
  const state = !available ? t("config.cardUnavailable") : expired && !facts ? failure : attempt || usable && !preview ? t("common.loading")
    : v?.kind !== "remove" && v?.state && (apply || stop) ? t(`storage.cleanupIndexState.${v.state}`) : undefined;
  const details = [ ...(facts?.truncated || facts && facts.spaces.length < facts.spacesTotal ? [sheetFact("partial", t("storage.sheet.state"), sheetText(t("storage.cleanupIndexPartial")))] : []), ...(state ? [sheetFact("state", t("storage.sheet.state"), sheetText(state))] : []),
    ...(v?.kind === "run" ? [sheetFact("added", t("storage.sheet.added"), sheetSize(v.addedBytes))] : []),
    ...(v?.kind === "remove" ? [sheetFact("bytes", t("storage.sheet.indexVectors"), sheetSize(v.vectorBytes))] : []),
    ...(v?.kind === "revert" ? [sheetFact("missing", t("storage.sheet.missing"), sheetCount(v.missingSegments)), sheetFact("requeue", t("storage.sheet.indexRequeue"), sheetText(t(v.requeue === "automatic" ? "storage.sheet.indexAutomatic" : v.requeue ? `storage.cleanupRequeue.${v.requeue}` : "storage.cleanupRequeueUnknown")))] : []),
  ];
  return <WorkSheet t={t} open title={title} dismissOnOutside={false} outcome={outcome} close={{ placement: "compact-footer", cancel: apply && !stop ? { label: t("core.cancel") } : undefined }}
    onClose={opening.close} getReturnFocusTarget={() => opening.opener}
    confirmation={{ visible: stop || apply, variant: v?.kind === "remove" && !stop ? undefined : "primary",
      label: t(stop ? "storage.cleanupIndexCancel" : v?.kind === "remove" ? "studioStorage.delete" : v?.kind === "revert" ? "storage.sheet.confirmRevert" : "storage.sheet.startShrink"),
      activate: () => { if (usable) submit(port, usable.request, catalogue, stop ? "cancel" : "apply"); } }}>
    <SheetParts t={t} language={locale} title={title} choices={facts && [choice("run", t("storage.sheet.shrink"), { kind: "run" }), choice("revert", t("storage.sheet.revert"), { kind: "revert" }), ...spaces.map(space => choice(space.id, t("storage.sheet.remove", { name: space.model ?? space.id }), { kind: "remove", space: space.id }))]}
      facts={details} options={retry ? [{ family: "list", id: "preview-retry", title: t("res.cat.index"), description: failure!, target: { kind: "none" },
        action: { label: t("convo.retryLoad"), run: () => select(retry) } }] : undefined} effect={v && t(v.kind === "run" ? "storage.sheet.indexShrink" : v.kind === "revert" ? "storage.sheet.indexRevert" : "storage.sheet.indexRemove")} />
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

export function StorageConsultForm({ t, enabled, scope, submit }: {
  t: Translate; enabled: boolean; scope: object; submit(goal: string): Promise<string | undefined>;
}) {
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<{ scope: object; text: string }>();
  return <form onSubmit={event => {
    event.preventDefault();
    if (!enabled) return;
    setError(undefined);
    void submit(goal).then(text => { if (text) setError({ scope, text }); });
  }}>
    <Field label={t("storage.cleanupGoal")} value={goal} maxLength={1000} onInput={event => setGoal(event.currentTarget.value)} />
    <Button type="submit" variant="ghost" state={!enabled ? UNAVAILABLE : undefined}>{t("storage.cleanupConsult")}</Button>
    {error?.scope === scope && <Notice tone="bad">{error.text}</Notice>}
  </form>;
}

export function StorageConsult({ model }: { model: AppModel }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const state = model.storageConsult.view.value;
  const facts = qualifiedResource(model.insights.storage.value);
  return <StorageConsultForm t={t} scope={owner} enabled={!!instance && !!facts && state === "ready"} submit={async goal => {
    if (!canSend() || model.storageConsult.view.peek() !== "ready" || !facts || qualifiedResource(model.insights.storage.peek()) !== facts) return;
    const out = await startStorageConsult(model.storageConsult, t, storageConsultDraft(facts, goal));
    if ("message" in out && canSend()) return out.message;
  }} />;
}
