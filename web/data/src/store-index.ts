import type { DisplayLease } from "./read-display";
import type { Cut } from "./read-cut";
import type { ThreadContext } from "./owner-context";
import type { OpError, Outcome } from "./errors";
import type { Page, ThreadListArgs, ThreadSummary } from "./protocol";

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
  continuationError?: OpError;
  readRetryBusy?: boolean;
  readRetryBlocked?: boolean;
}

export type ChildAction = "more" | "retry" | "offline" | "busy";
export type IndexAction = ChildAction | "refresh";
export interface ChildPageState extends PagedState<string>, Pick<ThreadListState, "unconfirmed"> {
  parent: ThreadContext;
  rows: readonly ThreadSummary[];
  partial: boolean;
  firstLoading?: boolean;
  action?: ChildAction;
}

export interface ChildTotalReceipt { epoch: number; hint: number; lease: object }
/** `owed`: a read of this hint failed; the previous numbers stay shown and the read is asked for again (Studio issue 593). */
export interface ChildTotalCut { epoch: number; hint: number; count?: number; running?: number; owed?: boolean }

export function admitsChildTotals(receipt: ChildTotalReceipt, current: ChildTotalReceipt | undefined): boolean {
  return current !== undefined && receipt.lease === current.lease && receipt.epoch === current.epoch && receipt.hint === current.hint;
}

export function settleChildTotals(receipt: ChildTotalReceipt, current: ChildTotalReceipt | undefined,
  { count, running }: { count: Outcome<number>; running: Outcome<number> }, previous?: ChildTotalCut): ChildTotalCut | undefined {
  if (!admitsChildTotals(receipt, current)) return;
  return { epoch: receipt.epoch, hint: receipt.hint, count: count.ok ? count.value : previous?.count, running: running.ok ? running.value : previous?.running,
    ...(!count.ok || !running.ok ? { owed: true } : {}) };
}

export type ListFilter = Pick<ThreadListArgs, "query" | "archived" | "awaiting" | "tags" | "cwd"> & { enrolledRoots?: true };



export type RowShape = Pick<ThreadSummary, "thread_id" | "has_children" | "parent_thread_id" | "archived_at">;
const sameShape = (a: RowShape, b: RowShape) => a.thread_id === b.thread_id && a.has_children === b.has_children
  && a.parent_thread_id === b.parent_thread_id && a.archived_at === b.archived_at;
export function rowShape({ thread_id, has_children, parent_thread_id, archived_at }: ThreadSummary): RowShape { return { thread_id, has_children, parent_thread_id, archived_at }; }

export function projectRows(ids: readonly string[], shape: readonly RowShape[] | undefined,
  leased?: ReadonlyMap<string, ThreadSummary>, exact?: ReadonlyMap<string, CutExact>): ThreadSummary[] {
  const occurrences = new Map(shape?.map(row => [row.thread_id, row]));
  return ids.flatMap(id => {
    const row = exact?.get(id)?.row ?? leased?.get(id);
    return row ? [{ ...row, has_children: false, ...occurrences.get(id) }] : [];
  });
}

/**
 * What a list publishes about one of its rows: the facts that place it in the sidebar tree (Studio issue 593).
 * A row's other content is read by key, so a content-only commit leaves the published membership unchanged.
 */
/** `pinTag`: the row's own `pin` tag, which places it before the first pin set of a filter (Studio issue 587). */
export type ListedMember = RowShape & Pick<ThreadSummary, "awaiting_named_count"> & { pinTag?: true };
export function listedMember({ thread_id, has_children, parent_thread_id, archived_at, awaiting_named_count, tags }: ThreadSummary): ListedMember {
  return { thread_id, has_children, parent_thread_id, archived_at, awaiting_named_count, ...(tags?.includes("pin") && { pinTag: true as const }) };
}
const sameMember = (a: ListedMember, b: ListedMember) => a.thread_id === b.thread_id && a.has_children === b.has_children
  && a.parent_thread_id === b.parent_thread_id && a.archived_at === b.archived_at && a.awaiting_named_count === b.awaiting_named_count
  && a.pinTag === b.pinTag;
export function sameMembers(a: readonly ListedMember[] | undefined, b: readonly ListedMember[] | undefined): boolean {
  return a === b || !!a && !!b && a.length === b.length && a.every((member, index) => sameMember(member, b[index]!));
}

export type IndexPage = { rows: readonly ThreadSummary[]; lease: DisplayLease; placement?: PlacementReceipt };
export type PlacementReceipt = { epoch: number; sequence: number; position?: number };

