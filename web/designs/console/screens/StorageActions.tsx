import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { Cancel } from "../../../data/src/operations";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { scratchGroups, type StorageFacts } from "../../../ui-core/src/resources";
import { Button } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { reviewTransition, type Review, type ReviewAction, type ReviewEvent } from "./storage-review-state";

function amount(t: Translate, n: unknown): string {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? formatBytes(n) : t("storage.cleanupUnknown");
}

export function StorageReview({ label, children, onClose, keepMounted = false }: { label: string; children: ComponentChildren; onClose?: () => void; keepMounted?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <><Button variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => { if (open) onClose?.(); setOpen(!open); }}>{label}</Button>
    <div id={id} hidden={!open}>{open || keepMounted ? children : null}</div></>;
}

export function StorageCommands({ model, commands }: { model: AppModel; commands: readonly string[] }) {
  const t = model.t.value;
  const path = model.data.dataDir.value;
  const connected = model.data.owner.value.state === "connected";
  const posix = path?.startsWith("/");
  const windows = path && /^[A-Za-z]:[\\/]/.test(path) && !/["\u2018\u2019\u201c\u201d]/.test(path);
  if (!connected || !path || (!posix && !windows) || /[\x00-\x1f\x7f]/.test(path)) return <p>{t("storage.cleanupProfileMissing")}</p>;
  const quoted = posix ? `'${path.replaceAll("'", "'\\''")}'` : `'${path.replaceAll("'", "''")}'`;
  return <><p>{t("storage.cleanupVerifyProfile")} <code>{path}</code> ({posix ? "POSIX shell" : "PowerShell"})</p>
    {commands.map(args => {
      const command = `shellboy --data-dir ${quoted} ${args}`;
      return <div key={args}><code>{command}</code>{" "}<CopyButton text={command} label={t("output.copyCommand")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /></div>;
    })}</>;
}

function useCleanupOwner(model: AppModel) {
  const owner = model.data.owner.value;
  const allowed = model.connection.value === "connected" && model.data.coreManagement.value && model.data.rescue.value === null;
  const instance = allowed && owner.state === "connected" ? owner.info.instance_id : undefined;
  const canSend = () => !!instance && model.data.owner.peek() === owner && model.connection.peek() === "connected"
    && model.data.coreManagement.peek() && model.data.rescue.peek() === null;
  return { owner, instance, canSend };
}

function useReview() {
  const state = useSignal<Review>({ phase: "idle" });
  const advance = (event: ReviewEvent) => {
    const next = reviewTransition(state.peek(), event);
    state.value = next;
    return next;
  };
  return { state, advance };
}

export function StorageRawReview({ model, facts }: { model: AppModel; facts: StorageFacts }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const { state, advance } = useReview();
  const review = state.value;
  const collect = async () => {
    if (!instance || !canSend() || state.peek().phase !== "idle" || model.insights.storage.peek().value !== facts) return;
    advance({ type: "review", owner, evidence: facts, action: { kind: "raw" } });
    const request = advance({ type: "confirm", evidence: facts, owner });
    const receipt = await model.ops.collectRawStorage({ selectedInstance: instance, canSend, onSent() {} });
    advance({ type: "result", request, owner: model.data.owner.peek(), receipt });
  };
  const result = review.phase === "settled" && review.owner === owner ? review.receipt : undefined;
  return <><p>{t(facts.reclaimableIsLowerBound ? "storage.cleanupReportedLower" : "storage.cleanupReported", { amount: amount(t, facts.reclaimableBytes) })}</p>
    <p>{t("storage.cleanupRawEffect")}</p>
    <Button variant="stop-confirm" disabled={!instance || review.phase !== "idle"} onClick={() => void collect()}>{t("storage.cleanupRawConfirm")}</Button>
    {result && (result.ok ? <p role="status">{t("storage.cleanupCollected", { amount: amount(t, result.value.raw_bytes_collected) })}{" "}
      {t("storage.cleanupRawCount", { count: typeof result.value.nodes_tombstoned === "number" ? result.value.nodes_tombstoned : t("storage.cleanupUnknown") })}
      {result.value.deferred === true ? ` ${t("storage.reclaimDeferred")}` : ""}</p> : <Notice tone="bad">{result.error.message}</Notice>)}</>;
}

export function StorageIndexReview({ model }: { model: AppModel }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const catalogue = model.insights.index.value;
  const { state, advance } = useReview();
  const review = state.value;
  const current = review.phase === "reviewing" && review.owner === owner && review.evidence === catalogue && !catalogue.loading && !catalogue.error ? review : undefined;
  const result = review.phase === "settled" && review.owner === owner ? review.receipt : undefined;
  const pending = review.phase === "sending";
  useEffect(() => {
    if (!current || current.receipt || !instance) return;
    const cancel = new Cancel();
    const action = current.action;
    const call = action.kind === "remove" ? model.ops.previewIndexRemoval(action.space, instance, cancel)
      : model.ops.previewIndexShrink(action.kind === "revert", instance, cancel);
    void call.then(receipt => {
      if (!cancel.cancelled && canSend() && model.insights.index.peek() === catalogue) advance({ type: "preview", request: current, receipt });
    });
    return () => cancel.cancel();
  }, [current, owner, instance, catalogue]);
  const select = (action: ReviewAction) => {
    if (instance && canSend() && !catalogue.loading && !catalogue.error && catalogue.value && model.insights.index.peek() === catalogue)
      advance({ type: "review", owner, evidence: catalogue, action });
  };
  const preview = current?.receipt;
  const v = preview?.ok ? preview.value : undefined;
  const conversion = v?.conversion as { phase?: string } | undefined;
  const cancelAllowed = current?.action.kind === "run" && (v?.state === "running" || v?.state === "failed") && conversion?.phase === "copy";
  const allowed = current?.action.kind === "remove" ? v?.removable === true : v?.state === "ready" || (current?.action.kind === "run" && v?.state === "failed");
  const confirm = async (cancel = false) => {
    if (!current || !instance || !canSend() || state.peek() !== current || model.insights.index.peek() !== catalogue || !(cancel ? cancelAllowed : allowed)) return;
    const request = advance({ type: "confirm", evidence: catalogue, owner });
    const dispatch = { selectedInstance: instance, canSend: () => canSend() && model.insights.index.peek() === catalogue, onSent() {} };
    const action = current.action;
    const receipt = action.kind === "remove" ? await model.ops.removeIndexSpace(action.space, dispatch)
      : await model.ops.changeIndexShrink(cancel ? "cancel" : action.kind === "revert" ? "revert" : "run", dispatch);
    advance({ type: "result", request, owner: model.data.owner.peek(), receipt });
  };
  const spaces = catalogue.value?.spaces.filter(space => space.retained && !space.selected) ?? [];
  return <StorageReview label={t("storage.cleanupIndex")} keepMounted onClose={() => advance({ type: "close" })}>
    {!instance ? <p>{t("config.cardUnavailable")}</p> : <>
    {catalogue.loading && <p role="status">{t("common.loading")}</p>}
    {catalogue.error && <Notice tone="bad">{catalogue.error.message}</Notice>}
    {catalogue.value && !catalogue.loading && !catalogue.error && <>
      {catalogue.value.truncated || catalogue.value.spaces.length < catalogue.value.spacesTotal ? <p>{t("storage.cleanupIndexPartial")}</p> : spaces.length === 0 && <p>{t("storage.cleanupNoIndexes")}</p>}
      {spaces.map(space => <Button key={space.id} variant="ghost" aria-pressed={current?.action.kind === "remove" && current.action.space === space.id} disabled={pending} onClick={() => select({ kind: "remove", space: space.id })}>{space.model ? `${space.model} (${space.id})` : space.id}</Button>)}
      <Button variant="ghost" disabled={pending} onClick={() => select({ kind: "run" })}>{t("storage.cleanupIndexShrink")}</Button>
      <Button variant="ghost" disabled={pending} onClick={() => select({ kind: "revert" })}>{t("storage.cleanupIndexRevert")}</Button>
    </>}
    {review.phase === "reviewing" && !current && <Notice tone="wait">{t("storage.cleanupPreviewExpired")}</Notice>}
    {current && !preview && <p role="status">{t("common.loading")}</p>}
    {preview && !preview.ok && <Notice tone="bad">{preview.error.message}</Notice>}
    {current && v && <>
      {current.action.kind === "remove" ? <><p>{t("storage.cleanupIndexAmount", { amount: amount(t, v.vector_payload_bytes_freed) })}</p><p>{t("storage.cleanupIndexEffect")}</p></>
        : <><p>{t("storage.cleanupIndexState", { state: String(v.state) })}</p><p>{typeof v.effects === "string" ? v.effects : t("storage.cleanupUnknown")}</p>
          {current.action.kind === "run" && <p>{t("storage.cleanupIndexAdded", { amount: amount(t, v.added_vector_payload_bytes) })}</p>}
          {current.action.kind === "revert" && <p>{t("storage.cleanupIndexMissing", { count: typeof v.missing_segments === "number" ? v.missing_segments : t("storage.cleanupUnknown") })}</p>}
        </>}
      {[v.blocked_by, v.low_room, v.low_disk].map((reason, i) => typeof reason === "string" && <Notice key={i} tone="bad">{reason}</Notice>)}
      <Button variant="stop-confirm" disabled={!allowed} onClick={() => void confirm()}>{t(current.action.kind === "remove" ? "storage.cleanupIndexConfirm" : current.action.kind === "revert" ? "storage.cleanupIndexConfirmRevert" : "storage.cleanupIndexConfirmShrink")}</Button>
      {cancelAllowed && <Button variant="stop-confirm" onClick={() => void confirm(true)}>{t("storage.cleanupIndexCancel")}</Button>}
    </>}
    {result && (result.ok ? <p role="status">{t(result.value.removed === true ? "storage.cleanupIndexQueued" : result.value.cancelled === true ? "storage.cleanupIndexCancelled" : "storage.cleanupIndexAccepted")}</p> : <Notice tone="bad">{result.error.message}</Notice>)}
  </>}</StorageReview>;
}

export function storageConsultText(t: Translate, facts: StorageFacts, goal: string): string {
  const entries = [
    ...facts.categories.map(category => [t(`res.cat.${category.name}`), category.bytes] as const),
    [t("res.logicalSubtotal"), facts.liveBytes], [t("res.db"), facts.dbBytes], [t("res.wal"), facts.walBytes],
    [t("res.files"), facts.managedFileBytes], [t("res.logs"), facts.logBytes], [t("storage.cleanupRotated"), facts.rotatedLogBytes],
    ...scratchGroups.map(group => [t(`storage.cleanupGroup.${group}`), facts.scratch[group].bytes] as const), [t("res.reusable"), facts.reusableBytes], [t("res.free"), facts.freeBytes],
  ] as const;
  const reported = t(facts.reclaimableIsLowerBound ? "storage.cleanupReportedLower" : "storage.cleanupReported", { amount: amount(t, facts.reclaimableBytes) });
  return [t("storage.cleanupConsultRequest"), ...(goal.trim() ? [`${t("storage.cleanupGoal")}: ${goal.trim()}`] : []), "",
    ...entries.map(([label, value]) => `${label}: ${value === undefined ? t("storage.cleanupUnknown") : `${value} B`}`), reported, t("storage.cleanupUnmeasured")].join("\n");
}

export function StorageConsult({ model, facts }: { model: AppModel; facts: StorageFacts }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<{ owner: typeof owner; text: string }>();
  const state = model.storageConsult.view.value;
  const submit = async () => {
    if (!canSend() || state !== "ready") return;
    setError(undefined);
    const text = storageConsultText(t, facts, goal);
    const out = await model.storageConsult.create(text);
    if ("message" in out && canSend()) setError({ owner, text: out.message });
  };
  return <form onSubmit={event => { event.preventDefault(); void submit(); }}>
    <Field label={t("storage.cleanupGoal")} value={goal} maxLength={1000} onInput={event => setGoal(event.currentTarget.value)} />
    <Button type="submit" variant="ghost" disabled={!instance || state !== "ready"}>{t("storage.cleanupConsult")}</Button>
    {error?.owner === owner && <Notice tone="bad">{error.text}</Notice>}
  </form>;
}
