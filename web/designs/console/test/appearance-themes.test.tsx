// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { loadPrefs, type Prefs, type ThemeCatalogue } from "../../../ui-core/src";
import { AppearanceChoices } from "../screens/Appearance";
import { domPublication } from "../../../test-support/dom-publication";
import { DESIGNS } from "../../registry";
import { customThemes } from "../../../app/custom-themes";
import { createLayoutFiles } from "../../../app/layout-files";
import { admitConsoleLayout } from "../layout";

it("offers built-ins, custom selection, and a file-specific rejection in Appearance", async () => {
  const { model, data } = await fixtureModel({ lang: "en" });
  const host = document.body.appendChild(document.createElement("div"));
  const designs = [{ name: "console", title: "Console", themes: [{ name: "console", title: "Console" }, { name: "light", title: "Light" }, { name: "terminal", title: "Terminal" }] }];
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, designs));
  const updatePrefs = (change: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...change(prefs.value) }; };
  updatePrefs(() => ({ customTheme: "marine" }));
  const appliedId = signal<string>();
  const catalogue = signal<ThemeCatalogue>({ status: "loading" });
  const rejection = signal<{ id: string; reason: string } | undefined>({ id: "marine", reason: "missing" });
  const customThemes = {
    catalogue, appliedId, rejection, verifying: signal(false),
    refresh: async () => {}, closeCatalogue: () => {},
    select: async (id: string) => { updatePrefs(() => ({ customTheme: id })); appliedId.value = id; rejection.value = undefined; },
    selectBuiltin: (theme: string) => { updatePrefs(() => ({ theme, customTheme: undefined })); appliedId.value = undefined; },
  };
  const context = { model, prefs, designs, updatePrefs, customThemes, submitToken: async () => false };
  const t = model.t.value;
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
  const files = () => host.querySelector<HTMLElement>(`section[aria-label="${t("settings.themeFiles")}"]`)!;
  // A file row: its single-choice button (absent when it cannot be chosen), its error line, and whether it is the chosen file.
  const row = (name: string) => {
    const element = files().querySelector<HTMLElement>(`[data-panel-row-id="file:${name}"]`);
    const choice = element?.querySelector<HTMLButtonElement>("button") ?? undefined;
    const error = element?.nextElementSibling?.getAttribute("role") === "alert" ? element.nextElementSibling.textContent : undefined;
    return element && { choice, pressed: choice?.getAttribute("aria-pressed"), name: choice?.textContent, error, chosen: element.dataset.rowSelected === "true",
      check: !!element.querySelector(".panel-list-choice svg"), chevron: !!element.querySelector(".panel-list-chevron") };
  };
  try {
    act(() => render(<AppearanceChoices context={context} />, host));
    expect(button("Console")?.getAttribute("aria-pressed")).toBe("true");
    expect(files().dataset.sectionState).toBe("loading");
    // A refused restore of a file the catalogue does not list keeps a row with the reason and no choice.
    act(() => { catalogue.value = { status: "complete", files: [] }; });
    expect(row("marine")).toMatchObject({ choice: undefined, error: t("settings.themeMissingFile"), chosen: false });
    act(() => { catalogue.value = { status: "complete", files: [
      { id: "marine", status: "ready", revision: "a".repeat(64) },
      { id: "washed", status: "invalid", reason: "contrast:fg/bg" },
    ] }; });
    expect(row("washed")).toMatchObject({ choice: undefined, error: t("settings.themeContrast", { pair: "fg/bg" }), chosen: false });
    expect(row("marine")).toMatchObject({ pressed: "false", name: "marine", error: t("settings.themeMissingFile"), check: false, chevron: false });
    await act(async () => { row("marine")!.choice!.click(); });
    expect(row("marine")).toMatchObject({ pressed: "true", name: "marine", error: undefined, chosen: true, check: true, chevron: false });
    expect(files().querySelector('[aria-current]')).toBeNull();
    for (const next of [
      { status: "failed" },
      { status: "complete", files: [] },
      { status: "complete", files: [{ id: "marine", status: "invalid", reason: "format" }] },
    ] satisfies ThemeCatalogue[]) {
      act(() => { catalogue.value = next; });
      expect(row("marine")).toMatchObject({ choice: undefined, chosen: true });
    }
    expect(row("marine")?.error).toBe(t("settings.themeFormat"));
    act(() => button("Terminal")!.click());
    expect(row("marine")).toMatchObject({ choice: undefined, chosen: false, error: t("settings.themeFormat") });
    expect(prefs.value).toMatchObject({ design: "console", theme: "terminal", customTheme: undefined });
    expect(button("Terminal")?.getAttribute("aria-pressed")).toBe("true");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

// A refresh in flight or a failed re-read is not a display state (#202): the rows the last scan listed stay, as the same
// elements, under the Section's stale state, for both theme files and layout files (the real owners, a stubbed bridge).
it("keeps the listed theme and layout files as the same rows when a re-read fails", async () => {
  const { model, data } = await fixtureModel({ lang: "en" });
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS));
  const updatePrefs = (change: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...change(prefs.value) }; };
  const themes = customThemes(document.documentElement, prefs, updatePrefs);
  const layouts = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);
  const revision = "d".repeat(64);
  let fail = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string) => fail ? new Response(null, { status: 503 })
    : input === "/themes" ? Response.json({ alpha: { status: "ready", revision }, beta: { status: "ready", revision }, gamma: { status: "invalid", reason: "format" } })
    : Response.json({ one: revision, two: revision, three: null })));
  const t = model.t.value;
  const section = (title: string) => host.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
  const rows = (title: string) => [...section(title)?.querySelectorAll<HTMLElement>("[data-panel-row-id]") ?? []];
  const listed = () => [rows(t("settings.themeFiles")).length, rows(t("layout.setting")).length];
  const context = { model, prefs, updatePrefs, designs: DESIGNS, customThemes: themes, layoutFiles: layouts, submitToken: async () => false };
  try {
    const scanned = domPublication(host, () => listed()[0] === 3 && listed()[1] === 4);
    try { act(() => render(<AppearanceChoices context={context} searchable />, host)); await scanned.promise; } finally { scanned.dispose(); }
    const before = { themes: rows(t("settings.themeFiles")), layouts: rows(t("layout.setting")) };
    expect(before.themes.map(row => row.textContent)).toEqual(["alpha", "beta", expect.stringContaining("gamma")]);
    expect(before.layouts.map(row => row.textContent)).toEqual([t("layout.defaultChoice"), "one", "two", expect.stringContaining("three")]);
    fail = true;
    await act(async () => { await themes.refresh(); await layouts.refresh(); });
    expect(section(t("settings.themeFiles"))?.dataset.sectionState).toBe("stale");
    expect(section(t("layout.setting"))?.dataset.sectionState).toBe("stale");
    // The same elements, not re-created rows, and every one still offers its choice.
    expect(rows(t("settings.themeFiles"))).toEqual(before.themes);
    rows(t("settings.themeFiles")).forEach((row, i) => expect(row).toBe(before.themes[i]));
    rows(t("layout.setting")).forEach((row, i) => expect(row).toBe(before.layouts[i]));
    expect(rows(t("layout.setting"))).toHaveLength(4);
    expect(before.themes.slice(0, 2).map(row => row.querySelector("button")?.textContent)).toEqual(["alpha", "beta"]);
    expect(before.layouts.slice(0, 3).map(row => row.querySelector("button")?.textContent)).toEqual([t("layout.defaultChoice"), "one", "two"]);
  } finally { act(() => render(null, host)); host.remove(); themes.closeCatalogue(); layouts.closeCatalogue(); model.dispose(); data.stop(); vi.unstubAllGlobals(); }
});
