import { ShellboyData } from "../../data/src";
import { RetainedBudget } from "../../data/src/retained-budget";

import { connectedWithHistory, FakeTransport } from "../../data/test/harness";
import { effect } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import { BranchCompare, anchorCandidate } from "../src/branch-compare";
import { readFamily } from "../src/branches";
import type { Operations } from "../../data/src";

const root = { owner: { endpoint: "test" }, threadId: "a" };
const family = () => readFamily([{ thread_id: "a", root_thread_id: "a", items: [
  { selection_revision: 1, thread_id: "a", branch_kind: "unknown", tip: { node_id: "a-tip" } },
  { selection_revision: 1, thread_id: "b", parent_thread_id: "a", branch_kind: "fork", divergence: { parent_selection_revision: 1, node_id: "anchor", ordinal: 2 }, tip: { node_id: "b-tip" } },
  { selection_revision: 1, thread_id: "c", parent_thread_id: "a", branch_kind: "rewind", divergence: { parent_selection_revision: 1, node_id: "other", ordinal: 9 } },
] }]);
const tick = async () => { for (let n = 0; n < 12; n++) await Promise.resolve(); };
function fixture() {
  const calls: { kind: string; args: any; cancel: any }[] = [];
  let handler: ((kind: string, args: any) => Promise<any> | any) | undefined;
  const normal = (kind: string, args: any): any => {
    const start = args.ordinal ?? (args.thread_id === "a" ? 2 : 7);
    const length = args.node_id ? 1 : 50;
    return { ok: true, value: { thread_id: args.thread_id, revision: args.thread_id, total: 1000, items: Array.from({ length }, (_, n) => ({ node_id: n === 0 ? args.node_id ?? args.expect_node_id : `${args.thread_id}-${start + n}`, selection: { ordinal: start + n }, kind: "user", excerpt: "saved" })) } };
  };
  const ops = Object.fromEntries(["historyWindow"].map(kind => [kind, async (context: typeof root, input: object, options: any) => {
    const args = { ...input, thread_id: context.threadId };
    calls.push({ kind, args, cancel: options.cancel }); return handler ? handler(kind, args) : normal(kind, args);
  }])) as unknown as Operations;
  const c = new BranchCompare(ops, root.owner);
  c.context("owner-a/branches/a", true); c.choose("a"); c.choose("b");
  return { c, calls, normal, handle: (fn: typeof handler) => { handler = fn; } };
}

