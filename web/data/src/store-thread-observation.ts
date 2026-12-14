import type { OwnerContext } from "./owner-context";
import type { Outcome, ReadRejection, ThreadReadOutcome } from "./errors";
import type { PreviewDiscardReason } from "./live";
import type { HistoryWindowInput } from "./history-input";
import type { ThreadDetails } from "./protocol";
import type { DefinitionKind, ShellDefinition } from "./schedules";
import type { Resource } from "./store";

export const DEFINITION_KINDS = ["schedule", "service"] as const;
type DefinitionRows = ReadonlyMap<string, ShellDefinition>;
const empty = <T>(stale: boolean): Resource<T> => ({ value: undefined, loading: false, stale, error: undefined });
const staleDefinitions = (state: ObservationState, stopLoading: boolean) => ({
  schedule: { ...state.definitions.schedule, stale: true, loading: stopLoading ? false : state.definitions.schedule.loading },
  service: { ...state.definitions.service, stale: true, loading: stopLoading ? false : state.definitions.service.loading },
});

export interface ObservationState {
  refs: number;
  lifetime: "reading" | "paused" | "closed";
  detail: Resource<ThreadDetails>;
  detailEpoch?: number;
  savedSettings?: SavedSettingsReceipt;
  definitionRefs: number;
  definitionGeneration: number;
  definitions: Record<DefinitionKind, Resource<DefinitionRows>>;
  readHint: number;
  detailHint: number;
  historyTick: number;
}

export function initObservation(): ObservationState {
  return { refs: 0, lifetime: "reading", detail: empty(false), definitionRefs: 0, definitionGeneration: 0,
    definitions: { schedule: empty(true), service: empty(true) }, readHint: 0, detailHint: 0, historyTick: 0 };
}

type ObservationEvent = "attach" | "release" | "pause" | "resume" | "observeDefinitions" | "releaseDefinitions"
  | "invalidateReads" | "historyNotification" | "changed" | "configChanged" | "disconnected" | "initiallyUnavailable";

export function transitionObservation(s: ObservationState, event: ObservationEvent): ObservationState {
  switch (event) {
    case "attach": return { ...s, refs: s.refs + 1 };
    case "release": return s.refs > 1 ? { ...s, refs: s.refs - 1 } : { ...s, refs: 0, lifetime: "closed" };
    case "pause": return s.lifetime === "reading" ? { ...s, lifetime: "paused", definitions: staleDefinitions(s, true) } : s;
    case "resume": return s.lifetime === "paused" ? { ...s, lifetime: "reading" } : s;
    case "observeDefinitions": return { ...s, definitionRefs: s.definitionRefs + 1 };
    case "releaseDefinitions": return { ...s, definitionRefs: s.definitionRefs - 1,
      definitionGeneration: s.definitionGeneration + Number(s.definitionRefs === 1),
      definitions: s.definitionRefs === 1 ? {
        schedule: { ...s.definitions.schedule, loading: false }, service: { ...s.definitions.service, loading: false },
      } : s.definitions };
    case "invalidateReads": return { ...s, readHint: s.readHint + 1, detailHint: s.detailHint + 1 };
    case "historyNotification": return { ...s, historyTick: s.historyTick + 1 };
    case "configChanged": return { ...s, detailHint: s.detailHint + 1, detailEpoch: undefined, detail: { ...s.detail, stale: true } };
    case "changed": return { ...s, definitions: s.definitionRefs ? s.definitions : staleDefinitions(s, false), detailEpoch: undefined, detail: { ...s.detail, stale: true } };
    case "disconnected": return { ...s, detail: s.detail.value === undefined ? s.detail : { ...s.detail, stale: true },
      definitions: staleDefinitions(s, true) };
    case "initiallyUnavailable": return { ...s, detail: { ...s.detail, stale: true } };
  }
}

export function retireObservation(s: ObservationState): ObservationState {
  return { ...s, detail: empty(true), detailEpoch: undefined, savedSettings: undefined, definitions: { schedule: empty(true), service: empty(true) } };
}

export function beginDetail(s: ObservationState): ObservationState {
  return { ...s, detail: { ...s.detail, loading: true } };
}

export type EntryReceipt = { owner: OwnerContext; ownerEpoch: number; cancellation: object };
export type EntryScope = EntryReceipt & { cancelled: boolean; readable: boolean; attached: boolean };

function sameScope(receipt: EntryReceipt, now: EntryScope): boolean {
  return now.attached && !now.cancelled && receipt.owner === now.owner && receipt.ownerEpoch === now.ownerEpoch && receipt.cancellation === now.cancellation;
}

export function canObserve(s: ObservationState, now: EntryScope, handleOpen: boolean): boolean {
  return handleOpen && s.lifetime === "reading" && now.attached && !now.cancelled && now.readable;
}

export function currentDetail(s: ObservationState, receipt: EntryReceipt, now: EntryScope, handleOpen: boolean) {
  return canObserve(s, now, handleOpen) && sameScope(receipt, now) && s.detailEpoch === now.ownerEpoch && !s.detail.stale && !s.detail.error;
}

const savedSettingFields = ["connection", "model", "effort", "agents_path", "auto_compact_at",
  "auto_compact_target_percent", "summary_max_chars", "max_tokens", "spill"] as const;
export type SavedThreadSettings = Pick<ThreadDetails, typeof savedSettingFields[number]> & { detail_revision: number };
type SavedSettingsReceipt = { ownerEpoch: number; value: SavedThreadSettings };

