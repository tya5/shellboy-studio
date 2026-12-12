// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { afterEach, expect, it, vi } from "vitest";
import { loadPrefs, type Prefs } from "../ui-core/src";
import { customThemes } from "./custom-themes";

const ready = { marine: { status: "ready", revision: "a".repeat(64), tokens: { accent: "#50cdfa", "size-control": "34px" } } };
const invalid = { marine: { status: "invalid", reason: "contrast:accent/bg" } };

function fixture(saved: Partial<Prefs> = {}) {
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({ theme: "light", ...saved }), write: () => {} }, [{ name: "console", themes: [{ name: "console" }, { name: "light" }] }]));
  const root = document.createElement("div");
  const set = (change: Partial<Prefs>) => { prefs.value = { ...prefs.value, ...change }; };
  const fetch = vi.fn();
  const source = { onmessage: (_: { data: string }) => {}, close: vi.fn() };
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("EventSource", class { constructor() { return source; } });
  const themes = customThemes(root, prefs, set);
  themes.connect();
  const publish = (sequence: number, files: unknown) => source.onmessage({ data: JSON.stringify({ sequence, files }) });
  const onRead = (value: unknown) => fetch.mockResolvedValue({ ok: true, json: async () => value });
  return { prefs, root, set, themes, publish, onRead, fetch };
}

afterEach(() => vi.unstubAllGlobals());

it("commits a preview only after the corresponding source publication", async () => {
  const { prefs, root, themes, publish, set, onRead } = fixture();
  publish(1, ready);
  expect(root.dataset.ds).toBe("light");
  themes.preview("marine");
  expect(root.style.getPropertyValue("--size-control")).toBe("34px");
  expect(prefs.value.customTheme).toBeUndefined();
  themes.cancel();
  expect(root.style.getPropertyValue("--size-control")).toBe("");
  themes.preview("marine");
  onRead({ sequence: 2, confirmed: true });
  await themes.select();
  expect(prefs.value.customTheme).toBeUndefined();
  publish(2, ready);
  expect(prefs.value).toMatchObject({ design: "console", theme: "light", customTheme: "marine" });
  publish(3, invalid);
  expect(themes.files.value).toEqual([{ id: "marine", ...invalid.marine }]);
  expect(root.style.getPropertyValue("--accent")).toBe("#50cdfa");
  set({ theme: "light", customTheme: undefined });
  expect(root.dataset.ds).toBe("light");
  expect(root.style.getPropertyValue("--accent")).toBe("");
});

it("ignores an older publication arriving after the source rejected a preview", async () => {
  const { prefs, root, themes, publish, onRead } = fixture();
  publish(1, ready);
  themes.preview("marine");
  onRead({ sequence: 3, confirmed: false });
  await themes.select();
  // A stale same-file snapshot would publish a different ready value if accepted.
  publish(2, { marine: { ...ready.marine, revision: "b".repeat(64) } });
  expect(themes.files.value).toEqual([{ id: "marine", ...ready.marine }]);
  publish(3, invalid);
  expect(prefs.value.customTheme).toBeUndefined();
  expect(themes.previewId.value).toBeUndefined();
  expect(themes.files.value).toEqual([{ id: "marine", ...invalid.marine }]);
  expect(root.dataset.ds).toBe("light");
});

it("invalidates the preview when the stream observes replacement before the receipt", async () => {
  const { prefs, root, themes, publish, onRead } = fixture({ customTheme: "marine" });
  publish(1, invalid);
  publish(2, ready);
  expect(root.dataset.ds).toBe("light");
  themes.preview("marine");
  onRead({ sequence: 3, confirmed: true });
  const selection = themes.select();
  publish(4, { marine: { ...ready.marine, revision: "b".repeat(64) } });
  await selection;
  expect(themes.previewId.value).toBeUndefined();
  expect(prefs.value.customTheme).toBe("marine");
  expect(root.dataset.ds).toBe("light");
});

it("retires an in-flight selection when the same file is previewed again", async () => {
  const { prefs, themes, publish, onRead, fetch } = fixture();
  publish(1, ready);
  themes.preview("marine");
  let respond!: (value: unknown) => void;
  const response = new Promise(resolve => { respond = resolve; });
  fetch.mockReturnValue(response);
  const retired = themes.select();
  themes.cancel();
  themes.preview("marine");
  respond({ ok: true, json: async () => ({ sequence: 2, confirmed: true }) });
  await retired;
  publish(2, ready);
  expect(prefs.value.customTheme).toBeUndefined();
  expect(themes.previewId.value).toBe("marine");
  fetch.mockRejectedValue(new Error("transport"));
  await themes.select();
  expect(themes.verificationFailed.value).toBe(true);
  expect(themes.unavailable.value).toBe(false);
  onRead({ sequence: 3, confirmed: true });
  await themes.select();
  publish(3, ready);
  expect(prefs.value.customTheme).toBe("marine");
});
