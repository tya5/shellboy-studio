import { batch, computed, signal, type ReadonlySignal } from "@preact/signals-core";

export const DEFAULT_RETAINED_BYTES = 64 * 1024 * 1024;
const ENTRY_BYTES = 96;
const encoder = new TextEncoder();

export function retainedStringBytes(value: string): number {
  return 32 + Math.max(value.length * 2, encoder.encode(value).byteLength);
}

interface Entry {
  bytes: number;
  pins: number;
  live: boolean;
  display: boolean;
  evict: () => void;
}

export interface RetainedReservation {
  unpinInitial?: () => void;
  touch(): void;
  resize(bytes: number, strict?: boolean): boolean;
  pin(): () => void;
  release(): void;
}

/** One admission and LRU owner. Charge callers' payloads before publishing them. */
export class RetainedBudget {
  private readonly evictable = new Set<Entry>();
  private readonly reservations = new WeakMap<RetainedReservation, Entry>();
  private used = 0;
  private pinned = 0;
  private readonly counts = signal({ used: 0, pinned: 0 });
  readonly usage: ReadonlySignal<{ used: number; pinned: number }> = this.counts;

  constructor(private limit = DEFAULT_RETAINED_BYTES) {
    this.check(limit);
  }

  setLimit(bytes: number): void {
    this.check(bytes);
    batch(() => {
      this.limit = bytes;
      this.trim(0);
      this.publish();
    });
  }

  /**
   * Whether a reservation of these bytes that stays pinned fits; it reserves nothing. A yes/no computed from `usage`:
   * its reader is drawn again when the answer changes, not on every charge of the page.
   */
  admits(bytes: number): ReadonlySignal<boolean> {
    this.check(bytes);
    return computed(() => bytes + ENTRY_BYTES <= this.limit - this.counts.value.pinned);
  }

  reserve(bytes: number, evict: () => void, pinned = false, display = pinned): RetainedReservation | undefined {
    this.check(bytes);
    const entry: Entry = { bytes: bytes + ENTRY_BYTES, pins: pinned ? 1 : 0, live: true, display, evict };
    return batch(() => {
      if (!pinned && !this.makeRoom(entry.bytes)) return;
      this.used += entry.bytes;
      if (pinned) { this.pinned += entry.bytes; this.trim(0); }
      else this.evictable.add(entry);
      this.publish();
      return this.reservation(entry, pinned);
    });
  }

  private reservation(entry: Entry, pinned: boolean): RetainedReservation {
    const hold = {
      touch: () => this.touch(entry),
      resize: (size: number, strict?: boolean) => this.resize(entry, size, strict),
      pin: () => this.pin(entry),
      release: () => batch(() => { this.remove(entry); this.publish(); }),
      unpinInitial: pinned ? this.unpin(entry) : undefined,
    };
    this.reservations.set(hold, entry);
    return hold;
  }

  /** Qualify the final pinned charge before installing rows or transferring selection. */
  replacePinned(
    changes: readonly { hold?: RetainedReservation; bytes: number; evict: () => void }[],
    warm: readonly RetainedReservation[], retire: readonly RetainedReservation[],
    install: (holds: readonly RetainedReservation[]) => void,
  ): boolean {
    let delta = 0, pinnedDelta = 0;
    const warmEntries = new Set(warm.map(hold => this.reservations.get(hold)!));
    for (const entry of warmEntries) pinnedDelta += entry.bytes;
    for (const hold of retire) pinnedDelta -= this.reservations.get(hold)!.bytes;
    const plans = changes.map(({ hold, bytes, evict }) => {
      this.check(bytes);
      const entry = hold && this.reservations.get(hold);
      const total = bytes + ENTRY_BYTES;
      const growth = total - (entry?.bytes ?? 0);
      delta += growth;
      if (!entry || entry.pins || warmEntries.has(entry)) pinnedDelta += growth;
      return { hold, entry, total, growth, evict };
    });
    if (pinnedDelta > 0 && pinnedDelta > this.limit - this.pinned) return false;
    return batch(() => {
      const holds = plans.map(({ hold, entry, total, growth, evict }) => {
        if (entry && hold) {
          entry.bytes = total;
          if (entry.pins) this.pinned += growth;
          return hold;
        }
        const added: Entry = { bytes: total, pins: 0, live: true, display: false, evict };
        this.evictable.add(added);
        return this.reservation(added, false);
      });
      this.used += delta;
      install(holds);
      this.trim(0);
      this.publish();
      return true;
    });
  }

