import { signalArrival } from "../../test-support/signal-arrival";
import { DEFAULT_RETAINED_BYTES } from "../../data/src/retained-budget";
import { HistoryBodies } from "../src/history-bodies";
import { computed, effect } from "@preact/signals-core";
import { describe, expect, it, vi } from "vitest";
import { connected, flush, settle, summary } from "../../data/test/harness";
import { fixtureModel, fixturePendingAdapter } from "./fixture";
import { threadControls } from "../src/status";
import type { ThreadDetails, ThreadSummary } from "../../data/src";
import { canonicalAttemptId } from "../../data/test/work-fixture";

describe("AppModel over the fake transport", () => {
  it("keeps Analytics Compaction open when its reader Thread is deleted", async () => {
    const { model, data } = await fixtureModel({ route: "analytics", section: "compaction", threadId: "lead" });
    try {
      expect(model.selectedId.value).toBe("lead");
      model.onThreadSetDeleted(["lead"]);
      expect(model.route.value).toEqual({ view: "analytics", section: "compaction", threadId: "lead" });
    } finally { model.dispose(); data.stop(); }
  });

  it("keeps cold-start and changed active Threads plus Inbox-only membership in Monitor rows and counts", async () => {
    const { model, data, t, db } = await fixtureModel({ route: "inbox", configure(owner) {
      owner.threads = { ...owner.threads, cold: summary("cold", { activity: "tools" }), changed: summary("changed", { activity: "idle" }), inbox: summary("inbox", { activity: "idle" }) };
      owner.work = { ...owner.work, cold: [{ kind: "run", id: "run-cold", state: "running", thread_id: "cold" }] };
      const answer = owner.answer.bind(owner);
      owner.answer = call => {
        const args = call.args as { thread_id?: string; thread_ids?: string[]; limit?: number };
        if (call.command === "status" && args.limit !== undefined && !args.thread_id)
          return { ok: true, result: { items: owner.work.cold } };
        if (call.command === "thread.list" && args.thread_ids === undefined)
          return { ok: true, result: { items: [owner.threads.lead!] } };
        return answer(call);
      };
    } });
    try {
      expect([...model.rowById.value.keys()]).toContain("cold");
      expect(model.rowById.value.get("cold")?.summary.activity).toBe("tools");
      const inboxRead = data.holdThreadRows(["inbox"]);
      await settle(t, db); await inboxRead;
      expect([...model.rowById.value.keys()]).toContain("inbox");
      db.threads.changed = summary("changed", { activity: "awaiting_model" });
      t.push({ t: "changed", thread_ids: ["changed"], list: true, config_changed: false });
      await settle(t, db);
      expect([...model.rowById.value.keys()]).toContain("changed");
      expect(data.activeThreadIds.value).toContain("changed");
      db.threads.waiting = summary("waiting", { activity: "waiting" });
      t.push({ t: "changed", thread_ids: ["waiting"], list: true, config_changed: false });
      await settle(t, db);
      expect(data.activeThreadIds.value).toContain("waiting");
      expect(model.rowById.value.get("waiting")?.status).toBe("waiting");
      db.threads.changed = summary("changed", { activity: "idle" });
      t.push({ t: "changed", thread_ids: ["changed"], list: true, config_changed: false });
      await settle(t, db);
      expect(data.activeThreadIds.value).not.toContain("changed");
      expect(data.activeThreadIds.value).not.toContain("completed");
      expect(data.activeThreadIds.value).not.toContain("stopped");
      t.push({ t: "resync" }); await settle(t, db);
      expect([...model.rowById.value.keys()]).toContain("inbox");
    } finally { model.dispose(); }
  });
  it("reuses an accepted newest body and reads a different tail candidate", async () => {
    const { model, data, t, db } = await fixtureModel({ route: "inbox", ownerResponds: () => true });
    const candidate = (node_id: string) => ({ node_id, kind: "assistant_response", items: [{ kind: "text", item_identity: "prose", text: "Excerpt", text_complete: false }] });
    const matches = (args: unknown, id: string) => (args as { node_id?: string }).node_id === id;
    const fetch = (id: string) => t.request("history.read", call => matches(call.args, id));
    const reply = (call: { id: number }, node_id: string, text: string) =>
      t.ok(call.id, { node_id, kind: "assistant_response", text });
    const first = fetch("first");
    const firstBody = signalArrival(() => model.bodyState("first")?.text === "First full" ? true : undefined);
    const secondBody = signalArrival(() => model.bodyState("second")?.text === "Second full" ? true : undefined);
    try {
      db.history.lead = [candidate("first")];
      model.openThread("lead");
      const initial = await first;
      reply(initial, "first", "First full");
      await firstBody.promise;
      const reader = model.longReader.peek()!;
      const observed = signalArrival(() => reader.acceptedView.current.revision === 2 ? true : undefined);
      try {
        db.historyRevisions.lead = 2;
        reader.jumpToEnd();
        await observed.promise;
      } finally { observed.dispose(); }
      expect(model.bodyState("first")?.text).toBe("First full");
      expect(t.calls("history.read").some(call => matches(call.args, "first") && call.id !== initial.id)).toBe(false);

      const second = fetch("second");
      db.history.lead = [candidate("first"), candidate("second")];
      db.historyRevisions.lead = 3;
      reader.jumpToEnd();
      reply(await second, "second", "Second full");
      await secondBody.promise;
    } finally { firstBody.dispose(); secondBody.dispose(); model.dispose(); data.stop(); }
  });

  it("opens the newest Thread by default and shows only conversation rows", async () => {
    const { model } = await fixtureModel({ connectionKind: "http" });
    expect(model.selectedId.value).toBe("lead");
    expect(model.conversation.value.map((r) => r.type)).toEqual(["message", "note", "note", "steps", "note", "note"]);
    expect(model.conversation.value.filter(row => row.type === "message").some(row => row.text.includes("cargo test"))).toBe(false);
    expect(model.context.value).toEqual({ inputTokens: 41200, threshold: 200000, state: "normal", fill: 41200 * 100 / 200000 });
  });

  it("drops a disposed conversation window from the model and starts fresh on return", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"] });
    try {
      const reader = model.longReader.peek()!;
      expect(reader.acceptedView.peek().rows.length).toBeGreaterThan(0);
      model.navigate({ view: "analytics" });
      expect(model.longReader.peek()).toBeUndefined();
      expect(reader.acceptedView.peek().rows).toEqual([]);
      expect(reader.rangeItems()).toEqual([]);
      model.openThread("lead");
      await settle(t, db);
      expect(model.longReader.peek()).not.toBe(reader);
      expect(model.longReader.peek()?.acceptedView.peek().rows.length).toBeGreaterThan(0);
    } finally { model.dispose(); }
  });

  it("retains a fetched body but cancels a read when scrolling retires their rows", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = Array.from({ length: 2_000 }, (_, ordinal) => ({ node_id: `row-${ordinal}`, kind: "user_message", selection: { ordinal } }));
    }});
    try {
      const reader = model.longReader.peek()!;
      const first = model.loadBody("row-1999");
      await flush();
      const complete = t.calls("history.read").at(-1)!;
      db.answered.add(complete.id);
      t.ok(complete.id, { node_id: "row-1999", kind: "user_message", text: "expanded body" });
      await first;
      expect(model.bodyState("row-1999")?.text).toBe("expanded body");
      const release = reader.bodies.pin(HistoryBodies.key("row-1999"));
      const budget = model.data.retainedBudget;
      const pending = model.loadBody("row-1998");
      await flush();
      const held = t.calls("history.read").at(-1)!;
      db.answered.add(held.id);
      for (const ordinal of [1800, 1700, 1600]) {
        reader.requestOlder();
        await settle(t, db);
        expect(reader.isLoaded(ordinal)).toBe(true);
        reader.view(reader.offsetOf(ordinal), 1, false, { ordinal, totalHeight: reader.totalHeight() });
      }
      budget.setLimit(budget.usage.peek().pinned);
      budget.setLimit(DEFAULT_RETAINED_BYTES);
      expect(reader.isLoaded(1999)).toBe(false);
      expect(model.bodyState("row-1999")?.text).toBe("expanded body");
      expect(t.cancels()).toContain(held.id);
      await pending;
      release();
    } finally { model.dispose(); }
  });

  it("reuses a resident body after leaving and revisiting its conversation", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"] });
    try {
      const pending = model.loadBody("savedassistant");
      await flush();
      const first = t.calls("history.read").at(-1)!;
      db.answered.add(first.id);
      t.ok(first.id, { node_id: "savedassistant", kind: "assistant_response", text: "expanded body" });
      await pending;
      expect(model.bodyState("savedassistant")?.text).toBe("expanded body");
      model.navigate({ view: "analytics" });
      model.openThread("lead");
      await settle(t, db);
      const before = t.calls("history.read").length;
      await model.loadBody("savedassistant");
      expect(t.calls("history.read")).toHaveLength(before);
      expect(model.bodyState("savedassistant")?.text).toBe("expanded body");
    } finally { model.dispose(); }
  });

  it("keeps an open detail under byte pressure and refetches only an evicted body", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = ["detail", "cold", "incoming"].map((node_id, ordinal) => ({ node_id, kind: "user_message", selection: { ordinal } }));
    }});
    try {
      const budget = model.data.retainedBudget;
      const read = async (nodeId: string) => {
        const before = t.calls("history.read").length;
        const pending = model.loadBody(nodeId);
        await flush();
        expect(t.calls("history.read")).toHaveLength(before + 1);
        const call = t.calls("history.read").at(-1)!;
        expect(call.args).toMatchObject({ node_id: nodeId });
        db.answered.add(call.id);
        t.ok(call.id, { node_id: nodeId, kind: "user_message", text: "a".repeat(256) });
        await pending;
      };
      await read("detail");
      const unpin = model.longReader.peek()!.bodies.pin(HistoryBodies.key("detail"));
      try {
        await read("cold");
        budget.setLimit(budget.usage.peek().used + 64);
        await read("incoming");
        expect(model.bodyState("detail")?.text).toHaveLength(256);
        expect(model.bodyState("cold")).toBeUndefined();
        const before = t.calls("history.read").length;
        await model.loadBody("detail");
        expect(t.calls("history.read")).toHaveLength(before);
        await read("cold");
        expect(model.bodyState("incoming")).toBeUndefined();
        expect(model.bodyState("detail")?.text).toHaveLength(256);
      } finally { unpin(); }
    } finally { model.dispose(); }
  });

  it("rejects a late full-body fetch after navigation cancellation", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "manual-user", kind: "user_message", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "answer", text: "prefix", text_complete: false }] }];
      owner.historyRevisions.lead = 2;
    }});
    try {
      expect(t.calls("history.read")).toHaveLength(0);
      const pending = model.loadBody("manual-user");
      const reader = model.longReader.peek()!;
      await flush();
      const call = t.calls("history.read").at(-1);
      expect(call).toBeDefined();
      expect(call!.args).toMatchObject({ node_id: "manual-user" });
      model.navigate({ view: "analytics" });
      expect(t.cancels()).toContain(call!.id);
      t.ok(call!.id, { node_id: "manual-user", kind: "user_message", text: "late full body" });
      await pending;
      expect(reader.bodies.get("manual-user")?.text).toBeUndefined();
    } finally { model.dispose(); }
  });

  it("rejects a successful body result when navigation changes binding before continuation", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"] });
    try {
      const beforeRoute = model.route.peek();
      const pending = model.loadBody("savedassistant");
      await flush();
      const call = t.calls("history.read").at(-1);
      expect(call).toBeDefined();
      expect(call!.args).toMatchObject({ node_id: "savedassistant" });
      const reader = model.longReader.peek()!;
      expect(reader.bodies.get("savedassistant")).toMatchObject({ loading: true, text: undefined });
      t.ok(call!.id, { node_id: "savedassistant", kind: "assistant_response", text: "successful but stale" });
      model.navigate({ view: "analytics" });
      expect(model.route.peek()).not.toBe(beforeRoute);
      await pending;
      expect(reader.bodies.get("savedassistant")?.text).toBeUndefined();
    } finally { model.dispose(); }
  });

  it("does not auto-read an opaque deferred node without prose authority", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "deferred-opaque", kind: "assistant_response", selection: { ordinal: 0 }, items: null, items_unavailable_reason: "response_budget", excerpt: "mixed-looking deferred excerpt" }];
      owner.historyRevisions.lead = 2;
      const base = owner.answer.bind(owner);
      owner.answer = call => call.command === "history.read" ? { ok: true, result: { node_id: "deferred-opaque", kind: "assistant_response", text: "HIDDEN-MIXED-SENTINEL" } } : base(call);
    }});
    try {
      await flush(8);
      expect(model.longReader.peek()!.acceptedView.peek().rows.find(row => row.node_id === "deferred-opaque")?.items).toBeNull();
      expect(t.calls("history.read")).toHaveLength(0);
      expect(model.bodyState("deferred-opaque")).toBeUndefined();
    } finally { model.dispose(); }
  });

  it("forbids mixed-node body dispatch and publication without item authority", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "mixed-node", kind: "assistant_response", selection: { ordinal: 0 }, items: [
        { kind: "text", item_identity: "prose", text: "provisional", text_complete: false },
        { kind: "reasoning_unavailable", item_identity: "reasoning" }
      ] }];
      owner.historyRevisions.lead = 2;
    }});
    try {
      await flush(8);
      const mixedRows = model.longReader.peek()!.acceptedView.peek().rows;
      expect(mixedRows.find(row => row.node_id === "mixed-node")?.items?.map(item => item.kind)).toEqual(["text", "reasoning_unavailable"]);
      expect(t.calls("history.read")).toHaveLength(0);
      await model.loadBody("mixed-node", { kind: "typed", identity: "prose" });
      expect(t.calls("history.read")).toHaveLength(0);
      expect(model.bodyState("mixed-node", "prose")).toBeUndefined();
    } finally { model.dispose(); }
  });

  it("invalidates saved body display on an empty same-handle owner restart", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "body-node", kind: "assistant_response", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "answer", text: "saved", text_complete: true }] }];
      owner.historyRevisions.lead = 2;
    }});
    try {
      const handle = model.handle.peek();
      const pending = model.loadBody("body-node");
      await flush();
      const call = t.calls("history.read").at(-1);
      expect(call).toBeDefined();
      t.ok(call!.id, { node_id: "body-node", kind: "assistant_response", text: "saved body" });
      await pending;
      const visible = computed(() => model.bodyState("body-node")?.text);
      const notifications: (string | undefined)[] = [];
      const stop = visible.subscribe(value => notifications.push(value));
      expect(visible.value).toBe("saved body");
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } });
      await flush(8);
      expect(model.handle.peek()).toBe(handle);
      expect(model.longReader.peek()?.acceptedView.peek().rows.some(row => row.node_id === "body-node")).toBe(true);
      expect(visible.value).toBeUndefined();
      expect(notifications).toContain(undefined);
      stop();
    } finally { model.dispose(); }
  });

  it("cancels a duplicate body read before its stale next cursor", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "body-node", kind: "assistant_response", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "answer", text: "saved", text_complete: true }] }];
      owner.historyRevisions.lead = 2;
    }});
    try {
      const firstRead = model.loadBody("body-node", { kind: "typed", identity: "answer" });
      await flush();
      const first = t.calls("history.read").at(-1);
      expect(first).toBeDefined();
      const reader = model.longReader.peek()!;
      const duplicate = model.loadBody("body-node", { kind: "typed", identity: "answer" });
      await flush();
      expect(t.calls("history.read")).toHaveLength(1);
      t.ok(first!.id, { node_id: "body-node", kind: "assistant_response", text: "first", next_cursor: "next" });
      model.navigate({ view: "analytics" });
      await firstRead; await duplicate;
      expect(t.calls("history.read")).toHaveLength(1);
      expect(reader.bodies.get("body-node", "answer")?.text).toBeUndefined();
    } finally { model.dispose(); }
  });

  it("coalesces a duplicate body read through successful cursor pagination", async () => {
    const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "body-node", kind: "assistant_response", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "answer", text: "saved", text_complete: true }] }];
      owner.historyRevisions.lead = 2;
    }});
    try {
      const firstRead = model.loadBody("body-node", { kind: "typed", identity: "answer" });
      await flush();
      const first = t.calls("history.read").at(-1);
      expect(first).toBeDefined();
      const reader = model.longReader.peek()!;
      const duplicate = model.loadBody("body-node", { kind: "typed", identity: "answer" });
      await flush();
      expect(t.calls("history.read")).toHaveLength(1);
      t.ok(first!.id, { node_id: "body-node", kind: "assistant_response", text: "first", next_cursor: "next" });
      await flush();
      const second = t.calls("history.read").at(-1);
      expect(second).toBeDefined();
      expect(second!.args).toMatchObject({ node_id: "body-node", cursor: "next" });
      t.ok(second!.id, { node_id: "body-node", kind: "assistant_response", text: "second" });
      await firstRead; await duplicate;
      expect(model.bodyState("body-node", "answer")?.text).toBe("firstsecond");
    } finally { model.dispose(); }
  });

  it("restarts the same handle, retires matching live, and rejects the old held callback", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"] });
    const handle = model.handle.peek();
    const oldReader = model.longReader.peek();
    const matching = canonicalAttemptId(1), other = canonicalAttemptId(2);
    expect(handle).toBeDefined();
    expect(oldReader).toBeDefined();
    t.push({ t: "live", thread_id: "lead", attempt_id: matching, gap: false, deltas: [{ offset: 0, reasoning: false, text: "matching live" }] });
    t.push({ t: "live", thread_id: "lead", attempt_id: other, gap: false, deltas: [{ offset: 0, reasoning: false, text: "other live" }] });
    await flush();
    const otherIdentity = handle!.handoff.value.find(record => record.attemptId === other);
    expect(otherIdentity).toBeDefined();
    const history = db.history.lead ?? [];
    const saved = { node_id: "saved-a1", kind: "assistant_response" as const, selection: { ordinal: history.length - 1 }, items: [{ kind: "text" as const, item_identity: "answer", text: "saved matching", text_complete: true }], provenance: { sender: { kind: "assistant" as const }, attempt_id: matching } };
    db.history.lead = [...history.slice(0, -1), saved];
    db.historyRevisions.lead = 2;
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await settle(t, db);
    expect(handle!.handoff.value.some(record => record.attemptId === matching)).toBe(false);
    expect(handle!.handoff.value.find(record => record.attemptId === other)).toBe(otherIdentity);
    const healthyRef = model.longReader.peek()!.acceptedView.peek();
    expect(healthyRef.displayPlan?.entries.filter(entry => entry.item.source.nodeId === "saved-a1")).toHaveLength(1);

    db.historyRevisions.lead = 3;
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await flush();
    const held = t.calls("history.window").find(call => !db.answered.has(call.id));
    expect(held).toBeDefined();
    t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } });
    t.push({ t: "resync" });
    const drainRequiredReplies = async () => {
      for (;;) {
        const pending = t.calls().filter(call => call.id !== held!.id && !db.answered.has(call.id));
        if (pending.length) {
          for (const call of pending) {
            db.answered.add(call.id);
            const result = db.answer(call);
            if (result.ok) t.ok(call.id, result.result);
            else t.ownerError(call.id, result.code, result.message ?? result.code, result.details);
          }
          await flush();
          continue;
        }
        await flush();
        if (!t.calls().some(call => call.id !== held!.id && !db.answered.has(call.id))) return;
      }
    };
    await drainRequiredReplies();
    const newReader = model.longReader.peek();
    expect(model.handle.peek()).toBe(handle);
    expect(newReader).toBeDefined();
    expect(newReader!.acceptedView.isCurrent(newReader!.acceptedView.peek())).toBe(true);
    expect(newReader!.acceptedView.peek().rows.some(row => row.node_id === "saved-a1")).toBe(true);
    expect(handle!.handoff.value.some(record => record.attemptId === matching)).toBe(false);
    t.push({ t: "live", thread_id: "lead", attempt_id: other, gap: false, deltas: [{ offset: 0, reasoning: false, text: "post-restart live" }] });
    await flush();
    const postRestartStreaming = handle!.handoff.value.find(record => record.attemptId === other);
    expect(postRestartStreaming).toBeDefined();
    expect(postRestartStreaming!.status).toBe("streaming");
    const newMatching = canonicalAttemptId(3);
    t.push({ t: "live", thread_id: "lead", attempt_id: newMatching, gap: false, deltas: [{ offset: 0, reasoning: false, text: "new matching live" }] });
    await flush();
    const newMatchingIdentity = handle!.handoff.value.find(record => record.attemptId === newMatching);
    expect(newMatchingIdentity).toBeDefined();
    const postRestartIdentity = handle!.handoff.value.find(record => record.attemptId === other);
    expect(postRestartIdentity).toBeDefined();
    expect(postRestartIdentity!.status).toBe("ended");
    const replacementHistory = db.history.lead ?? [];
    const savedAgain = { node_id: "saved-a3", kind: "assistant_response" as const, selection: { ordinal: replacementHistory.length }, items: [{ kind: "text" as const, item_identity: "answer", text: "saved new matching", text_complete: true }], provenance: { sender: { kind: "assistant" as const }, attempt_id: newMatching } };
    db.history.lead = [...replacementHistory, savedAgain];
    db.historyRevisions.lead = 4;
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await drainRequiredReplies();
    const retirementReader = model.longReader.peek()!;
    const retirementRef = retirementReader.acceptedView.peek();
    const publicationState = {
      reader: retirementReader,
      following: retirementReader.following.peek(),
      historyTick: handle!.historyTick.peek(),
      acceptedRevision: retirementRef.revision,
      acceptedRows: retirementRef.rows,
      pendingCommands: t.calls().filter(call => call.id !== held!.id && !db.answered.has(call.id)).map(call => call.command),
    } as const;
    const savedRows = publicationState.acceptedRows.filter(row => row.node_id === "saved-a3");
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0]!.provenance?.attempt_id).toBe(newMatching);
    expect(retirementReader.acceptedView.isCurrent(retirementRef)).toBe(true);
    expect(publicationState.reader).toBe(model.longReader.peek());
    expect(typeof publicationState.following).toBe("boolean");
    expect(typeof publicationState.historyTick).toBe("number");
    expect(publicationState.acceptedRevision).toBe(4);
    expect(publicationState.pendingCommands).toEqual([]);
    expect(handle!.handoff.value.some(record => record.attemptId === newMatching)).toBe(false);
    expect(retirementRef.displayPlan?.entries.filter(entry => entry.item.source.nodeId === "saved-a3")).toHaveLength(1);
    expect(handle!.handoff.value.find(record => record.attemptId === other)).toBe(postRestartIdentity);
    const afterHealthyRef = retirementReader.acceptedView.peek();
    db.answered.add(held!.id);
    const oldResult = db.answer(held!);
    if (oldResult.ok) t.ok(held!.id, oldResult.result);
    await flush();
    expect(model.longReader.peek()).toBe(retirementReader);
    expect(retirementReader.acceptedView.peek()).toBe(afterHealthyRef);
    expect(handle!.handoff.value.find(record => record.attemptId === other)).toBe(postRestartIdentity);
    model.dispose();
  });

  it("step facts include the saved exit code and duration", async () => {
    const { model } = await fixtureModel();
    try {
      const row = model.conversation.value.find(r => r.type === "steps");
      expect(row?.type === "steps" ? row.steps[0] : undefined).toMatchObject({ status: "completed", exitCode: 0, durationMs: 2400 });
    } finally { model.dispose(); }
  });

  it("stops refreshing incomplete running output after the last watch closes", async () => {
    const id = "running-unwatched";
    const { model, t, db } = await fixtureModel({ configure(db) {
      db.shells.lead = [{ execution_id: id, state: "running" }];
      db.work.lead = [{ kind: "shell", id, thread_id: "lead", run_id: "run-1", execution_id: id, state: "running" }];
      db.outputs[id] = "Initial output";
    } });
    const close = model.watchOutput(id);
    const hint = () => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    try {
      await settle(t, db);
      db.outputs[id] = "Output while watched";
      hint();
      await settle(t, db);
      expect(model.outputs.value.get(id)?.text).toBe("Output while watched");

      close();
      const before = t.calls("shell.read").length;
      db.outputs[id] = "Output after unwatch";
      hint();
      await settle(t, db);
      expect(t.calls("shell.read")).toHaveLength(before);
    } finally { close(); model.dispose(); }
  });

  it("shares pressure and pins between shell output and the send adoption owner", async () => {
    const { model, data, t, db } = await fixtureModel();
    const budget = data.retainedBudget;
    const close = model.watchOutput("exec-1");
    try {
      await settle(t, db);
      expect(model.outputs.value.get("exec-1")?.text).toContain("12 passed");
      const withOutput = budget.usage.peek().pinned;
      close();
      expect(budget.usage.peek().pinned).toBeLessThan(withOutput);
      expect(model.outputs.value.get("exec-1")?.text).toContain("12 passed");
      budget.setLimit(budget.usage.peek().pinned);
      expect(model.outputs.value.has("exec-1")).toBe(false);
      expect(await model.send("held by the send owner")).toBe(false);
      expect(t.calls("message.send")).toHaveLength(0);
      const before = budget.usage.peek().pinned;
      budget.setLimit(64 * 1024 * 1024);
      const pending = model.send("held by the send owner");
      const charged = budget.usage.peek().pinned;
      expect(charged).toBeGreaterThan(before);
      await flush();
      t.ok(t.calls("message.send")[0]!.id, { message_id: "accept", thread_id: "lead" });
      expect(await pending).toBe(true);
      expect(budget.usage.peek().pinned).toBe(charged);
      model.showView("settings");
      expect(budget.usage.peek().pinned).toBeLessThan(charged);
    } finally { close(); model.dispose(); }
  });

  it("send: nothing optimistic, state clears on acceptance", async () => {
    const { model, t } = await fixtureModel();
    const sent = model.send("hello");
    expect(model.sendState.value.kind).toBe("sending");
    await flush();
    const call = t.calls("message.send")[0]!;
    expect(call.args).toEqual({ thread_id: "lead", text: "hello", deliver: "next" });
    const rowsBefore = model.conversation.value.length;
    t.ok(call.id, { message_id: "m", thread_id: "lead" });
    expect(await sent).toBe(true);
    expect(model.sendState.value.kind).toBe("idle");
    expect(model.conversation.value.length).toBe(rowsBefore);
  });

  it("a lost reply is unconfirmed; resending reuses the operation id", async () => {
    const { model, t, db } = await fixtureModel();
    const sent = model.send("hello");
    await flush();
    const first = t.calls("message.send")[0]!;
    db.answered.add(first.id);
    t.drop();
    expect(await sent).toBe(false);
    expect(model.sendState.value).toMatchObject({ kind: "unconfirmed", text: "hello" });
    t.open();
    t.push({t:"hello",enrolled_owner:null,bridge_version:"0.0.1",data_dir:"/temp/owner-a",owner:connected});
    await settle(t,db);
    expect(model.pendingOwnMessage.peek()).toBeDefined();
    expect(model.sendState.peek().kind).toBe("unconfirmed");
    expect(await model.send("must not replace uncertain text")).toBe(false);

  });

  it("an owner error on send is reported and the text is not considered sent", async () => {
    const { model, t } = await fixtureModel();
    const sent = model.send("hello");
    await flush();
    t.ownerError(t.calls("message.send")[0]!.id, "busy_thread", "the thread is busy");
    expect(await sent).toBe(false);
    expect(model.sendState.value).toEqual({ kind: "failed", message: "the thread is busy", diagnostic: { code: "busy_thread", hint: undefined, operationId: "x" } });
  });

  it("Stop model interrupts the current Turn without stopping the Run", async () => {
    const { model, t } = await fixtureModel({ configure(db) { db.details.lead = { ...db.details.lead!, turn_id: "turn-1" }; } });
    const pending = model.stopModel("turn-1");
    await flush();
    const call = t.calls("turn.interrupt")[0]!;
    t.ok(call.id, {});
    await pending;
    expect(call.args).toEqual({ turn_id: "turn-1" });
    expect(t.calls("run.stop")).toHaveLength(0);
  });

  it("stop uses the open Run; retry reads the Thread's Run first", async () => {
    const { model, t, db } = await fixtureModel();
    expect(model.controls.value?.stopRun).toEqual({ runId: "run-1" });
    const stopped = model.stopRun("run-1");
    await flush();
    const stop = t.calls("run.stop")[0]!;
    expect(stop.args).toEqual({ run_id: "run-1" });
    t.ok(stop.id, {});
    await stopped;
    const retried = model.retry("broken");
    await flush();
    db.answered.add(t.calls("run.stop")[0]!.id);
    await settle(t, db);
    await retried;
    expect(t.calls("run.retry")[0]!.args).toEqual({ run_id: "run-2" });
  });

  it("explicit retry names the agent's policy refusal instead of retrying it (#566)", async () => {
    const { model, t, db } = await fixtureModel({ configure(db) {
      db.details.broken!.recovery_reason = JSON.stringify({ message: "The agent refused to continue the Turn.",
        details: { agent_failure_reason: { agent_stopped: { stop_reason: "refusal" } } } });
    } });
    const retried = model.retry("broken");
    await settle(t, db);
    await retried;
    expect(t.calls("run.retry")).toHaveLength(0);
    expect(model.actionError.value).toBe(model.t.value("recovery.agentFailure.refused"));
  });

  it("a failed action says which one and why", async () => {
    const { model, t } = await fixtureModel();
    const archived = model.archive("done");
    await flush();
    t.ownerError(t.calls("thread.archive")[0]!.id, "not_found", "no such thread");
    await archived;
    expect(model.actionError.value).toBe("Archive failed: no such thread");
  });

  it("recovery shows the owner's reason only in that state", async () => {
    const { model, t, db } = await fixtureModel();
    expect(model.recovery.value).toBeUndefined();
    model.openThread("broken");
    await settle(t, db);
    expect(model.recovery.value?.message).toBe("provider: connection interrupted");
    expect(model.recovery.value?.retry).toMatchObject({ target: { runId: "run-2" } });
  });

  it("the owning tab keeps recovery while the execution image is unknown and renews the demand on a new session", async () => {
    const capabilities = ["history.window", "events.thread_execution"];
    const { model, t, db } = await fixtureModel({ capabilities });
    try {
      model.openThread("broken");
      await settle(t, db);
      const selects = () => t.sent.filter(frame => frame.t === "execution_select");
      const select = selects().at(-1);
      if (select?.t !== "execution_select" || select.thread_id !== "broken") throw new Error("missing selected demand");
      t.push({ t: "execution", selection: select.selection, execution: { thread_id: "broken", run_id: "run-2", turn_id: "turn-2", recovering: true } });
      expect(model.recovery.value?.retry).toEqual({ target: { ownerId: "i1", runId: "run-2" } });
      t.push({ t: "resync" });
      expect(model.recovery.value?.retry).toEqual({ reason: "recovery.retryChecking" });
      await settle(t, db);
      t.drop();
      expect(model.recovery.value?.retry).toEqual({ reason: "recovery.retryDisconnected" });
      t.open();
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities } } });
      expect(selects().at(-1)).toEqual({ t: "execution_select", selection: select.selection + 1, thread_id: "broken" });
      expect(model.recovery.value?.retry).toEqual({ reason: "recovery.retryChecking" });
    } finally { model.dispose(); model.data.stop(); }
  });

  // Studio issue 603: the Run of the execution image keeps "Stop everything" in place over a loss and a restart of the
  // same data directory, blocked until the new selection's frame; another data directory drops it.
  it("keeps the execution image's Run, blocked, over a loss and a restart, and drops it for another data directory", async () => {
    const capabilities = ["history.window", "events.thread_execution"];
    const { model, t, db } = await fixtureModel({ capabilities, configure(db) { delete db.details.lead!.run_id; } });
    try {
      model.openThread("lead");
      await settle(t, db);
      const select = () => t.sent.filter(frame => frame.t === "execution_select").at(-1) as Extract<typeof t.sent[number], { t: "execution_select" }>;
      t.push({ t: "execution", selection: select().selection, execution: { thread_id: "lead", run_id: "run-2", turn_id: "turn-2", recovering: false } });
      expect([model.controls.value?.stopRun, model.workBlock()]).toEqual([{ runId: "run-2" }, undefined]);
      t.drop();
      expect([model.controls.value?.stopRun, model.workBlock()]).toEqual([{ runId: "run-2" }, "connection"]);
      t.open();
      t.push({ t: "hello", bridge_version: "0.0.1", data_dir: "/temp/owner-a", enrolled_owner: null, owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities } } });
      expect([model.controls.value?.stopRun, model.workBlock()]).toEqual([{ runId: "run-2" }, "unconfirmed"]);
      await settle(t, db);
      t.push({ t: "execution", selection: select().selection, execution: { thread_id: "lead", run_id: "run-3", turn_id: "turn-3", recovering: false } });
      expect([model.controls.value?.stopRun, model.workBlock()]).toEqual([{ runId: "run-3" }, undefined]);
      t.drop(); t.open();
      t.push({ t: "hello", bridge_version: "0.0.1", data_dir: "/temp/owner-b", enrolled_owner: null, owner: { state: "connected", info: { protocol_version: 5, instance_id: "i3", capabilities } } });
      expect(model.controls.value?.stopRun).not.toEqual({ runId: "run-3" });
    } finally { model.dispose(); model.data.stop(); }
  });

  it("switching Threads keeps only passive hints for the cold work snapshot", async () => {
    const { model, t, db } = await fixtureModel();
    const workReads = (thread: string) => t.calls("status").filter(call => (call.args as { thread_id?: string }).thread_id === thread).length;
    const before = workReads("lead");
    expect(before).toBeGreaterThan(0);
    model.openThread("broken");
    await settle(t, db);
    expect(t.watches().at(-1)).toMatchObject({ thread_ids: ["broken", "lead"], list: true });
    expect(workReads("lead")).toBe(before);
    model.openThread("lead");
    await settle(t, db);
    expect(workReads("lead")).toBe(before);
  });

  it("reuses saved window buckets with new publication authority until an owner hint", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"] });
    try {
      const calls = () => t.calls("history.window").filter(call => (call.args as { thread_id?: string }).thread_id === "lead").length;
      const reader = model.longReader.peek()!;
      expect(reader.status.peek()).toBe("ready");
      const rows = reader.acceptedView.peek().rows.map(row => row.node_id);
      expect(rows.length).toBeGreaterThan(0);
      const before = calls();
      model.openThread("broken");
      await settle(t, db);
      expect(reader.acceptedView.peek().disposed).toBe(true);
      model.openThread("lead");
      await settle(t, db);
      expect(model.longReader.peek()).not.toBe(reader);
      expect(model.longReader.peek()?.acceptedView.peek().rows.map(row => row.node_id)).toEqual(rows);
      expect(calls()).toBe(before);
      model.openThread("broken");
      await settle(t, db);
      t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
      await settle(t, db);
      expect(calls()).toBe(before);
      model.openThread("lead");
      await settle(t, db);
      expect(calls()).toBeGreaterThan(before);
    } finally { model.dispose(); }
  });

  it("qualifies a saved window on reopen when leaving cancelled the hint read", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = [{ node_id: "before-hint", kind: "user_message", selection: { ordinal: 0 } }];
    }});
    try {
      expect(model.longReader.peek()?.acceptedView.peek().rows.map(row => row.node_id)).toEqual(["before-hint"]);
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await flush();
      const pending = t.calls("history.window").find(call => !db.answered.has(call.id));
      expect(pending).toBeDefined();
      model.openThread("broken");
      await settle(t, db);
      expect(t.cancels()).toContain(pending!.id);
      const before = t.calls("history.window").length;
      db.history.lead!.push({ node_id: "after-hint", kind: "user_message", selection: { ordinal: 1 } });
      const answer = db.answer.bind(db);
      db.answer = call => {
        if (call.command === "history.window") expect(model.longReader.peek()?.acceptedView.peek().rows).toEqual([]);
        return answer(call);
      };
      model.openThread("lead");
      await settle(t, db);
      expect(t.calls("history.window").length).toBeGreaterThan(before);
      expect(model.longReader.peek()?.acceptedView.peek().rows.map(row => row.node_id)).toEqual(["before-hint", "after-hint"]);
    } finally { model.dispose(); }
  });

  it("reopens a detached window after a cancelled bucket read", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], configure(owner) {
      owner.history.lead = Array.from({ length: 400 }, (_, ordinal) => ({ node_id: `row-${ordinal}`, kind: "user_message", selection: { ordinal } }));
    }});
    try {
      const reader = model.longReader.peek()!;
      reader.view(0, 600, false);
      reader.requestOlder();
      await flush();
      const pending = t.calls("history.window").find(call => !db.answered.has(call.id));
      expect(pending).toBeDefined();
      model.openThread("broken");
      await settle(t, db);
      expect(t.cancels()).toContain(pending!.id);
      const calls = t.calls("history.window").length;
      model.openThread("lead");
      await settle(t, db);
      const warm = model.longReader.peek()!;
      expect(warm.following.peek()).toBe(false);
      expect(warm.isLoaded(300)).toBe(true);
      expect(t.calls("history.window")).toHaveLength(calls);
      warm.requestOlder();
      await settle(t, db);
      expect(t.calls("history.window").slice(calls).map(call => call.args)).toEqual([pending!.args]);
      expect(warm.isLoaded(299)).toBe(true);
    } finally { model.dispose(); }
  });

  it("the connection view distinguishes owner down from a browser the bridge refuses", async () => {
    const { model, t } = await fixtureModel();
    expect(model.connection.value).toBe("connected");
    t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
    expect(model.connection.value).toBe("ownerDown");
    t.drop();
    expect(model.connection.value).toBe("connecting");
    t.handlers!.onClose();
    expect(model.connection.value).toBe("authNeeded");
  });

  it("pending items come only from the adapter and mark their Thread", async () => {
    const empty = await fixtureModel();
    // No accepted cut is unknown, never an exact zero (Studio issue 558 step 4).
    expect(empty.model.pendingCount.value).toBeUndefined();
    const { model } = await fixtureModel({ pending: fixturePendingAdapter() });
    expect(model.pendingCount.value).toEqual({ count: 2, exact: true });
  });

  it("the live preview signal stays connected to the data layer's live frames", async () => {
    const { model, t } = await fixtureModel();
    t.push({ t: "live", thread_id: "lead", attempt_id: "a1", gap: false, deltas: [{ offset: 0, reasoning: false, text: "partial" }] });
    await flush();
    expect(model.handle.value!.preview.value).toMatchObject({ kind: "live", text: "partial", attemptId: "a1" });
  });

  it("opens a different conversation even while display pins use the budget", async () => {
    const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    try {
      data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
      model.openThread("broken");
      const detail = t.calls("thread.get").find(call => (call.args as { thread_id?: string }).thread_id === "broken")!;
      let stop: (() => void) | undefined;
      const published = new Promise<void>(resolve => {
        stop = effect(() => { if (model.details.value?.thread_id === "broken") resolve(); });
      });
      try { t.ok(detail.id, db.details.broken); await published; }
      finally { stop?.(); }
      expect(model.selectedId.value).toBe("broken");
      expect(model.handle.value?.threadId).toBe("broken");
      expect(model.threadOpenError.value).toBeUndefined();
    } finally { model.dispose(); }
  });

  it("switching Thread cancels the old one's current-window reads and closing a step cancels its output read", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["history.window"] });
    const stop = model.watchOutput("exec-1");
    await flush();
    const read = t.calls("shell.read").at(-1)!;
    stop();
    await flush();
    expect(t.cancels()).toContain(read.id);
    db.answered.add(read.id);
    expect(model.outputs.value.has("exec-1")).toBe(false);
    model.openThread("broken");
    await flush();
    // Detail and sidebar reads may fill the link before the queued window read.
    // Answer each preceding request, but leave the exact new window call outstanding.
    const pendingWindow = () => t.calls("history.window").find(call => (call.args as { thread_id?: string }).thread_id === "broken");
    while (!pendingWindow()) {
      const call = t.calls().find(item => !db.answered.has(item.id));
      expect(call).toBeDefined();
      db.answered.add(call!.id);
      const reply = db.answer(call!);
      if (reply.ok) t.ok(call!.id, reply.result);
      else t.ownerError(call!.id, reply.code, reply.message ?? reply.code, reply.details);
      await flush();
    }
    const sent = pendingWindow()!;
    model.openThread("lead");
    await flush();
    expect(t.cancels()).toContain(sent.id);
    db.answered.add(sent.id);
    await settle(t, db);
    expect(model.selectedId.value).toBe("lead");
    expect(model.conversation.value.length).toBeGreaterThan(0);
  });
});