export interface IndexValue {
  pages?: readonly IndexPage[];
  items: string[];
  boundary?: CutReceipt;
  ownerEpoch?: number;
  shape?: readonly RowShape[];
  leasedRows?: ReadonlyMap<string, ThreadSummary>;
  exactRows?: ReadonlyMap<string, CutExact>;
  filter?: Readonly<ListFilter>;
  /** The last row the read returned: the cursor's place, kept when that row later leaves (Studio issue 593). */
  end?: Pick<ThreadSummary, "thread_id" | "created_at">;
}

export interface ThreadListState extends IndexValue, Omit<PagedState<string>, "acceptedRows" | "nextCursor"> {
  continuation?: { cursor: string; receipt: CutReceipt };
  complete?: boolean;
  /** The accepted cut was kept over a lost link: it is shown and admits nothing until its own read is accepted again (Studio issue 654). */
  unconfirmed?: boolean;
}

export function sameListFilter(a: Readonly<ListFilter> | undefined, b: Readonly<ListFilter> | undefined): boolean {
  return a === b || !!a && !!b && a.query === b.query && a.cwd === b.cwd && a.archived === b.archived && a.enrolledRoots === b.enrolledRoots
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
  intent: "prefix" | "more" | "replan") {
  const sameScope = sameListFilter(cut?.value.filter, filter);
  const append = intent === "more" ? cut?.cursor : undefined;
  return { sameScope, append, limit: append !== undefined || !sameScope ? 1 : (cut?.depth ?? 1) + Number(intent === "replan") };
}

/** `keepsHint`: a change during the read neither discards nor replaces it; it is accepted with its older hint (Studio issue 587). */
export function nextListPage(receipt: CutReceipt, scope: CutScope, seen: ReadonlySet<string>, out: Outcome<Page<ThreadSummary>>, keepsHint = false) {
  if (!currentCut(receipt, scope)) return { kind: "obsolete" } as const;
  if (!keepsHint && receipt.hint !== scope.hint) return { kind: "superseded" } as const;
  if (!out.ok) return out.error.kind === "cancelled" ? { kind: "cancelled" } as const : { kind: "refused", error: out.error } as const;
  const cursor = out.value.next_cursor;
  if (cursor !== undefined && seen.has(cursor)) return {
    kind: "refused", error: { kind: "owner", code: "invalid_cursor", diagnosticText: "Thread continuation did not advance" } satisfies OpError,
  } as const;
  return { kind: "page", cursor, rows: out.value.items } as const;
}

function pageRows(pages: readonly IndexPage[]) {
  const leasedRows = new Map<string, ThreadSummary>();
  for (const page of pages) for (const row of page.rows) if (!leasedRows.has(row.thread_id)) leasedRows.set(row.thread_id, row);
  return { leasedRows, items: [...leasedRows.keys()], shape: [...leasedRows.values()].map(rowShape) };
}

export function settleCut(previous: IndexValue, receipt: CutReceipt, incoming: readonly IndexPage[],
  mode: "append" | "replace", cursor: string | undefined, exact = new Map<string, CutExact>(), preservePrefix = false) {
  const fresh = pageRows(incoming);
  const pages = mode === "append" ? [...previous.pages ?? [], ...incoming] : incoming;
  const rows = pageRows(pages);
  const exactRows = new Map(mode === "replace" ? [] : previous.exactRows);
  for (const id of exactRows.keys()) if (!rows.leasedRows.has(id) || (!preservePrefix && fresh.leasedRows.has(id))) exactRows.delete(id);
  for (const [id, fact] of exact) exactRows.set(id, fact);
  const shape = rows.shape.map(row => exactRows.get(row.thread_id)?.shape ?? row);
  const boundary = cursor === undefined ? undefined : receipt;
  const last = pages.flatMap(page => page.rows).at(-1);
  const end = last && { thread_id: last.thread_id, created_at: last.created_at };
  const state: IndexValue = { ...rows, filter: receipt.filter, pages, boundary, ownerEpoch: receipt.epoch, shape, exactRows, ...(end ? { end } : {}) };
  return { state, release: mode === "append" ? "none" : "all" } as const;
}

export const INDEX_RETENTION_REFUSAL: OpError = { kind: "busy", diagnosticText: "Thread cut could not retain exact row qualification" };
export type CutExact = { receipt: ExactReceipt; row: ThreadSummary; shape?: RowShape };
export type CutObservation = { kind: "absent" } | { kind: "refused" } | { kind: "present"; fact: CutExact };

export function removeOccurrence(cut: IndexValue, id: string): IndexValue {
  if (!cut.items.includes(id)) return cut;
  const exactRows = new Map(cut.exactRows);
  exactRows.delete(id);
  const pages = cut.pages?.map(page => page.rows.some(row => row.thread_id === id)
    ? { ...page, rows: page.rows.filter(row => row.thread_id !== id) } : page);
  return { ...cut, pages, items: cut.items.filter(item => item !== id), shape: cut.shape?.filter(row => row.thread_id !== id),
    exactRows, leasedRows: cut.leasedRows && new Map([...cut.leasedRows].filter(([key]) => key !== id)) };
}