describe("limited Branches compare contracts", () => {
  it("keeps recorded kind, never infers roots/legacy/future", () => {
    const f = family(); expect(f.items.map(i => i.branchKind)).toEqual(["unknown", "fork", "rewind"]);
    expect(readFamily([{ items: [{ selection_revision: 1, thread_id: "x", branch_kind: "future" }] }]).items[0]!.branchKind).toBe("unknown");
  });
  it("only offers direct parent/child or same-parent same-anchor siblings", () => {
    const f = family(); const [a, b, c] = f.items;
    expect(anchorCandidate(a!, b!, f)).toBe("anchor"); expect(anchorCandidate(b!, a!, f)).toBe("anchor");
    expect(anchorCandidate(b!, c!, f)).toBeUndefined();
    expect(anchorCandidate(b!, { ...c!, divergence: b!.divergence }, f)).toBe("anchor");
    for (const flag of ["familyTruncated", "ancestorsTruncated", "rootParentUnavailable"]) expect(anchorCandidate(a!, b!, { ...f, [flag]: true })).toBeUndefined();
  });
  it("verifies each local ordinal and revision independently with exactly four initial calls", async () => {
    const { c, calls } = fixture(); await c.refresh(root, family());
    expect(calls).toHaveLength(4); expect(calls.filter(x => x.args.ordinal !== undefined).map(x => x.args.ordinal)).toEqual([2, 7]);
    expect(c.state.value.sides.map(x => [x.ordinal, x.revision, x.pages.length])).toEqual([[2, "a", 1], [7, "b", 1]]);
    expect(calls.every(x => x.kind === "historyWindow")).toBe(true);
    expect(calls.filter(x => x.args.node_id).every(x => x.args.items === undefined)).toBe(true);
    expect(calls.filter(x => x.args.ordinal !== undefined).every(x => x.args.items === true)).toBe(true);
  });
  it("unsupported pairs do not probe APIs and selection never exceeds two", async () => {
    const { c, calls } = fixture(); c.choose("b"); c.choose("c"); c.choose("b");
    expect(c.state.value.selected).toEqual(["a", "c"]);
    const f = family(); f.items[1]!.divergence = undefined; f.items[2]!.divergence = undefined;
    await c.refresh(root, f); expect(calls).toHaveLength(0); expect(c.state.value.unavailable).toBe(true);
  });
  it.each(["owner-b", "owner-a/route/new", ""])("cancels and discards delayed anchor success after context %s", async context => {
    const { c, calls, handle, normal } = fixture(); const release: (() => void)[] = [];
    handle((kind, args) => new Promise(resolve => release.push(() => resolve(normal(kind, args)))));
    const pending = c.refresh(root, family()); expect(calls).toHaveLength(2);
    c.context(context, context !== ""); for (const done of release) done(); await pending;
    expect(calls).toHaveLength(2); expect(c.state.value.sides).toEqual([]); expect(calls.every(x => x.cancel.cancelled)).toBe(true);
  });
  it("the lost connection keeps the pair and what its sides show; the return marks an unfinished side for the refresh (Studio issue 651)", async () => {
    const { c, calls, handle, normal } = fixture(); await c.refresh(root, family());
    const shown = c.state.value;
    c.context("owner-a/branches/a", false); c.context("owner-a/branches/a", true);
    expect(c.state.value).toBe(shown);
    const release: (() => void)[] = [];
    handle((kind, args) => new Promise(resolve => release.push(() => resolve(normal(kind, args)))));
    const more = c.more(0);
    c.context("owner-a/branches/a", false); release.forEach(f => f()); await more;
    expect(calls.at(-1)!.cancel.cancelled).toBe(true);
    expect(c.state.value).toMatchObject({ selected: ["a", "b"], stale: false });
    expect(c.state.value.sides.map(x => [x.pages.length, x.busy])).toEqual([[1, true], [1, false]]);
    c.context("owner-a/branches/a", true);
    expect(c.state.value.stale).toBe(true);
    handle(undefined); await c.refresh(root, family());
    expect(c.state.value.stale).toBe(false);
    expect(c.state.value.sides.map(x => [x.pages.length, x.busy])).toEqual([[1, false], [1, false]]);
  });
  it("owner ABA and leaving discard late errors without new requests", async () => {
    const { c, calls, handle } = fixture(); const release: (() => void)[] = [];
    handle(() => new Promise(resolve => release.push(() => resolve({ ok: false, error: { message: "late" } }))));
    const p = c.refresh(root, family()); c.context("B", true); c.context("owner-a/branches/a", true); c.leave();
    release.forEach(f => f()); await p; expect(c.state.value.sides).toEqual([]); expect(calls).toHaveLength(2);
  });
  it("keeps two outstanding cancelled calls counted; reentry cannot refill or multiply RPCs", async () => {
    const { c, calls, handle, normal } = fixture(); const release: (() => void)[] = [];
    handle((kind, args) => new Promise(resolve => release.push(() => resolve(normal(kind, args)))));
    const p = c.refresh(root, family()); await c.refresh(root, family()); c.context("B", true); c.choose("a"); c.choose("b"); await c.refresh(root, family());
    expect(calls).toHaveLength(2); release.forEach(f => f()); await p;
    handle(undefined); await c.refresh(root, family()); expect(calls).toHaveLength(6);
  });
  it("holds a 4-page/50-row cache and requests one guarded page per explicit more", async () => {
    const { c, calls } = fixture(); await c.refresh(root, family()); for (let i = 0; i < 7; i++) await c.more(0);
    expect(c.state.value.sides[0]!.pages).toHaveLength(4); expect(c.state.value.sides[0]!.pages.every(p => p.length === 50)).toBe(true);
    expect(calls).toHaveLength(11); expect(calls.slice(4).every(x => x.args.after === 49 && x.args.expect_node_id && x.args.items === true)).toBe(true);
  });
  it("holds the accepted pages on a repeated continuation node and permits only the expected overlap", async () => {
    const { c, handle, normal } = fixture();
    await c.refresh(root, family());
    const pages = c.state.peek().sides[0]!.pages;
    handle((kind, args) => {
      const out = normal(kind, args);
      out.value.items[1].node_id = pages[0]![1]!.node_id;
      return out;
    });
    await c.more(0);
    expect(c.state.peek().sides[0]).toMatchObject({ error: "pathChanged" });
    expect(c.state.peek().sides[0]!.pages).toBe(pages);
    handle(undefined);
    await c.more(0);
    const accepted = c.state.peek().sides[0]!;
    expect(accepted.error).toBeUndefined();
    expect(accepted.pages).toHaveLength(2);
    expect(accepted.pages[1]![0]!.node_id).toBe(pages[0]!.at(-1)!.node_id);
  });
  it("rejects changed revisions/unsafe ordinals and never copies left ordinal", async () => {
    const { c, calls, handle, normal } = fixture();
    handle((kind, args) => { const out = normal(kind, args); if (args.ordinal !== undefined) out.value.revision = "changed"; return out; });
    await c.refresh(root, family()); expect(c.state.value.sides.every(s => s.error === "pathChanged" && !s.pages.length)).toBe(true);
    expect(calls).toHaveLength(4);
  });
  it("unsafe anchor ordinal stops before excerpt RPC", async () => {
    const { c, calls, handle, normal } = fixture();
    handle((kind, args) => { const out = normal(kind, args); out.value.items[0].selection.ordinal = Number.MAX_SAFE_INTEGER + 1; return out; });
    await c.refresh(root, family()); expect(calls).toHaveLength(2); expect(c.state.value.sides.every(x => x.error === "anchorUnavailable")).toBe(true);
  });

  it.each(["initial", "busy", "metadata"])("rejects synchronous owner reentry at %s publication before next RPC", async boundary => {
    const { c, calls } = fixture(); let triggered = false;
    const stop = effect(() => {
      const sides = c.state.value.sides;
      const hit = boundary === "initial" ? sides.length > 0 : boundary === "busy" ? sides.some(s => s.busy) : sides.some(s => s.anchor);
      if (!triggered && hit) { triggered = true; c.context("owner-b", true); }
    });
    try { await c.refresh(root, family()); expect(triggered).toBe(true); expect(calls).toHaveLength(boundary === "metadata" ? 2 : 0); expect(c.state.value.sides).toEqual([]); } finally { stop(); }
  });

  it.each(["pair", "leave", "route"])("initial side publication invalidation by %s starts zero RPCs", async boundary => {
    const { c, calls } = fixture(); let triggered = false;
    const stop = effect(() => {
      if (!triggered && c.state.value.sides.length) { triggered = true; if (boundary === "pair") c.choose("b"); else if (boundary === "leave") c.leave(); else c.context("owner-a/another-route", true); }
    });
    try { await c.refresh(root, family()); expect(calls).toHaveLength(0); expect(c.state.value.sides).toEqual([]); } finally { stop(); }
  });

  it("old settlements cannot clear fresh busy/capacity after owner transition", async () => {
    const { c, calls, handle, normal } = fixture(); const old: (() => void)[] = [];
    handle((kind,args) => new Promise(resolve => old.push(() => resolve(normal(kind,args)))));
    const pending = c.refresh(root, family()); c.context("B",true); c.choose("a"); c.choose("b");
    old.forEach(f => f()); await pending;
    const fresh: (() => void)[] = [];
    handle((kind,args) => new Promise(resolve => fresh.push(() => resolve(normal(kind,args)))));
    const p = c.refresh(root, family()); await tick(); expect(c.state.value.sides.every(s => s.busy)).toBe(true);
    await c.refresh(root, family()); expect(calls).toHaveLength(4);
    c.leave(); fresh.forEach(f => f()); await p; expect(c.state.value.sides).toEqual([]);
  });
  it("owner ABA during initial publish does not revive old invocation", async () => {
    const { c, calls } = fixture(); let once = false;
    const stop = effect(() => { if (!once && c.state.value.sides.length) { once = true; c.context("B",true); c.context("owner-a/branches/a",true); } });
    try { await c.refresh(root, family()); expect(calls).toHaveLength(0); } finally { stop(); }
  });

  it.each(["initial", "busy", "point", "window"].flatMap(boundary => ["B", "ABA", "leave", "pair", "unknownSame", "unchanged"].map(transition => ({ boundary, transition }))))("inventory $boundary x $transition keeps old dispatch/projection fenced", async ({ boundary, transition }) => {
    const { c, calls } = fixture();
    let hit = false; let transientCleared = false;
    const stop = effect(() => {
      const state = c.state.value;
      const reachable = boundary === "initial" ? state.sides.length > 0 : boundary === "busy" ? state.sides.some(s => s.busy) : boundary === "point" ? state.sides.some(s => s.anchor) : state.sides.some(s => s.pages.length);
      if (!hit && reachable) {
        hit = true;
        if (transition === "B") c.context("B",true);
        else if (transition === "ABA") { c.context("B",true); c.context("owner-a/branches/a",true); }
        else if (transition === "leave") c.leave();
        else if (transition === "pair") c.choose("b");
        else if (transition === "unknownSame") { c.context("",false); c.context("owner-a/branches/a",true); }
        if (transition !== "unchanged") transientCleared = !c.state.peek().sides.length;
      }
    });
    try {
      await c.refresh(root, family());
      expect(hit).toBe(true);
      if (transition === "unchanged") expect(calls).toHaveLength(4);
      else {
        expect(transientCleared).toBe(true); expect(c.state.value.sides).toEqual([]);
        expect(calls).toHaveLength(boundary === "initial" || boundary === "busy" ? 0 : boundary === "point" ? 2 : 4);
      }
    } finally { stop(); c.leave(); }
  });
  it("notification refresh reentry issues only the explicit new invocation, not old pair continuation", async () => {
    const { c, calls } = fixture(); let once = false; let fresh: Promise<void> | undefined;
    const stop = effect(() => { if (!once && c.state.value.sides.length) { once = true; fresh = c.refresh(root, family()); } });
    try { await c.refresh(root, family()); await fresh; expect(calls).toHaveLength(4); const cancel = calls[0]!.cancel; expect(calls.every(x => x.cancel === cancel)).toBe(true); expect(cancel.cancelled).toBe(false); } finally { stop(); c.leave(); }
  });

  it.each(["error", "finally", "resetState", "cancelCallback"].flatMap(boundary => ["B", "ABA", "leave", "pair", "unknownSame", "unchanged"].map(transition => ({ boundary, transition }))))("inventory terminal/reset $boundary x $transition owns only its admission", async ({ boundary, transition }) => {
    const { c, calls, handle, normal } = fixture();
    const reset = boundary === "resetState" || boundary === "cancelCallback";
    if (reset) await c.refresh(root, family());
    if (boundary === "error") handle(() => ({ ok:false, error:{ message:"read failed" } }));
    let hit = false; let cleared = false;
    const transitionNow = () => {
      hit = true;
      if (transition === "B") c.context("B",true);
      else if (transition === "ABA") { c.context("B",true); c.context("owner-a/branches/a",true); }
      else if (transition === "leave") c.leave();
      else if (transition === "pair") c.choose("b");
      else if (transition === "unknownSame") { c.context("",false); c.context("owner-a/branches/a",true); }
      if (transition !== "unchanged") cleared = !c.state.peek().sides.length;
    };
    const stop = boundary === "cancelCallback" ? (() => { calls[0]!.cancel.add(transitionNow); return () => {}; })() : effect(() => {
      const state = c.state.value;
      const reached = boundary === "error" ? state.sides.some(s => s.error) : boundary === "finally" ? state.sides.some(s => !s.busy && s.pages.length) : !state.sides.length;
      if (!hit && reached) transitionNow();
    });
    try {
      if (reset) c.context("owner-a/branches/other", true); else await c.refresh(root, family());
      expect(hit).toBe(true);
      if (transition !== "unchanged") { expect(cleared).toBe(true); expect(c.state.value.sides).toEqual([]); }
      const expected = boundary === "error" ? 2 : 4;
      expect(calls).toHaveLength(expected);
    } finally { stop(); c.leave(); handle(normal); }
  });

});


