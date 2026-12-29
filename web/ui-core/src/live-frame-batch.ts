import { batch } from "@preact/signals-core";
import type { Schedule } from "../../data/src/live";

/** One page frame, with at most one callback per admitted live source. */
export function liveFrameBatch(frame: (run: () => void) => () => void): Schedule {
  const pending = new Map<() => void, AbortSignal | undefined>();
  let cancelFrame: (() => void) | undefined;
  return (run, signal) => {
    if (signal?.aborted) return;
    pending.set(run, signal);
    signal?.addEventListener("abort", () => {
      pending.delete(run);
      if (!pending.size) { cancelFrame?.(); cancelFrame = undefined; }
    }, { once: true });
    cancelFrame ??= frame(() => {
      cancelFrame = undefined;
      const ready = [...pending];
      pending.clear();
      batch(() => { for (const [callback, lifetime] of ready) if (!lifetime?.aborted) callback(); });
    });
  };
}
