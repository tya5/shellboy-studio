import { batch } from "@preact/signals-core";
import { ReadCharge, valueBytes } from "./read-cache";
import type { RetainedBudget } from "./retained-budget";

/** Core's named-list keyset order, distinct from the opaque event fence. */
export type NamedOrder = readonly [createdAt: string, receiptId: string];
export const isNamedOrder = (value: unknown): value is NamedOrder =>
  Array.isArray(value) && value.length === 2 && value.every(part => typeof part === "string" && part.length > 0 && part.length <= 128);
export const isNamedCursor = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 1024;
export type NamedRow = { message_id: string; order_key: NamedOrder };
export type NamedFact<T extends NamedRow> =
  | { message_id: string; disposition: "pending"; row: T }
  | { message_id: string; disposition: "replied" | "ignored" | "cancelled" | "recipient_deleted" };

const compare = (a: NamedOrder, b: NamedOrder): number =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;

/** Apply one already-qualified committed unit to the accepted rows by exact message ID.
 * A new ask is admitted whether or not the cut has a continuation (decision 7682816787). */
export function applyNamedUnit<T extends NamedRow>(items: readonly T[], facts: readonly NamedFact<T>[]): readonly T[] {
  let next: Map<string, T> | undefined;
  for (const fact of facts) {
    if (fact.disposition === "pending") {
      next ??= new Map(items.map(item => [item.message_id, item]));
      next.set(fact.message_id, fact.row);
    } else if (next) {
      next.delete(fact.message_id);
    } else if (items.some(item => item.message_id === fact.message_id)) {
      next = new Map(items.map(item => [item.message_id, item]));
      next.delete(fact.message_id);
    }
  }
  return next ? [...next.values()].sort((a, b) => compare(a.order_key, b.order_key)) : items;
}

export type NamedUnit<T extends NamedRow> = { cursor: string; facts: readonly NamedFact<T>[] };
export type NamedWait<T extends NamedRow> = {
  reset: boolean;
  /** Relation to this request's ordinary cursor, never its reply endpoint. */
  coverage?: "covered" | "apply_unit" | "gap" | "not_reached";
  extension?: NamedUnit<T> | "gap";
};
export type NamedJoin<T extends NamedRow> = { page: string; held?: NamedUnit<T> };
export type NamedJoinResult<T extends NamedRow> =
  | { kind: "joined"; units: readonly NamedUnit<T>[] }
  | { kind: "continue"; join: NamedJoin<T> }
  | { kind: "repair" };

