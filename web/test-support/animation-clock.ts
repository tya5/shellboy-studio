import { installMountedClock } from "../test/mounted-clock";
import { vi } from "vitest";

/** Manually deliver an animation boundary when frame scheduling is the behavior under test. */
export function animationClock() {
  installMountedClock();
  let next = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    pending.set(++next, callback);
    return next;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => pending.delete(id));
  return {
    get pending() { return pending.size; },
    deliver(timestamp = 0) {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback(timestamp);
    },
  };
}
