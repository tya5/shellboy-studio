import { computed, effect, signal, type Signal } from "@preact/signals-core";
import { Cancel, type Operations, type Outcome, type ShellboyData } from "../../data/src";
import type { AppLaunchSpec } from "../../data/src/app-catalogue";

type Stamp = { owner: ReturnType<ShellboyData["owner"]["peek"]>; hint: number };
type Publication = { stamp: Stamp; out: Outcome<AppLaunchSpec> };
type Entry = { refs: number; result: Signal<Publication | undefined>; stop(): void };

/** One demand per mounted basename. A list hint retires the prior match before another can open. */
export class AppLinkResolutions {
  private entries = new Map<string, Entry>();
  private changed = signal(0);
  constructor(private ops: Operations, private data: ShellboyData) {}

  read(folder: string) {
    return computed(() => { this.changed.value; return this.entries.get(folder)?.result.value?.out; });
  }

  retain(folder: string): () => void {
    let entry = this.entries.get(folder);
    if (!entry) {
      const result = signal<Publication>();
      const stop = effect(() => {
        const owner = this.data.owner.value;
        const connection = this.data.connection.value;
        // Core artifact mutations report their owning Thread as changed. The bridge projects
        // those changes (and resync) to the same owner-wide list hint used by Apps.
        const hint = this.data.listHint.value;
        result.value = undefined;
        if (owner.state !== "connected" || connection !== "open") return;
        const cancel = new Cancel();
        void this.ops.appsResolveLink(folder, { cancel }).then(out => {
          if (!cancel.cancelled && this.data.owner.peek() === owner && this.data.connection.peek() === connection && this.data.listHint.peek() === hint) result.value = { stamp: { owner, hint }, out };
        });
        return () => cancel.cancel();
      });
      entry = { refs: 0, stop, result };
      this.entries.set(folder, entry);
      this.changed.value++;
    }
    entry.refs++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--entry.refs === 0) {
        entry.stop();
        this.entries.delete(folder);
        this.changed.value++;
      }
    };
  }

  qualifies(folder: string, result: Outcome<AppLaunchSpec>) {
    const found = this.entries.get(folder)?.result.peek();
    return found?.out === result && found.stamp.owner === this.data.owner.peek() && found.stamp.hint === this.data.listHint.peek() && this.data.connection.peek() === "open";
  }
}
