// @vitest-environment happy-dom
// The standalone App page has the same one owner of the preferences (Studio issue 611): it loads the stored theme
// and writes a theme change on top of the stored value.
import { expect, it } from "vitest";
import { loadPrefs, Preferences } from "../ui-core/src";
import { customThemes } from "./custom-themes";

const DESIGNS = [{ name: "console", themes: [{ name: "console" }, { name: "light" }] }];

it("the standalone App page loads the stored theme and stores the person's theme over the other page's fields", () => {
  let saved = JSON.stringify({ theme: "light", sidebarWidth: 300 });
  const store = { read: () => saved, write(value: string) { saved = value; } };
  const preferences = new Preferences(store, DESIGNS);
  const root = document.createElement("div");
  const themes = customThemes(root, preferences.value, change => preferences.update(change));
  expect(themes.frameTheme?.value).toEqual({ theme: "light" });
  expect(root.dataset.ds).toBe("light");
  saved = JSON.stringify({ ...JSON.parse(saved), sidebarClosedBands: ["all"] });
  themes.selectBuiltin("console");
  expect(root.dataset.ds).toBe("console");
  expect(loadPrefs(store, DESIGNS)).toMatchObject({ theme: "console", sidebarWidth: 300, sidebarClosedBands: ["all"] });
});
