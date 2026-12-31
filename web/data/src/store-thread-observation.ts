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
  savedSettingsCurrent?: boolean;
  definitionRefs: number;
  definitionGeneration: number;
  definitions: Record<DefinitionKind, Resource<DefinitionRows>>;
  /** The change hint each accepted definition answered: an older one is owed a read, and shows as it is (#720). */
  definitionHints: Partial<Record<DefinitionKind, number>>;
  detailHint: number;
  /** Retires History cuts in flight: a change that may have moved the selected path (#554). */
  historyHint: number;
  historyTick: number;
}

export function initObservation(): ObservationState {
  return { refs: 0, lifetime: "paused", detail: empty(false), definitionRefs: 0, definitionGeneration: 0,
    definitions: { schedule: empty(true), service: empty(true) }, definitionHints: {}, detailHint: 0, historyHint: 0, historyTick: 0 };
}

type ObservationEvent = "attach" | "release" | "pause" | "resume" | "observeDefinitions" | "releaseDefinitions"
  | "invalidateReads" | "invalidateHistory" | "historyNotification" | "changed" | "disconnected" | "initiallyUnavailable";

export function transitionObservation(s: ObservationState, event: ObservationEvent): ObservationState {
  switch (event) {
    case "attach": return { ...s, refs: s.refs + 1 };
    case "release": return s.refs > 1 ? { ...s, refs: s.refs - 1 } : { ...s, refs: 0, lifetime: "closed" };
    case "pause": return s.lifetime === "reading" ? { ...s, lifetime: "paused", definitions: s.definitionRefs ? s.definitions : staleDefinitions(s, true) } : s;
    case "resume": return s.lifetime === "paused" ? { ...s, lifetime: "reading" } : s;
    case "observeDefinitions": return { ...s, definitionRefs: s.definitionRefs + 1 };
    case "releaseDefinitions": return { ...s, definitionRefs: s.definitionRefs - 1,
      definitionGeneration: s.definitionGeneration + Number(s.definitionRefs === 1),
      definitions: s.definitionRefs === 1 ? {
        schedule: { ...s.definitions.schedule, loading: false }, service: { ...s.definitions.service, loading: false },
      } : s.definitions };
    case "invalidateReads": return { ...s, detailHint: s.detailHint + 1 };
    case "invalidateHistory": return { ...s, historyHint: s.historyHint + 1 };
    case "historyNotification": return { ...s, historyTick: s.historyTick + 1 };
    case "changed": return { ...s, definitions: s.definitionRefs ? s.definitions : staleDefinitions(s, false), detailEpoch: undefined, detail: { ...s.detail, stale: true } };
    case "disconnected": return { ...s, detail: s.detail.value === undefined ? s.detail : { ...s.detail, stale: true },
      definitions: staleDefinitions(s, true) };
    case "initiallyUnavailable": return { ...s, detail: { ...s.detail, stale: true } };
  }
}