describe("per-thread reply duties", () => {
  it("replies to an owed model ask and settles only after the owner hint", async () => {
    const { model, t, db } = await fixtureModel({ configure(db) {
      db.details.lead!.pending_replies = { owed_by: { count: 1, exact: true }, asked_by: { count: 0, exact: true } };
      db.replies = [{ message_id: "owed", created_at: "2026-01-01T00:00:00Z", asked_by: "child",
        sender: { kind: "model", thread_id: "child" }, recipient: { kind: "thread", thread_id: "lead" }, excerpt: "Review" }];
    } });
    expect(model.replyPages.owed_by.value.items.map(row => row.message_id)).toEqual(["owed"]);
    expect(model.replyPages.asked_by.value.items).toEqual([]);
    model.openInPanel({ kind: "reply", id: "owed", replySide: "owed_by" });
    const answer = model.runPanelOperation("owed", { kind: "answer", text: "yes", side: "owed_by" });
    await flush();
    const call = t.calls("message.reply").at(-1)!;
    expect(call.args).toEqual({ message_id: "owed", text: "yes" });
    db.answered.add(call.id); t.ok(call.id, { message_id: "answer", reply_to: "owed" }); await answer;
    expect(model.panelOperations.peek().get("owed")?.disposition).toBe("pending");
    db.replies = [];
    t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db);
    expect(model.replyPages.owed_by.value.items).toEqual([]);
    expect(model.panelOperations.peek().has("owed")).toBe(false);
    model.dispose();
  });
});

