// @vitest-environment happy-dom
// Studio #571: a delegated agent's tool (Core #729 `display`, no Shellboy execution) renders in the shared
// step view: one row per call, the call's own text, completed with no exit code once its result is saved,
// and the saved result read through history.read into the same output box a shell uses.
import "@preact/signals";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { settle } from "../../../data/test/harness";
import { Conversation } from "../screens/Conversation";

const descriptor = (id: string, name?: string) => name
  ? { call_id: id, call_id_state: "available", name, name_state: "available" }
  : { call_id: id, call_id_state: "available", name_state: "not_applicable" };
const call = (node: string, id: string, name: string, display: Record<string, string>) => ({ node_id: node, kind: "assistant_response",
  items: [{ kind: "tool_call", item_identity: `${id}-call`, execution_ids: [], descriptor: descriptor(id, name), detail_availability: "unavailable", display }] });
const result = (node: string, id: string) => ({ node_id: node, kind: "tool_result",
  items: [{ kind: "tool_result", item_identity: `${id}-result`, execution_ids: [], descriptor: descriptor(id), detail_availability: "unavailable" }] });

it("shows a delegated tool as one shared step with its saved output and no exit code", async () => {
  const { model, t, db } = await fixtureModel({ configure(db) {
    db.history.lead = [
      call("a1", "c1", "Bash", { description: "Find detail policy uses", argument_excerpt: "rg -n detail web" }), result("r1", "c1"),
      call("a2", "c2", "Read", { argument_excerpt: "/synthetic/src/history/items.rs" }), result("r2", "c2"),
    ] as never;
    db.bodies["r1"] = "web/a.ts:1: detailPolicy\nweb/b.ts:2: detailPolicy\nweb/c.ts:3: detailPolicy";
  } });
  model.toolStepChoices.value = new Map([["call:c1", true]]);
  const host = document.createElement("div"); document.body.append(host);
  try {
    act(() => render(<Conversation model={model} />, host)); await act(async () => { await settle(t, db); });
    await act(async () => { const work = host.querySelector<HTMLDetailsElement>("[data-work-group]")!; work.open = true; work.dispatchEvent(new Event("toggle")); await settle(t, db); });
    await act(async () => { await settle(t, db); });
    // One row per call: the saved result joined its call instead of adding a second row.
    expect(host.querySelectorAll('[data-tool-call-id="c1"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-tool-call-id="c2"]')).toHaveLength(1);
    const bash = host.querySelector('[data-tool-call-id="c1"]')!;
    expect(bash.querySelector("summary")?.textContent).toContain("Find detail policy uses");
    expect(bash.querySelector(".shell-step-command code")?.textContent).toBe("rg -n detail web");
    // Completed in the row heading from its saved result; no shell status, exit code or duration below.
    expect(bash.querySelector('summary [data-status="completed"]')).not.toBeNull();
    expect(bash.querySelector(".shell-step-facts")?.textContent).toBe("");
    expect(bash.textContent).not.toContain(model.t.peek()("details.exit"));
    expect(bash.querySelector("pre.log.boxed")?.textContent).toContain("web/c.ts:3: detailPolicy");
    expect(bash.querySelector('button[aria-label="Open execution details"]')).toBeNull();
    // The output comes from the saved result node, never from a shell read.
    expect(t.calls("history.read").map(c => (c.args as { node_id: string }).node_id)).toContain("r1");
    expect(t.calls("shell.read")).toEqual([]);
    // Without a description the title is the tool name, and the main argument is its command line.
    const read = host.querySelector('[data-tool-call-id="c2"]')!;
    expect(read.querySelector("summary")?.textContent).toContain("Read");
    expect(read.textContent).not.toContain("Execution content was not provided");
  } finally { render(null, host); host.remove(); model.dispose(); }
});