  private check(bytes: number): void {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > Number.MAX_SAFE_INTEGER - ENTRY_BYTES) {
      throw new RangeError("Invalid retained byte count");
    }
  }

  private publish(): void {
    const old = this.counts.peek();
    if (old.used !== this.used || old.pinned !== this.pinned) this.counts.value = { used: this.used, pinned: this.pinned };
  }

  private makeRoom(bytes: number, except?: Entry): boolean {
    const committed = this.pinned + (except && !except.pins ? except.bytes : 0);
    if (bytes > this.limit - committed) return false;
    this.trim(bytes, except);
    return this.used + bytes <= this.limit;
  }

  private trim(bytes: number, except?: Entry): void {
    const removed: Entry[] = [];
    for (const entry of this.evictable) {
      if (this.used + bytes <= this.limit) break;
      if (entry === except) continue;
      this.remove(entry);
      removed.push(entry);
    }
    for (const entry of removed) entry.evict();
  }

  private remove(entry: Entry): void {
    if (!entry.live) return;
    entry.live = false;
    this.used -= entry.bytes;
    if (entry.pins) this.pinned -= entry.bytes;
    this.evictable.delete(entry);
  }

  private touch(entry: Entry): void {
    if (entry.live && !entry.pins) {
      this.evictable.delete(entry);
      this.evictable.add(entry);
    }
  }

  private resize(entry: Entry, bytes: number, strict?: boolean): boolean {
    this.check(bytes);
    return batch(() => {
      if (!entry.live) return false;
      const delta = bytes + ENTRY_BYTES - entry.bytes;
      if (delta > 0 && (strict || !(entry.display && entry.pins)) && (!this.makeRoom(delta, entry) || !entry.live)) return false;
      entry.bytes += delta;
      this.used += delta;
      if (entry.pins) { this.pinned += delta; if (entry.display) this.trim(0); }
      this.touch(entry);
      this.publish();
      return true;
    });
  }

  private pin(entry: Entry): () => void {
    if (!entry.live) return () => {};
    if (entry.pins++ === 0) {
      this.evictable.delete(entry);
      this.pinned += entry.bytes;
      this.publish();
    }
    return this.unpin(entry);
  }

  private unpin(entry: Entry): () => void {
    let held = true;
    return () => batch(() => {
      if (!held || !entry.live) return;
      held = false;
      if (--entry.pins === 0) {
        this.pinned -= entry.bytes;
        this.evictable.add(entry);
        this.trim(0);
        this.publish();
      }
    });
  }
}

/** Keyed retained payloads. Pins are leases of a key, including while it loads. */
export class RetainedMap<K, V> {
  private readonly entries = new Map<K, { value: V; hold: RetainedReservation }>();
  private readonly pins = new Map<K, { count: number; release?: () => void }>();
  private readonly version = signal(0);
  private readonly selected = new Map<K, () => void>();

  constructor(private readonly budget: RetainedBudget, private readonly evicted?: (key: K, value: V) => void, private readonly visibleReads = false) {}

  get(key: K): V | undefined { this.version.value; return this.peek(key); }
  peek(key: K): V | undefined { return this.entries.get(key)?.value; }
  keys(): IterableIterator<K> { return this.entries.keys(); }
  observedKeys(): IterableIterator<K> { this.version.value; return this.keys(); }
  touch(key: K): void { this.entries.get(key)?.hold.touch(); }

  private evict(key: K): void {
    const old = this.entries.get(key);
    if (!old) return;
    this.entries.delete(key);
    this.version.value++;
    this.evicted?.(key, old.value);
  }

  set(key: K, value: V, bytes: number, strict?: boolean): boolean {
    return batch(() => {
      const existing = this.entries.get(key);
      if (existing) {
        if (!existing.hold.resize(bytes, strict)) return false;
        existing.value = value;
      } else {
        const pin = this.pins.get(key);
        const hold = this.budget.reserve(bytes, () => this.evict(key), this.visibleReads && pin !== undefined, this.visibleReads);
        if (!hold) return false;
        this.entries.set(key, { value, hold });
        if (pin) pin.release = hold.unpinInitial ?? hold.pin();
      }
      this.version.value++;
      return true;
    });
  }

  /** Replace the rows and transfer selection as one net admission. */
  setPinned(values: ReadonlyMap<K, { value: V; bytes: number }>, keys: ReadonlySet<K>): boolean {
    const warm: RetainedReservation[] = [], retire: RetainedReservation[] = [];
    for (const key of keys) {
      const entry = this.entries.get(key);
      if (entry && !this.pins.has(key)) warm.push(entry.hold);
    }
    for (const key of this.selected.keys()) {
      const entry = this.entries.get(key);
      if (entry && !keys.has(key) && this.pins.get(key)?.count === 1) retire.push(entry.hold);
    }
    const staged = [...values].map(([key, { value, bytes }]) => {
      if (!keys.has(key)) throw new Error("Expected a selected key");
      return { key, value, bytes, hold: this.entries.get(key)?.hold, evict: () => this.evict(key) };
    });
    return this.budget.replacePinned(staged, warm, retire, holds => {
      staged.forEach(({ key, value, hold }, i) => {
        const charged = holds[i]!;
        this.entries.set(key, { value, hold: charged });
        const pin = this.pins.get(key);
        if (pin && !hold) pin.release = charged.pin();
      });
      this.select(keys);
      if (staged.length) this.version.value++;
    });
  }

  delete(key: K): void {
    batch(() => {
      const entry = this.entries.get(key);
      if (!entry) return;
      this.entries.delete(key);
      entry.hold.release();
      const pin = this.pins.get(key);
      if (pin) pin.release = undefined;
      this.version.value++;
    });
  }

  pin(key: K): () => void {
    return batch(() => {
      const pin = this.pins.get(key) ?? { count: 0, release: this.entries.get(key)?.hold.pin() };
      this.pins.set(key, pin);
      pin.count++;
      let closed = false;
      return () => batch(() => {
        if (closed) return;
        closed = true;
        if (--pin.count || this.pins.get(key) !== pin) return;
        this.pins.delete(key);
        pin.release?.();
      });
    });
  }

  /** Reconcile one owner's set of visible keys before making anything cold. */
  select(keys: ReadonlySet<K>): void {
    batch(() => {
      for (const key of keys) if (!this.selected.has(key)) this.selected.set(key, this.pin(key));
      for (const [key, release] of this.selected) if (!keys.has(key)) {
        this.selected.delete(key);
        release();
      }
    });
  }

  clear(): void {
    batch(() => {
      for (const key of this.entries.keys()) this.delete(key);
      this.pins.clear();
      this.selected.clear();
    });
  }
}