it("output first load is loading, unchanged refresh is silent and real changes still replace", async () => {
  const { model, t, db } = await fixtureModel();
  const stop = model.watchOutput("exec-1"); await flush();
  expect(model.outputs.peek().get("exec-1")?.loading).toBe(true);
  let read = t.calls("shell.read").at(-1)!; db.answered.add(read.id); t.ok(read.id, { execution_id: "exec-1", text: "" }); await flush();
  const saved = model.outputs.peek().get("exec-1");
  stop();
  const refresh = model.watchOutput("exec-1"); await flush(); expect(model.outputs.peek().get("exec-1")).toBe(saved);
  refresh(); await flush(); expect(model.outputs.peek().get("exec-1")).toBe(saved);
  const next = model.watchOutput("exec-1"); await flush(); read = t.calls("shell.read").at(-1)!; db.answered.add(read.id);
  t.ok(read.id, { execution_id: "exec-1", text: "new synthetic output" }); await flush();
  expect(model.outputs.peek().get("exec-1")?.text).toBe("new synthetic output"); expect(model.outputs.peek().get("exec-1")).not.toBe(saved);
  next(); stop(); model.dispose();
});

it("reads only the watched execution on an owner shell output position", async () => {
  const { model, t } = await fixtureModel();
  const execution = (call: ReturnType<typeof t.calls>[number]) => (call.args as { execution_id?: string }).execution_id;
  const watched = (call: ReturnType<typeof t.calls>[number]) => execution(call) === "exec-1";
  const initial = t.request("shell.read", watched);
  const close = model.watchOutput("exec-1");
  const published = (text: string) => signalArrival(() => model.outputs.value.get("exec-1")?.text === text ? true : undefined);
  const before = published("Before"), after = published("After");
  try {
    const first = await initial;
    t.ok(first.id, { execution_id: "exec-1", text: "Before" });
    await before.promise;
    const position = { t: "shell_output" as const, execution_id: "exec-1", seq: 3, output_at: "2026-12-12T21:00:01Z" };
    // Reserve before the negative inputs so an incorrectly triggered read cannot hide behind the positive request.
    const next = t.request("shell.read", watched);
    const start = t.sent.length;
    t.push({ ...position, thread_id: "other" });
    t.push({ ...position, thread_id: "lead", execution_id: "unwatched" });
    const tail = t.sent.length;
    t.push({ ...position, thread_id: "lead" });
    const positive = await next;
    t.ok(positive.id, { execution_id: "exec-1", text: "After" });
    await after.promise;
    const fromNegative = t.sent.slice(start, tail).filter(frame => frame.t === "call" && frame.command === "shell.read");
    expect(fromNegative).toEqual([]);
    expect(t.calls("shell.read").filter(call => execution(call) === "unwatched")).toEqual([]);
  } finally { before.dispose(); after.dispose(); close(); model.dispose(); }
});