function qualifySettings(previous: SavedSettingsReceipt | undefined, next: ThreadDetails, epoch: number, expected?: number) {
  const revision = next.detail_revision;
  const current = previous?.ownerEpoch === epoch ? previous : undefined;
  if (revision === undefined || !Number.isSafeInteger(revision) || revision < 0
    || (expected !== undefined && expected !== revision)
    || (current && (expected === undefined || revision <= current.value.detail_revision))) return current;
  const value = Object.fromEntries(savedSettingFields.filter(key => Object.hasOwn(next, key)).map(key => [key, next[key]]));
  return { ownerEpoch: epoch, value: { ...value, detail_revision: revision } as SavedThreadSettings };
}

export function qualifyObservedSettings(s: ObservationState, epoch: number, revision: number) {
  if (s.detailEpoch !== epoch || s.detail.stale || !s.detail.value) return s;
  const savedSettings = qualifySettings(s.savedSettings, s.detail.value, epoch, revision);
  return savedSettings === s.savedSettings ? s : { ...s, savedSettings };
}

export function settleDetail(s: ObservationState, receipt: EntryReceipt & { hint: number }, now: EntryScope, out: Outcome<ThreadDetails>, expectedRevision?: number) {
  if (s.lifetime === "closed" || !sameScope(receipt, now)) return undefined;
  if (receipt.hint !== s.detailHint) {
    return { state: { ...s, detail: { ...s.detail, loading: false, stale: true } }, display: false };
  }
  const detail = out.ok ? accepted(out.value) : out.error.kind === "cancelled" ? { ...s.detail, loading: false }
    : { ...s.detail, loading: false, stale: s.detail.value !== undefined, error: out.error };
  const savedSettings = out.ok ? qualifySettings(s.savedSettings, out.value, receipt.ownerEpoch, expectedRevision) : s.savedSettings;
  return { state: { ...s, detail, detailEpoch: out.ok ? receipt.ownerEpoch : s.detailEpoch, savedSettings }, display: out.ok };
}

const accepted = <T>(value: T): Resource<T> => ({ value, loading: false, stale: false, error: undefined });

type DefinitionReceipt = EntryReceipt & { demand: number; hint: number; kind: DefinitionKind };

export function beginDefinition(s: ObservationState, kind: DefinitionKind, scope: EntryScope) {
  if (!s.definitionRefs || !canObserve(s, scope, true)) return undefined;
  const receipt: DefinitionReceipt = { owner: scope.owner, ownerEpoch: scope.ownerEpoch, cancellation: scope.cancellation, demand: s.definitionGeneration, hint: s.readHint, kind };
  return { receipt, state: { ...s, definitions: { ...s.definitions, [kind]: { ...s.definitions[kind], loading: true } } } };
}

export function settleDefinition(s: ObservationState, receipt: DefinitionReceipt, now: EntryScope, out: Outcome<DefinitionRows>) {
  if (!s.definitionRefs || s.definitionGeneration !== receipt.demand || !canObserve(s, now, true) || !sameScope(receipt, now)) return undefined;
  const { kind } = receipt;
  const previous = s.definitions[kind];
  const rows = out.ok ? { ...accepted(out.value), stale: receipt.hint !== s.readHint }
    : { ...previous, loading: false, stale: true, error: out.error.kind === "cancelled" ? previous.error : out.error };
  return { state: { ...s, definitions: { ...s.definitions, [kind]: rows } }, display: out.ok };
}

export function definitionsNeeded(s: ObservationState): DefinitionKind[] {
  return DEFINITION_KINDS.filter(kind => !s.definitions[kind].value || s.definitions[kind].stale);
}

export function threadRefresh(s: ObservationState | undefined, history: boolean, work: boolean) {
  if (s?.lifetime === "paused") return [];
  return ["thread", ...(history ? ["history"] : []), ...(work ? ["work"] : []),
    ...(s?.definitionRefs ? DEFINITION_KINDS : [])];
}

export const advancesLiveEpoch = (reason: PreviewDiscardReason): boolean => reason !== "resync";

export type WindowReceipt = { ownerEpoch: number; liveEpoch: number; hint: number };
export function windowRefusal(s: ObservationState, handleOpen: boolean, supported: boolean): ReadRejection | undefined {
  if (!handleOpen || s.lifetime !== "reading") return { ok: false, error: { kind: "cancelled", message: "thread is not being read" } };
  if (!supported) return { ok: false, error: { kind: "invalid_response", message: "Core does not support positional history" } };
  return undefined;
}

export function settleWindow(s: ObservationState, receipt: WindowReceipt, now: Pick<WindowReceipt, "ownerEpoch" | "liveEpoch"> & {
  handleOpen: boolean; attached: boolean; cancelled: boolean; readable: boolean;
}, out: ThreadReadOutcome<HistoryWindowInput>): ThreadReadOutcome<HistoryWindowInput> {
  if (!now.handleOpen || !now.attached || s.lifetime !== "reading" || now.cancelled || !now.readable
    || receipt.hint !== s.readHint || receipt.ownerEpoch !== now.ownerEpoch || receipt.liveEpoch !== now.liveEpoch) {
    return { ok: false, error: { kind: "cancelled", message: "The selected Core changed" }, ...(out.source && { source: out.source }) };
  }
  return out;
}
