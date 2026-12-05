import { afterEach, vi } from "vitest";

let ownsClock = false;

export function installMountedClock() {
  if (vi.isFakeTimers()) return;
  vi.useFakeTimers({ toFake: [
    "setTimeout", "clearTimeout", "setInterval", "clearInterval",
    "requestAnimationFrame", "cancelAnimationFrame",
  ] });
  ownsClock = true;
}

afterEach(() => {
  if (!ownsClock) return;
  ownsClock = false;
  vi.useRealTimers();
});