it("reuses owner-confirmed complete output until a cold result is evicted", async () => {
  const { model, data, t, db } = await fixtureModel();
  const budget = data.retainedBudget;
  const open = () => model.watchOutput("exec-1");
  const close = open();
  try {
    await flush();
    const call = t.calls("shell.read").at(-1)!;
    db.answered.add(call.id);
    t.ok(call.id, { execution_id: "exec-1", text: "completed owner output", output_complete: true });
    await flush();
    close();
    const before = t.calls("shell.read").length;
    const reopen = open();
    await flush();
    expect(model.outputs.peek().get("exec-1")?.text).toBe("completed owner output");
    expect(t.calls("shell.read")).toHaveLength(before);
    reopen();
    budget.setLimit(budget.usage.peek().pinned);
    expect(model.outputs.peek().has("exec-1")).toBe(false);
    budget.setLimit(64 * 1024 * 1024);
    const cold = open();
    await flush();
    expect(t.calls("shell.read")).toHaveLength(before + 1);
    cold();
  } finally { close(); model.dispose(); }
});

it("reads watched shell output past pressure and the old eight-page cap", async () => {
  const { model, t } = await fixtureModel();
  const budget = model.data.retainedBudget;
  budget.setLimit(budget.usage.peek().pinned);
  type Call = ReturnType<typeof t.calls>[number];
  const dispatch = (cursor?: string) => new Promise<Call>(resolve => {
    t.onCall = call => {
      const args = call.args as { execution_id?: string; cursor?: string };
      if (call.command === "shell.read" && args.execution_id === "exec-1" && args.cursor === cursor) resolve(call);
    };
  });
  const initial = dispatch();
  const stop = model.watchOutput("exec-1");
  let unobserve: (() => void) | undefined;
  try {
    let call = await initial;
    const chunks = ["a".repeat(256), "b".repeat(512), ...Array.from({ length: 10 }, (_, i) => String(i))];
    const accepted = new Promise<void>(resolve => {
      unobserve = effect(() => {
        if (model.outputs.value.get("exec-1")?.text === chunks.join("")) resolve();
      });
    });
    for (let i = 0; i < chunks.length; i++) {
      const complete = i === chunks.length - 1;
      const cursor = complete ? undefined : `cursor-${i}`;
      const next = complete ? undefined : dispatch(cursor);
      t.ok(call.id, { execution_id: "exec-1", text: chunks[i], cursor, output_complete: complete });
      if (next) call = await next;
    }
    await accepted;
    stop();
    expect(model.outputs.peek().has("exec-1")).toBe(false);
  } finally { unobserve?.(); stop(); model.dispose(); }
});

