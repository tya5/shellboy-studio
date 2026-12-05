import type { DesignScheduler } from "../ui-core/src/design";

const cancelNothing = () => {};
export const idleScheduler: DesignScheduler = { timeout: () => cancelNothing, frame: () => cancelNothing };

export function manualScheduler() {
  let now = 0;
  const timers = new Map<() => void, number>();
  const frames = new Set<(timestamp: number) => void>();
  const scheduler: DesignScheduler = {
    timeout(callback, ms) {
      const work = () => callback();
      timers.set(work, now + ms);
      return () => { timers.delete(work); };
    },
    frame(callback) {
      const work = (timestamp: number) => callback(timestamp);
      frames.add(work);
      return () => { frames.delete(work); };
    },
  };
  return {
    scheduler,
    get pendingTimeouts() { return timers.size; },
    get pending() { return frames.size; },
    deliver(timestamp = now) {
      for (const frame of [...frames]) if (frames.delete(frame)) frame(timestamp);
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, at]) => at <= end).sort((a, b) => a[1] - b[1])[0];
        if (!next) break;
        const [work, at] = next;
        now = at;
        timers.delete(work);
        work();
      }
      now = end;
    },
  };
}
