import { describe, expect, it } from "vitest";
import { activeCursor, details, flush, settle } from "../../data/test/harness";
import { branchTitle, formatRoute, parseRoute, readFamily, readRewind, readWholeFamily } from "../src";
import { Cancel } from "../../data/src";
import type { ThreadSummary } from "../../data/src";
import { fixtureBranches, fixtureModel, fixtureRewind } from "./fixture";
import { signalArrival } from "../../test-support/signal-arrival";

const family = () => readFamily([fixtureBranches]);

describe("reading a family", () => {
  it("keeps what the owner reports, and absence stays absent", () => {
    const f = family();
    expect(f.rootId).toBe("lead");
    const [root, child] = f.items;
    expect(root).toMatchObject({ state: "current", pathNodes: 226, divergence: undefined });
    expect(child).toMatchObject({ parentId: "lead", divergence: { nodeId: "n100", ordinal: 100, request: "step 21" }, nodesAfterDivergence: 12 });
    expect(child!.title).toBeUndefined();
    expect(branchTitle(child!)).toBe("last asked");
  });
  it("merges pages without repeating an item, and carries truncation from any page", () => {
    const f = readFamily([fixtureBranches, { ...fixtureBranches, family_truncated: true }]);
    expect(f.items).toHaveLength(fixtureBranches.items.length);
    expect(f.familyTruncated).toBe(true);
  });
});

describe("rewind facts", () => {
  it("reads a dry run", () => {
    expect(readRewind(fixtureRewind)).toMatchObject({ removedNodes: 125, removedTurns: 25, pathBefore: 226, pathAfter: 101, branchThreadId: undefined, shells: { count: 1, items: ["cargo test"] } });
    expect(readRewind({ ...fixtureRewind, branch_thread_id: "kept" }).branchThreadId).toBe("kept");
  });
});

describe("routes", () => {
  it("branches keep the Thread and the point in the hash", () => {
    for (const r of [{ view: "branches" }, { view: "branches", threadId: "t" }, { view: "branches", threadId: "t", nodeId: "n" }] as const) expect(parseRoute(formatRoute(r))).toEqual(r);
    expect(parseRoute("#/monitor")).toEqual({ view: "conversation" });
    expect(parseRoute("#/threads")).toEqual({ view: "conversation" });
  });
});

