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
  themes.watch();
  const publish = (value: unknown) => source.onmessage({ data: JSON.stringify(value) });
  const onRead = (value: unknown) => fetch.mockResolvedValue({ ok: true, json: async () => value });
  return { prefs, root, set, themes, publish, onRead };
}

afterEach(() => vi.unstubAllGlobals());

it("discovers without adopting and commits a preview only after a current revision read", async () => {
  const { prefs, root, themes, publish, set, onRead } = fixture();
  publish(ready);
  expect(root.dataset.ds).toBe("light");
  themes.preview("marine");
  expect(root.style.getPropertyValue("--size-control")).toBe("34px");
  expect(prefs.value.customTheme).toBeUndefined();
  themes.cancel();
  expect(root.style.getPropertyValue("--size-control")).toBe("");
  themes.preview("marine");
  onRead(ready);
  await themes.select();
  expect(prefs.value).toMatchObject({ design: "console", theme: "light", customTheme: "marine" });
  publish(invalid);
  expect(themes.files.value).toEqual([{ id: "marine", ...invalid.marine }]);
  expect(root.style.getPropertyValue("--accent")).toBe("#50cdfa");
  set({ theme: "light", customTheme: undefined });
  expect(root.dataset.ds).toBe("light");
  expect(root.style.getPropertyValue("--accent")).toBe("");
});

it("rejects a file changed before selecting, even before its event arrives", async () => {
  const { prefs, root, themes, publish, onRead } = fixture();
  publish(ready);
  themes.preview("marine");
  onRead(invalid);
  await themes.select();
  expect(prefs.value.customTheme).toBeUndefined();
  expect(themes.previewId.value).toBeUndefined();
  expect(themes.files.value).toEqual([{ id: "marine", ...invalid.marine }]);
  expect(root.dataset.ds).toBe("light");
});

it("invalidates an active preview on publication and does not switch when a replacement appears", () => {
  const { root, themes, publish } = fixture({ customTheme: "marine" });
  publish(invalid);
  expect(root.dataset.ds).toBe("light");
  publish(ready);
  expect(root.dataset.ds).toBe("light");
  themes.preview("marine");
  publish({ marine: { ...ready.marine, revision: "b".repeat(64) } });
  expect(themes.previewId.value).toBeUndefined();
  expect(root.dataset.ds).toBe("light");
});
