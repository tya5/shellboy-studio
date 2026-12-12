// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { loadPrefs, type Prefs, type ThemeFile } from "../../../ui-core/src";
import { AppearanceChoices } from "../screens/Appearance";

it("offers built-ins, custom preview and selection, and a file-specific rejection in Appearance", async () => {
  const { model, data } = await fixtureModel({ lang: "en" });
  const host = document.body.appendChild(document.createElement("div"));
  const designs = [{ name: "console", title: "Console", themes: [{ name: "console", title: "Console" }, { name: "light", title: "Light" }, { name: "terminal", title: "Terminal" }] }];
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, designs));
  const setPrefs = (change: Partial<Prefs>) => { prefs.value = { ...prefs.value, ...change }; };
  const previewId = signal<string>();
  const customThemes = {
    files: signal<ThemeFile[]>([{ id: "marine", status: "ready", revision: "a".repeat(64), tokens: {} }, { id: "washed", status: "invalid", reason: "contrast:fg/bg" }]),
    refresh: async () => {}, rejection: signal<string>(), unavailable: signal(false), verifying: signal(false), verificationFailed: signal(false), previewId,
      preview: (id: string) => { previewId.value = id; },
    cancel: () => { previewId.value = undefined; },
    select: async () => { setPrefs({ customTheme: previewId.value }); previewId.value = undefined; },
  };
  const context = { model, prefs, designs, setPrefs, customThemes, submitToken: async () => false };
  const t = model.t.value;
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
  try {
    act(() => render(<AppearanceChoices context={context} />, host));
    expect(host.querySelector('[role="status"]')?.textContent).toContain(t("settings.themeContrast", { pair: "fg/bg" }));
    expect(button("washed")).toBeUndefined();
    act(() => button("marine")!.click());
    expect(prefs.value.customTheme).toBeUndefined();
    act(() => button(t("settings.themeUse"))!.click());
    expect(button("marine")?.getAttribute("aria-pressed")).toBe("true");
    act(() => button("Terminal")!.click());
    expect(prefs.value).toMatchObject({ design: "console", theme: "terminal", customTheme: undefined });
    expect(button("Terminal")?.getAttribute("aria-pressed")).toBe("true");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
