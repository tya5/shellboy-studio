// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { LoginStartup } from "../screens/LoginStartup";

const host = document.createElement("div");
const t = translator("en");
function startupRequests() {
  const queue: { method: string; arrive: (options: RequestInit) => void; response: Promise<unknown> }[] = [];
  const fetch = vi.fn((url: string, options: RequestInit) => {
    const next = queue.shift();
    expect(url).toBe("/login-startup");
    expect(options.method ?? "GET").toBe(next?.method);
    if (!next) throw new Error("Unexpected startup request");
    next.arrive(options);
    return next.response;
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, request(method = "GET") {
    let arrive!: (options: RequestInit) => void;
    let respond!: (value: unknown) => void;
    const arrived = new Promise<RequestInit>(resolve => { arrive = resolve; });
    const response = new Promise(resolve => { respond = resolve; });
    queue.push({ method, arrive, response });
    return { arrived, async answer(state: string) {
      const body = new Promise<void>(consumed => respond({ ok: true, json: () => {
        consumed();
        return { state, refused: false };
      } }));
      await act(async () => { await body; });
    } };
  } };
}
const toggle = () => host.querySelector<HTMLButtonElement>("[role=switch]");
afterEach(() => { act(() => render(null, host)); vi.unstubAllGlobals(); });

it.each([
  ["on", "true", "Enabled by the OS."], ["off", "false", "Not registered."],
  ["unknown", null, "Couldn’t verify startup status"],
  ["unavailable", null, "Available only from a supported local Studio launcher"],
  ["no_desktop_launcher", null, "Linux has no Studio desktop launcher"],
])("renders OS startup state %s without inferring Off", async (state, checked, status) => {
  const { request, fetch } = startupRequests();
  const initial = request();
  act(() => render(<LoginStartup t={t} />, host));
  await initial.arrived;
  await initial.answer(state);
  expect(host.querySelector("[role=status]")?.textContent).toContain(status);
  expect(toggle()?.getAttribute("aria-checked") ?? null).toBe(checked);
  if (checked !== null) {
    expect(toggle()?.querySelector(".setting-switch-track")).not.toBeNull();
    expect(toggle()?.getAttribute("aria-describedby")).toBe(host.querySelector("[role=status]")?.id);
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps the verified setting until mutation readback, and rereads on returning", async () => {
  const { request, fetch } = startupRequests();
  const initial = request();
  act(() => render(<LoginStartup t={t} />, host));
  await initial.arrived;
  await initial.answer("off");
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  const write = request("POST");
  act(() => toggle()?.click());
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect([toggle()?.getAttribute("aria-disabled"), toggle()?.getAttribute("aria-busy")]).toEqual(["true", "true"]);
  expect(await write.arrived).toMatchObject({ method: "POST", body: '{"enabled":true}' });
  await write.answer("on");
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  const reread = request();
  act(() => { window.dispatchEvent(new Event("focus")); });
  await reread.arrived;
  await reread.answer("off");
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("does not cancel or restart a pending read on window focus", async () => {
  const { request, fetch } = startupRequests();
  const initial = request();
  act(() => render(<LoginStartup t={t} />, host));
  const { signal } = await initial.arrived;
  act(() => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("focus")); });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(signal?.aborted).toBe(false);
  await initial.answer("on");
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  const reread = request();
  act(() => { window.dispatchEvent(new Event("focus")); });
  const { signal: pendingSignal } = await reread.arrived;
  expect(fetch).toHaveBeenCalledTimes(2);
  act(() => render(null, host));
  expect(pendingSignal?.aborted).toBe(true);
});
