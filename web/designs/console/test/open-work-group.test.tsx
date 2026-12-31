// @vitest-environment happy-dom
// Studio #747: what a person opened stays open until they close it, for as long as the Conversation is bound.
// Work group choices are kept under what the group holds, so a Turn that goes on never closes it.
import "@preact/signals";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { domPublication } from "../../../test-support/dom-publication";
import { Icon } from "../system/components/Icon";
import { FixtureConversation } from "./mounted-conversation-fixture";

const ask = { node_id: "u1", kind: "user", provenance: { sender: { kind: "human" } }, items: [{ kind: "text", item_identity: "ask", text: "Run the checks.", text_complete: true }] };
const started = { node_id: "n-start", kind: "event", provenance: { notification: { kind: "turn_started" } } };
const descriptor = (id: string, name?: string) => name ? { call_id: id, call_id_state: "available", name, name_state: "available" } : { call_id: id, call_id_state: "available", name_state: "not_applicable" };
const call = (node: string, id: string, name = "shell", executionIds: string[] = []) => ({ node_id: node, kind: "assistant_response", items: [{ kind: "tool_call", item_identity: `${id}-call`, execution_ids: executionIds, descriptor: descriptor(id, name), detail_availability: executionIds.length ? "execution_linked" : "unavailable" }] });
const result = (node: string, id: string) => ({ node_id: node, kind: "tool_result", items: [{ kind: "tool_result", item_identity: `${id}-result`, execution_ids: [], descriptor: descriptor(id), detail_availability: "unavailable" }] });
const answer = { node_id: "a-end", kind: "assistant_response", items: [{ kind: "text", item_identity: "reply", text: "All checks passed.", text_complete: true }] };

async function running() {
  let revision = 1;
  const f = await fixtureModel({ ownerResponds: () => true, configure(db) { db.history.lead = [ask, started] as never; db.historyRevisions.lead = revision; } });
  const host = document.createElement("div"); document.body.append(host);
  const group = () => host.querySelector<HTMLDetailsElement>("[data-work-group]");
  const heading = () => group()?.querySelector("summary")?.textContent ?? "";
  const shown = async (visible: () => boolean, act_?: () => void) => {
    const published = domPublication(host, visible);
    try { if (act_) act(act_); await published.promise; } finally { published.dispose(); }
  };
  /** A saved node: Core's next History revision and its change. */
  const save = (nodes: unknown[], visible: () => boolean) => {
    f.db.history.lead = nodes as never; f.db.historyRevisions.lead = ++revision;
    return shown(visible, () => f.t.push({ t: "changed", thread_ids: ["lead"], config_changed: false, list: false }));
  };
  /** Core ends the Turn: the Thread is no longer running, and the status row says so. */
  const end = () => {
    f.db.threads.lead = { ...f.db.threads.lead!, state: "completed", activity: "completed" };
    return shown(() => !host.textContent!.includes("Running tools") && host.textContent!.includes("No activity"),
      () => f.t.push({ t: "changed", thread_ids: ["lead"], config_changed: false, list: true }));
  };
  const press = (open: boolean) => shown(() => group()!.open === open, () => { const g = group()!; g.open = open; g.dispatchEvent(new Event("toggle")); });
  await shown(() => heading().includes("1 notification") && host.textContent!.includes("Running tools"), () => render(<FixtureConversation model={f.model} />, host));
  const stop = () => { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); };
  return { f, host, group, heading, shown, save, end, press, stop };
}
const row = (host: HTMLElement, node: string) => host.querySelector(`[data-work-group] [data-node="${node}"]`);
const rows = (host: HTMLElement) => [...host.querySelectorAll("[data-work-group] [data-node]")].map(element => element.getAttribute("data-node"));

it("keeps the running Turn's opened group open, with the same rows, while the Turn goes on, ends and its answer arrives", async () => {
  const m = await running();
  const glyph = document.createElement("div");
  render(<Icon role="work.terminal" />, glyph);
  const terminal = () => row(m.host, "a1")?.querySelector(".work-element-row__icon svg")?.innerHTML;
  const linked = { ...call("a1", "c1", "shell", ["exec-check"]), executions: [{ execution_id: "exec-check", kind: "shell", state: "exited", exit_code: 0, description: "Check the report" }] };
  try {
    await m.press(true);
    expect(rows(m.host)).toEqual(["n-start"]);
    // The Turn's first call is saved: its tool now heads the group.
    await m.save([ask, started, call("a1", "c1")], () => !!row(m.host, "a1")?.querySelector(".work-element-row__content")?.textContent);
    expect(row(m.host, "a1")?.querySelector(".work-element-row__content")?.textContent).toBe("Shell execution");
    expect(terminal()).toBe(glyph.querySelector("svg")?.innerHTML);
    expect(m.group()!.open).toBe(true);
    expect(rows(m.host)).toEqual(["n-start", "a1"]);
    // Its result is saved before a different tool is called.
    const saved = [ask, started, call("a1", "c1"), result("r1", "c1")];
    await m.save(saved, () => !!row(m.host, "a1")?.querySelector('[data-status="completed"]'));
    const read = call("a2", "c2", "Read");
    await m.save([...saved, read], () => row(m.host, "a2")?.querySelector(".work-element-row__content")?.textContent === "Read");
    expect(m.group()!.open).toBe(true);
    expect(rows(m.host)).toEqual(["n-start", "a1", "a2"]);
    // The Turn ends.
    await m.end();
    expect(m.group()!.open).toBe(true);
    expect(rows(m.host)).toEqual(["n-start", "a1", "a2"]);
    // The answer arrives.
    await m.save([...saved, read, answer], () => m.host.textContent!.includes("All checks passed."));
    expect(m.group()!.open).toBe(true);
    expect(rows(m.host)).toEqual(["n-start", "a1", "a2"]);
    // The linked execution description replaces the call label.
    await m.save([ask, started, linked, result("r1", "c1"), read, answer], () => row(m.host, "a1")?.textContent?.includes("Check the report") === true);
  } finally { render(null, glyph); m.stop(); }
});

it("keeps a group the person closed closed while the Turn goes on, ends and its answer arrives", async () => {
  const m = await running();
  try {
    await m.press(true);
    await m.press(false);
    await m.save([ask, started, call("a1", "c1")], () => m.heading().includes("1 tool"));
    expect(m.group()!.open).toBe(false);
    await m.save([ask, started, call("a1", "c1"), result("r1", "c1"), call("a2", "c2")], () => m.heading().includes("2 tools"));
    expect(m.group()!.open).toBe(false);
    await m.end();
    expect(m.group()!.open).toBe(false);
    await m.save([ask, started, call("a1", "c1"), result("r1", "c1"), call("a2", "c2"), answer], () => m.host.textContent!.includes("All checks passed."));
    expect(m.group()!.open).toBe(false);
  } finally { m.stop(); }
});

it("shows a group as the person left it when its history leaves the held range and comes back", async () => {
  const m = await running();
  try {
    await m.press(true);
    await m.save([ask], () => m.group() === null);
    await m.save([ask, started], () => m.heading().includes("1 notification"));
    expect(m.group()!.open).toBe(true);
  } finally { m.stop(); }
});
