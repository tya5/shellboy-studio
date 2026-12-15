import { batch } from "@preact/signals-core";
import type { Outcome } from "./errors";
import { RetainedMap, retainedStringBytes, type RetainedBudget, type RetainedReservation } from "./retained-budget";
import type { HintWatch } from "./store";

/** The display owns these pins, not the cache key's validity. */
export class ReadLease {
  private readonly pins = new Map<object, { release?: () => void; ref?: ReadRef<unknown>; dispose?: () => void; off?: () => void }>();
  closed = false;
  // A serial reader can finish its cut after a hint; the invalidated slot stays unindexed.
  constructor(readonly settleInvalidated = false, readonly displayOnly = false) {}
  hold(key: object, pin: () => () => void): void {
    if (!this.closed && !this.pins.has(key)) this.pins.set(key, { release: pin() });
  }
  holdDisplay(key: object, ref: ReadRef<unknown>, dispose: () => void): void {
    if (!this.closed) this.pins.set(key, { ref, release: ref.pin(), dispose });
  }
  cool(onEvict: () => void): void {
    for (const entry of this.pins.values()) {
      if (!entry.ref || entry.off) continue;
      entry.off = entry.ref.onEvict(onEvict);
      const release = entry.release;
      entry.release = undefined;
      release?.();
    }
  }
  warm(): void {
    for (const entry of this.pins.values()) {
      if (!entry.ref || !entry.off) continue;
      entry.release = entry.ref.pin();
      entry.off();
      entry.off = undefined;
    }
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { release, off, dispose } of this.pins.values()) { off?.(); release?.(); dispose?.(); }
    this.pins.clear();
  }
}

export const LIST_READ_SCOPE = Symbol("Thread list hints");
export type ReadScope = string | symbol;

type Scope = { id: ReadScope; watch?: HintWatch; slots: Map<string, Slot> };
type Slot = { scope: Scope; key: string; users: number; valid: boolean; listeners?: Set<() => void> };

export interface ReadRef<T> {
  peek(): T | undefined;
  pin(): () => void;
  onEvict(notify: () => void): () => void;
}

/** The owner request, under its hint coverage, identifies an immutable read result. */
export class ReadCache {
  private readonly scopes = new Map<ReadScope, Scope>();
  private readonly values: RetainedMap<Slot, unknown>;
  constructor(budget: RetainedBudget, private readonly watch: (scope: ReadScope, invalidate: () => void) => HintWatch | undefined, private readonly authorizeEachRead = false) {
    this.values = new RetainedMap(budget, slot => {
      this.unlink(slot);
      for (const notify of slot.listeners ?? []) notify();
    }, true);
  }

  async read<T>(scope: ReadScope, key: string, lease: ReadLease, load: () => Promise<Outcome<T>>, current: () => boolean = () => true): Promise<Outcome<T>> {
    if (lease.closed) return { ok: false, error: { kind: "cancelled", message: "Read retired" } };
    if (this.authorizeEachRead || lease.displayOnly) {
      // A disclosed cut has a budget lifetime, but never indexes an enrolled request.
      const slot: Slot = { scope: { id: scope, slots: new Map() }, key, users: 0, valid: true };
      lease.holdDisplay(slot, this.reference(slot, () => this.values.pin(slot)), () => this.values.delete(slot));
      const out = await load();
      if (!current() || lease.closed) return { ok: false, error: { kind: "cancelled", message: "Read retired" } };
      if (out.ok && !this.values.set(slot, out.value, retainedStringBytes(key) + valueBytes(out.value))) {
        return { ok: false, error: { kind: "busy", message: "Read could not be retained" } };
      }
      return out;
    }
    const slot = this.slot(scope, key);
    lease.hold(slot, () => this.pin(slot));
    const hit = this.values.peek(slot);
    if (hit !== undefined) return { ok: true, value: hit as T };
    const out = await load();
    if (!current() || lease.closed || (!slot.valid && !lease.settleInvalidated)) return { ok: false, error: { kind: "cancelled", message: "Read retired" } };
    if (out.ok) {
      const resident = this.values.peek(slot);
      if (resident !== undefined) return { ok: true, value: resident as T };
      this.values.set(slot, out.value, retainedStringBytes(key) + valueBytes(out.value));
    }
    return out;
  }

  /** A validated History read is indexed by its normalized bucket request, not by the probe that supplied it. */
  store<T>(scope: ReadScope, key: string, value: T, extraBytes: number): { ref: ReadRef<T>; release: () => void } {
    const slot = this.slot(scope, key);
    const release = this.pin(slot);
    this.values.set(slot, value, retainedStringBytes(key) + valueBytes(value) + extraBytes);
    return { ref: this.reference<T>(slot), release };
  }

