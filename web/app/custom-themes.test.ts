// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { afterEach, expect, it, vi } from "vitest";
import { loadPrefs, type Prefs } from "../ui-core/src";
import { customThemes } from "./custom-themes";

const ready = { marine: { status: "ready", tokens: { accent: "#50cdfa", "size-control": "34px" } } };
const invalid = { marine: { status: "invalid", reason: "contrast:accent/bg" } };

function fixture(saved: Partial<Prefs> = {}) {
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({ theme: "light", ...saved }), write: () => {} }, [{ name: "console", themes: [{ name: "console" }, { name: "light" }] }]));
  const root = document.createElement("div");
  const set = (change: Partial<Prefs>) => { prefs.value = { ...prefs.value, ...change }; };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const themes = customThemes(root, prefs, set);
  const publish = (value: unknown) => {
    fetch.mockResolvedValue({ ok: true, json: async () => value });
    return themes.refresh();
  };
  return { prefs, root, set, themes, publish };
}

afterEach(() => vi.unstubAllGlobals());

it("discovers without adopting, previews without saving, and applies only on selection", async () => {
  const { prefs, root, themes, publish, set } = fixture();
  await publish(ready);
  expect(root.dataset.ds).toBe("light");
  themes.preview("marine");
  expect(root.style.getPropertyValue("--size-control")).toBe("34px");
  expect(prefs.value.customTheme).toBeUndefined();
  themes.cancel();
  expect(root.style.getPropertyValue("--size-control")).toBe("");
  themes.preview("marine");
  themes.select();
  expect(prefs.value).toMatchObject({ design: "console", theme: "light", customTheme: "marine" });
  await publish(invalid);
  expect(themes.files.value).toEqual([{ id: "marine", ...invalid.marine }]);
  expect(root.style.getPropertyValue("--accent")).toBe("#50cdfa");
  set({ theme: "light", customTheme: undefined });
  expect(root.dataset.ds).toBe("light");
  expect(root.style.getPropertyValue("--accent")).toBe("");
});

it("falls back on an invalid saved file without switching when a replacement appears", async () => {
  const { root, publish } = fixture({ customTheme: "marine" });
  await publish(invalid);
  expect(root.dataset.ds).toBe("light");
  await publish(ready);
  expect(root.dataset.ds).toBe("light");
});
