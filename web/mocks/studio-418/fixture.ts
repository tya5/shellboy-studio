import { signal } from "@preact/signals-core";
import { mount } from "../../designs/console";
import { DESIGNS } from "../../designs/registry";
import { type Prefs } from "../../ui-core/src";
import { fixtureModel } from "../../ui-core/test/fixture";

const { model } = await fixtureModel({ route: "conversation", threadId: "lead", configure: db => {
  const turn = "search-review";
  const exec = "exec-1";
  const request = "Improve history search and verify the changes.";
  db.history.lead = [
    { ...db.history.lead[0], node_id: "request", items: [{ kind: "text", item_identity: "request-text", text: request, text_complete: true }] },
    { node_id: "plan", kind: "assistant_response", provenance: { turn_id: turn }, items: [
      { kind: "text", item_identity: "plan-text", text: "I will inspect the query path, then run the focused search tests.", text_complete: true },
    ] },
    { node_id: "test", kind: "assistant_response", provenance: { turn_id: turn },
      items: [{ kind: "tool_call", item_identity: "test-call", execution_ids: [exec] }],
      executions: [{ execution_id: exec, kind: "shell", state: "exited", command_excerpt: "cargo test history::search" }] },
    { node_id: "progress", kind: "assistant_response", provenance: { turn_id: turn }, items: [
      { kind: "text", item_identity: "progress-text", text: "The storage review is complete. I am checking how recent matches are ranked next.", text_complete: true },
    ] },
  ];
} });
const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
mount(document.getElementById("app")!, {
  model, designs: DESIGNS, prefs,
  setPrefs: change => { prefs.value = { ...prefs.value, ...change }; },
  submitToken: async () => false,
});