it("restarts watched shell output on the same handle's live epoch change before the held reply", async () => {
  const { model, data, t } = await fixtureModel();
  const handle = model.handle.peek()!;
  const epoch = handle.liveEpoch();
  const tick = handle.historyTick.peek();
  const budget = data.retainedBudget;
  budget.setLimit(budget.usage.peek().pinned);
  const dispatch = () => new Promise<ReturnType<typeof t.calls>[number]>(resolve => {
    t.onCall = call => {
      if (call.command === "shell.read" && (call.args as { execution_id?: string }).execution_id === "exec-1") resolve(call);
    };
  });
  const first = dispatch();
  const stop = model.watchOutput("exec-1");
  let unobserve: (() => void) | undefined;
  try {
    const held = await first;
    const successor = dispatch();
    // Terminal dedup pressure advances the live epoch without a History or placement hint.
    t.push({ t: "attempt_end", thread_id: handle.threadId, attempt_id: canonicalAttemptId(99), outcome: "not_adopted", seq: 1 });
    expect(model.handle.peek()).toBe(handle);
    expect(handle.liveEpoch()).toBe(epoch + 1);
    expect(handle.historyTick.peek()).toBe(tick);
    const next = await successor;
    expect(next.id).not.toBe(held.id);
    expect(next.args).toEqual({ execution_id: "exec-1", segments: true });
    const published: string[] = [];
    const accepted = new Promise<void>(resolve => {
      unobserve = effect(() => {
        const output = model.outputs.value.get("exec-1");
        if (output && !output.loading) published.push(output.text);
        if (output?.text === "current output") resolve();
      });
    });
    t.ok(held.id, { execution_id: "exec-1", text: "retired", output_complete: true });
    expect(model.outputs.peek().get("exec-1")).toMatchObject({ text: "", loading: true });
    t.ok(next.id, { execution_id: "exec-1", text: "current output", output_complete: true });
    await accepted;
    expect(published).toEqual(["current output"]);
    expect(model.outputs.peek().get("exec-1")).toMatchObject({ text: "current output", loading: false, error: undefined });
  } finally { unobserve?.(); stop(); model.dispose(); data.stop(); }
});