export function settleDisplayedObservation(cut: IndexValue, id: string, observation: Exclude<CutObservation, { kind: "refused" }>): IndexValue {
  if (observation.kind === "absent") return removeOccurrence(cut, id);
  if (!cut.items.includes(id)) return cut;
  return { ...cut, exactRows: new Map(cut.exactRows).set(id, observation.fact) };
}

export function newerPlacement(next: PlacementReceipt, prior: PlacementReceipt): boolean {
  if (next.epoch !== prior.epoch) return next.epoch > prior.epoch;
  if (next.position !== undefined && prior.position !== undefined) return next.position > prior.position;
  return next.sequence > prior.sequence;
}

export type PendingMember = { row?: ThreadSummary; exact?: ExactReceipt; observation?: CutObservation | { kind: "page" } };
export type PendingCut = ReadonlyMap<string, PendingMember>;

export function observeCut(members: PendingCut, id: string, exact: ExactReceipt, observation: NonNullable<PendingMember["observation"]>,
  admits = (prior: ExactReceipt | undefined, next: ExactReceipt) => admitsRow(next.generation, prior, next)) {
  const prior = members.get(id);
  if (!admits(prior?.exact, exact)) return undefined;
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

export type RowFence = { instance: string; seq: number };
type RowOrder = { generation: number; sequence: number };
export type ExactReceipt = RowOrder & { placementEpoch?: number; fence?: { epoch: number; cursor: string } };
export type RowProof = RowOrder & { fence?: RowFence };
export function admitsRow(generation: number, prior: RowOrder | undefined, next: RowOrder | undefined): boolean {
  return prior?.generation !== generation || (next !== undefined && prior.sequence <= next.sequence);
}

export function admitsDisplayRow(generation: number, prior: RowProof | undefined, next: RowProof | undefined): boolean {
  const before = prior?.fence, after = next?.fence;
  if (before && after && before.instance === after.instance && before.seq !== after.seq) return before.seq < after.seq;
  if (after && !before) return true;
  return admitsRow(generation, prior, next);
}

/** The rows a read by ID returned for the keys `admits` lets it decide; a key missing from a complete page is absent. */
export function exactFacts(ids: readonly string[], page: Page<ThreadSummary>, admits: (id: string) => boolean) {
  const eligible = ids.filter(admits);
  const requested = new Set(eligible);
  const accepted = page.items.filter(row => requested.has(row.thread_id));
  const returned = new Map(accepted.map(row => [row.thread_id, row]));
  return { eligible, accepted, facts: eligible.filter(id => page.next_cursor === undefined || returned.has(id))
    .map(id => [id, returned.get(id)] as const) };
}

/** The same decoded row: every field equal (a hint can change any of them, `updated_at` or not). */
export const sameRow = (a: ThreadSummary | undefined, b: ThreadSummary | undefined): boolean =>
  a === b || (a !== undefined && JSON.stringify(a) === JSON.stringify(b));

/**
 * Whether one committed row decides its membership in a list read with these arguments (Studio issue 593).
 * Full text, the awaiting probe and the derived state are not fields of the row, so such a list is read again.
 */
export function rowDecidesMembership(args: Omit<ThreadListArgs, "parent">): boolean {
  // A roots list: only Core knows who is top-level, so no row is placed in it (Studio issue 587).
  return !args.query && !args.awaiting && !args.state && !args.thread_ids && !args.roots && (!args.order || args.order === "created");
}

/** The list's own predicate, from the arguments its request sends; `parent` is a child page's parent. */
export function listAdmits(args: Omit<ThreadListArgs, "parent">, row: ThreadSummary, parent?: string): boolean {
  const archived = args.archived ?? "exclude";
  if (archived === "exclude" ? !!row.archived_at : archived === "only" && !row.archived_at) return false;
  if (args.cwd !== undefined && row.cwd !== args.cwd) return false;
  if (args.tags?.some(tag => !row.tags?.includes(tag))) return false;
  return parent === undefined || row.parent_thread_id === parent;
}

/** Core's `order: created`: newest `created_at` first, then the larger ID; rows without `created_at` last. */
export function sortsBefore(a: Pick<ThreadSummary, "thread_id" | "created_at">, b: Pick<ThreadSummary, "thread_id" | "created_at">): boolean {
  const left = a.created_at ?? null, right = b.created_at ?? null;
  if (left !== right) return right === null || (left !== null && left > right);
  return a.thread_id > b.thread_id;
}

/** What applying committed rows to one cut did: nothing to change, a changed cut, or a read of the list. */
export type CommitOutcome =
  | { kind: "reread" }
  | { kind: "applied"; value?: IndexValue; held: string[]; released: string[]; deferred: string[] };

/**
 * Apply committed rows to one accepted cut (Studio issue 593): a member is replaced in place or inserted
 * at its place in the loaded prefix, a row that left the list is removed, and a row that sorts past the
 * last row the read returned stays behind the cursor. `held` are the rows that now need a charge.
 *
 * Positions: a row the cut holds only from its list page has no change position, so an image (`positioned`
 * false) is not compared with it; its key is `deferred` to a read by ID, which is positioned.
 * `has_children` is relative to the list's archived filter: Core's committed row counts the children that
 * are not archived, so a list with archived Threads keeps its own value, and any row entering, leaving or
 * moving in it is a read of that list. A row that cannot be placed is a read of that list too.
 */
export function applyCommittedRows(cut: IndexValue, args: Omit<ThreadListArgs, "parent">, parent: string | undefined,
  facts: ReadonlyMap<string, CutExact | undefined>, positioned: boolean): CommitOutcome {
  let items = cut.items, pages = cut.pages, shape = cut.shape;
  let exactRows = cut.exactRows, leasedRows = cut.leasedRows;
  const held: string[] = [], released: string[] = [], deferred: string[] = [];
  let positionedOnly = false;
  const rowOf = (id: string) => exactRows?.get(id)?.row ?? leasedRows?.get(id);
  const relative = (args.archived ?? "exclude") !== "exclude";
  for (const [id, fact] of facts) {
    const present = items.includes(id);
    const member = !!fact && listAdmits(args, fact.row, parent);
    if (present && !positioned && !exactRows?.has(id)) { deferred.push(id); continue; }
    if (present && member) {
      const current = rowOf(id)!;
      if (relative && current.parent_thread_id !== fact.row.parent_thread_id) return { kind: "reread" };
      const row = relative ? { ...fact.row, has_children: current.has_children } : fact.row;
      const listed = shape?.find(entry => entry.thread_id === id);
      if (sameRow(current, row)) {
        if (!positioned || exactRows?.has(id)) continue;
        // A positioned read of an unchanged row gives the list's own copy its position: the page's row object,
        // already charged with the page, so no new charge.
        exactRows = new Map(exactRows).set(id, { ...fact, row: current, shape: listed ?? rowShape(current) });
        positionedOnly = true;
        continue;
      }
      const next = relative ? { ...rowShape(row), has_children: listed?.has_children ?? row.has_children } : rowShape(row);
      exactRows = new Map(exactRows).set(id, { ...fact, row, shape: next });
      // Content alone keeps the shape array, so the published membership stays the same object.
      if (shape?.some(entry => entry.thread_id === id && !sameShape(entry, next))) shape = shape.map(entry => entry.thread_id === id ? next : entry);
      held.push(id);
    } else if (present) {
      if (relative) return { kind: "reread" };
      ({ items, pages, shape, exactRows, leasedRows } = removeOccurrence({ ...cut, items, pages, shape, exactRows, leasedRows }, id));
      released.push(id);
    } else if (member) {
      if (relative) return { kind: "reread" };
      const at = items.findIndex(item => { const row = rowOf(item); return !row || sortsBefore(fact.row, row); });
      // Past every loaded row: inside the read when it sorts before the read's last row, else behind the cursor.
      if (at < 0 && cut.boundary) {
        if (!cut.end) return { kind: "reread" };
        if (fact.row.thread_id !== cut.end.thread_id && !sortsBefore(fact.row, cut.end)) continue;
      }
      if (!pages?.length) return { kind: "reread" };
      const before = at < 0 ? undefined : items[at];
      const target = before === undefined ? pages.length - 1 : pages.findIndex(page => page.rows.some(row => row.thread_id === before));
      if (target < 0) return { kind: "reread" };
      pages = pages.map((page, index) => {
        if (index !== target) return page;
        const position = before === undefined ? page.rows.length : page.rows.findIndex(row => row.thread_id === before);
        return { ...page, rows: [...page.rows.slice(0, position), fact.row, ...page.rows.slice(position)] };
      });
      const index = at < 0 ? items.length : at;
      items = [...items.slice(0, index), id, ...items.slice(index)];
      shape = shape && [...shape.slice(0, index), rowShape(fact.row), ...shape.slice(index)];
      exactRows = new Map(exactRows).set(id, { ...fact, shape: rowShape(fact.row) });
      leasedRows = new Map(leasedRows).set(id, fact.row);
      held.push(id);
    }
  }
  return { kind: "applied", ...(held.length || released.length || positionedOnly ? { value: { ...cut, items, pages, shape, exactRows, leasedRows } } : {}), held, released, deferred };
}
