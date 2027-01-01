import { describe, expect, it } from "vitest";
import { threadWork, toolLabel, type ThreadWorkInputs } from "../src";
import { fixtureModel } from "./fixture";
import { flush, settle } from "../../data/test/harness";

const workRegions = (page: NonNullable<ThreadWorkInputs["read"]>["value"], shells: ThreadWorkInputs["shells"], shellSummary: string) =>
  threadWork({ read: page ? { value: page } : undefined, shells, shellSummary, connected: true });
const turn = { kind: "turn", id: "turn", thread_id: "t", run_id: "r", state: "running" };

describe("bounded conversation work", () => {
  it("uses Thread-owned active shells and current messages", () => {
    const page = { items: [turn,
      { kind: "shell", id: "s", thread_id: "t", run_id: "r", execution_id: "s", state: "running", command_excerpt: "test", started_at: "2026-01-01T00:00:00Z" },
      { kind: "shell", id: "foreign", thread_id: "t", run_id: "old", execution_id: "foreign", state: "running" },
      { kind: "message", id: "m", thread_id: "t", message_id: "m", state: "held" },
      { kind: "message", id: "done", thread_id: "t", message_id: "done", state: "applied" },
    ], next_cursor: "more" };
    const regions = workRegions(page, new Map(), "Shell execution");
    expect(regions.running.map((r) => r.label)).toEqual(["test", "Shell execution"]);
    expect(regions.pending.map((r) => r.id)).toEqual(["m"]);
    expect(regions.coverage).toBe("partial");
  });

  it("derives coverage from the accepted page, not Run or Turn evidence", () => {
    const shell = { kind: "shell", id: "x", thread_id: "t", execution_id: "x", state: "running" };
    expect(workRegions(undefined, new Map(), "Shell execution").coverage).toBe("unobserved");
    expect(workRegions({ items: [shell] }, new Map(), "Shell execution")).toMatchObject({ running: [{ id: "x" }], coverage: "complete" });
    expect(workRegions({ items: [shell], next_cursor: "more" }, new Map(), "Shell execution")).toMatchObject({ running: [{ id: "x" }], coverage: "partial" });
  });

  it("lists the calls of an external agent as the running step, and counts what the owner left out (#765)", () => {
    const calls = { calls: [{ id: "c", name: "Bash", received_at: "2026-01-01T00:00:01Z" }], omitted: 0, exact: true };
    const work = (input: Partial<ThreadWorkInputs>) => threadWork({ read: { value: { items: [] } }, shells: new Map(), shellSummary: "", connected: true, modelStep: {}, ...input });
    expect(work({})).toMatchObject({ modelStep: {}, running: [], count: { count: 1, exact: true } });
    expect(work({ calls })).toMatchObject({ running: [{ label: "Bash", call: true }], count: { count: 1, exact: true }, runningCount: { count: 1, exact: true } });
    expect(work({ calls }).modelStep).toBeUndefined();
    expect(work({ calls, read: { value: { items: [], next_cursor: "more" } } }).runningCount).toEqual({ count: 1, exact: false });
    // Calls run although none of them fit in the list: the step is theirs, not the model's.
    const unlisted = work({ calls: { calls: [], omitted: 2, exact: true } });
    expect(unlisted).toMatchObject({ running: [], count: { count: 2, exact: true }, runningCount: { count: 2, exact: true } });
    expect(unlisted.modelStep).toBeUndefined();
    // A call before the first Work page: nobody said there are more.
    expect(work({ calls, read: undefined })).toMatchObject({ state: "ready", count: { count: 1, exact: true }, held: { state: "loading", count: undefined } });
    // The owner left this Thread out of its list: no call is known, and there may be one.
    const unknown = { calls: [], omitted: 0, exact: false };
    expect(work({ calls: unknown })).toMatchObject({ modelStep: {}, count: { count: 1, exact: false }, runningCount: { count: 0, exact: false }, held: { count: { count: 0, exact: true } } });
    expect(work({ calls: unknown, modelStep: undefined })).toMatchObject({ state: "partial", held: { state: "empty" } });
  });

  it("uses descriptions before commands and falls back to the shell start time", () => {
    expect(toolLabel("  inspect files  ", "ls")).toBe("inspect files");
    expect(toolLabel("  ", "ls")).toBe("ls");
    const page = { items: [turn, { kind: "shell", id: "x", thread_id: "t", run_id: "r", execution_id: "x", state: "running", description: "Inspect files", command_excerpt: "ls" }] };
    const shells = new Map([["x", { execution_id: "x", state: "running", description: "Wrong shell-page label", command_excerpt: "wrong", started_at: "2026-01-01T00:00:00Z" }]]);
    expect(workRegions(page, shells, "Shell execution").running[0]).toMatchObject({ label: "Inspect files", startedAt: "2026-01-01T00:00:00Z" });
  });

  it("reads a bounded page only while viewing and follows hints", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    db.bodies.m = "Hello pending message";
    db.work.lead = [{ kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "held" }];
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await settle(t, db);
    expect(model.work.value.pending.map((r) => r.id)).toEqual(["m"]);
    expect(model.work.value.pending.map((r) => r.label)).toEqual(["Hello pending message"]);
    const calls = t.calls("status");
    expect(calls.at(-1)?.args).toMatchObject({ thread_id: "lead", limit: 200 });
    db.work.lead = [];
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await settle(t, db);
    expect(model.work.value.pending).toEqual([]);
    model.dispose();
  });
  it("keeps the last status observation when the saved conversation arrives first", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    db.bodies.m = "Delivered message";
    db.work.lead = [
      { kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "held" },
      { kind: "message", id: "other", message_id: "other", thread_id: "lead", state: "accepted" },
    ];
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await settle(t, db);
    expect(model.work.value.pending.map((r) => r.id)).toEqual(["m", "other"]);
    db.history.lead!.push({ node_id: "m", kind: "user", provenance: { sender: { kind: "model", thread_id: "source" } }, items: [
      { kind: "text", item_identity: "first", text: "Delivered message", text_complete: true },
      { kind: "text", item_identity: "second", text: "Additional saved text", text_complete: true },
    ], execution_count: 0 });
    let heldWork: ReturnType<typeof t.calls>[number] | undefined;
    const normalOnCall = t.onCall;
    t.onCall = call => {
      if (call.command === "status" && (call.args as { thread_id?: string }).thread_id === "lead") heldWork = call;
      else normalOnCall?.(call);
    };
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await flush();
    for (const call of t.calls().filter(c => !db.answered.has(c.id) && c.id !== heldWork?.id)) {
      db.answered.add(call.id); const response = db.answer(call);
      if (response.ok) t.ok(call.id, response.result); else t.ownerError(call.id, response.code);
    }
    await flush();
    expect(model.binding.value?.handle?.work.value.value?.items.map(item => item.kind === "message" ? item.message_id : item.id)).toEqual(["m", "other"]);
    const accepted = model.binding.value?.longReader.value?.acceptedView.current;
    expect(accepted?.displayPlan?.entries.some(entry => entry.item.source.nodeId === "m")).toBe(true);
    expect(model.conversation.value.some((row) => row.type === "message" && row.text === "Delivered message")).toBe(true);
    expect(model.work.value.pending.map((r) => r.id)).toEqual(["other"]);
    expect(heldWork).toBeDefined();
    db.work.lead = [
      { kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "held" },
      { kind: "message", id: "other", message_id: "other", thread_id: "lead", state: "accepted" },
    ];
    const workResponse = db.answer(heldWork!); if (workResponse.ok) t.ok(heldWork!.id, workResponse.result); else t.ownerError(heldWork!.id, workResponse.code);
    await flush();
    expect(model.work.value.pending.map((r) => r.id)).toEqual(["other"]);
    model.dispose();
  });
  it("reads no more than eight pending bodies", async () => {
    const { model, t, db } = await fixtureModel();
    db.work.lead = Array.from({ length: 12 }, (_, n) => ({ kind: "message", id: `m${n}`, message_id: `m${n}`, thread_id: "lead", state: "held" }));
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await settle(t, db);
    expect(t.calls("history.read")).toHaveLength(8);
    expect(t.calls("history.read").every((call) => (call.args as {limit_bytes: number}).limit_bytes === 1024)).toBe(true);
    model.dispose();
  });
  it("uses the cancellation receipt's per-message outcome", async () => {
    const { model, t } = await fixtureModel({configure(db) {
      db.work.lead = [{ kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "held" }];
    }});
    const result = model.runPanelOperation("m", { kind: "cancel", target: "pending" });
    await flush();
    const call = t.calls("message.cancel").at(-1)!;
    expect(call.args).toEqual({ message_ids: ["m"] });
    t.ok(call.id, { items: [{ message_id: "m", outcome: "already_admitted" }] });
    await result;
    expect(model.panelOperations.peek().get("m")).toMatchObject({ disposition: "failed", error: { key: "inbox.withdrawNotAccepted" } });
    model.dispose();
  });
});

