import { computed, effect, signal, type Signal } from "@preact/signals-core";
import { Cancel, type Operations, type Outcome, type ShellboyData } from "../../data/src";
import { retainedStringBytes, type RetainedReservation } from "../../data/src/retained-budget";
import type { AppLaunchSpec } from "../../data/src/app-catalogue";

type Stamp = { owner: ReturnType<ShellboyData["owner"]["peek"]>; hint: number };
type Publication = { stamp: Stamp; out: Outcome<AppLaunchSpec> };
type Entry = { refs: number; result: Signal<Publication | undefined>; stop?: () => void; hold?: RetainedReservation };

/** One demand per mounted basename. A list hint retires the prior match before another can open. */
export class AppLinkResolutions {
  private entries = new Map<string, Entry>();
  private changed = signal(0);
  constructor(private ops: Operations, private data: ShellboyData) {}

  read(folder: string) {
    return computed(() => { this.changed.value; const entry = this.entries.get(folder); return entry?.refs ? entry.result.value?.out : undefined; });
  }

  retain(folder: string): () => void {
    let entry = this.entries.get(folder);
    if (!entry) {
      entry = { refs: 0, result: signal<Publication>() };
      this.entries.set(folder, entry);
      this.changed.value++;
    }
    const active = entry;
    if (++active.refs === 1) {
      this.changed.value++;
      active.hold?.release();
      active.hold = undefined;
      const watch = this.data.trackListHints();
      const stop = effect(() => {
        const owner = this.data.owner.value;
        const connection = this.data.connection.value;
        const hint = this.data.listHint.value;
        active.result.value = undefined;
        if (owner.state !== "connected" || connection !== "open") return;
        const cancel = new Cancel();
        void this.ops.appsResolveLink(folder, { cancel }).then(out => {
          if (!cancel.cancelled && this.data.owner.peek() === owner && this.data.connection.peek() === connection && this.data.listHint.peek() === hint) {
            active.result.value = { stamp: { owner, hint }, out };
          }
        });
        return () => cancel.cancel();
      });
      active.stop = () => { stop(); watch.close(); };
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--active.refs === 0) {
        active.stop?.();
        active.stop = undefined;
        const publication = active.result.peek();
        const evict = () => { this.entries.delete(folder); this.changed.value++; };
        // A gap in demand can miss a change; retain only as non-actionable data.
        if (publication) active.hold = this.data.retainedBudget.reserve(retainedStringBytes(folder) + retainedStringBytes(JSON.stringify(publication.out)), evict);
        if (!active.hold) evict();
      }
    };
  }

  qualifies(folder: string, result: Outcome<AppLaunchSpec>) {
    const found = this.entries.get(folder)?.result.peek();
    return !!this.entries.get(folder)?.refs && found?.out === result && found.stamp.owner === this.data.owner.peek() && found.stamp.hint === this.data.listHint.peek() && this.data.connection.peek() === "open";
  }
}
