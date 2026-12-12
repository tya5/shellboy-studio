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
  const rejection = signal<string | undefined>("missing");
  const customThemes = {
    catalogue, appliedId, rejection, verifying: signal(false),
    refresh: async () => {}, closeCatalogue: () => {},
    select: async (id: string) => { setPrefs({ customTheme: id }); appliedId.value = id; rejection.value = undefined; },
    selectBuiltin: (theme: string) => { setPrefs({ theme, customTheme: undefined }); appliedId.value = undefined; },
  };
  const context = { model, prefs, designs, setPrefs, customThemes, submitToken: async () => false };
  const t = model.t.value;
  const statuses = () => [...host.querySelectorAll('[role="status"]')].map(row => row.textContent);
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
  try {
    act(() => render(<AppearanceChoices context={context} />, host));
    expect(button("Console")?.getAttribute("aria-pressed")).toBe("true");
    expect(button("marine")).toBeUndefined();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(t("settings.themeMissingFile"));
    act(() => { catalogue.value = { status: "complete", files: [
      { id: "marine", status: "ready", revision: "a".repeat(64), tokens: {} },
      { id: "washed", status: "invalid", reason: "contrast:fg/bg" },
    ] }; });
    expect([...host.querySelectorAll('[role="status"]')].some(row => row.textContent?.includes(t("settings.themeContrast", { pair: "fg/bg" })))).toBe(true);
    expect(button("washed")).toBeUndefined();
    expect(button("marine")?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { button("marine")!.click(); });
    expect(button("marine")?.getAttribute("aria-pressed")).toBe("true");
    const appliedStatus = t("settings.themeApplied", { name: "marine" });
    expect(statuses()).not.toContain(appliedStatus);
    for (const next of [
      { status: "loading" },
      { status: "failed" },
      { status: "complete", files: [] },
      { status: "complete", files: [{ id: "marine", status: "invalid", reason: "format" }] },
    ] satisfies ThemeCatalogue[]) {
      act(() => { catalogue.value = next; });
      expect(statuses()).toContain(appliedStatus);
      expect(button("marine")).toBeUndefined();
    }
    expect(statuses().some(status => status?.includes(t("settings.themeFormat")))).toBe(true);
    act(() => button("Terminal")!.click());
    expect(statuses()).not.toContain(appliedStatus);
    expect(prefs.value).toMatchObject({ design: "console", theme: "terminal", customTheme: undefined });
    expect(button("Terminal")?.getAttribute("aria-pressed")).toBe("true");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
