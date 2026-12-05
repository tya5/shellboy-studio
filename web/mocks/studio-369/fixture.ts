import { signal } from "@preact/signals-core";
import { mount } from "../../designs/console";
import { DESIGNS } from "../../designs/registry";
import { type Prefs } from "../../ui-core/src";
import { fixtureModel } from "../../ui-core/test/fixture";
import "./proposal.css";

const params = new URLSearchParams(location.search);
const section = params.get("section") === "general" ? "general" : "index";
const lang = params.get("lang") === "ja" ? "ja" : "en";
document.documentElement.lang = lang;
if (params.get("variant") === "after") document.documentElement.dataset.proposal = "setting-value";
history.replaceState(null, "", `#/settings/${section}`);
const values = {
  default_connection: "local", default_model: "chat-model",
  embedding: { connection: "local", model: "embed-model" },
  connections: { local: { api: "responses", base_url: "https://fixture.invalid/v1" } },
  indexing: { auto_history: false, auto_kinds: ["user", "summary"] },
};
const side = { present: true, content_hash: "mock-config", valid: true, error: null, values, redacted_fields: [] };
const { model } = await fixtureModel({ route: "settings", section, lang, capabilities: ["config.edit"], configure(db) {
  const answer = db.answer.bind(db);
  db.answer = call => call.command === "config.get" ? { ok: true, result: { file: side, loaded: side, differs: false } } : answer(call);
} });
const prefs = signal<Prefs>({ design: "console", theme: "console", lang, weights: { cached: 0.1, output: 5 } });
mount(document.getElementById("app")!, {
  model, designs: DESIGNS, prefs,
  setPrefs: change => { prefs.value = { ...prefs.value, ...change }; },
  submitToken: async () => false,
});