/** The ordinary endpoint always advances outside this named-only projection. */
export function finishNamedJoin<T extends NamedRow>(join: NamedJoin<T>, wait: NamedWait<T>): NamedJoinResult<T> {
  if (wait.reset || !wait.coverage || wait.coverage === "gap") return { kind: "repair" };
  if (wait.coverage === "not_reached") {
    // A crossing reply may contain one unit past the page. The next request
    // proves whether this unit covers the interval; a gap carries no unit.
    return { kind: "continue", join: { page: join.page,
      ...(wait.extension && wait.extension !== "gap" && { held: wait.extension }) } };
  }
  if (wait.extension === "gap") return { kind: "repair" };
  const units: NamedUnit<T>[] = [];
  if (wait.coverage === "apply_unit") {
    if (!join.held) return { kind: "repair" };
    units.push(join.held);
  }
  if (wait.extension) units.push(wait.extension);
  return { kind: "joined", units };
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function decodeNamedWait<T extends NamedRow>(raw: unknown, enrolled: boolean,
  decodeRow: (raw: unknown) => T | undefined): NamedWait<T> | undefined {
  const offer = record(raw);
  if (!offer) return;
  if (!enrolled && offer.reset === true) return { reset: true };
  if (!enrolled && offer.reset !== false) return;
  const fence = record(offer.fence);
  const claim = fence?.coverage;
  const coverage = claim === "covered" || claim === "apply_unit" || claim === "gap" || claim === "not_reached" ? claim : undefined;
  if (offer.fence != null && coverage === undefined) return;
  // `position` places the page fence relative to the request cursor (Core `join_named_fence`).
  if (fence && (fence.position === "before" ? coverage === "not_reached"
    : fence.position === "at" ? coverage !== "covered"
    : fence.position !== "after" || coverage !== "not_reached")) return;
  const changes = enrolled ? offer : record(offer.changes);
  if (!changes) return offer.changes == null && offer.unit_cursor == null ? { reset: false, coverage } : undefined;
  if (typeof changes.gap !== "boolean") return;
  const facts = changes.facts ?? [];
  if (!Array.isArray(facts) || facts.length > 64) return;
  if (changes.gap) return facts.length === 0 && offer.unit_cursor == null ? { reset: false, coverage, extension: "gap" } : undefined;
  if (!facts.length) return offer.unit_cursor == null ? { reset: false, coverage } : undefined;
  if (!isNamedCursor(offer.unit_cursor)) return;
  const rows: NamedFact<T>[] = [];
  for (const raw of facts) {
    const fact = record(raw);
    if (!fact || (!enrolled && fact.recipient !== "human")
      || typeof fact.message_id !== "string" || !fact.message_id || fact.message_id.length > 128) return;
    const { message_id, disposition } = fact;
    switch (disposition) {
      case "pending": {
        const row = decodeRow(fact.row);
        if (!row || row.message_id !== message_id) return;
        rows.push({ message_id, disposition, row });
        break;
      }
      case "replied": case "ignored": case "cancelled": case "recipient_deleted":
        if (fact.row != null) return;
        rows.push({ message_id, disposition });
        break;
      default: return;
    }
  }
  return { reset: false, coverage, extension: { cursor: offer.unit_cursor, facts: rows } };
}

export type NamedWatch = { grant?: string; fence?: { page_cursor: string; unit_cursor?: string } };

/** A pager's one prospective fence and at most one crossing unit.
 * Every accepted first page starts a join, even with an unchanged token: Core relates
 * the page to the next request's cursor, not to an earlier join. */
export class NamedPageJoin<T extends NamedRow> {
  private joining?: NamedJoin<T>;
  /** The latest complete unit since the last baseline, applied or not. */
  private held?: NamedUnit<T>;
  private joined = false;
  private repaired = false;
  private proof?: ReadCharge;
  constructor(private readonly watch: (fence: NamedWatch["fence"]) => void,
    private readonly apply: (units: readonly NamedUnit<T>[]) => void,
    private readonly repair: () => void, private readonly budget?: RetainedBudget) {}

  baseline(page: string) {
    this.proof?.warm();
    const held = this.joining?.held ?? this.held;
    this.joined = false;
    this.joining = { page, held };
    this.held = undefined;
    this.send();
  }

  get ready() { return this.joined; }

  /** Demand ended: the fence proves nothing until the next baseline, but the latest unit stays held. */
  suspend() {
    this.held = this.joining?.held ?? this.held;
    this.joining = undefined;
    this.joined = false;
    this.repaired = false;
    this.proof?.cool(() => { this.held = undefined; this.proof = undefined; });
  }

  close() {
    this.joining = undefined;
    this.held = undefined;
    this.joined = false;
    this.proof?.close();
    this.proof = undefined;
  }

  private retain(unit: NamedUnit<T> | undefined): NamedUnit<T> | undefined {
    if (unit && this.budget) {
      const bytes = valueBytes(unit);
      if (this.proof ? this.proof.resize(bytes) : (this.proof = ReadCharge.acquire(this.budget, bytes))) return unit;
    } else if (unit) return unit;
    this.proof?.close();
    this.proof = undefined;
  }

  receive(wait: NamedWait<T> | undefined, request: NamedWatch["fence"]) {
    batch(() => this.applyWait(wait, request));
  }

  private applyWait(wait: NamedWait<T> | undefined, request: NamedWatch["fence"]) {
    if (!wait || wait.reset) { this.gap(); return; }
    const { extension } = wait;
    const join = this.joining;
    if (join) {
      if (request?.page_cursor !== join.page || request?.unit_cursor !== join.held?.cursor) {
        if (extension && extension !== "gap") {
          this.joining = { page: join.page, held: this.retain(extension) };
          this.send();
        }
        return;
      }
      const result = finishNamedJoin(join, wait);
      if (result.kind === "repair") { this.gap(); return; }
      if (result.kind === "continue") {
        this.joining = { page: result.join.page, held: this.retain(result.join.held) };
        this.send();
        return;
      }
      // Row authority comes from Core, not from keeping the optional proof copy.
      // Apply before admitting that copy so retired row charges are available.
      if (result.units.length) this.apply(result.units);
      this.joining = undefined;
      this.joined = true;
      this.repaired = false;
      this.held = this.retain(result.units.at(-1));
      this.watch(undefined);
    } else if (this.joined) {
      if (extension === "gap") this.gap();
      else if (extension) {
        this.apply([extension]);
        this.held = this.retain(extension);
      }
    } else if (extension && extension !== "gap") this.held = this.retain(extension);
  }

  private send() {
    const join = this.joining!;
    this.watch({ page_cursor: join.page, ...(join.held && { unit_cursor: join.held.cursor }) });
  }

  private gap() {
    this.close();
    this.watch(undefined);
    if (!this.repaired) { this.repaired = true; this.repair(); }
  }
}

export function namedFenceOf(raw: unknown): NamedWatch["fence"] {
  const fence = record(raw);
  if (!fence || !isNamedCursor(fence.page_cursor) || (fence.unit_cursor != null && !isNamedCursor(fence.unit_cursor))) return;
  return { page_cursor: fence.page_cursor, ...(isNamedCursor(fence.unit_cursor) && { unit_cursor: fence.unit_cursor }) };
}
