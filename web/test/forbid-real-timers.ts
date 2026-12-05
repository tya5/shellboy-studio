import { options } from "preact";
import { vi } from "vitest";

// Preact normally schedules passive effects after paint; tests have no paint.
options.requestAnimationFrame = queueMicrotask;

// Initialize Vitest's fake-clock adapter while it can probe native timer handles.
// No test executes with a fake clock unless it explicitly installs one.
vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
vi.useRealTimers();

// Vitest captures its runner timers before executing setup files. Fake timers
// replace these test-realm stubs, then restore them when the test restores time.
function forbid(name: string) {
  return () => { throw new Error(`${name} cannot use wall-clock time in tests; await an event or install a fake clock`); };
}

for (const name of ["setTimeout", "setInterval", "requestAnimationFrame", "requestIdleCallback"] as const) {
  if (name in globalThis) Object.defineProperty(globalThis, name, { value: forbid(name), configurable: true, writable: true });
}
Object.defineProperty(AbortSignal, "timeout", { value: forbid("AbortSignal.timeout"), configurable: true, writable: true });

// Module imports must not bypass the guarded global timers.
vi.mock("node:timers", async importOriginal => {
  const native = await importOriginal<typeof import("node:timers")>();
  const timers = {
    ...native,
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    clearInterval: (...args: Parameters<typeof clearInterval>) => globalThis.clearInterval(...args),
  };
  return { ...timers, default: timers };
});

vi.mock("node:timers/promises", async importOriginal => {
  const native = await importOriginal<typeof import("node:timers/promises")>();
  const timers = {
    ...native,
    setTimeout: forbid("timers/promises.setTimeout"),
    setInterval: forbid("timers/promises.setInterval"),
    scheduler: { yield: () => native.scheduler.yield(), wait: forbid("scheduler.wait") },
  };
  return { ...timers, default: timers };
});
