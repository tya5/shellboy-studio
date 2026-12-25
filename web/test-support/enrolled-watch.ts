import { signal } from "@preact/signals-core";
import type { EnrolledRequest } from "../data/src/enrolled-transport";
import type { TimerApi } from "../data/src/transport";

export class WatchClock implements TimerApi {
  private readonly pending = new Map<object, { fn(): void; ms: number }>();
  private readonly revision = signal(0);
  private changed() { this.revision.value = this.revision.peek() + 1; }
  set(fn: () => void, ms: number) { const id = {}; this.pending.set(id, { fn, ms }); this.changed(); return id; }
  clear(id: unknown) { if (this.pending.delete(id as object)) this.changed(); }
  fire(ms: number) {
    const next = [...this.pending].find(([, timer]) => timer.ms === ms);
    if (!next) throw new Error(`No pending watch timer for ${ms}ms`);
    this.pending.delete(next[0]);
    this.changed();
    next[1].fn();
  }
  get delays() { this.revision.value; return [...this.pending.values()].map(timer => timer.ms); }
}

export const watchReady = (owner: string, cursor = "baseline") => ({ owner, state: "ready", page: {
  cursor, reset: false, reconcile: false, thread_ids: [] as string[],
} });

// Fixtures that don't exercise the change route nevertheless start with an admitted watch.
export function watchBaseline(owner: string, request: EnrolledRequest): EnrolledRequest {
  const ready: EnrolledRequest = (path, body, signal) => path === "changes" && (body as { cursor?: string }).cursor === undefined
    ? Promise.resolve(watchReady(owner)) : request(path, body, signal);
  ready.watchDenial = request.watchDenial;
  return ready;
}
