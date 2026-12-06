import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Cancel } from "../../../data/src/operations";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { readIndex, type IndexSpace, type StorageFacts } from "../../../ui-core/src/resources";
import { Button } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";

function amount(t: Translate, n: unknown): string {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? formatBytes(n) : t("storage.cleanupUnknown");
}

export function StorageReview({ label, children }: { label: string; children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const id = useId();
  return <><Button variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => { setVisited(true); setOpen(!open); }}>{label}</Button>
    <div id={id} hidden={!open}>{visited ? children : null}</div></>;
}

export function StorageCommands({ t, commands }: { t: Translate; commands: readonly string[] }) {
  return <>{commands.map(command => <div key={command}><code>{command}</code>{" "}<CopyButton text={command} label={t("output.copyCommand")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /></div>)}</>;
}

function useCleanupOwner(model: AppModel) {
  const owner = model.data.owner.value;
  const allowed = model.connection.value === "connected" && model.data.coreManagement.value && model.data.rescue.value === null;
  const instance = allowed && owner.state === "connected" ? owner.info.instance_id : undefined;
  const canSend = () => !!instance && model.data.owner.peek() === owner && model.connection.peek() === "connected"
    && model.data.coreManagement.peek() && model.data.rescue.peek() === null;
  return { owner, instance, canSend };
}

export function StorageRawReview({ model, facts }: { model: AppModel; facts: StorageFacts }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const [status, setStatus] = useState<{ owner: typeof owner; pending: boolean; blocked?: boolean; error?: string; result?: Record<string, unknown> }>();
  const active = useRef<typeof owner>();
  const current = status?.owner === owner ? status : undefined;
  const collect = async () => {
    if (!instance || !canSend() || active.current === owner || current?.blocked || current?.result) return;
    active.current = owner;
    setStatus({ owner, pending: true });
    const outcome = await model.ops.collectRawStorage({ selectedInstance: instance, canSend, onSent() {} });
    if (active.current === owner) active.current = undefined;
    if (!canSend()) return;
    setStatus(outcome.ok ? { owner, pending: false, result: outcome.value } : { owner, pending: false,
      blocked: outcome.error.kind === "unconfirmed" || outcome.error.kind === "invalid_response", error: outcome.error.message });
    if (outcome.ok) model.insights.refreshRead("storage");
  };
  return <><p>{t(facts.reclaimableIsLowerBound ? "storage.cleanupReportedLower" : "storage.cleanupReported", { amount: amount(t, facts.reclaimableBytes) })}</p>
    <p>{t("storage.cleanupRawEffect")}</p>
    <Button variant="stop-confirm" disabled={!instance || current?.pending || current?.blocked || !!current?.result} onClick={() => void collect()}>{t("storage.cleanupRawConfirm")}</Button>
    {current?.error && <Notice tone="bad">{current.error}</Notice>}
    {current?.result && <p role="status">{t("storage.cleanupCollected", { amount: amount(t, current.result.raw_bytes_collected) })}{current.result.deferred === true ? ` ${t("storage.reclaimDeferred")}` : ""}</p>}</>;
}

export function StorageIndexReview({ model }: { model: AppModel }) {
  const t = model.t.value;
  const { owner, instance, canSend } = useCleanupOwner(model);
  const [list, setList] = useState<Awaited<ReturnType<AppModel["ops"]["indexStatus"]>>>();
  const [choice, select] = useState<{ owner: typeof owner; space: IndexSpace }>();
  const selected = choice?.owner === owner ? choice.space : undefined;
  const [publication, setPreview] = useState<{ owner: typeof owner; outcome: Awaited<ReturnType<AppModel["ops"]["previewIndexRemoval"]>> }>();
  const preview = publication?.owner === owner ? publication.outcome : undefined;
  const [result, setResult] = useState<Awaited<ReturnType<AppModel["ops"]["removeIndexSpace"]>>>();
  const [pending, setPending] = useState(false);
  const active = useRef<typeof owner>();
  useEffect(() => {
    const cancel = new Cancel();
    setList(undefined); select(undefined); setPreview(undefined); setResult(undefined);
    if (instance) void model.ops.indexStatus({ cancel }).then(out => { if (!cancel.cancelled && canSend()) setList(out); });
    return () => cancel.cancel();
  }, [model, owner, instance]);
  useEffect(() => {
    const cancel = new Cancel();
    setPreview(undefined); setResult(undefined);
    if (instance && selected) void model.ops.previewIndexRemoval(selected.id, instance, cancel).then(out => { if (!cancel.cancelled && canSend()) setPreview({ owner, outcome: out }); });
    return () => cancel.cancel();
  }, [model, selected, owner, instance]);
  const remove = async () => {
    if (!instance || !canSend() || !selected || !preview?.ok || preview.value.space_id !== selected.id || preview.value.removable !== true || active.current === owner || result) return;
    active.current = owner;
    setPending(true);
    const out = await model.ops.removeIndexSpace(selected.id, { selectedInstance: instance, canSend, onSent() {} });
    if (canSend()) {
      setResult(out);
      if (out.ok) model.insights.refreshRead("storage");
    }
    if (active.current === owner) { active.current = undefined; setPending(false); }
  };
  const spaces = list?.ok ? readIndex(list.value).spaces.filter(space => space.retained && !space.selected) : [];
  if (!instance) return <p>{t("config.cardUnavailable")}</p>;
  if (!list) return <p role="status">{t("common.loading")}</p>;
  if (!list.ok) return <Notice tone="bad">{list.error.message}</Notice>;
  return <>{spaces.length === 0 && <p>{t("storage.cleanupNoIndexes")}</p>}
    {spaces.map(space => <Button key={space.id} variant="ghost" aria-pressed={selected?.id === space.id} disabled={pending || !!result} onClick={() => { if (selected?.id !== space.id) { setPreview(undefined); select({ owner, space }); } }}>{space.model ? `${space.model} (${space.id})` : space.id}</Button>)}
    {selected && !preview && <p role="status">{t("common.loading")}</p>}
    {preview?.ok ? <><p>{t("storage.cleanupIndexAmount", { amount: amount(t, preview.value.vector_payload_bytes_freed) })}</p><p>{t("storage.cleanupIndexEffect")}</p>
      {typeof preview.value.blocked_by === "string" && <Notice tone="bad">{preview.value.blocked_by}</Notice>}
      <Button variant="stop-confirm" disabled={pending || !!result || preview.value.space_id !== selected?.id || preview.value.removable !== true} onClick={() => void remove()}>{t("storage.cleanupIndexConfirm")}</Button></> : preview && <Notice tone="bad">{preview.error.message}</Notice>}
    {result?.ok ? <p role="status">{t("storage.cleanupIndexQueued")}</p> : result && <Notice tone="bad">{result.error.message}</Notice>}</>;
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
    const entries = [
      ...facts.categories.map(category => [t(`res.cat.${category.name}`), category.bytes] as const),
      [t("res.logicalSubtotal"), facts.liveBytes], [t("res.db"), facts.dbBytes], [t("res.wal"), facts.walBytes],
      [t("res.files"), facts.managedFileBytes], [t("res.logs"), facts.logBytes], [t("storage.cleanupRotated"), facts.rotatedLogBytes],
      [t("storage.cleanupRollback"), facts.rollbackBytes], [t("res.reusable"), facts.reusableBytes], [t("res.free"), facts.freeBytes],
    ] as const;
    const reported = t(facts.reclaimableIsLowerBound ? "storage.cleanupReportedLower" : "storage.cleanupReported", { amount: amount(t, facts.reclaimableBytes) });
    const text = [t("storage.cleanupConsultRequest"), ...(goal.trim() ? [`${t("storage.cleanupGoal")}: ${goal.trim()}`] : []), "",
      ...entries.map(([label, value]) => `${label}: ${value === undefined ? t("storage.cleanupUnknown") : `${value} B`}`), reported, t("storage.cleanupUnmeasured")].join("\n");
    const out = await model.storageConsult.create(text);
    if ("message" in out && canSend()) setError({ owner, text: out.message });
  };
  return <form onSubmit={event => { event.preventDefault(); void submit(); }}>
    <Field label={t("storage.cleanupGoal")} value={goal} maxLength={1000} onInput={event => setGoal(event.currentTarget.value)} />
    <Button type="submit" variant="ghost" disabled={!instance || state !== "ready"}>{t("storage.cleanupConsult")}</Button>
    {error?.owner === owner && <Notice tone="bad">{error.text}</Notice>}
  </form>;
}
