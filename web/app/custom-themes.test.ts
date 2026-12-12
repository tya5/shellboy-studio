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
  vi.stubGlobal("fetch", fetch);
  const themes = customThemes(root, prefs, set);
  const reply = (value: unknown) => fetch.mockResolvedValue({ ok: true, json: async () => value });
  return { prefs, root, set, themes, reply, fetch };
}

afterEach(() => vi.unstubAllGlobals());

it("reads on demand, previews without saving, and retains the applied theme on rejection", async () => {
  const { prefs, root, themes, reply, fetch } = fixture();
  expect(fetch).not.toHaveBeenCalled();
  reply(ready);
  await themes.refresh();
  expect(root.dataset.ds).toBe("light");
  themes.preview("marine");
  expect(root.style.getPropertyValue("--size-control")).toBe("34px");
  expect(prefs.value.customTheme).toBeUndefined();
  reply({ ...ready.marine, status: "confirmed" });
  await themes.select();
  expect(prefs.value).toMatchObject({ design: "console", theme: "light", customTheme: "marine" });
  themes.preview("marine");
  reply({ status: "rejected", reason: "contrast:accent/bg" });
  await themes.select();
  expect(themes.files.value).toEqual([{ id: "marine", ...invalid.marine }]);
  expect(themes.rejection.value).toBe("contrast:accent/bg");
  expect(root.style.getPropertyValue("--accent")).toBe("#50cdfa");
});

it("validates a saved selection at startup and never adopts a replacement on refresh", async () => {
  const { root, themes, reply } = fixture({ customTheme: "marine" });
  reply({ status: "rejected", reason: "missing" });
  await themes.restore();
  expect(themes.rejection.value).toBe("missing");
  expect(root.dataset.ds).toBe("light");
  reply(ready);
  await themes.refresh();
  expect(root.dataset.ds).toBe("light");
});

it("retires a selection when the same row is previewed again", async () => {
  const { prefs, themes, reply, fetch } = fixture();
  reply(ready);
  await themes.refresh();
  themes.preview("marine");
  let respond!: (value: unknown) => void;
  fetch.mockReturnValue(new Promise(resolve => { respond = resolve; }));
  const retired = themes.select();
  themes.cancel();
  themes.preview("marine");
  respond({ ok: true, json: async () => ({ ...ready.marine, status: "confirmed" }) });
  await retired;
  expect(prefs.value.customTheme).toBeUndefined();
  expect(themes.previewId.value).toBe("marine");
  fetch.mockRejectedValue(new Error("transport"));
  await themes.select();
  expect(themes.verificationFailed.value).toBe(true);
  expect(themes.unavailable.value).toBe(false);
  reply({ ...ready.marine, status: "confirmed" });
  await themes.select();
  expect(prefs.value.customTheme).toBe("marine");
});
