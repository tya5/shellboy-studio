// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

it("blocks real timers in the test realm", () => {
  const timeout = globalThis.setTimeout;
  expect(() => timeout(() => {}, 10)).toThrow(/wall-clock/);
  expect(() => window.setInterval(() => {}, 10)).toThrow(/wall-clock/);
  expect(() => window.requestAnimationFrame(() => {})).toThrow(/wall-clock/);
  expect(() => AbortSignal.timeout(10)).toThrow(/wall-clock/);
});

it("lets an explicit fake clock drive product timers and restores the guard", () => {
  vi.useFakeTimers();
  try {
    const deliver = vi.fn();
    setTimeout(deliver, 10);
    expect(deliver).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(deliver).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
  expect(() => setTimeout(() => {}, 10)).toThrow(/wall-clock/);
});

it("guards imported Node timer APIs as well", async () => {
  const timers = await import("timers");
  const promises = await import("node:timers/promises");
  expect(() => timers.setTimeout(() => {}, 10)).toThrow(/wall-clock/);
  expect(() => promises.setTimeout(10)).toThrow(/wall-clock/);
  expect(() => promises.scheduler.wait(10)).toThrow(/wall-clock/);
});


it("leaves the global guard active after an ordinary mount", async () => {
  const { h } = await import("preact");
  const { render } = await import("./mounted-render");
  const host = document.createElement("div");
  try {
    render(h("p", {}, "mounted"), host);
    expect(host.textContent).toBe("mounted");
    expect(vi.isFakeTimers()).toBe(false);
    expect(() => setTimeout(() => {}, 10)).toThrow(/wall-clock/);
  } finally { render(null, host); }
});
