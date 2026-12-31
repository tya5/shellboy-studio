import { routeEntryState, type Route } from "../ui-core/src/route";

type Entry = { back?: unknown } | null;

/**
 * What a history entry keeps beside its address: its route's own state, and `back`, whether a Studio screen comes before
 * it. The entry is the one owner of that fact, so it lasts through a reload; without the mark there is no way back.
 */
export class HistoryEntries {
  private leaving = false;
  constructor(private readonly history: Pick<History, "state" | "pushState" | "replaceState" | "back">, private readonly replaceAddress: (hash: string) => void) {}

  get state(): unknown { try { return this.history.state; } catch { return null; } }
  private get mark(): unknown { return (this.state as Entry)?.back; }
  private put(mode: "push" | "replace", state: object, hash?: string): void {
    try { this.history[`${mode}State`](state, "", hash); } catch {
      // The address alone; where that is refused too, it stays.
      if (mode === "replace" && hash !== undefined) try { this.replaceAddress(hash); } catch { /* It stays. */ }
    }
  }

  /** An entry is shown. Without a mark it is new: the start of a page load, or a link followed inside the page. */
  arrive(load = false): void {
    this.leaving = false;
    if (typeof this.mark !== "boolean") this.put("replace", { ...this.state as object | null, back: !load });
  }

  /** A replacement inherits the mark of the entry it replaces. */
  write(route: Route, hash: string, mode: "push" | "replace"): void {
    this.put(mode, { ...routeEntryState(route), back: mode === "push" || this.mark === true }, hash);
  }

  /** Goes to the screen before this one; false when there is none. A second press while the browser is on its way does nothing. */
  back(): boolean {
    if (this.mark !== true) return false;
    if (!this.leaving) { this.leaving = true; this.history.back(); }
    return true;
  }
}