describe("Branches over the fake transport", () => {
  const branches = async (route: "branches" | "conversation" = "branches") => {
    const made = await fixtureModel({ route, configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => {
      const args = call.args as { node_id?: string; expect_node_id?: string };
      const node = args.node_id === "n100" ? { node_id: "n100", kind: "user", excerpt: "step 21", selection: { ordinal: 100 } }
        : args.expect_node_id === "n225" ? { node_id: "n225", kind: "user", selection: { ordinal: 225 } } : undefined;
      return call.command === "history.window" && node
        ? { ok: true, result: { thread_id: "lead", revision: 1, total: 226, items: [node] } }
        : answer(call);
    };
    } });
    await settle(made.t, made.db);
    return made;
  };
  it("reads nothing until the view opens; opens no history", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    try {
      expect(t.calls("thread.branches")).toHaveLength(0);
      model.navigate({ view: "branches" });
      await settle(t, db);
      expect(t.calls("thread.branches")).toHaveLength(1);
      expect(t.calls("thread.branches")[0]!.args).toMatchObject({ thread_id: "lead", limit: 200 });
      expect(t.calls("history.list")).toHaveLength(0);
      expect(model.branches.state.value.family?.items).toHaveLength(4);
    } finally { model.dispose(); }
  });
  it("walks pages, and starts over when the cursor expires", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    let n = 0;
    db.answer = (c) => {
      if (c.command !== "thread.branches") return plain(c);
      n++;
      if (n === 1) return { ok: true, result: { ...fixtureBranches, items: fixtureBranches.items.slice(0, 2), next_cursor: "c1" } };
      if (n === 2) return { ok: false, code: "cursor_expired" };
      if (n === 3) return { ok: true, result: { ...fixtureBranches, items: fixtureBranches.items.slice(0, 2), next_cursor: "c2" } };
      return { ok: true, result: { ...fixtureBranches, items: fixtureBranches.items.slice(2) } };
    };
    const read = readWholeFamily(model.ops, model.data.threadContext("lead"));
    await settle(t, db);
    const out = await read;
    expect(out).toMatchObject({ ok: true });
    expect(out.ok && out.family.items).toHaveLength(4);
    expect(n).toBe(4);
  });
  it("gives up on an expiring cursor after its bound and reports it", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = (c) => (c.command === "thread.branches" ? { ok: false, code: "cursor_expired" } : plain(c));
    const read = readWholeFamily(model.ops, model.data.threadContext("lead"));
    await settle(t, db);
    expect(await read).toMatchObject({ ok: false, error: { code: "cursor_expired" } });
  });
  it("keeps the new branch visible when its follow-up request fails", async () => {
    const { t, db, model } = await branches();
    const plain = db.answer;
    db.answer = c => c.command === "message.send" ? { ok: false, code: "invalid_state", message: "Cannot send" } : plain(c);
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    const task = model.branches.forkAt({ threadId: "lead", nodeId: "n100" }, "new request");
    await settle(t, db); await settle(t, db); await task;
    expect(model.branches.fork.value.kind).toBe("done");
    const [held] = model.branches.heldActions();
    expect(held).toMatchObject({ text: "new request", choice: "send" });
    const sending = model.branches.recover(held!.id);
    await settle(t, db); await sending;
    expect(model.branches.actionError.value?.error.diagnosticText).toContain("Cannot send");
    model.dispose();
  });
  it("keeps rewind complete and reports a failed follow-up request", async () => {
    const { t, db, model } = await branches();
    const plain = db.answer;
    db.answer = c => c.command === "message.send" ? { ok: false, code: "invalid_state", message: "Cannot send" } : plain(c);
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    void model.branches.previewRewind(model.branches.target.value!); await settle(t, db);
    const task = model.branches.confirmRewind("new request"); await settle(t, db); await settle(t, db); await task;
    expect(model.branches.rewind.value.kind).toBe("done");
    const [held] = model.branches.heldActions();
    expect(held).toMatchObject({ text: "new request", choice: "send" });
    const sending = model.branches.recover(held!.id);
    await settle(t, db); await sending;
    expect(model.branches.actionError.value?.error.diagnosticText).toContain("Cannot send");
    model.dispose();
  });
  it("rewind runs only after a preview of that exact point, with an operation id only on the real one", async () => {
    const { t, db, model } = await branches();
    const b = model.branches;
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    expect(b.target.value).toEqual({ threadId: "lead", nodeId: "n100" });
    void b.confirmRewind();
    await settle(t, db);
    expect(t.calls("thread.rewind")).toHaveLength(0);
    void b.previewRewind(b.target.value!);
    await settle(t, db);
    expect(b.rewind.value.kind).toBe("ready");
    const [preview] = t.calls("thread.rewind");
    expect(preview!.args).toMatchObject({ thread_id: "lead", node_id: "n100", dry_run: true });
    expect(preview!.operation_id).toBeUndefined();
    void b.confirmRewind();
    await settle(t, db);
    const real = t.calls("thread.rewind")[1]!;
    expect(real.args).toEqual({ thread_id: "lead", node_id: "n100" });
    expect(real.operation_id).toMatch(/^epoch-1:/);
    expect(b.rewind.value).toMatchObject({ kind: "done", facts: { branchThreadId: "kept" } });
  });
  it("choosing another point withdraws the preview", async () => {
    const { t, db, model } = await branches();
    const b = model.branches;
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    void b.previewRewind(b.target.value!);
    await settle(t, db);
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n150" });
    expect(b.rewind.value.kind).toBe("idle");
    void b.confirmRewind();
    await settle(t, db);
    expect(t.calls("thread.rewind")).toHaveLength(1);
  });
  it("a refused preview shows the owner's reason and offers no confirmation", async () => {
    const { t, db, model } = await branches();
    const plain = db.answer;
    db.answer = (c) => (c.command === "thread.rewind" ? { ok: false, code: "invalid_state" } : plain(c));
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    void model.branches.previewRewind(model.branches.target.value!);
    await settle(t, db);
    expect(model.branches.rewind.value).toMatchObject({ kind: "refused", error: { code: "invalid_state" } });
  });
  it("a failed real rewind keeps the preview, so it can be tried again", async () => {
    const { t, db, model } = await branches();
    const plain = db.answer;
    db.answer = (c) => (c.command === "thread.rewind" && !(c.args as { dry_run?: boolean }).dry_run ? { ok: false, code: "invalid_state" } : plain(c));
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    void model.branches.previewRewind(model.branches.target.value!);
    await settle(t, db);
    void model.branches.confirmRewind();
    await settle(t, db);
    expect(model.branches.rewind.value).toMatchObject({ kind: "failed", facts: { removedNodes: 125 } });
  });
  it("fork names the new Thread and re-reads the family", async () => {
    const { t, db, model } = await branches();
    model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    const before = t.calls("thread.branches").length;
    void model.branches.forkAt({ threadId: "lead", nodeId: "n100" });
    await settle(t, db);
    expect(model.branches.fork.value).toMatchObject({ kind: "done", threadId: "forked" });
    expect(t.calls("thread.fork")[0]!.operation_id).toMatch(/^epoch-1:/);
    expect(t.calls("thread.branches").length).toBe(before + 1);
  });
  it("only family hints re-read while open, and not after leaving", async () => {
    const { t, db, model } = await branches();
    const before = t.calls("thread.branches").length;
    db.threads.fresh = { ...db.threads.lead!, thread_id: "fresh" };
    t.push({ t: "changed", config_changed: false, thread_ids: ["fresh"], list: true });
    await settle(t, db);
    expect(t.calls("thread.branches")).toHaveLength(before);
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await settle(t, db);
    const after = t.calls("thread.branches").length;
    expect(after).toBe(before + 1);
    model.applyRoute({ view: "inbox" });
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: true });
    await settle(t, db);
    expect(t.calls("thread.branches").length).toBe(after);
  });

});

