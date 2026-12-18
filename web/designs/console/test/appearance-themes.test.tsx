// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { loadPrefs, type Prefs, type ThemeCatalogue } from "../../../ui-core/src";
import { AppearanceChoices } from "../screens/Appearance";

it("offers built-ins, custom selection, and a file-specific rejection in Appearance", async () => {
  const { model, data } = await fixtureModel({ lang: "en" });
  const host = document.body.appendChild(document.createElement("div"));
  const designs = [{ name: "console", title: "Console", themes: [{ name: "console", title: "Console" }, { name: "light", title: "Light" }, { name: "terminal", title: "Terminal" }] }];
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, designs));
  const setPrefs = (change: Partial<Prefs>) => { prefs.value = { ...prefs.value, ...change }; };
  setPrefs({ customTheme: "marine" });
  const appliedId = signal<string>();
  const catalogue = signal<ThemeCatalogue>({ status: "loading" });
  const rejection = signal<{ id: string; reason: string } | undefined>({ id: "marine", reason: "missing" });
  const customThemes = {
    catalogue, appliedId, rejection, verifying: signal(false),
    refresh: async () => {}, closeCatalogue: () => {},
    select: async (id: string) => { setPrefs({ customTheme: id }); appliedId.value = id; rejection.value = undefined; },
    selectBuiltin: (theme: string) => { setPrefs({ theme, customTheme: undefined }); appliedId.value = undefined; },
  };
  const context = { model, prefs, designs, setPrefs, customThemes, submitToken: async () => false };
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