it("publishes the final shell charge and output together before a budget observer closes the watch", async () => {
  const { model, data, t } = await fixtureModel();
  const id = "exec-1";
  const budget = data.retainedBudget;
  const baseline = budget.usage.peek().pinned;
  budget.setLimit(baseline);
  const dispatch = (cursor?: string) => new Promise<ReturnType<typeof t.calls>[number]>(resolve => {
    t.onCall = call => {
      const args = call.args as { execution_id?: string; cursor?: string };
      if (call.command === "shell.read" && args.execution_id === id && args.cursor === cursor) resolve(call);
    };
  });
  const suffix = "tail".repeat(64);
  const text = "head" + suffix;
  const output = { text, stderr: [{ start: 0, end: 2 }, { start: 5, end: 8 }], loading: false, error: undefined };
  let stop: (() => void) | undefined;
  let unobserve: (() => void) | undefined;
  try {
    const single = dispatch();
    stop = model.watchOutput(id);
    const singlePage = await single;
    const published = new Promise<void>(resolve => {
      unobserve = effect(() => { if (model.outputs.value.get(id)?.text === text) resolve(); });
    });
    t.ok(singlePage.id, { execution_id: id, text, segments: [
      { stream: "stderr", start_byte: 0, end_byte: 2 }, { stream: "stderr", start_byte: 5, end_byte: 8 },
    ], output_complete: true });
    await published;
    expect(model.outputs.peek().get(id)).toEqual(output);
    const singleCharge = budget.usage.peek().pinned - baseline;
    expect(singleCharge).toBeGreaterThan(0);
    unobserve?.();
    stop();
    expect(model.outputs.peek().has(id)).toBe(false);
    expect(budget.usage.peek().pinned).toBe(baseline);

    const first = dispatch();
    stop = model.watchOutput(id);
    const head = await first;
    const continuation = dispatch("tail");
    t.ok(head.id, { execution_id: id, text: "head", segments: [{ stream: "stderr", start_byte: 0, end_byte: 2 }], cursor: "tail" });
    const terminal = await continuation;
    const staged = budget.usage.peek().pinned;
    const observed = new Promise<{ pinned: number; output: unknown }>(resolve => {
      let closed = false;
      unobserve = effect(() => {
        const { pinned } = budget.usage.value;
        if (closed || pinned <= staged) return;
        closed = true;
        const output = model.outputs.peek().get(id);
        stop?.();
        resolve({ pinned, output });
      });
    });
    t.ok(terminal.id, { execution_id: id, text: suffix, segments: [{ stream: "stderr", start_byte: 1, end_byte: 4 }], output_complete: true });
    expect(await observed).toEqual({ pinned: baseline + singleCharge, output });
    expect(model.outputs.peek().has(id)).toBe(false);
    expect(budget.usage.peek().pinned).toBe(baseline);
  } finally { unobserve?.(); stop?.(); model.dispose(); data.stop(); }
});

