// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
import "@preact/signals";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { details, settle } from "../../../data/test/harness";
import { Conversation } from "../screens/Conversation";

it("updates the running tail's work summary when another saved member arrives", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(db) {
    db.details.lead = details("lead", { run_id: "run-1", turn_id: "turn-1" });
    db.history.lead = [{ node_id: "first", kind: "reasoning_unavailable" }];
  } });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    await act(async () => { render(<FixtureConversation model={f.model} />, host); await settle(f.t, f.db); });
    const heading = () => [...host.querySelectorAll("summary")].find(node => node.textContent?.includes("reasoning step"));
    expect(heading()?.textContent).toContain("1 reasoning step");
    expect(heading()?.getAttribute("aria-label")).toContain("1 reasoning step");
    f.db.history.lead!.push({ node_id: "next", kind: "reasoning_unavailable" });
    await act(async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await settle(f.t, f.db); });
    expect(heading()?.textContent).toContain("2 reasoning steps");
    expect(heading()?.getAttribute("aria-label")).toContain("2 reasoning steps");
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