export function retireObservation(s: ObservationState): ObservationState {
  return { ...s, detail: empty(true), detailEpoch: undefined, savedSettings: undefined, savedSettingsCurrent: undefined, definitions: { schedule: empty(true), service: empty(true) } };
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

const savedSettingFields = ["connection", "model", "effort", "agents_path", "cwd", "title", "auto_compact_at",
  "auto_compact_target_percent", "summary_max_chars", "max_tokens", "spill"] as const;
export type SavedThreadSettings = Pick<ThreadDetails, typeof savedSettingFields[number]> & { detail_revision: number };
/** `committed` marks the owner's own `thread.set` answer: it is its own proof until a newer revision is seen. */
type SavedSettingsReceipt = { ownerEpoch: number; token: object; source: ThreadDetails & { detail_revision: number }; committed?: true };

export function qualifyObservedSettings(s: ObservationState, epoch: number, revision: number | undefined): ObservationState {
  const source = s.detail.value;
  // A previous epoch can still supply display, but cannot qualify an action or outrank a fresh revision.
  const retained = s.savedSettings?.ownerEpoch === epoch ? s.savedSettings : undefined;
  const certified = !!source && s.detailEpoch === epoch && !s.detail.stale && revision !== undefined
    && Number.isSafeInteger(revision) && revision >= 0 && source.detail_revision === revision;
  // A committed answer can be newer than the certified read; an older read never replaces it.
  const savedSettingsCurrent = certified && !(retained && retained.source.detail_revision > revision);
  const savedSettings = savedSettingsCurrent && retained?.source !== source
    ? { ownerEpoch: epoch, token: retained?.source.detail_revision === revision ? retained.token : {}, source: source as SavedSettingsReceipt["source"] } : s.savedSettings;
  return savedSettings === s.savedSettings && savedSettingsCurrent === s.savedSettingsCurrent ? s : { ...s, savedSettings, savedSettingsCurrent };
}

/** The owner's committed `thread.set` answer, admitted by revision only: it never replaces an equal or newer saved value. */
export function commitSavedSettings(s: ObservationState, epoch: number, details: ThreadDetails): ObservationState {
  const revision = details.detail_revision;
  if (s.lifetime === "closed" || revision === undefined || !Number.isSafeInteger(revision) || revision < 0) return s;
  const retained = s.savedSettings?.ownerEpoch === epoch ? s.savedSettings : undefined;
  if (retained && retained.source.detail_revision >= revision) return s;
  return { ...s, savedSettings: { ownerEpoch: epoch, token: {}, source: details as SavedSettingsReceipt["source"], committed: true }, savedSettingsCurrent: false };
}

export function settleDetail(s: ObservationState, receipt: EntryReceipt & { hint: number }, now: EntryScope, out: Outcome<ThreadDetails>) {
  if (s.lifetime === "closed" || !sameScope(receipt, now)) return undefined;
  if (receipt.hint !== s.detailHint) {
    return { state: { ...s, detail: { ...s.detail, loading: false, stale: true } }, display: false };
  }
  const detail = out.ok ? accepted(out.value) : out.error.kind === "cancelled" ? { ...s.detail, loading: false }
    : { ...s.detail, loading: false, stale: s.detail.value !== undefined, error: out.error };
  return { state: { ...s, detail, detailEpoch: out.ok ? receipt.ownerEpoch : s.detailEpoch }, display: out.ok };
}

const accepted = <T>(value: T): Resource<T> => ({ value, loading: false, stale: false, error: undefined });

type DefinitionReceipt = EntryReceipt & { demand: number; hint: number; kind: DefinitionKind };

// Definitions have their own visible demand even when Conversation History is parked.

export function canReadDefinitions(s: ObservationState, scope: EntryScope) {
  return s.definitionRefs > 0 && s.lifetime !== "closed" && scope.attached && !scope.cancelled && scope.readable;
}

export function beginDefinition(s: ObservationState, kind: DefinitionKind, scope: EntryScope) {
  if (!canReadDefinitions(s, scope)) return undefined;
  const receipt: DefinitionReceipt = { owner: scope.owner, ownerEpoch: scope.ownerEpoch, cancellation: scope.cancellation, demand: s.definitionGeneration, hint: s.detailHint, kind };
  return { receipt, state: { ...s, definitions: { ...s.definitions, [kind]: { ...s.definitions[kind], loading: true } } } };
}

export function settleDefinition(s: ObservationState, receipt: DefinitionReceipt, now: EntryScope, out: Outcome<DefinitionRows>) {
  if (!canReadDefinitions(s, now) || s.definitionGeneration !== receipt.demand || !sameScope(receipt, now)) return undefined;
  const { kind } = receipt;
  const previous = s.definitions[kind];
  // An answer the Thread has changed under ends its attempt only: the read queued by that change, or the next reader, settles it.
  if (receipt.hint !== s.detailHint) return { state: { ...s, definitions: { ...s.definitions, [kind]: { ...previous, loading: false } } }, display: false };
  const rows = out.ok ? accepted(out.value)
    : { ...previous, loading: false, stale: true, error: out.error.kind === "cancelled" ? previous.error : out.error };
  const definitionHints = out.ok ? { ...s.definitionHints, [kind]: receipt.hint } : s.definitionHints;
  return { state: { ...s, definitions: { ...s.definitions, [kind]: rows }, definitionHints }, display: out.ok };
}

export function definitionsNeeded(s: ObservationState): DefinitionKind[] {
  return DEFINITION_KINDS.filter(kind => !s.definitions[kind].value || s.definitions[kind].stale || s.definitionHints[kind] !== s.detailHint);
}

export function threadRefresh(s: ObservationState | undefined, history: boolean, work: boolean) {
  if (s?.lifetime === "paused") return s.definitionRefs ? DEFINITION_KINDS : [];
  return ["thread", ...(history ? ["history"] : []), ...(work ? ["work"] : []),
    ...(s?.definitionRefs ? DEFINITION_KINDS : [])];
}

export const advancesLiveEpoch = (reason: PreviewDiscardReason): boolean => reason !== "resync";

export type WindowReceipt = { ownerEpoch: number; liveEpoch: number; hint: number };
export function windowRefusal(s: ObservationState, handleOpen: boolean, supported: boolean): ReadRejection | undefined {
  if (!handleOpen || s.lifetime !== "reading") return { ok: false, error: { kind: "cancelled", diagnosticText: "thread is not being read" } };
  if (!supported) return { ok: false, error: { kind: "invalid_response", diagnosticText: "Core does not support positional history" } };
  return undefined;
}

export function settleWindow(s: ObservationState, receipt: WindowReceipt, now: Pick<WindowReceipt, "ownerEpoch" | "liveEpoch"> & {
  handleOpen: boolean; attached: boolean; cancelled: boolean; readable: boolean;
}, out: ThreadReadOutcome<HistoryWindowInput>): ThreadReadOutcome<HistoryWindowInput> {
  if (!now.handleOpen || !now.attached || s.lifetime !== "reading" || now.cancelled || !now.readable
    || receipt.hint !== s.historyHint || receipt.ownerEpoch !== now.ownerEpoch || receipt.liveEpoch !== now.liveEpoch) {
    return { ok: false, error: { kind: "cancelled", diagnosticText: "The selected Core changed" }, ...(out.source && { source: out.source }) };
  }
  return out;
}
