import { CountPhrase, countFact } from "../system/components/StableValue";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CleanupResult } from "../../../data/src";
import { Cancel } from "../../../data/src/operations";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { scratchGroups, type IndexFacts, type StorageFacts } from "../../../ui-core/src/resources";
import { Button } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { Field } from "../system/components/Field";
import { OwnerDiagnostic } from "./OwnerDiagnostic";
import { Notice } from "../system/components/Notice";
import { canConfirm, indexPreview, matchesEvidence, StorageReviewSession, type Attempt, type PreviewRequest, type ReviewAction } from "./storage-review-state";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";
import { ACTION_PENDING, running, UNAVAILABLE } from "../system/connection-status";

function amount(t: Translate, n: unknown): string {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? formatBytes(n) : t("storage.cleanupUnknown");
}

export function StorageReview({ label, children, forceOpen = false, onToggle, opener }: { label: string; children: ComponentChildren; forceOpen?: boolean; onToggle?: (open: boolean) => void; opener?: { current: HTMLButtonElement | null } }) {
  const [choice, setOpen] = useState<boolean>();
  const open = choice ?? forceOpen;
  const id = useId();
  return <><Button buttonRef={opener} variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => { onToggle?.(!open); setOpen(!open); }}>{label}</Button>
    <div id={id} hidden={!open}>{open ? children : null}</div></>;
}

