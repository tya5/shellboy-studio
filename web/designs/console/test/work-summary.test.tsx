// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { details, flush, settle, summary } from "../../../data/test/harness";
import { Conversation } from "../screens/Conversation";

it("updates the running tail's work summary when another saved member arrives", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(db) {
    db.details.lead = details("lead", { run_id: "run-1", turn_id: "turn-1" });
    db.history.lead = [{ node_id: "first", kind: "reasoning_unavailable" }];
  } });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    await act(async () => { render(<Conversation model={f.model} />, host); await settle(f.t, f.db); });
    const heading = () => [...host.querySelectorAll("summary")].find(node => node.textContent?.includes("reasoning step"));
    expect(heading()?.textContent).toContain("1 reasoning step");
    f.db.history.lead!.push({ node_id: "next", kind: "reasoning_unavailable" });
    await act(async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await settle(f.t, f.db); });
    expect(heading()?.textContent).toContain("2 reasoning steps");
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("cancels the outstanding count read when leaving the history window", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(db) {
    db.threads.other = summary("other");
    db.details.other = details("other");
    db.history.lead = Array.from({ length: 150 }, (_, n) => ({ node_id: `reason-${n}`, kind: "reasoning_unavailable" }));
  } });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    await act(async () => { render(<Conversation model={f.model} />, host); await flush(); });
    const calls = f.t.calls("history.window");
    const walk = calls.find(call => (call.args as { excerpt_chars?: number }).excerpt_chars === 0 && !f.db.answered.has(call.id));
    expect(walk).toBeDefined();
    expect(host.textContent).toContain("Counting…");
    await act(async () => { f.model.navigate({ view: "conversation", threadId: "other" }); await flush(); });
    expect(f.t.cancels()).toContain(walk!.id);
    expect(host.textContent).not.toContain("Counting…");
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