it('reservation notification is synchronous, owns text/op before dispatch and isolates observer throws',async()=>{
 const f=await fixtureModel();
 try{
  let notified=0;
  const sent=f.model.send('Reserved draft',()=>{
   notified++;expect(f.model.pendingOwnMessage.peek()).toMatchObject({text:'Reserved draft',phase:'sending'});
   expect(f.model.sendState.peek().kind).toBe('sending');expect(f.t.calls('message.send')).toHaveLength(0);
   throw new Error('UI observer failed');
  });
  expect(notified).toBe(1);await flush();const call=f.t.calls('message.send').at(-1)!;
  f.t.ok(call.id,{message_id:'accepted',thread_id:'lead'});expect(await sent).toBe(true);expect(notified).toBe(1);
  expect(await f.model.send(' ',()=>{notified++;})).toBe(false);expect(notified).toBe(1);
 }finally{f.model.dispose();f.data.stop();}
});
it('reservation reentrant route loss prevents dispatch and preserves the owned original draft',async()=>{
 const f=await fixtureModel();
 try{
  const sent=f.model.send('Owned before route change',()=>{f.model.applyRoute({view:'apps'});});
  expect(await sent).toBe(false);expect(f.t.calls('message.send')).toHaveLength(0);
  // Route disposal may remove that scope; it must never dispatch the old mutation.
  const pending=f.model.pendingOwnMessage.peek();if(pending)expect(pending).toMatchObject({text:'Owned before route change',phase:'failed'});
 }finally{f.model.dispose();f.data.stop();}
});

it('publishes accepted ownership and pending removal in one ACK frame for the exact original operation',async()=>{
 const f=await fixtureModel();const frames:{accepted:number;pending:boolean;rows:number;phase:string}[]=[];
 const scope=f.model.ownMutationScope();
 const capture=()=>frames.push({accepted:f.model.acceptedOwnMessages.peek().length,pending:!!f.model.pendingOwnMessage.peek(),rows:f.model.ownMutationRows(scope).length,phase:f.model.sendState.peek().kind});
 const stopAccepted=f.model.acceptedOwnMessages.subscribe(capture),stopPending=f.model.pendingOwnMessage.subscribe(capture);
 try{
  const sent=f.model.send('Original owned draft');await flush();const call=f.t.calls('message.send').at(-1)!;
  expect(frames.some(frame=>frame.pending&&frame.accepted===0)).toBe(true);
  f.t.ok(call.id,{thread_id:'lead',message_id:'exact-saved-node'});expect(await sent).toBe(true);
  expect(frames.some(frame=>frame.pending&&frame.accepted>0)).toBe(false);
  expect(frames.filter(frame=>frame.accepted>0).every(frame=>frame.rows===1&&frame.phase==='idle')).toBe(true);
  expect(f.model.acceptedOwnMessages.peek()[0]).toMatchObject({receiptId:f.t.announcedIds.get(call.id),messageId:'exact-saved-node',text:'Original owned draft'});
 }finally{stopAccepted();stopPending();f.model.dispose();f.data.stop();}
});
it.each(['reserve-next','invalidate-route','invalidate-owner'] as const)('ACK subscribers see a complete ownership commit before synchronous %s reentry',async mode=>{
 const f=await fixtureModel();let entered=false,observed:unknown,next:Promise<boolean>|undefined;
 let operation=0;f.model.ops.localMutationKey=()=>`i1:reentry-${++operation}`;
 const stop=f.model.acceptedOwnMessages.subscribe(rows=>{
  if(!rows.length||entered)return;entered=true;
  observed={pending:f.model.pendingOwnMessage.peek(),phase:f.model.sendState.peek().kind};
  if(mode==='reserve-next')next=f.model.send('Next original operation');
  else if(mode==='invalidate-route')f.model.navigate({view:'conversation'});
  else {const owner=f.data.owner.peek();if(owner.state==='connected')f.t.push({t:'owner',event:'connected',owner:{...owner,info:{...owner.info,instance_id:'replacement-owner'}}});}
 });
 try{
  const sent=f.model.send('First original operation');await flush();const first=f.t.calls('message.send').at(-1)!;
  f.t.ok(first.id,{thread_id:'lead',message_id:'first-exact-node'});await sent;await flush();
  expect(observed).toEqual({pending:undefined,phase:'idle'});
  if(mode==='reserve-next'){
   const second=f.t.calls('message.send').at(-1)!;expect(f.t.announcedIds.get(second.id)).not.toBe(f.t.announcedIds.get(first.id));
   expect(f.model.pendingOwnMessage.peek()?.text).toBe('Next original operation');expect(f.model.sendState.peek().kind).toBe('sending');
   f.t.ownerError(second.id,'temporary_failure');await next;
  }else expect(f.t.calls('message.send')).toHaveLength(1);
 }finally{stop();f.model.dispose();f.data.stop();}
});


