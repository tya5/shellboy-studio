import { signal } from "@preact/signals-core";
import { mount } from "../../designs/console";
import { DESIGNS } from "../../designs/registry";
import { parseRoute, type Prefs } from "../../ui-core/src";
import { fixtureModel } from "../../ui-core/test/fixture";

const lang = new URLSearchParams(location.search).get("lang") === "ja" ? "ja" : "en";
document.documentElement.lang = lang;
if (!location.hash) history.replaceState(null, "", "#/settings/general");
const { model } = await fixtureModel({ route: "settings", section: "general", lang });
const prefs = signal<Prefs>({ design: "console", theme: "console", lang, weights: { cached: 0.1, output: 5 } });
const applyHash = () => model.applyRoute(parseRoute(location.hash));
addEventListener("hashchange", applyHash);
applyHash();
mount(document.getElementById("app")!, {
  model, designs: DESIGNS, prefs,
  updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; },
  submitToken: async () => false,
});