describe("Branches while Core restarts (Studio issue 651)", () => {
  const capabilities = ["history.window", "events.named_request_fence"];
  const hello = (instance_id: string, data_dir = "/temp/owner-a", operation_epoch = `${instance_id}.0`) => ({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir,
    owner: { state: "connected", info: { protocol_version: 5, instance_id, operation_epoch, capabilities } } }) as const;
  const opened = async () => {
    const made = await fixtureModel({ route: "branches", threadId: "lead", configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => {
        const args = call.args as { node_id?: string; expect_node_id?: string };
        const node = args.node_id === "n100" ? { node_id: "n100", kind: "user", excerpt: "step 21", selection: { ordinal: 100 } }
          : args.expect_node_id === "n225" ? { node_id: "n225", kind: "user", selection: { ordinal: 225 } } : undefined;
        return call.command === "history.window" && node ? { ok: true, result: { thread_id: "lead", revision: 1, total: 226, items: [node] } } : answer(call);
      };
    } });
    made.model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    made.model.branchCompare.choose("lead");
    made.model.branchCompare.choose("fork-a");
    await settle(made.t, made.db);
    const b = made.model.branches;
    expect(b.family.value).toBeDefined();
    expect(b.target.value).toEqual({ threadId: "lead", nodeId: "n100" });
    expect(b.state.value.error).toBeUndefined();
    return { ...made, b, shown: () => ({ family: b.family.value, graph: b.graphFamily.value, target: b.target.value, error: b.state.value.error, pair: made.model.branchCompare.state.value.selected }) };
  };

  const offline = (model: Awaited<ReturnType<typeof opened>>["model"]) => signalArrival(() => model.connection.value === "connected" ? undefined : true);
  const familyRead = (t: Awaited<ReturnType<typeof opened>>["t"]) => t.request("thread.branches", () => true);

  it("loss keeps the lines, the timeline, the selected point and the pair, and blocks the actions", async () => {
    const { t, model, b, shown } = await opened();
    try {
      const before = shown();
      const lost = offline(model);
      t.drop();
      await lost;
      expect(shown()).toEqual(before);
      expect(shown().family).toBe(before.family);
      const writes = t.calls("thread.fork").length + t.calls("thread.rewind").length;
      await b.forkAt(b.target.value!);
      await b.previewRewind(b.target.value!);
      expect(t.calls("thread.fork").length + t.calls("thread.rewind").length).toBe(writes);
      expect(b.rewind.value.kind).toBe("idle");
      expect(b.windows.value).toBe(true);
    } finally { model.dispose(); }
  });

  it("a return on the same directory keeps everything until the new instance's family replaces it in place", async () => {
    const { t, db, model, b, shown } = await opened();
    try {
      const before = shown();
      const reads = t.calls("thread.branches").length;
      const lost = offline(model);
      t.drop(); await lost;
      const read = familyRead(t);
      t.open(); t.push(hello("i2"));
      await read;
      expect(t.calls("thread.branches").length).toBe(reads + 1);
      expect(shown()).toEqual(before);
      const replaced = signalArrival(() => b.family.value !== before.family && b.graphFamily.value === b.family.value ? b.family.value : undefined);
      await settle(t, db);
      await replaced;
      const after = shown();
      expect(after.family?.items.map(i => i.threadId)).toEqual(before.family?.items.map(i => i.threadId));
      expect(after).toMatchObject({ target: before.target, error: undefined, pair: before.pair });
      expect(t.calls("thread.branches").length).toBe(reads + 1);
      const fork = t.request("thread.fork", () => true);
      void b.forkAt(b.target.value!);
      expect((await fork).operation_id).toMatch(/^i2\.0:/);
    } finally { model.dispose(); }
  });

  it("a loss that ends a hinted family read leaves it outstanding: the same instance's return reads it once", async () => {
    const { t, db, model, b } = await opened();
    try {
      // The hinted read is held unanswered; the rest of the change is answered as usual.
      const prior = t.onCall;
      t.onCall = call => { if (call.command === "thread.branches") db.answered.add(call.id); else prior?.(call); };
      const hinted = familyRead(t);
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(t, db);
      await hinted;
      t.onCall = prior;
      const reads = t.calls("thread.branches").length;
      const before = b.family.value;
      const lost = offline(model);
      t.drop(); await lost;
      const again = familyRead(t);
      t.open(); t.push(hello("i1", "/temp/owner-a", "epoch-1"));
      await again;
      const current = signalArrival(() => b.family.value !== before && b.graphFamily.value === b.family.value ? true : undefined);
      await settle(t, db);
      await current;
      expect(t.calls("thread.branches").length).toBe(reads + 1);
      expect(b.graphCurrent.value).toBe(true);
    } finally { model.dispose(); }
  });

  it("a return on another directory starts over", async () => {
    const { t, db, model, b, shown } = await opened();
    try {
      const lost = offline(model);
      t.drop(); await lost;
      const cleared = signalArrival(() => b.family.value ? undefined : true);
      t.open(); t.push(hello("i2", "/temp/owner-b"));
      await cleared;
      expect(shown()).toMatchObject({ family: undefined, graph: undefined, target: undefined, pair: [] });
      const read = signalArrival(() => b.family.value);
      await settle(t, db);
      await read;
    } finally { model.dispose(); }
  });

  it("an old success or failure that arrives after a new instance is no result; a real refusal is a failure", async () => {
    const { t, db, model, b, shown } = await opened();
    try {
      const before = shown();
      for (const late of ["ok", "error"] as const) {
        const reserved = familyRead(t);
        const old = b.read("lead");
        const call = await reserved;
        db.answered.add(call.id);
        t.push({ t: "owner", event: "restarted", owner: hello(late === "ok" ? "i2" : "i3").owner });
        if (late === "ok") t.ok(call.id, { ...fixtureBranches, items: fixtureBranches.items.slice(0, 1) });
        else t.ownerError(call.id, "invalid_state", "old failure");
        await old;
        expect(shown()).toMatchObject({ target: before.target, error: undefined, pair: before.pair });
        expect(shown().family?.items).toHaveLength(before.family!.items.length);
        await settle(t, db);
      }
      const plain = db.answer;
      db.answer = c => c.command === "thread.branches" ? { ok: false, code: "invalid_state", message: "refused" } : plain(c);
      const refused = b.read("lead");
      await settle(t, db);
      await refused;
      expect(b.state.value.error).toMatchObject({ kind: "owner", code: "invalid_state" });
      expect(shown().family?.items).toHaveLength(before.family!.items.length);
      expect(shown().target).toEqual(before.target);
    } finally { model.dispose(); }
  });
});

describe("leaving these views cancels their reads", () => {
  it("Branches: leaving, and then a hint does nothing; returning reads", async () => {
    const { t, db, model } = await fixtureModel();
    model.applyRoute({ view: "branches", threadId: "lead" });
    await settle(t, db);
    const count = t.calls("thread.branches").length;
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: true,
      summaries: { from: activeCursor(0), to: activeCursor(1), changes: [{ thread_id: "lead", seq: 1, active_unchanged: true }] } });
    await flush();
    expect(t.calls("thread.branches")).toHaveLength(count + 1);
    const first = t.calls("thread.branches").at(-1)!;
    model.applyRoute({ view: "inbox" });
    await flush();
    expect(t.cancels()).toContain(first.id);
    db.answered.add(first.id);
    await settle(t, db);
    expect(model.branches.state.value).toMatchObject({ loading: false, error: undefined });
    expect(t.calls("thread.branches").at(-1)?.id).toBe(first.id);
    model.applyRoute({ view: "branches", threadId: "lead" });
    await settle(t, db);
    expect(model.branches.state.value.family).toBeDefined();
  });
});
