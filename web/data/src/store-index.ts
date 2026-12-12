import type { DisplayLease } from "./read-display";
import type { Cut } from "./read-cut";
import type { ThreadContext } from "./owner-context";
import type { OpError, Outcome } from "./errors";
import type { Page, ThreadListArgs, ThreadSummary, WorkItem } from "./protocol";

export interface PagedState<T> {
  items: T[];
  acceptedRows?: readonly ThreadSummary[];
  nextCursor: string | undefined;
  /** At least one successful read happened. */
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  stale: boolean;
  error: OpError | undefined;
  emptyAllowed?: boolean;
  action?: IndexAction;
  actionBusy?: boolean;
}

export type ChildAction = "more" | "retry" | "offline" | "busy";
export type IndexAction = ChildAction | "refresh";
export interface ChildPageState extends PagedState<string> {
  parent: ThreadContext;
  rows: readonly ThreadSummary[];
  partial: boolean;
  firstLoading?: boolean;
  action?: ChildAction;
}

export interface ChildTotalReceipt { epoch: number; hint: number; lease: object }
export interface ChildTotalCut { epoch: number; hint: number; count?: number; running?: number }

export function admitsChildTotals(receipt: ChildTotalReceipt, current: ChildTotalReceipt | undefined): boolean {
  return current !== undefined && receipt.lease === current.lease && receipt.epoch === current.epoch && receipt.hint === current.hint;
}

export function settleChildTotals(receipt: ChildTotalReceipt, current: ChildTotalReceipt | undefined,
  { count, running }: { count: Outcome<number>; running: Outcome<number> }, previous?: ChildTotalCut): ChildTotalCut | undefined {
  if (!admitsChildTotals(receipt, current)) return;
  return { epoch: receipt.epoch, hint: receipt.hint, count: count.ok ? count.value : previous?.count, running: running.ok ? running.value : previous?.running };
}

export type ListFilter = Pick<ThreadListArgs, "query" | "archived" | "awaiting" | "tags" | "cwd">;



export type RowShape = Pick<ThreadSummary, "thread_id" | "has_children" | "parent_thread_id" | "archived_at">;
export function rowShape({ thread_id, has_children, parent_thread_id, archived_at }: ThreadSummary): RowShape { return { thread_id, has_children, parent_thread_id, archived_at }; }

export function projectRows(ids: readonly string[], shape: readonly RowShape[] | undefined,
  leased?: ReadonlyMap<string, ThreadSummary>, exact?: ReadonlyMap<string, CutExact>): ThreadSummary[] {
  const occurrences = new Map(shape?.map(row => [row.thread_id, row]));
  return ids.flatMap(id => {
    const row = exact?.get(id)?.row ?? leased?.get(id);
    return row ? [{ ...row, has_children: false, ...occurrences.get(id) }] : [];
  });
}

export type IndexPage = { rows: readonly ThreadSummary[]; lease: DisplayLease };

export interface IndexValue {
  pages?: readonly IndexPage[];
  items: string[];
  boundary?: CutReceipt;
  shape?: readonly RowShape[];
  leasedRows?: ReadonlyMap<string, ThreadSummary>;
  exactRows?: ReadonlyMap<string, CutExact>;
  filter?: Readonly<ListFilter>;
}

export interface ThreadListState extends IndexValue, Omit<PagedState<string>, "acceptedRows" | "nextCursor"> {
  continuation?: { cursor: string; receipt: CutReceipt };
  complete?: boolean;
}

export function sameListFilter(a: Readonly<ListFilter> | undefined, b: Readonly<ListFilter> | undefined): boolean {
  return a === b || !!a && !!b && a.query === b.query && a.cwd === b.cwd && a.archived === b.archived
    && a.awaiting === b.awaiting && (a.tags ?? []).length === (b.tags ?? []).length && (a.tags ?? []).every((tag, index) => tag === b.tags?.[index]);
}

export type CutReceipt = { epoch: number; hint: number; filter: Readonly<ListFilter> };
type CutScope = { epoch: number; hint: number; filter: Readonly<ListFilter> | undefined; leased: boolean };

function currentCut(receipt: CutReceipt, scope: CutScope): boolean {
  return scope.leased && receipt.epoch === scope.epoch && sameListFilter(receipt.filter, scope.filter);
}

export function qualifiesBoundary(cut: Cut<IndexValue> | undefined, filter: Readonly<ListFilter> | undefined,
  now: Pick<CutReceipt, "epoch" | "hint">): boolean {
  const boundary = cut?.value.boundary;
  return !!boundary && boundary.epoch === now.epoch && boundary.hint === now.hint && sameListFilter(boundary.filter, filter);
}

export function startList(cut: Cut<IndexValue> | undefined, filter: Readonly<ListFilter>,
  intent: "prefix" | "shape" | "more" | "replan") {
  const sameScope = sameListFilter(cut?.value.filter, filter);
  const append = intent === "more" ? cut?.cursor : undefined;
  const shape = intent === "shape" && sameScope;
  return { sameScope, shape, append, limit: append !== undefined || shape || !sameScope ? 1 : (cut?.depth ?? 1) + Number(intent === "replan") };
}