// Studio 558 test 10: the status row and the Work tab show the same start for a running item. Both read the
// Thread's one threadWork result, whose start is the item's own, else the Thread's shell row (panelReads).
describe("one Work projection per Thread", () => {
  it("starts a running item from its own time, else the Thread's shell row, once for every reader", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
      db.work.lead = [
        { kind: "shell", id: "a", thread_id: "lead", run_id: "run-1", execution_id: "a", state: "running", command_excerpt: "npm test" },
        { kind: "shell", id: "b", thread_id: "lead", run_id: "run-1", execution_id: "b", state: "running", command_excerpt: "cargo test", started_at: "2026-01-01T00:00:05Z" },
      ];
      db.shells.lead = [
        { execution_id: "a", state: "running", started_at: "2026-01-01T00:00:01Z" },
        { execution_id: "b", state: "running", started_at: "2026-01-01T00:00:09Z" },
      ];
    } });
    try {
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(t, db);
      const shellRows = model.binding.value!.handle.panelReads.shellRows.value;
      expect(shellRows.get("a")?.started_at).toBe("2026-01-01T00:00:01Z");
      expect(model.work.value.running.map(row => [row.id, row.startedAt])).toEqual([["a", "2026-01-01T00:00:01Z"], ["b", "2026-01-01T00:00:05Z"]]);
      // The Work tab of the selected Thread reads this same result (Conversation.tsx projectInspectorActivity).
      expect(threadWork({ read: model.binding.value?.handle!.work.value, shells: shellRows, shellSummary: "Shell execution", connected: true }).running)
        .toEqual(model.work.value.running);
    } finally { model.dispose(); }
  });
});

// Studio 585: held messages are in send order, the order Core delivers them (`created_at`, then rowid),
// though the Work page arrives newest activity first.
describe("held messages in send order", () => {
  const message = (id: string, created_at?: string) => ({ kind: "message", id, thread_id: "t", message_id: id, state: "held", excerpt: id, ...(created_at ? { created_at } : {}) });
  it("orders the held rows oldest first from Core's created_at, whatever the page order", () => {
    // Core's page: latest activity first. Fractions vary in length, as chrono's to_rfc3339 writes them.
    const page = { items: [
      message("third", "2026-12-19T09:00:01.5+00:00"),
      message("unkeyed"),
      message("second", "2026-12-19T09:00:01.25+00:00"),
      message("first", "2026-12-19T09:00:01.000000007+00:00"),
    ] };
    const work = threadWork({ read: { value: page }, shells: new Map(), shellSummary: "Shell execution", connected: true });
    expect(work.held.rows.map(row => row.id)).toEqual(["first", "second", "third", "unkeyed"]);
    // One order for every reader: the Work tab's Pending rows are the held rows.
    expect(work.pending).toBe(work.held.rows);
  });
});
