import { DEFAULT_RETAINED_BYTES } from "../../data/src/retained-budget";
import { HistoryBodies } from "../src/history-bodies";
import { computed } from "@preact/signals-core";
import { describe, expect, it, vi } from "vitest";
import { connected, flush, settle, summary } from "../../data/test/harness";
import { fixtureModel, fixturePendingAdapter } from "./fixture";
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
      expect(t.calls("status").some(call => (call.args as { limit?: number }).limit === 200)).toBe(true);
      expect(model.rows.value.map(row => row.summary.thread_id)).toContain("cold");
      expect(model.rows.value.find(row => row.summary.thread_id === "cold")?.summary.activity).toBe("tools");
      expect(model.counts.value.running).toBe(2);
      const inboxRead = data.readActiveRows(["inbox"]);
      await settle(t, db); await inboxRead;
      expect(model.rows.value.map(row => row.summary.thread_id)).toContain("inbox");
      db.threads.changed = summary("changed", { activity: "awaiting_model" });
      t.push({ t: "changed", thread_ids: ["changed"], list: true, config_changed: false });
      await settle(t, db);
      expect(model.rows.value.map(row => row.summary.thread_id)).toContain("changed");
      expect(model.counts.value.running).toBe(3);
      expect(data.activeThreadIds.value).toContain("changed");
      db.threads.waiting = summary("waiting", { activity: "waiting" });
      t.push({ t: "changed", thread_ids: ["waiting"], list: true, config_changed: false });
      await settle(t, db);
      expect(data.activeThreadIds.value).toContain("waiting");
      expect(model.rows.value.find(row => row.summary.thread_id === "waiting")?.status).toBe("waiting");
      db.threads.changed = summary("changed", { activity: "idle" });
      t.push({ t: "changed", thread_ids: ["changed"], list: true, config_changed: false });
      await settle(t, db);
      expect(data.activeThreadIds.value).not.toContain("changed");
      expect(model.counts.value.running).toBe(2);
      expect(model.counts.value.waiting).toBe(1);
      expect(data.activeThreadIds.value).not.toContain("completed");
      expect(data.activeThreadIds.value).not.toContain("stopped");
      t.push({ t: "resync" }); await settle(t, db);
      expect(model.rows.value.map(row => row.summary.thread_id)).toContain("inbox");
    } finally { model.dispose(); }
  });
  it("fetches a tried body candidate once per reader, then permits a changed tail candidate", async () => {
    const { model } = await fixtureModel();
    const internals = model as unknown as {
      composeWindowDisplay(reader: object, handle: object): void;
      loadBody: ReturnType<typeof vi.fn>;
    };
    const candidate = (node_id: string) => ({ node_id, kind: "assistant_response", items: [{ kind: "text", text_complete: false }] });
    const snapshot = { total: 1, range: { last: 0 }, rows: [candidate("first")] };
    const reader = { acceptedView: { peek: () => snapshot, isCurrent: () => true }, refreshConversationInput: () => {} };
    const handle = {};
    vi.spyOn(model, "bodyState").mockReturnValue(undefined);
    const fetch = vi.spyOn(model, "loadBody").mockResolvedValue(undefined);
    try {
      internals.composeWindowDisplay(reader, handle);
      internals.composeWindowDisplay(reader, handle);
      expect(fetch).toHaveBeenCalledTimes(1);
      snapshot.rows = [candidate("second")];
      internals.composeWindowDisplay(reader, handle);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(fetch.mock.calls.map(([node]) => node)).toEqual(["first", "second"]);
    } finally { model.dispose(); }
  });

  it("opens the newest Thread by default and shows only conversation rows", async () => {
    const { model } = await fixtureModel();
    expect(model.selectedId.value).toBe("lead");
    expect(model.conversation.value.map((r) => r.type)).toEqual(["message", "note", "note", "note", "note", "steps", "note", "note"]);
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
      const reader = model.longReader.peek();
      const visible = computed(() => model.bodyState("body-node")?.text);
      const notifications: (string | undefined)[] = [];
      const stop = visible.subscribe(value => notifications.push(value));
      expect(visible.value).toBe("saved body");
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } });
      await flush(8);
      expect(model.handle.peek()).toBe(handle);
      expect(model.longReader.peek()).not.toBe(reader);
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
    expect(newReader).not.toBe(oldReader);
    expect(newReader!.acceptedView.isCurrent(newReader!.acceptedView.peek())).toBe(true);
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

  it("lists models and sends only this Thread's model settings, retaining the saved display on failure", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"] });
    const before = model.details.value!;
    model.openModelPicker();
    await settle(t, db);
    const [choice, second] = model.modelPicker.value.models;
    expect(choice).toEqual({ connection: before.connection, model: "mock-large" });
    const save = model.selectPickerModel(choice!);
    await settle(t, db); await save;
    expect(t.calls("thread.set").at(-1)!.args).toEqual({ thread_id: "lead", ...choice });
    expect(model.details.value!.model).toBe(before.model);
    const answer = db.answer.bind(db);
    db.answer = (c) => c.command === "thread.set" ? { ok: false, code: "invalid_argument", message: "Rejected" } : answer(c);
    const failed = model.selectPickerModel(second!);
    await settle(t, db); await failed;
    expect(model.details.value!.model).toBe(before.model);
    expect(model.modelPicker.value.error).toContain("Rejected");
    model.dispose();
  });

  it("commits an unlisted typed model on the current connection even when its catalog fails", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"], configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "model.list" ? { ok: false, code: "io_failed", message: "Catalog unavailable" } : answer(call);
    } });
    try {
      const before = model.details.value!;
      model.openModelPicker();
      await settle(t, db);
      expect(model.modelPicker.value.catalogErrors).toContain(`${before.connection}: Catalog unavailable`);
      const reads = t.calls("thread.get").length;
      const write = model.commitPickerModelId("  provider/unlisted-v2  ");
      await settle(t, db);
      await write;
      expect(t.calls("thread.set").map(call => call.args)).toEqual([{ thread_id: "lead", connection: before.connection, model: "provider/unlisted-v2" }]);
      expect(t.calls("thread.get")).toHaveLength(reads);
      expect(model.details.value!.model).toBe(before.model);
    } finally { model.dispose(); }
  });

  it("rejects a held model-picker save after owner/session ABA without dispatch", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"] });
    try {
      model.openModelPicker();
      await settle(t, db);
      const choice = model.modelPicker.value.models[0]!;
      const owner = model.data.owner.peek();
      if (owner.state !== "connected") throw new Error("picker ABA requires connected owner");
      const ownerA = owner;
      t.push({ t: "owner", event: "connected", owner: { ...ownerA, info: { ...ownerA.info, instance_id: "picker-aba-owner-b" } } });
      await flush();
      const ownerB = model.data.owner.peek();
      expect(ownerB.state).toBe("connected");
      if (ownerB.state === "connected") expect(ownerB.info.instance_id).toBe("picker-aba-owner-b");
      t.push({ t: "owner", event: "connected", owner: ownerA });
      await flush();
      const restoredOwner = model.data.owner.peek();
      expect(restoredOwner.state).toBe("connected");
      if (restoredOwner.state === "connected") expect(restoredOwner.info.instance_id).toBe(ownerA.info.instance_id);
      await model.selectPickerModel(choice);
      expect(t.calls("thread.set")).toHaveLength(0);
    } finally { model.dispose(); }
  });

  it("does not quick-switch effort without the capability", async () => {
    const { model, t, db } = await fixtureModel();
    try {
      model.openModelPicker();
      await settle(t, db);
      await model.selectPickerEffort("high");
      expect(t.calls("thread.set")).toHaveLength(0);
    } finally { model.dispose(); }
  });

  it("step facts include the saved exit code and duration", async () => {
    const { model } = await fixtureModel();
    try {
      const row = model.conversation.value.find(r => r.type === "steps");
      expect(row?.type === "steps" ? row.steps[0] : undefined).toMatchObject({ status: "completed", exitCode: 0, durationMs: 2400 });
    } finally { model.dispose(); }
  });

  it("settles output when watched Work departs during a read, even without saved History or metadata", async () => {
    const id = "running-without-history";
    const { model, t, db } = await fixtureModel({ configure(db) {
      db.history.lead = db.history.lead!.filter(row => !Array.isArray(row.executions));
      db.shells.lead = [{ execution_id: id, state: "running" }];
      db.work.lead = [{ kind: "shell", id: "shell", thread_id: "lead", run_id: "run-1", execution_id: id, state: "running" }];
    } });
    const reads = () => t.calls("shell.read");
    const unwatch = model.watchOutput(id);
    const hint = () => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    try {
      const initial = reads().at(-1)!;
      db.answered.add(initial.id);
      t.ok(initial.id, { execution_id: id, text: "Starting", output_complete: false });
      await settle(t, db);
      expect(model.outputs.value.get(id)?.text).toBe("Starting");

      let workUpdate: number | undefined;
      const onCall = t.onCall;
      t.onCall = call => {
        onCall?.(call);
        if (call.command === "shell.read" || (call.command === "status" && (call.args as { thread_id?: string }).thread_id === "lead")) {
          db.answered.add(call.id);
          if (call.command === "status") workUpdate = call.id;
        }
      };
      const before = reads().length;
      hint();
      await settle(t, db);
      expect(reads().length).toBeGreaterThan(before);
      const running = reads().at(-1)!;
      expect(workUpdate).toBeDefined();
      db.work.lead = [];
      const status = db.answer(t.calls("status").find(call => call.id === workUpdate)!);
      if (!status.ok) throw new Error("fixture status failed");
      t.ok(workUpdate!, status.result);
      await settle(t, db);
      t.onCall = onCall;
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "shell.read"
        ? { ok: true, result: { execution_id: id, text: "Final saved output", output_complete: true } }
        : answer(call);
      t.ok(running.id, { execution_id: id, text: "Earlier output", output_complete: false });
      await settle(t, db);
      expect(model.outputs.value.get(id)?.text).toBe("Final saved output");

      const settled = reads().length;
      hint();
      await settle(t, db);
      expect(reads()).toHaveLength(settled);
    } finally { unwatch(); model.dispose(); }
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
    t.push({t:"hello",bridge_version:"0.0.1",data_dir:"/temp/owner-a",owner:connected});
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
    expect(model.canStop.value).toBe(true);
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

  it("a failed action says which one and why", async () => {
    const { model, t } = await fixtureModel();
    const archived = model.archive("done");
    await flush();
    t.ownerError(t.calls("thread.archive")[0]!.id, "not_found", "no such thread");
    await archived;
    expect(model.actionError.value).toEqual({ kind: "error", text: "Archive failed: no such thread" });
  });

  it("recovery shows the owner's reason only in that state", async () => {
    const { model, t, db } = await fixtureModel();
    expect(model.recovery.value).toBeUndefined();
    model.openThread("broken");
    await settle(t, db);
    expect(model.recovery.value?.message).toBe("provider: connection interrupted");
    expect(model.canRetry.value).toBe(true);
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
    expect(empty.model.pendingCount.value).toEqual({ count: 0, exact: true });
    expect(empty.model.counts.value.awaiting).toBeUndefined();
    const { model } = await fixtureModel({ pending: fixturePendingAdapter() });
    expect(model.pendingCount.value).toEqual({ count: 2, exact: true });
    expect(model.counts.value.awaiting).toBe(2);
  });

  it("the live preview signal stays connected to the data layer's live frames", async () => {
    const { model, t } = await fixtureModel();
    t.push({ t: "live", thread_id: "lead", attempt_id: "a1", gap: false, deltas: [{ offset: 0, reasoning: false, text: "partial" }] });
    await flush();
    expect(model.handle.value!.preview.value).toMatchObject({ kind: "live", text: "partial", attemptId: "a1" });
  });

  it("leaving the Conversation stops reading its Thread and reopening uses the positional API", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["history.window"] });
    const reads = () => t.calls("history.window").length;
    model.applyRoute({ view: "analytics" });
    await flush();
    expect(t.watches().at(-1)!.thread_ids).toEqual(["lead"]); // passive invalidation only
    const away = reads();
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await settle(t, db);
    expect(reads()).toBe(away);
    expect(model.longReader.value).toBeUndefined(); // The off-route view has no live reader.
    model.applyRoute({ view: "conversation", threadId: "lead" });
    await settle(t, db);
    expect(t.watches().at(-1)!.thread_ids).toEqual(["lead"]);
    expect(reads()).toBeGreaterThan(away);
    expect(model.longReader.value?.acceptedView.peek().rows.length).toBeGreaterThan(0);
    expect(t.calls("history.list")).toHaveLength(0);
  });

  it("opens a different conversation even while display pins use the budget", async () => {
    const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    try {
      data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
      model.openThread("broken");
      await settle(t, db);
      expect(model.selectedId.value).toBe("broken");
      expect(model.details.value?.thread_id).toBe("broken");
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
  const { model, t, db } = await fixtureModel();
  const budget = model.data.retainedBudget;
  budget.setLimit(budget.usage.peek().pinned);
  const stop = model.watchOutput("exec-1");
  const reply = async (text: string, cursor?: string) => {
    await flush();
    const call = t.calls("shell.read").at(-1)!;
    expect(db.answered.has(call.id)).toBe(false);
    db.answered.add(call.id);
    t.ok(call.id, { execution_id: "exec-1", text, cursor });
    await flush();
  };
  try {
    await reply("a".repeat(256), "second");
    await reply("b".repeat(512), "third");
    expect(t.calls("shell.read").at(-1)?.args).toMatchObject({ cursor: "third" });
    for (let i = 0; i < 10; i++) await reply(String(i), i === 9 ? undefined : `cursor-${i}`);
    expect(model.outputs.peek().get("exec-1")).toMatchObject({ text: "a".repeat(256) + "b".repeat(512) + "0123456789" });
    stop();
    expect(model.outputs.peek().has("exec-1")).toBe(false);
  } finally { stop(); model.dispose(); }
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
  const sent=f.model.send('Owned before route change',()=>{f.model.route.value={view:'apps'};});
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