export function nextListPage(receipt: CutReceipt, scope: CutScope, seen: ReadonlySet<string>, out: Outcome<Page<ThreadSummary>>) {
  if (!currentCut(receipt, scope)) return { kind: "obsolete" } as const;
  if (receipt.hint !== scope.hint) return { kind: "superseded" } as const;
  if (!out.ok) return out.error.kind === "cancelled" ? { kind: "cancelled" } as const : { kind: "refused", error: out.error } as const;
  const cursor = out.value.next_cursor;
  if (cursor !== undefined && seen.has(cursor)) return {
    kind: "refused", error: { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" } satisfies OpError,
  } as const;
  return { kind: "page", cursor, rows: out.value.items } as const;
}

function pageRows(pages: readonly IndexPage[]) {
  const leasedRows = new Map<string, ThreadSummary>();
  for (const page of pages) for (const row of page.rows) if (!leasedRows.has(row.thread_id)) leasedRows.set(row.thread_id, row);
  return { leasedRows, items: [...leasedRows.keys()], shape: [...leasedRows.values()].map(rowShape) };
}

export function settleCut(previous: IndexValue, receipt: CutReceipt, incoming: readonly IndexPage[],
  mode: "append" | "shape" | "replace", cursor: string | undefined, exact = new Map<string, CutExact>()) {
  const fresh = pageRows(incoming);
  const pages = mode === "append" ? [...previous.pages ?? [], ...incoming]
    : mode === "shape" ? [...incoming, ...previous.pages?.slice(1) ?? []] : incoming;
  const rows = pageRows(pages);
  const exactRows = new Map(mode === "replace" ? [] : previous.exactRows);
  for (const id of exactRows.keys()) if (!rows.leasedRows.has(id) || fresh.leasedRows.has(id)) exactRows.delete(id);
  for (const [id, fact] of exact) exactRows.set(id, fact);
  const shape = rows.shape.map(row => exactRows.get(row.thread_id)?.shape ?? row);
  const boundary = mode === "shape" ? previous.boundary : cursor === undefined ? undefined : receipt;
  const state: IndexValue = { ...rows, filter: receipt.filter, pages, boundary, shape, exactRows };
  return { state, release: mode === "append" ? "none" : mode === "shape" ? "first" : "all" } as const;
}

export const INDEX_RETENTION_REFUSAL: OpError = { kind: "busy", message: "Thread cut could not retain exact row qualification" };
export type CutExact = { receipt: ExactReceipt; row: ThreadSummary; shape?: RowShape };
export type CutObservation = { kind: "absent" } | { kind: "refused" } | { kind: "present"; fact: CutExact };

export function settleDisplayedObservation(cut: IndexValue, id: string, observation: Exclude<CutObservation, { kind: "refused" }>): IndexValue {
  if (!cut.items.includes(id)) return cut;
  const exactRows = new Map(cut.exactRows);
  if (observation.kind === "present") {
    exactRows.set(id, observation.fact);
    return { ...cut, exactRows };
  }
  exactRows.delete(id);
  const pages = cut.pages?.map(page => ({ ...page, rows: page.rows.filter(row => row.thread_id !== id) }));
  return { ...cut, pages, items: cut.items.filter(item => item !== id), shape: cut.shape?.filter(row => row.thread_id !== id),
    exactRows, leasedRows: cut.leasedRows && new Map([...cut.leasedRows].filter(([key]) => key !== id)) };
}

export type PendingMember = { row?: ThreadSummary; exact?: ExactReceipt; observation?: CutObservation | { kind: "page" } };
export type PendingCut = ReadonlyMap<string, PendingMember>;

export function observeCut(members: PendingCut, id: string, exact: ExactReceipt, observation: NonNullable<PendingMember["observation"]>) {
  const prior = members.get(id);
  if (!admitsRow(exact.generation, prior?.exact, exact)) return undefined;
  return { ...prior, exact, observation };
}

export function qualifiedRows(members: PendingCut) {
  const rows = new Map<string, ThreadSummary>();
  const exactRows = new Map<string, CutExact>();
  for (const [id, member] of members) {
    if (!member.row || member.observation?.kind === "absent") continue;
    if (member.observation?.kind === "refused") return undefined;
    if (member.observation?.kind === "present") exactRows.set(id, member.observation.fact);
    rows.set(id, member.row);
  }
  return { rows, exactRows };
}

export type ExactReceipt = { generation: number; sequence: number; fenceOnly?: boolean; fence?: { epoch: number; cursor: string } };
export function admitsRow(generation: number, prior: ExactReceipt | undefined, next: ExactReceipt | undefined): boolean {
  return prior?.generation !== generation || (next !== undefined && prior.sequence <= next.sequence);
}

export function exactFacts(ids: readonly string[], page: Page<ThreadSummary>, exact: ExactReceipt,
  observations: ReadonlyMap<string, ExactReceipt | undefined>) {
  const eligible = ids.filter(id => admitsRow(exact.generation, observations.get(id), exact));
  const requested = new Set(eligible);
  const accepted = page.items.filter(row => requested.has(row.thread_id));
  const returned = new Map(accepted.map(row => [row.thread_id, row]));
  return { eligible, accepted, facts: eligible.filter(id => page.next_cursor === undefined || returned.has(id))
    .map(id => [id, returned.get(id)] as const) };
}

export const ACTIVE_SOURCES = [undefined, "failed", "recovery_wait"] as const;
export type ActivePosition = { source: number; cursor?: string; retryable: boolean };

export function nextActivePage(position: ActivePosition, seen: ReadonlySet<string>, out: Outcome<Page<ThreadSummary | WorkItem>>) {
  if (!out.ok) return { kind: "partial", retryable: !(out.error.kind === "owner" && out.error.code === "cursor_expired") } as const;
  const cursor = out.value.next_cursor;
  if (cursor !== undefined && seen.has(cursor)) return { kind: "partial", retryable: false } as const;
  const ids = out.value.items.flatMap(item => "activity" in item ||
    (item.kind === "run" && ["live", "stopping", "running", "waiting", "recovery_wait"].includes(item.state)) ? [item.thread_id] : []);
  return { kind: "page", position: { ...position, cursor, source: cursor === undefined ? position.source + 1 : position.source }, ids } as const;
}