it.each(["anchor", "window"] as const)("does not publish a retired %s as a path error after resync", async phase => {
  const t = new FakeTransport();
  const data = new ShellboyData({ ownerContext: root.owner, retainedBudget: new RetainedBudget(), connect: () => t });
  data.start();
  try {
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", owner: connectedWithHistory });
    const compare = new BranchCompare(data.operations, root.owner);
    compare.context("unchanged-route", true);
    compare.choose("a"); compare.choose("b");
    const windowCall = (id: string) => t.request("history.window", call => {
      const input = call.args as { thread_id: string; expect_node_id?: string };
      return input.thread_id === id && input.expect_node_id === "anchor";
    });
    const windows = phase === "window" ? Promise.all([windowCall("a"), windowCall("b")]) : undefined;
    const reading = compare.refresh(root, family());
    const anchors = t.calls("history.window");
    expect(anchors).toHaveLength(2);
    const reply = (call: (typeof anchors)[number]) => {
      const { thread_id } = call.args as { thread_id: string };
      t.ok(call.id, { thread_id, revision: 1, total: 3, items: [{ node_id: "anchor", kind: "user", selection: { ordinal: 2 } }] });
    };
    if (windows) for (const call of anchors) reply(call);
    const pending = windows ? await windows : anchors;
    for (const call of pending) t.ownerError(call.id, "not_found");
    t.push({ t: "resync" });
    await reading;
    expect(compare.state.value.selected).toEqual(["a", "b"]);
    expect(compare.state.value.sides.map(side => ({ busy: side.busy, error: side.error, pages: side.pages }))).toEqual([
      { busy: false, error: undefined, pages: [] }, { busy: false, error: undefined, pages: [] },
    ]);
  } finally { data.stop(); }
});