  find<T>(scope: ReadScope, key: string): ReadRef<T> | undefined {
    const slot = this.scopes.get(scope)?.slots.get(key);
    if (slot && this.values.peek(slot) !== undefined) return this.reference<T>(slot);
  }

  private reference<T>(slot: Slot, pin = () => this.pin(slot)): ReadRef<T> {
    return {
      peek: () => this.values.peek(slot) as T | undefined,
      pin,
      onEvict: notify => {
        (slot.listeners ??= new Set()).add(notify);
        return () => slot.listeners?.delete(notify);
      },
    };
  }

  private slot(scope: ReadScope, key: string): Slot {
    let group = this.scopes.get(scope);
    if (!group) {
      group = { id: scope, slots: new Map() };
      group.watch = this.watch(scope, () => this.invalidate(scope));
      group.watch?.cool();
      this.scopes.set(scope, group);
    }
    const slot = group.slots.get(key) ?? { scope: group, key, users: 0, valid: true };
    group.slots.set(key, slot);
    return slot;
  }

  private pin(slot: Slot): () => void {
    slot.users++;
    const release = this.values.pin(slot);
    return () => {
      release();
      if (--slot.users === 0 && (!slot.valid || !slot.scope.watch || this.values.peek(slot) === undefined)) this.unlink(slot);
    };
  }

  invalidateKey(scope: ReadScope, key: string): void {
    const slot = this.scopes.get(scope)?.slots.get(key);
    if (slot) this.unlink(slot);
  }

  invalidate(scope: ReadScope): void {
    const group = this.scopes.get(scope);
    if (!group) return;
    this.scopes.delete(scope);
    group.watch?.close();
    for (const slot of group.slots.values()) this.unlink(slot);
  }

  clear(): void { for (const scope of this.scopes.keys()) this.invalidate(scope); }

  private unlink(slot: Slot): void {
    slot.valid = false;
    if (slot.scope.slots.get(slot.key) === slot) slot.scope.slots.delete(slot.key);
    if (!slot.users) this.values.delete(slot);
    if (!slot.scope.slots.size && this.scopes.get(slot.scope.id) === slot.scope) this.invalidate(slot.scope.id);
  }
}

export function valueBytes(value: unknown): number {
  return retainedStringBytes(JSON.stringify(value, (_key, part) => part instanceof Map ? [...part] : part) ?? "");
}

/** A non-indexed charge can move from a provisional receipt into an accepted cut. */
export class ReadCharge {
  private evicted?: () => void;
  private unpin?: () => void;
  private constructor(private readonly reservation: RetainedReservation, initialPin?: () => void) {
    this.unpin = initialPin ?? reservation.pin();
  }

  static acquire(budget: RetainedBudget, bytes: number): ReadCharge | undefined {
    return batch(() => {
      let charge: ReadCharge | undefined;
      const reservation = budget.reserve(bytes, () => charge?.evicted?.());
      if (reservation) charge = new ReadCharge(reservation);
      return charge;
    });
  }

  /** Spend the keyed retirement credits before admitting new displayed charges. */
  static replaceDisplayed(budget: RetainedBudget, bytes: readonly number[], retire: readonly ReadCharge[]): ReadCharge[] {
    return batch(() => {
      let charges: ReadCharge[] = [];
      const admitted = budget.replacePinned(bytes.map((size, i) => ({ bytes: size, evict: () => charges[i]?.evicted?.() })), [],
        retire.map(charge => charge.reservation), holds => {
          charges = holds.map(hold => new ReadCharge(hold));
          for (const charge of retire) charge.close();
        });
      if (admitted) return charges;
      // Like an already-displayed read, committed mounted rows remain charged
      // and visible over budget. Their leases become evictable on release.
      for (const charge of retire) charge.close();
      return bytes.map(size => {
        let charge: ReadCharge | undefined;
        const hold = budget.reserve(size, () => charge?.evicted?.(), true)!;
        charge = new ReadCharge(hold, hold.unpinInitial);
        return charge;
      });
    });
  }

  resize(bytes: number): boolean { return this.reservation.resize(bytes); }
  cool(evicted: () => void): void {
    this.evicted = evicted;
    const release = this.unpin;
    this.unpin = undefined;
    release?.();
  }
  warm(): void {
    this.evicted = undefined;
    this.unpin ??= this.reservation.pin();
  }
  close(): void {
    this.evicted = undefined;
    this.unpin = undefined;
    this.reservation.release();
  }
}
