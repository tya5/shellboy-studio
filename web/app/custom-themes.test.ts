// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { afterEach, expect, it, vi } from "vitest";
import { loadPrefs, type PrefChange, type Prefs } from "../ui-core/src";
import { customThemes } from "./custom-themes";

const ready = { marine: { status: "ready", revision: "a".repeat(64) } };
const confirmed = { status: "confirmed", base: "light", revision: ready.marine.revision, tokens: { accent: "#50cdfa", "size-control": "34px" } };

function fixture(saved: Partial<Prefs> = {}) {
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({ theme: "console", ...saved }), write: () => {} }, [{ name: "console", themes: [{ name: "console" }, { name: "light" }] }]));
  const root = document.createElement("div");
  const set = (change: PrefChange) => { prefs.value = { ...prefs.value, ...change(prefs.value) }; };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const themes = customThemes(root, prefs, set);
  const reply = (value: unknown) => fetch.mockResolvedValue({ ok: true, json: async () => value });
  return { prefs, root, set, themes, reply, fetch };
}

afterEach(() => vi.unstubAllGlobals());

it("applies only after exact validation and keeps the last applied theme on rejection", async () => {
  const { prefs, root, themes, reply, fetch } = fixture();
  expect(fetch).not.toHaveBeenCalled();
  reply(ready);
  await themes.refresh();
  const respond = reserve(fetch, request => expect(request).toEqual({ id: "marine", revision: ready.marine.revision }));
  const selecting = themes.select("marine");
  expect(root.dataset.ds).toBe("console");
  expect(themes.appliedId.value).toBeUndefined();

  respond(confirmed);
  await selecting;
  expect(themes.appliedId.value).toBe("marine");
  expect(root.dataset.ds).toBe("light");
  expect(themes.frameTheme?.value).toEqual({ theme: "light", tokens: confirmed.tokens });
  expect(prefs.value).toMatchObject({ design: "console", theme: "console", customTheme: "marine" });
  reply({ status: "rejected", reason: "changed" });
  await themes.select("marine");
  expect(themes.rejection.value).toEqual({ id: "marine", reason: "changed" });
  expect(root.style.getPropertyValue("--accent")).toBe("#50cdfa");
  expect(root.dataset.ds).toBe("light");
  themes.selectBuiltin("console");
  expect(root.dataset.ds).toBe("console");
  expect(root.style.getPropertyValue("--accent")).toBe("");
  expect(themes.frameTheme?.value).toEqual({ theme: "console" });
});

function reserve(fetch: ReturnType<typeof vi.fn>, check?: (request: unknown) => void) {
  let respond!: (value: unknown) => void;
  const response = new Promise(resolve => { respond = resolve; });
  fetch.mockImplementation((url: string, request: RequestInit) => {
    if (check && url === "/themes/verify") check(JSON.parse(String(request.body)));
    return response;
  });
  return (value: unknown) => respond({ ok: true, json: async () => value });
}

it("keeps a restore rejection through catalogue reads and until a successful selection", async () => {
  const { root, themes, reply, fetch } = fixture({ theme: "light", customTheme: "marine" });
  reply({ status: "rejected", reason: "missing" });
  await themes.restore();
  expect(themes.rejection.value).toEqual({ id: "marine", reason: "missing" });
  expect(root.dataset.ds).toBe("light");
  const respond = reserve(fetch);
  const refresh = themes.refresh();
  expect(themes.catalogue.value.status).toBe("loading");
  expect(themes.rejection.value).toEqual({ id: "marine", reason: "missing" });
  respond(ready);
  await refresh;
  expect(themes.catalogue.value.status).toBe("complete");
  // A later read keeps the listed files until its own result replaces them.
  const again = reserve(fetch);
  const reread = themes.refresh();
  expect(themes.catalogue.value).toEqual({ status: "complete", files: expect.any(Array) });
  again(ready);
  await reread;
  expect(themes.appliedId.value).toBeUndefined();
  expect(themes.rejection.value).toEqual({ id: "marine", reason: "missing" });
  const confirm = reserve(fetch);
  const selecting = themes.select("marine");
  expect(themes.rejection.value).toEqual({ id: "marine", reason: "missing" });
  confirm(confirmed);
  await selecting;
  expect(themes.rejection.value).toBeUndefined();
  expect(themes.appliedId.value).toBe("marine");
});

it("does not apply a late custom result after selecting a built-in", async () => {
  const { prefs, root, themes, reply, fetch } = fixture();
  reply(ready);
  await themes.refresh();
  const respond = reserve(fetch);
  const retired = themes.select("marine");
  themes.selectBuiltin("console");
  respond(confirmed);
  await retired;
  expect(root.dataset.ds).toBe("console");
  expect(root.style.getPropertyValue("--size-control")).toBe("");
  expect(prefs.value.customTheme).toBeUndefined();
  expect(themes.appliedId.value).toBeUndefined();
});
