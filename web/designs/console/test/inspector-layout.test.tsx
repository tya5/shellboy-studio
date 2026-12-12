// @vitest-environment happy-dom

import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { details, pendingReply, settle, summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { ConversationInspectorParts } from "../screens/Conversation";
import type { InspectorPart } from "../screens/inspector-layout";

import { InspectorTab, conversationInspectorLayout, type ThreadPart } from "../screens/inspector-layout";

it("passes an exact Thread context to independently ordered parts", () => {
  const host = document.createElement("div");
  const owner = { endpoint: "fixture" };
  const context = { owner, threadId: "thread-b" };
  const part = (name: string): ThreadPart => ({ context }) => {
    return <p>{name}: {context.threadId}</p>;
  };
  const parts = { work: part("Work"), "direct-children": part("Direct children") };
  act(() => render(<InspectorTab context={context} sections={conversationInspectorLayout.work} parts={parts} />, host));
  expect([...host.querySelectorAll("p")].map(row => row.textContent)).toEqual(["Work: thread-b", "Direct children: thread-b"]);
  act(() => render(<InspectorTab context={context} sections={["direct-children"]} parts={parts} />, host));
  expect(host.textContent).toBe("Direct children: thread-b");
  act(() => render(null, host));
});

const sectionFacts = {
  "for-you": "Exact human decision",
  "thread-requests": "Exact Thread request",
  work: "Exact lead execution",
  "direct-children": "Exact direct child",
  outputs: "exact-attachment.txt",
  usage: "75%",
  settings: "/fixture/exact-settings",
  automation: "Exact context command",
} satisfies Record<InspectorPart, string>;

it.each(Object.entries(sectionFacts) as [InspectorPart, string][])("renders %s independently with exact-context data", async (part, fact) => {
  const f = await fixtureModel({ threadId: "lead", realPending: true, capabilities: ["attachment.list.page", "thread.settings"], configure(db) {
    db.threads.other = summary("other", { title: "Thread B", has_children: true });
    db.threads.child = summary("child", { title: "Exact direct child", parent_thread_id: "other" });
    db.details.other = details("other", { cwd: "/fixture/exact-settings", run_id: "run-1", pending_replies: { owed_by: { count: 1, exact: true }, asked_by: { count: 1, exact: true } } });
    db.replies = [pendingReply("human", "other", { kind: "name", name: "human" }, "Exact human decision"),
      pendingReply("peer", "child", { kind: "thread", thread_id: "other" }, "Exact Thread request")];
    db.work.other = [{ kind: "shell", id: "one", execution_id: "one", thread_id: "other", run_id: "run-1", state: "running" }];
    db.shells.other = [{ execution_id: "one", state: "running", description: "Exact lead execution" }];
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command === "attachment.list") return { ok: true, result: { items: [{ attachment_id: "attachment", source_node_id: "node", thread_id: "other", path: "/fixture/exact-attachment.txt", kind: "file", delivery_status: "applied", selected: true, managed: false }] } };
      if (call.command === "context.list") return { ok: true, result: { thread_id: "other", items: [{ name: "Exact context command", command: "echo context", timeout_ms: 500 }] } };
      if (call.command === "usage.get" && (call.args as {thread_id?: string}).thread_id === "other") return { ok: true, result: {
        thread_id: "other", coverage: { scope_complete: true }, model_attempts: { completed: { count: 1,
          input_tokens: { known_sum: 400, overflow: false, unknown_count: 0 }, cached_tokens: { known_sum: 300, overflow: false, unknown_count: 0 }, output_tokens: { known_sum: 20, overflow: false, unknown_count: 0 },
        } } } };
      return answer(call);
    };
  } });
  const host = document.createElement("div");
  const context = f.data.threadContext("other");
  const runtime = { model: f.model, visible: true, shown: true, jumpQueued() {}, artifactPlatform: undefined,
    disclosure: { kind: "info" as const, key: 1 } };
  const draw = (scope = context) => act(() => render(
    <ConversationInspectorParts context={scope} sections={[part]} runtime={runtime} />, host));
  try {
    draw();
    await act(async () => { await settle(f.t, f.db); });
    expect(host.textContent).toContain(fact);
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    for (const [other, otherFact] of Object.entries(sectionFacts)) {
      if (other !== part && other !== "direct-children" && !(part === "settings" && other === "automation")) expect(host.textContent).not.toContain(otherFact);
    }
    expect(!!host.querySelector('[data-panel-row-id="child"]')).toBe(part === "direct-children");
    draw({ ...context, owner: { ...context.owner } });
    expect(host.textContent).toBe("");
    draw(f.data.threadContext("lead"));
    expect(host.textContent).not.toContain(fact);
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it.each([
  ["for-you", "Question from B child", "Question from A child"],
  ["direct-children", "B child", "A child"],
] as const)("renders %s for a populated nonselected Thread", async (part, expected, unrelated) => {
  const f = await fixtureModel({ realPending: true, configure(db) {
    db.threads.lead!.has_children = true;
    db.threads.other = summary("other", { title: "Thread B", has_children: true });
    db.threads.childA = summary("childA", { title: "A child", parent_thread_id: "lead" });
    db.threads.childB = summary("childB", { title: "B child", parent_thread_id: "other" });
    db.replies = [
      pendingReply("ask-a", "childA", { kind: "name", name: "human" }, "Question from A child"),
      pendingReply("ask-b", "childB", { kind: "name", name: "human" }, "Question from B child"),
    ];
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() {}, artifactPlatform: undefined };
  const context = f.data.threadContext("other");
  try {
    act(() => render(<ConversationInspectorParts context={context} sections={[part]} runtime={runtime} />, host));
    await act(async () => { await settle(f.t, f.db); });
    expect(host.textContent).toContain(expected);
    expect(host.textContent).not.toContain(unrelated);
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");

  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("switches the standalone Usage lease to B while Conversation A stays selected", async () => {
  const f = await fixtureModel({ configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command === "usage.get" && (call.args as { thread_id?: string }).thread_id === "other") {
        return { ok: true, result: { thread_id: "other", coverage: { scope_complete: true }, model_attempts: { completed: {
          count: 1,
          input_tokens: { known_sum: 400, overflow: false, unknown_count: 0 },
          cached_tokens: { known_sum: 100, overflow: false, unknown_count: 0 },
          output_tokens: { known_sum: 20, overflow: false, unknown_count: 0 },
        } } } };
      }
      return answer(call);
    };
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() {}, artifactPlatform: undefined,
    disclosure: { kind: "info" as const, key: 1 } };
  const draw = (id: string) => act(() => render(
    <ConversationInspectorParts context={f.data.threadContext(id)} sections={["usage"]} runtime={runtime} />, host));
  try {
    draw("lead");
    await act(async () => { await settle(f.t, f.db); });
    expect(host.textContent).toContain("75%");
    draw("other");
    expect(host.textContent).not.toContain("75%");
    await act(async () => { await settle(f.t, f.db); });
    expect(host.textContent).toContain("25%");
    expect(host.textContent).not.toContain("75%");
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});
