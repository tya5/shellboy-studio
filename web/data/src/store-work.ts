import type { Outcome } from "./errors";
import type { Page, WorkItem } from "./protocol";
import type { Resource } from "./store";

export type CoreWorkCut = { pages: readonly Page<WorkItem>[] };
export type CoreScope = { readonly instance: string };
export type CoreWorkState = { refs: number; scope?: CoreScope; error?: string };

export const coreWorkKey = (row: WorkItem) => `${row.kind}:${row.id}`;

export function projectCoreWork(state: CoreWorkState, cut: CoreWorkCut | undefined) {
  const { scope, error } = state;
  if (!scope || !cut) return { error };
  const rows = new Map<string, WorkItem>();
  for (const page of cut.pages) for (const row of page.items) {
    const key = coreWorkKey(row);
    if ((row.kind === "run" || row.kind === "shell") && !rows.has(key)) rows.set(key, row);
  }
  return { error, snapshot: { instance: scope.instance, rows: [...rows.values()], complete: cut.pages.at(-1)?.next_cursor === undefined } };
}

export function coreDemand(state: CoreWorkState, attach: boolean) {
  const refs = state.refs + (attach ? 1 : -1);
  return { state: { ...state, refs }, start: attach && refs === 1, stop: !attach && refs === 0 };
}

export function selectCoreScope(state: CoreWorkState, instance?: string): CoreWorkState {
  return { refs: state.refs, scope: instance === undefined ? undefined : { instance } };
}

export function corePage(state: CoreWorkState, scope: CoreScope, readable: boolean, seen: ReadonlySet<string>, index: number, out: Outcome<Page<WorkItem>>) {
  if (state.scope !== scope || !readable) return { kind: "obsolete" } as const;
  if (!out.ok) return { kind: "refused", error: out.error.message } as const;
  const cursor = out.value.next_cursor;
  return { kind: "page", page: out.value, next: cursor === undefined || seen.has(cursor) || index === 3 ? undefined : cursor } as const;
}

const emptyWork = (stale: boolean): Resource<Page<WorkItem>> => ({ value: undefined, loading: false, stale, error: undefined });
export const EMPTY_WORK_BODIES: ReadonlyMap<string, string> = new Map();
/** `bodies` are the read message texts of this page; `awaiting` are the page's ids still to be read. A body never changes. */
type LabelCut = { receipt: WorkReceipt; bodies: ReadonlyMap<string, string>; awaiting: readonly string[] };
export type ThreadWorkState = { refs: number; generation: number; status: Resource<Page<WorkItem>>; labels?: LabelCut };
export const initThreadWork = (): ThreadWorkState => ({ refs: 0, generation: 0, status: emptyWork(false) });

export function workDemand(state: ThreadWorkState, active: boolean, readable: boolean) {
  const refs = state.refs + (active ? 1 : -1);
  const retire = !active && refs === 0;
  const status = retire && state.status.loading ? { ...state.status, loading: false, stale: state.status.value !== undefined } : state.status;
  return { state: { ...state, refs, status, generation: state.generation + Number(retire) }, retire,
    request: active && refs === 1 && readable && (!status.value || status.stale || status.unconfirmed === true) };
}

export function markThreadWork(state: ThreadWorkState, event: "pause" | "hint" | "disconnected" | "replaced" | "moved" | "close"): ThreadWorkState {
  // Another data directory's Work is nothing of this one: it is empty until this owner's read (#603).
  if (event === "close" || event === "moved") return { ...state, status: emptyWork(true) };
  // Rows an earlier instance of the same data directory answered stay, unconfirmed, until this one's read (#603).
  if (event === "replaced") return state.status.value === undefined ? state : { ...state, status: { ...state.status, unconfirmed: true } };
  if (event === "disconnected" && !state.status.value) return state;
  return { ...state, status: { ...state.status, stale: true, loading: event === "pause" ? false : state.status.loading } };
}

export type WorkScope = { owner: object; live: number; cancellation: object; hint: number; readable: boolean };
export type WorkReceipt = Pick<WorkScope, "owner" | "live" | "cancellation" | "hint"> & { generation: number };

export function beginThreadWork(state: ThreadWorkState, scope: WorkScope) {
  if (!state.refs || !scope.readable) return undefined;
  const generation = state.generation + 1;
  const { owner, live, cancellation, hint } = scope;
  return { state: { ...state, generation, status: { ...state.status, loading: true } }, receipt: { generation, owner, live, cancellation, hint } };
}

export function settleThreadWork(state: ThreadWorkState, receipt: WorkReceipt, scope: WorkScope, out: Outcome<Page<WorkItem>>) {
  if (!state.refs || state.generation !== receipt.generation || !scope.readable || scope.owner !== receipt.owner
    || scope.live !== receipt.live || scope.cancellation !== receipt.cancellation) return { kind: "obsolete" } as const;
  if (receipt.hint !== scope.hint) return { kind: "superseded",
    state: { ...state, status: { ...state.status, loading: false, stale: true } } } as const;
  if (!out.ok) {
    if (out.error.kind === "cancelled") return { kind: "obsolete" } as const;
    return { kind: "refused", state: { ...state, status: { ...state.status, loading: false, stale: state.status.value !== undefined, error: out.error } } } as const;
  }
  const ids = out.value.items.filter(item => item.kind === "message" && item.message_id && ["accepted", "held"].includes(item.state))
    .slice(0, 8).map(item => item.message_id!);
  // Bodies already read stay for the ids still on the page; only the others are read. Ids that left the page drop theirs.
  const known = state.labels?.bodies;
  const carried = new Map<string, string>();
  const awaiting: string[] = [];
  for (const id of ids) {
    const text = known?.get(id);
    if (text === undefined) awaiting.push(id); else carried.set(id, text);
  }
  const next: ThreadWorkState = { ...state, status: { value: out.value, loading: false, stale: false, error: undefined },
    labels: ids.length ? { receipt, bodies: carried.size ? carried : EMPTY_WORK_BODIES, awaiting } : undefined };
  return { kind: "accepted", state: next, ids: awaiting } as const;
}

export function currentLabels(state: ThreadWorkState, receipt: WorkReceipt, owner: object, readable: boolean): boolean {
  return state.labels?.receipt === receipt && state.labels.awaiting.length > 0 && owner === receipt.owner && readable;
}

export function settleLabels(state: ThreadWorkState, receipt: WorkReceipt, owner: object, readable: boolean,
  bodies: readonly (readonly [string, string | undefined])[]): ThreadWorkState | undefined {
  if (!currentLabels(state, receipt, owner, readable)) return undefined;
  const labels = new Map(state.labels!.bodies);
  for (const [id, text] of bodies) if (text !== undefined) labels.set(id, text);
  return { ...state, labels: { receipt, bodies: labels.size ? labels : EMPTY_WORK_BODIES, awaiting: [] } };
}

export function retireLabels(state: ThreadWorkState, receipt = state.labels?.receipt): ThreadWorkState {
  return state.labels && state.labels.receipt === receipt ? { ...state, labels: undefined } : state;
}