export function StorageCommands({ model, commands, before, after }: { model: AppModel; commands: readonly string[]; before?: string; after?: ComponentChildren }) {
  const t = model.t.value;
  const path = model.data.dataDir.value;
  const connected = model.connection.value === "connected";
  const posix = path?.startsWith("/");
  const windows = path && /^[A-Za-z]:[\\/]/.test(path) && !/["\u2018\u2019\u201c\u201d]/.test(path);
  if (!connected || !path || (!posix && !windows) || /[\x00-\x1f\x7f]/.test(path)) return <p>{t("storage.cleanupProfileMissing")}</p>;
  const quoted = posix ? `'${path.replaceAll("'", "'\\''")}'` : `'${path.replaceAll("'", "''")}'`;
  return <><p>{t("storage.cleanupVerifyProfile")} <code>{path}</code> ({posix ? "POSIX shell" : "PowerShell"})</p>
    {before && <p>{before}</p>}
    {commands.map(args => {
      const command = `shellboy --data-dir ${quoted} ${args}`;
      return <div key={args}><code>{command}</code>{" "}<CopyButton text={command} label={t("output.copyCommand")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /></div>;
    })}{after}</>;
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

function ReviewDisclosure({ label, session, confirming, onOpen, children }: {
  label: string; session: StorageReviewSession; confirming: PreviewRequest | undefined; onOpen?(): void;
  children: (focus: { onFocus(): void; onBlur(event: FocusEvent): void }) => ComponentChildren;
}) {
  const { open, attempt } = session.state.value;
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const focused = useRef<PreviewRequest>();
  useLayoutEffect(() => {
    if (focused.current && focused.current !== confirming) {
      const active = opener.current?.ownerDocument.activeElement;
      if (active === opener.current?.ownerDocument.body) opener.current?.focus();
      focused.current = undefined;
    }
  }, [confirming]);
  return <><Button buttonRef={opener} variant="ghost" aria-expanded={open} aria-controls={id}
    onClick={() => { session.accept({ type: open ? "close" : "open" }); if (!open) onOpen?.(); }}>{label}</Button>
    <div id={id} hidden={!open} aria-busy={!!attempt}>{open && children({
      onFocus: () => { focused.current = confirming; },
      onBlur: event => { if (event.relatedTarget) focused.current = undefined; },
    })}</div></>;
}

function submit(port: ReviewPort, request: PreviewRequest, publication: ReadState<unknown>, mode: Attempt["mode"]) {
  if (!port.available || !port.qualifies(publication)) return;
  const previous = port.session.state.peek().attempt;
  const { attempt } = port.session.accept({ type: "confirm", request, current: { owner: port.owner }, mode });
  if (attempt && attempt !== previous) port.send(attempt);
}

function useReviewPort<T>(model: AppModel, read: { value: ReadState<T>; peek(): ReadState<T> }): ReviewPort {
  const { owner, instance, canSend } = useCleanupOwner(model);
  const [session] = useState(() => new StorageReviewSession());
  const qualifies: ReviewPort["qualifies"] = publication => canSend() && qualifiedResource(publication) !== undefined;
  const send = (attempt: Attempt) => {
    if (!instance) return;
    const dispatch = { selectedInstance: instance, canSend: () => qualifies(read.peek()) && session.admitsSend(attempt,
      { owner: peekOwnerScope(model.data) }), onSent() {} };
    const action = attempt.action;
    const call = action.kind === "raw" ? model.ops.collectRawStorage(dispatch)
      : action.kind === "managed" ? model.ops.collectManagedImages(dispatch)
      : action.kind === "remove" ? model.ops.removeIndexSpace(action.space, dispatch)
      : model.ops.changeIndexShrink(attempt.mode === "cancel" ? "cancel" : action.kind, dispatch);
    void call.then(receipt => session.accept({ type: "result", attempt, owner: peekOwnerScope(model.data), receipt }));
  };
  return { t: model.t.value, session, owner, available: !!instance, qualifies, send };
}

export function StorageCollectionReview({ model, category }: { model: AppModel; category: "raw" | "managed" }) {
  return <StorageCollectionReviewView category={category} locale={model.lang.value} port={useReviewPort(model, model.insights.storage)} publication={model.insights.storage.value} />;
}

export function StorageCollectionReviewView({ port, publication, category, locale }: { locale?: string; port: ReviewPort; publication: ReadState<StorageFacts>; category: "raw" | "managed" }) {
  const { session, t, owner, available } = port;
  const { review, attempt, result } = session.state.value;
  const current = { owner };
  const facts = publication.value;
  const accepted = port.qualifies(publication);
  const managed = category === "managed";
  const request = review?.request && accepted && matchesEvidence(review.request, current) ? review.request : undefined;
  const receipt = result?.owner === owner ? result.receipt : undefined;
  const start = () => {
    if (port.qualifies(publication)) session.accept({ type: "review", request: { owner, action: { kind: category } } });
  };
  return <ReviewDisclosure label={t(managed ? "storage.cleanupManagedReview" : "storage.cleanupRaw")} session={session} confirming={available ? request : undefined} onOpen={available && accepted ? start : undefined}>{focus => <>
    {managed ? <><p>{t("storage.cleanupManagedReported", { amount: amount(t, facts?.managedFileBytes) })}</p><p>{t("storage.cleanupManagedUnknown")}</p></> : facts && <p>{t(facts.reclaimableIsLowerBound ? "storage.cleanupReportedLower" : "storage.cleanupReported", { amount: amount(t, facts.reclaimableBytes) })}</p>}
    <p>{t(managed ? "storage.reclaimConfirm" : "storage.cleanupRawEffect")}</p>
    {available && request ? <Button key="confirm" {...focus} variant="stop-confirm" onClick={() => submit(port, request, publication, "apply")}>{t(managed ? "storage.reclaimNow" : "storage.cleanupRawConfirm")}</Button>
      : available && accepted && !attempt && <Button key="review-again" variant="ghost" onClick={start}>{t("storage.cleanupReviewAgain")}</Button>}
    {review && !request && <Notice tone="wait">{t("storage.cleanupRawExpired")}</Notice>}
    {receipt && (!receipt.ok && managed ? <Notice tone="bad"><OwnerDiagnostic t={t} message={receipt.error.message}
      code={"code" in receipt.error ? receipt.error.code : undefined} hint={receipt.error.kind === "owner" ? receipt.error.hint : undefined} /></Notice>
      : !receipt.ok ? <Notice tone="bad">{receipt.error.message}</Notice>
      : receipt.value.kind === "managed" ? <ManagedCollectionResult t={t} locale={locale} result={receipt.value} />
      : receipt.value.kind === "raw" ? <p role="status">{t("storage.cleanupCollected", { amount: amount(t, receipt.value.bytes) })}{" "}
        {<CountPhrase locale={locale} pattern={t("storage.cleanupRawCount")} facts={{ count: countFact(receipt.value.nodes) }} />}{receipt.value.deferred ? ` ${t("storage.reclaimDeferred")}` : ""}</p> : null)}
  </>}</ReviewDisclosure>;
}

function ManagedCollectionResult({ t, result, locale }: { locale?: string; t: Translate; result: Extract<CleanupResult, { kind: "managed" }> }) {
  return <>
    {result.failures > 0 && <Notice tone="bad" title={<CountPhrase locale={locale} pattern={t("storage.reclaimFailures")} facts={{ count: countFact(result.failures) }} />}>
      {result.refusals.map((reason, index) => <p key={index}>{reason}</p>)}
    </Notice>}
    <p role="status">{<CountPhrase locale={locale} pattern={t("storage.cleanupManagedResult")} facts={{ count: countFact(result.deleted) }} />}</p>
    {result.deferred && <Notice tone="wait">{t("storage.reclaimDeferred")}</Notice>}
    {result.truncated && <Notice tone="wait">{t("storage.reclaimTruncated")}</Notice>}
  </>;
}

export function StorageIndexReview({ model }: { model: AppModel }) {
  const port = useReviewPort(model, model.insights.index);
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
  return <StorageIndexReviewView port={port} catalogue={catalogue} />;
}

export function StorageIndexReviewView({ port, catalogue }: { port: ReviewPort; catalogue: ReadState<IndexFacts> }) {
  const { t, session, owner, available } = port;
  const { review, result, attempt } = session.state.value;
  const evidence = { owner };
  const facts = port.qualifies(catalogue) ? catalogue.value : undefined;
  const spaces = facts?.spaces.filter(space => space.retained && !space.selected) ?? [];
  const reviewed = review?.request.action;
  // The reviewed Index must still be in the accepted catalogue; a refresh in flight is not a reason to retire it.
  const current = review && facts && matchesEvidence(review.request, evidence) && (reviewed?.kind !== "remove" || spaces.some(space => space.id === reviewed.space)) ? review : undefined;
  const receipt = result?.owner === owner ? result.receipt : undefined;
  const select = (action: ReviewAction) => {
    if (port.qualifies(catalogue)) session.accept({ type: "review", request: { ...evidence, action } });
  };
  const preview = current?.preview;
  const v = preview?.ok ? preview.value : undefined;
  const allowed = !!current && canConfirm(current, "apply");
  const cancelAllowed = !!current && canConfirm(current, "cancel");
  return <ReviewDisclosure label={t("storage.cleanupIndex")} session={session} confirming={available && (allowed || cancelAllowed) ? current?.request : undefined}>{focus =>
    !available ? <p>{t("config.cardUnavailable")}</p> : <>
    {catalogue.loading && !catalogue.value && <p role="status">{t("common.loading")}</p>}
    {catalogue.error && <Notice tone="bad">{catalogue.error.message}</Notice>}
    {facts && <>
      {facts.truncated || facts.spaces.length < facts.spacesTotal ? <p>{t("storage.cleanupIndexPartial")}</p> : spaces.length === 0 && <p>{t("storage.cleanupNoIndexes")}</p>}
      {spaces.map(space => <Button key={space.id} variant="plain" aria-pressed={current?.request.action.kind === "remove" && current.request.action.space === space.id} state={attempt ? running(t(ACTION_PENDING)) : undefined} onClick={() => select({ kind: "remove", space: space.id })}>{space.model ? `${space.model} (${space.id})` : space.id}</Button>)}
      <Button variant="ghost" state={attempt ? running(t(ACTION_PENDING)) : undefined} onClick={() => select({ kind: "run" })}>{t("storage.cleanupIndexShrink")}</Button>
      <Button variant="ghost" state={attempt ? running(t(ACTION_PENDING)) : undefined} onClick={() => select({ kind: "revert" })}>{t("storage.cleanupIndexRevert")}</Button>
    </>}
    {review && !current && <Notice tone="wait">{t("storage.cleanupPreviewExpired")}</Notice>}
    {current && !preview && <p role="status">{t("common.loading")}</p>}
    {preview && !preview.ok && <Notice tone="bad">{preview.error.message}</Notice>}
    {current && v && <>
      {v.kind === "remove" ? <><p>{t("storage.cleanupIndexAmount", { amount: amount(t, v.vectorBytes) })}</p><p>{t("storage.cleanupIndexEffect")}</p>
        {v.blocked && <Notice tone="bad">{v.blocked}</Notice>}</>
        : <><p>{t("storage.cleanupIndexState", { state: t(v.state ? `storage.cleanupIndexState.${v.state}` : "storage.cleanupUnknown") })}</p>
          <p>{t(v.kind === "run" ? "storage.cleanupShrinkEffects" : "storage.cleanupRevertEffects")}</p>
          {v.kind === "run" ? <p>{t("storage.cleanupIndexAdded", { amount: amount(t, v.addedBytes) })}</p> : <>
            <p>{t("storage.cleanupIndexMissing", { count: v.missingSegments ?? t("storage.cleanupUnknown") })}</p>
            <p>{t(v.requeue ? `storage.cleanupRequeue.${v.requeue}` : "storage.cleanupRequeueUnknown")}</p>
          </>}
        </>}
      <Button {...focus} variant="stop-confirm" state={!allowed ? UNAVAILABLE : undefined} onClick={() => submit(port, current.request, catalogue, "apply")}>{t(v.kind === "remove" ? "storage.cleanupIndexConfirm" : v.kind === "revert" ? "storage.cleanupIndexConfirmRevert" : "storage.cleanupIndexConfirmShrink")}</Button>
      {cancelAllowed && <Button {...focus} variant="stop-confirm" onClick={() => submit(port, current.request, catalogue, "cancel")}>{t("storage.cleanupIndexCancel")}</Button>}
    </>}
    {receipt && (receipt.ok ? <p role="status">{t(receipt.value.kind === "remove" ? "storage.cleanupIndexQueued" : receipt.value.kind === "cancel" ? "storage.cleanupIndexCancelled" : "storage.cleanupIndexAccepted")}</p> : <Notice tone="bad">{receipt.error.message}</Notice>)}
  </>}</ReviewDisclosure>;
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