it("shows the named uncovered saved reply only after its bounded owner reply", async () => {
  const replyId = "i1:uncovered-reply";
  const attempt = canonicalAttemptId(70);
  const input = { node_id: "prompt", kind: "user", selection: { ordinal: 0 }, excerpt: "Write a reply" };
  const row = { node_id: replyId, kind: "assistant_response", selection: { ordinal: 1 },
    items: [{ kind: "text", item_identity: "answer", text: "Saved answer", text_complete: true }],
    provenance: { sender: { kind: "assistant" }, attempt_id: attempt } };
  const { model, t, db, data } = await fixtureModel({ ownerResponds: () => true, route: "conversation", threadId: "lead",
    capabilities: ["history.window", "history.window.placement", "events.history_image"], configure(db) {
      db.history.lead = [input];
      const answer = db.answer.bind(db);
      db.answer = call => {
        const out = answer(call);
        if (call.command !== "history.window" || !out.ok) return out;
        return { ok: true, result: { ...out.result as object, change_cursor: "fixture-fence", placement: {
          instance_id: "i1", read_sequence: call.id, outstanding_inputs: [],
          ...(!db.history.lead!.includes(row) && { live: { reply_id: replyId, position: { ordinal: 1, revision: 1 } } }),
        } } };
      };
    } });
  try {
    await signalArrival(() => model.longReader.value?.acceptedView.current.rows.find(row => row.node_id === input.node_id)).promise;
    const view = model.longReader.peek()!.acceptedView;
    const writing = signalArrival(() => view.current.replyRows?.find(row => row.nodeId === replyId && row.writing));
    t.push({ t: "live", thread_id: "lead", attempt_id: attempt, reply_id: replyId,
      position: { ordinal: 1, revision: 1 }, gap: false,
      input_through_node_id: input.node_id, deltas: [{ offset: 0, text: "Partial reply", reasoning: false }] });
    await writing.promise;
    db.history.lead!.push(row);
    db.historyRevisions.lead = 2;
    const selected = (call: import("../../data/test/harness").CallFrame) =>
      (call.args as { thread_id?: string }).thread_id === "lead";
    const requestIds: number[] = [];
    const previousOnCall = t.onCall;
    t.onCall = call => {
      previousOnCall?.(call);
      if (call.command === "history.window" && selected(call)) requestIds.push(call.id);
    };
    const boundedRead = t.request("history.window", selected);
    const visible = signalArrival(() => {
      const cut = view.current;
      if (cut.replyRows?.some(reply => reply.nodeId === replyId && reply.writing)) return undefined;
      return cut.displayPlan?.entries.find(entry => entry.item.source.nodeId === replyId);
    });
    t.push({ t: "changed", thread_ids: ["lead"], config_changed: false, list: false, history_ends: [{
      thread_id: "lead", seq: 19, attempt_id: attempt, reply_id: replyId, outcome: "adopted",
    }] });
    const call = await boundedRead;
    expect(view.peek().rows.some(row => row.node_id === replyId)).toBe(false);
    const reply = db.answer(call);
    if (!reply.ok) throw new Error(reply.code);
    t.ok(call.id, reply.result);
    expect((await visible.promise).item.source.nodeId).toBe(replyId);
    expect(requestIds).toEqual([call.id]);
  } finally { model.dispose(); data.stop(); }
});

// Studio 558 #5: one Stop/Retry projection, evidence in order (execution image, thread.get, summary).
describe("threadControls", () => {
  const row = (activity: string, state = "idle") => ({ thread_id: "t", activity, state }) as ThreadSummary;
  const detail = (run_id?: string, turn_id?: string) => ({ thread_id: "t", ...(run_id ? { run_id } : {}), ...(turn_id ? { turn_id } : {}) }) as unknown as ThreadDetails;
  const image = (run_id: string | null, recovering: boolean) => ({ execution: { thread_id: "t", run_id, turn_id: run_id ? "turn" : null, recovering } });

  it("takes the execution image over thread.get, and thread.get over the summary", () => {
    // The image says the Run ended; the detail still names one: Stop follows the image.
    expect(threadControls({ threadId: "t", summary: row("receiving"), execution: image(null, false), detail: detail("old-run"), ownerId: "i1" }).stopRun)
      .toEqual({ reason: "action.stopRefused" });
    expect(threadControls({ threadId: "t", summary: row("receiving"), detail: detail("run", "turn"), ownerId: "i1" }))
      .toMatchObject({ stopRun: { runId: "run" }, interruptTurn: { turnId: "turn" } });
    // Only a summary (another row): the Run is read when pressed.
    expect(threadControls({ threadId: "t", summary: row("receiving"), ownerId: undefined }))
      .toMatchObject({ stopRun: { resolveAtPress: true }, retry: { reason: "recovery.retryNotReady" } });
    expect(threadControls({ threadId: "t", summary: row("recovery", "recovery_wait"), ownerId: undefined }).retry).toEqual({ resolveAtPress: true });
    // The open Thread before its detail arrives: nothing to stop or retry yet.
    expect(threadControls({ threadId: "t", summary: row("receiving"), detail: "reading", ownerId: "i1" }).stopRun).toEqual({ reason: "recovery.retryChecking" });
  });

  it("decides both divergent cases from the Thread's best evidence", () => {
    // (a) The image reports recovering while the row activity does not: Retry targets the Run.
    const a = threadControls({ threadId: "t", summary: row("waiting"), execution: image("run", true), ownerId: "i1" });
    expect(a.retry).toEqual({ target: { ownerId: "i1", runId: "run" } });
    expect(a.recovery?.retry).toEqual(a.retry);
    // (b) Activity waiting with no Run in thread.get: nothing to stop.
    expect(threadControls({ threadId: "t", summary: row("waiting"), detail: detail(), ownerId: "i1" }).stopRun).toEqual({ reason: "action.stopRefused" });
  });
});

describe("threadControls without the Thread's own row", () => {
  it("still takes the Run and Turn from thread.get, matched by the Thread id", () => {
    const detail = { thread_id: "t", run_id: "run", turn_id: "turn" } as unknown as ThreadDetails;
    expect(threadControls({ threadId: "t", summary: undefined, detail, ownerId: "i1" }))
      .toMatchObject({ stopRun: { runId: "run" }, interruptTurn: { turnId: "turn" } });
    // Another Thread's detail is not this Thread's evidence.
    expect(threadControls({ threadId: "other", summary: undefined, detail, ownerId: "i1" }).stopRun).toEqual({ reason: "recovery.retryChecking" });
  });
});
