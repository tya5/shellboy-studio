import { describe, expect, it } from "vitest";
import { toolLabel, workRegions } from "../src";
import { fixtureModel } from "./fixture";
import { flush, settle } from "../../data/test/harness";

const turn = { kind: "turn", id: "turn", thread_id: "t", run_id: "r", state: "running" };

describe("bounded conversation work", () => {
  it("uses only the selected run's active shells and current messages", () => {
    const page = { items: [turn,
      { kind: "shell", id: "s", thread_id: "t", run_id: "r", execution_id: "s", state: "running", command_excerpt: "test", started_at: "2026-01-01T00:00:00Z" },
      { kind: "shell", id: "foreign", thread_id: "t", run_id: "old", execution_id: "foreign", state: "running" },
      { kind: "message", id: "m", thread_id: "t", message_id: "m", state: "held" },
      { kind: "message", id: "done", thread_id: "t", message_id: "done", state: "applied" },
    ], next_cursor: "more" };
    const regions = workRegions(page, new Map(), "Shell execution");
    expect(regions.running.map((r) => r.label)).toEqual(["test"]);
    expect(regions.pending.map((r) => r.id)).toEqual(["m"]);
    expect(regions.coverage).toBe("partial");
  });

  it("does not qualify a cursorless cut without unambiguous Run evidence in that cut", () => {
    const page = { items: [{ kind: "shell", id: "x", thread_id: "t", run_id: "r", execution_id: "x", state: "running" }] };
    expect(workRegions(undefined, new Map(), "Shell execution").coverage).toBe("unobserved");
    expect(workRegions(page, new Map(), "Shell execution")).toMatchObject({ running: [], coverage: "partial" });
    expect(workRegions({ items: [turn, ...page.items] }, new Map(), "Shell execution")).toMatchObject({ running: [{ id: "x" }], coverage: "complete" });
    expect(workRegions({ items: [turn, { ...turn, id: "other", run_id: "other" }, ...page.items] }, new Map(), "Shell execution")).toMatchObject({ running: [], coverage: "partial" });
    expect(workRegions({ items: [], next_cursor: "more" }, new Map(), "Shell execution").coverage).toBe("partial");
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
    expect(model.handle.value?.work.value.value?.items.map(item => item.kind === "message" ? item.message_id : item.id)).toEqual(["m", "other"]);
    const accepted = model.longReader.value?.acceptedView.current;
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
    expect(model.panelOperations.peek().get("m")).toMatchObject({ disposition: "failed", error: "already_admitted" });
    model.dispose();
  });
});
