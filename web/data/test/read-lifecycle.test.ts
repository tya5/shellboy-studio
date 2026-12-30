import { describe, expect, it, vi } from "vitest";
import { ReadCharge } from "../src/read-cache";
import { RetainedBudget } from "../src/retained-budget";

import { acceptCut, expireCursor, isCompleteEmpty } from "../src/read-cut";
import { transfer } from "../src/read-display";
import { canStart, stepMode, type Mode, type ModeEvent } from "../src/read-mode";
import { cancel, settles, start, supersede } from "../src/read-request";
import { ReadLifecycle, followTransport, indexAction, initialLifecycle, readActivity, transition, type ReadResult, type Request } from "../src/read-lifecycle";

const lease = () => ({ close: vi.fn(), cool: vi.fn(), warm: vi.fn() });

describe("orthogonal read parts", () => {
  it.each([[false, []], [true, []], [true, [1]]] as const)("empty is coverage-qualified (%s, %j)", (complete, rows) => {
    const cut = acceptCut(rows, 2, complete, complete ? undefined : "live");
    expect(isCompleteEmpty(expireCursor(cut), value => !value.length)).toBe(complete && !rows.length);
    expect(expireCursor(cut)).toMatchObject({ value: rows, depth: 2, complete });
  });
  it.each(["cancel", "supersede"] as const)("%s retires the original receipt", kind => {
    const old = start("read");
    const { current } = kind === "cancel" ? cancel(old) : supersede(old, "read");
    expect(settles(current, old)).toBe(false);
    if (current) expect(settles(current, current)).toBe(true);
  });
  it.each([
    [["bind", "cool", "lost", "ready"], ["cooled", "ready"], false],
    [["bind-offline", "ready"], ["active", "ready"], true],
    [["bind", "deny", "ready", "warm"], ["retired", "denied"], false],
    [["deny", "bind", "cool", "warm"], ["active", "ready"], true],
  ] satisfies [ModeEvent[], string[], boolean][])("mode sequence %j", (events, expected, allowed) => {
    const mode = events.reduce(stepMode, { attachment: "retired", readiness: "ready" } as Mode);
    expect([mode.attachment, mode.readiness]).toEqual(expected);
    expect(canStart(mode)).toBe(allowed);
  });
  it.each([["none", 0], ["all", 2]] as const)("transfers display leases: %s", (replace, released) => {
    const old = [lease(), lease()], incoming = lease();
    const result = transfer(old, [incoming], replace);
    for (const dropped of result.released) dropped.close();
    for (const retained of result.leases) retained.warm();
    old.forEach((lease, index) => {
      expect(lease.close).toHaveBeenCalledTimes(Number(index < released));
      expect(lease.warm).toHaveBeenCalledTimes(Number(index >= released));
    });
    expect(incoming.warm).toHaveBeenCalledOnce();
    expect(incoming.close).not.toHaveBeenCalled();
  });
});

type Rows = number[];
const request = (intent: Request<Rows>["intent"]): Request<Rows> => ({ intent, execute: vi.fn() });
const accepted = (value: Rows, depth = 1, cursor?: string, replace = "all" as "all" | "none"): ReadResult<Rows> => ({
  kind: "accepted", value, depth, cursor, complete: cursor === undefined, replace, leases: [lease()],
});
type Event = Parameters<typeof transition<Rows>>[1];
type Step = readonly [Event | "settle", string, ReadResult<Rows>?];
const bind: Event = { type: "demand", newScope: true, request: request("hint") };
const more: Event = { type: "demand", request: request("more") };
const reconcile: Event = { type: "demand", request: request("reconcile"), replace: true };
const hint: Event = { type: "demand", request: request("hint") };
const failed: ReadResult<Rows> = { kind: "failed", error: { kind: "owner", code: "cursor_expired", diagnosticText: "Expired" } };

it("keeps the old scope on refusal and binds the next admitted scope", async () => {
  const reader = new ReadLifecycle<Rows, string>(() => {});
  const scope = (value: string) => ({ value, matches: (bound: string | undefined) => bound === value });
  const started: string[] = [], cancelled: string[] = [];
  const held = reader.request("hint", cancel => {
    started.push("old filter");
    return new Promise(resolve => cancel.add(() => {
      cancelled.push("old filter");
      resolve({ kind: "cancelled" });
    }));
  }, { scope: scope("old filter") });
  try {
    await reader.request("reconcile", async () => {
      started.push("refused filter");
      return accepted([1]);
    }, { scope: scope("refused filter"), admits: () => false });
    expect(reader.state.scope).toBe("old filter");
    expect(started).toEqual(["old filter"]);
    expect(cancelled).toEqual([]);

    const shown = await reader.request("hint", async () => {
      started.push("new filter");
      return accepted([2]);
    }, { scope: scope("new filter") });
    expect(reader.state.scope).toBe("new filter");
    expect(cancelled).toEqual(["old filter"]);
    expect(started).toEqual(["old filter", "new filter"]);
    expect(shown).toEqual([2]);
    expect(await held).toBeUndefined();
  } finally { reader.dispatch({ type: "retire" }); }
});

// mode / demand / accepted rows and coverage / cursor / depth / allowed empty / error
const cases: [string, Step[]][] = [
  ["replace a loaded prefix with a shorter terminal cut", [
    [bind, "active/hint/-/-/-/false/-"], ["settle", "active/-/1p/a/1/false/-", accepted([1], 1, "a")],
    [more, "active/more/1p/a/1/false/-"], ["settle", "active/-/1,2c/-/2/false/-", accepted([1, 2], 2, undefined, "none")],
    [reconcile, "active/reconcile/1,2c/-/2/false/-"], ["settle", "active/-/c/-/1/true/-", accepted([])],
  ]],
  ["accept partial empty and lose its cursor without calling it complete", [
    [bind, "active/hint/-/-/-/false/-"], ["settle", "active/-/p/a/1/false/-", accepted([], 1, "a")],
    [more, "active/more/p/a/1/false/-"], ["settle", "active/-/p/-/1/false/cursor_expired", failed],
    [more, "silent"],
  ]],
  ["failure without coverage, then settle and start deferred More atomically", [
    [bind, "active/hint/-/-/-/false/-"], ["settle", "active/-/-/-/-/false/cursor_expired", failed],
    [hint, "active/hint/-/-/-/false/cursor_expired"], ["settle", "active/-/1p/a/1/false/-", accepted([1], 1, "a")],
    [hint, "active/hint/1p/a/1/false/-"], [more, "active/hint/1p/a/1/false/-"],
    ["settle", "active/more/2p/b/1/false/-", accepted([2], 1, "b")],
  ]],
  ["supersede, cancel, cool, and warm accepted complete empty", [
    [bind, "active/hint/-/-/-/false/-"], ["settle", "active/-/c/-/1/true/-", accepted([])],
    [hint, "active/hint/c/-/1/true/-"], [reconcile, "active/reconcile/c/-/1/true/-"],
    [{ type: "cancel", unavailable: true }, "active/-/c/-/1/false/-"],
    [{ type: "cool" }, "cooled/-/c/-/1/false/-"], [{ type: "ready" }, "cooled/-/c/-/1/false/-"],
    [{ type: "warm", request: request("reconcile") }, "active/reconcile/c/-/1/true/-"],
    [{ type: "retire", denied: true }, "retired/-/-/-/-/false/-"],
  ]],
];

it.each(cases)("composes one publication: %s", (_name, steps) => {
  let state = initialLifecycle<Rows>();
  for (const [input, expected, result] of steps) {
    const event = input === "settle" ? { type: "reply" as const, demand: state.current!, result: result! } : input;
    const next = transition(state, event);
    state = next.next;
    const published = state.cut;
    const status = [state.mode.attachment, state.current?.work.request.intent ?? "-",
      published ? published.value.join(",") + (published.complete ? "c" : "p") : "-",
      published?.cursor ?? "-", published?.depth ?? "-",
      readActivity(state, rows => rows.length === 0).emptyAllowed, state.failure?.error?.kind === "owner" ? state.failure.error.code : "-"].join("/");
    expect(next.publish ? status : "silent").toBe(expected);
    for (const effect of next.effects) if (effect.type === "cancel") {
      const stale = transition(state, { type: "reply", demand: effect.demand, result: accepted([999]) });
      expect(stale.publish).toBe(false);
      expect(stale.effects.map(effect => effect.type)).toEqual(["discard"]);
    }
  }
});

it("evicts only the named cooled cut and keeps its binding", () => {
  let state = transition(initialLifecycle<Rows>(), bind).next;
  state = transition(state, { type: "reply", demand: state.current!, result: accepted([1]) }).next;
  state = transition(state, { type: "cool" }).next;
  expect(transition(state, { type: "evicted", token: {} }).publish).toBe(false);
  const evicted = transition(state, { type: "evicted", token: state.cut!.token });
  expect(evicted.next.cut).toBeUndefined();
  expect(evicted.effects.map(effect => effect.type)).toEqual(["close"]);
  expect(transition(evicted.next, { type: "warm", request: request("reconcile") }).next.current?.work.cut).toBeUndefined();
});

it("replans an index continuation without settling its caller or publishing idle", async () => {
  const publications: ReturnType<typeof indexAction<Rows>>[] = [];
  const life = new ReadLifecycle<Rows>(state => publications.push(indexAction(state, true, true)));
  await life.request("hint", async () => accepted([1], 1, "old"), { newScope: true });
  let settleReplan!: (reply: ReadResult<Rows>) => void;
  const heldReplan = new Promise<ReadResult<Rows>>(resolve => { settleReplan = resolve; });
  let started!: () => void;
  const replanStarted = new Promise<void>(resolve => { started = resolve; });
  let settled = false;
  const beforeMore = publications.length;
  const more = life.request("extend", async (_cancel, cut, replanning) => {
    if (!replanning) return { kind: "replan" };
    expect(cut?.value).toEqual([1]);
    started();
    return heldReplan;
  }, { action: "more" }).then(rows => { settled = true; return rows; });
  await replanStarted;
  expect(settled).toBe(false);
  expect(publications.slice(beforeMore).every(state => state.action === "more" && state.busy)).toBe(true);
  expect(indexAction(life.state, true, true)).toEqual({ action: "more", busy: true });
  settleReplan(accepted([1, 2]));
  await expect(more).resolves.toEqual([1, 2]);
});

it("moves real row charges with the cut, repins on warm, and retires the whole cut when one charge is evicted", async () => {
  const budget = new RetainedBudget(2048);
  const page = ReadCharge.acquire(budget, 128)!;
  const first = ReadCharge.acquire(budget, 128)!;
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => ({ kind: "accepted", value: [1], depth: 1, complete: true,
    leases: [page], replace: "all", edits: new Map([["row", first]]) }), { newScope: true });
  const acquired = budget.usage.value.pinned;
  expect(acquired).toBeGreaterThan(0);
  expect(budget.usage.value.used).toBe(acquired);
  const next = ReadCharge.acquire(budget, 128)!;
  life.dispatch({ type: "revise", revise: () => [2], edits: new Map([["row", next]]) });
  expect(budget.usage.value).toEqual({ used: acquired, pinned: acquired });
  life.dispatch({ type: "cool" });
  expect(budget.usage.value).toEqual({ used: acquired, pinned: 0 });
  expect(life.state.cut?.value).toEqual([2]);
  life.dispatch({ type: "warm" });
  expect(budget.usage.value).toEqual({ used: acquired, pinned: acquired });
  life.dispatch({ type: "cool" });
  // Protect the page alone so the budget must evict the exact-row charge first.
  page.warm();
  budget.setLimit(acquired - 1);
  expect(life.state.cut).toBeUndefined();
  expect(budget.usage.value).toEqual({ used: 0, pinned: 0 });
  expect(life.state.mode.attachment).toBe("cooled");
});

it("a qualification refusal keeps the accepted coverage but withdraws empty eligibility", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([]), { newScope: true });
  const empty = () => readActivity(life.state, rows => !rows.length).emptyAllowed;
  expect(empty()).toBe(true);
  life.dispatch({ type: "qualification-failed", error: { kind: "busy", diagnosticText: "Cannot retain exact observation" } });
  expect(life.state.cut).toMatchObject({ value: [], complete: true });
  expect(empty()).toBe(false);
});

it("does not admit a stale More click after an exact-row refusal", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, "tail"), { newScope: true });
  const action = (state = life.state) => indexAction(state, true, true).action;
  expect(action()).toBe("more");
  life.dispatch({ type: "qualification-failed", error: { kind: "busy", diagnosticText: "Exact row does not fit" } });
  expect(life.state.cut?.cursor).toBe("tail");
  expect(action()).toBe("retry");
  const execute = vi.fn(async () => accepted([2]));
  await expect(life.request("extend", execute, { admits: state => action(state) === "more" })).resolves.toBeUndefined();
  expect(execute).not.toHaveBeenCalled();
  await life.request("reconcile", execute, { admits: state => action(state) === "retry" });
  expect(execute).toHaveBeenCalledOnce();
  expect(life.state.cut?.value).toEqual([2]);
});

it.each([
  ["more", "extend"], ["retry", "reconcile"], ["refresh", "reconcile"],
] as const)("defers a same-scope hint behind admitted %s and plans from its accepted cut", async (action, intent) => {
  const publications: { rows: Rows | undefined; busy: boolean }[] = [];
  const life = new ReadLifecycle<Rows>(state => publications.push({ rows: state.cut?.value, busy: !!state.current }));
  await life.request("hint", async () => accepted([1], 1, "old"), { newScope: true });
  if (action === "retry") life.dispatch({ type: "qualification-failed", error: { kind: "busy", diagnosticText: "Refused" } });
  const qualified = action !== "refresh";
  let settleAction!: (reply: ReadResult<Rows>) => void;
  const done = life.request(intent, () => new Promise(resolve => { settleAction = resolve; }), {
    action, admits: state => indexAction(state, true, qualified).action === action,
  });
  const hint = vi.fn<Request<Rows>["execute"]>(async (_cancel, cut) => {
    expect(cut?.value).toEqual([2]);
    expect(cut?.cursor).toBe("new");
    return accepted([3]);
  });
  const deferred = life.request("hint", hint, { replace: true });
  expect(indexAction(life.state, true, qualified)).toMatchObject({ action, busy: true });
  expect(hint).not.toHaveBeenCalled();
  settleAction(accepted([2], 1, "new"));
  await expect(done).resolves.toEqual([2]);
  expect(publications.find(publication => publication.rows?.includes(2))).toEqual({ rows: [2], busy: true });
  await expect(deferred).resolves.toEqual([3]);
  expect(life.state.cut?.value).toEqual([3]);
});

it("keeps the accepted cut's More and Retry through a hint read; only the person's own action is busy (#532)", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, "old"), { newScope: true });
  expect(indexAction(life.state, true, true, true)).toEqual({ action: "more", busy: false });
  let settleHint!: (reply: ReadResult<Rows>) => void;
  const hint = life.request("hint", () => new Promise(resolve => { settleHint = resolve; }), { replace: true });
  expect(life.state.current).toBeDefined();
  expect(indexAction(life.state, true, true, true)).toEqual({ action: "more", busy: false });
  expect(indexAction(life.state, true, false, true)).toEqual({ action: "more", busy: false });
  const more = life.request("extend", async () => accepted([1, 2]), {
    action: "more", admits: state => { const shown = indexAction(state, true, true, true); return !shown.busy && shown.action === "more"; },
  });
  settleHint(accepted([3], 1, "next"));
  await expect(hint).resolves.toEqual([3]);
  await expect(more).resolves.toEqual([1, 2]);
  await life.request("hint", async () => accepted([1, 2], 1, "next"));
  const refused = { kind: "failed", error: { kind: "busy", diagnosticText: "Refused" } } as const;
  await life.request("more", async () => refused, { action: "more" });
  expect(life.state.failure).toEqual({ kind: "continuation", error: refused.error });
  expect(indexAction(life.state, true, true, true)).toEqual({ action: "retry", busy: false });
  await life.request("hint", async () => refused);
  expect(life.state.failure).toEqual({ kind: "section", error: refused.error });
  expect(indexAction(life.state, true, false, true)).toEqual({ action: "more", busy: false });
  await life.request("more", async () => accepted([1, 2, 3]), { action: "more" });
  expect(life.state.failure).toBeUndefined();
  expect(life.state.cut?.value).toEqual([1, 2, 3]);
});

it("drops only a duplicate More click behind a hint read; the queued one runs once (#532)", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, "old"), { newScope: true });
  let settleHint!: (reply: ReadResult<Rows>) => void;
  const hint = life.request("hint", () => new Promise(resolve => { settleHint = resolve; }), { replace: true });
  const execute = vi.fn<Request<Rows>["execute"]>(async (_cancel, cut) => accepted([...cut!.value, 9], 2));
  const admits = (state: Parameters<typeof indexAction<Rows>>[0]) => { const shown = indexAction(state, true, true, true); return !shown.busy && shown.action === "more"; };
  const first = life.request("extend", execute, { action: "more", admits });
  const duplicate = life.request("extend", execute, { action: "more", admits });
  await expect(duplicate).resolves.toBeUndefined();
  expect(life.state.queued?.action).toBe("more");
  settleHint(accepted([3], 1, "next"));
  await hint;
  await expect(first).resolves.toEqual([3, 9]);
  expect(execute).toHaveBeenCalledTimes(1);
});

it("runs a More queued behind a hint read after a second hint supersedes that read (#532)", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, "old"), { newScope: true });
  void life.request("hint", () => new Promise<ReadResult<Rows>>(() => {}), { replace: true });
  const planned: (Rows | undefined)[] = [];
  const more = life.request("extend", async (_cancel, cut) => { planned.push(cut?.value); return accepted([...cut!.value, 9], 2); }, {
    action: "more", admits: state => { const shown = indexAction(state, true, true, true); return !shown.busy && shown.action === "more"; },
  });
  expect(life.state.queued?.action).toBe("more");
  let settleHint!: (reply: ReadResult<Rows>) => void;
  const second = life.request("hint", () => new Promise(resolve => { settleHint = resolve; }), { replace: true });
  expect(life.state.queued?.action).toBe("more");
  settleHint(accepted([3], 1, "next"));
  await expect(second).resolves.toEqual([3]);
  await expect(more).resolves.toEqual([3, 9]);
  expect(planned).toEqual([[3]]);
});

it("publishes an image without losing its continuation or a pending reconcile", async () => {
  const published: Rows[] = [];
  const machine = new ReadLifecycle<Rows>(state => { if (state.cut) published.push(state.cut.value); });
  await machine.request("hint", async () => accepted([1], 2, "edge"), { newScope: true, available: true });
  expect(machine.summaryImage(() => ({ value: [2], edits: new Map([["row", lease()]]) }))).toBe(true);
  expect(published.at(-1)).toEqual([2]);
  await expect(machine.request("more", async (_cancel, continuation) => {
    expect(continuation?.cursor).toBe("edge");
    return accepted([2, 3]);
  })).resolves.toEqual([2, 3]);

  let settle!: (result: ReadResult<Rows>) => void;
  const reconcile = machine.request("reconcile", () => new Promise(resolve => { settle = resolve; }));
  expect(machine.summaryImage(() => ({ value: [9] }))).toBe(false);
  expect(published.at(-1)).toEqual([2, 3]);
  settle(accepted([4]));
  await reconcile;
  expect(published.at(-1)).toEqual([4]);
});

// Studio issue 590: "not confirmed by the current owner" belongs to the kept cut; `invalidated` keeps its own meaning.
it("marks only a kept cut unconfirmed; an incomplete revise under the same owner asks for a read without it", () => {
  const cut = { ...acceptCut([1, 2], 1, true), token: {}, leases: [], keyed: new Map() };
  const active = { mode: { attachment: "active", readiness: "ready" } as const, cut };
  const revised = transition(active, { type: "revise", revise: () => [1], incomplete: true }).next;
  expect(revised.invalidated).toBe(true);
  expect(revised.cut?.unconfirmed).toBeUndefined();
  const kept = transition(active, { type: "ready", replaced: true, keep: true }).next;
  expect(kept.cut).toMatchObject({ value: [1, 2], unconfirmed: true });
  expect(kept.invalidated).toBeUndefined();
  // An edit carries the kept cut's value on.
  expect(transition(kept, { type: "revise", revise: () => [2] }).next.cut).toMatchObject({ value: [2], unconfirmed: true });
});

it("gives an unconfirmed index cut no continuation, in the action and in the request, until a read may confirm it (Studio #668)", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, "c1"), { newScope: true });
  // Kept over a loss where every read is authorized on its own: shown, unconfirmed.
  life.dispatch({ type: "cancel", unconfirm: true });
  expect(life.state.cut?.unconfirmed).toBe(true);
  expect(indexAction(life.state, true, true, true)).toEqual({ action: "offline", busy: false });
  expect(indexAction(life.state, true, true)).toEqual({ busy: false });
  let extended = false;
  await life.request("extend", async () => { extended = true; return accepted([1, 2], 2); }, { action: "more" });
  expect(extended).toBe(false);
  // A read that may confirm the cut is in flight: More is offered and waits for it.
  let confirm!: (reply: ReadResult<Rows>) => void;
  const confirming = life.request("hint", () => new Promise(resolve => { confirm = resolve; }));
  expect(indexAction(life.state, true, true)).toEqual({ action: "more", busy: false });
  confirm(accepted([1], 1, "c2"));
  await confirming;
  expect(life.state.cut).toMatchObject({ cursor: "c2" });
  expect(life.state.cut?.unconfirmed).toBeUndefined();
});

it("keeps expired More in its lane until the retry restarts from the beginning", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, "expired"), { newScope: true });
  await life.request("more", async () => ({ kind: "failed", error: { kind: "owner", code: "cursor_expired", diagnosticText: "Expired" } }), { action: "more" });
  expect(life.state.cut?.value).toEqual([1]);
  expect(life.state.cut?.cursor).toBeUndefined();
  expect(indexAction(life.state, true, true, true)).toEqual({ action: "retry", busy: false });
  await life.request("reconcile", async (_, cut) => { expect(cut?.cursor).toBeUndefined(); return accepted([2]); }, { continuation: true, action: "retry" });
  expect(life.state.cut?.value).toEqual([2]);
  expect(life.state.failure).toBeUndefined();

});


it.each(["live", "expired"] as const)("keeps a %s continuation refusal visible but fences its Retry until confirmation", async cursor => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("hint", async () => accepted([1], 1, cursor), { newScope: true });
  const error = { kind: "owner", code: cursor === "expired" ? "cursor_expired" : "io_failed", diagnosticText: "Refused" } as const;
  await life.request("extend", async () => ({ kind: "failed", error }), { action: "more", continuation: true });
  const intent = cursor === "expired" ? "reconcile" : "extend";
  const retry = vi.fn(async () => accepted([2]));
  life.dispatch({ type: "cancel", unconfirm: true });
  expect(life.state.failure).toEqual({ kind: "continuation", error });
  expect(indexAction(life.state, true, false, true)).toEqual({ action: "offline", busy: false });
  await life.request(intent, retry, { action: "retry", continuation: true });
  expect(retry).not.toHaveBeenCalled();

  let confirm!: (reply: ReadResult<Rows>) => void;
  const confirming = life.request("hint", () => new Promise(resolve => { confirm = resolve; }));
  expect(indexAction(life.state, true, false, true)).toEqual({ action: "retry", busy: false });
  const queued = life.request(intent, retry, { action: "retry", continuation: true });
  confirm({ kind: "cancelled" });
  await Promise.all([confirming, queued]);
  expect(retry).not.toHaveBeenCalled();
  expect(life.state.failure).toEqual({ kind: "continuation", error });

  await new Promise<Rows | undefined>(done => life.dispatch({ type: "ready", moved: true,
    request: { intent: "hint", execute: async () => ({ kind: "cancelled" }), done } }));
  expect(life.state.failure).toBeUndefined();
  expect(life.state.cut).toBeUndefined();
  expect(life.state.wanted).toBe(true);
  await new Promise<Rows | undefined>(done => life.dispatch({ type: "ready", returned: true,
    request: { intent: "hint", execute: async () => accepted([3]), done } }));
  expect(life.state.wanted).toBeUndefined();
  expect(life.state.failure).toBeUndefined();
  expect(life.state.cut?.value).toEqual([3]);
});

it("restores loss-only confirmation without a read but keeps a replaced cut unconfirmed", () => {
  const cut = { ...acceptCut([1, 2], 1, true), token: {}, leases: [], keyed: new Map() };
  const active = { mode: { attachment: "active", readiness: "ready" } as const, cut };
  const loss = { type: "cancel", unavailable: true, unconfirm: true, reconfirmOnReturn: true } as const;
  const lost = transition(active, loss).next;
  expect(lost.cut?.unconfirmed).toBe(true);
  const restored = transition(lost, { type: "ready" });
  expect(restored.next.cut?.unconfirmed).toBeUndefined();
  expect(restored.next.cut?.token).toBe(cut.token);
  expect(restored.effects).toEqual([]);
  const replacement = transition(lost, { type: "ready", replaced: true, keep: true }).next;
  expect(transition(transition(replacement, loss).next, { type: "ready" }).next.cut?.unconfirmed).toBe(true);
});


it.each(["idle", "open"] as const)("restarts page one on a qualified return with a reader %s", before => {
  let state = transition(initialLifecycle<Rows>(), bind).next;
  state = transition(state, { type: "reply", demand: state.current!, result: accepted([1]) }).next;
  if (before === "open") state = transition(state, reconcile).next;
  const retired = state.current;
  const renewed = transition(state, followTransport("returned", request("reconcile"), { keep: false, restartOnReturn: true }));
  const fresh = renewed.effects.find(effect => effect.type === "start")!;
  expect(renewed.next.cut?.value).toEqual([1]);
  const replacement = transition(renewed.next, { type: "reply", demand: fresh.demand, result: accepted([2]) });
  expect(replacement.publish).toBe(true);
  expect(replacement.next.cut?.value).toEqual([2]);
  if (retired) {
    const late = transition(replacement.next, { type: "reply", demand: retired, result: accepted([3]) });
    expect(late.publish).toBe(false);
    expect(late.next.cut?.value).toEqual([2]);
    expect(late.effects.map(effect => effect.type)).toEqual(["discard"]);
  }
});

it("keeps the default idle same-instance return read-free", async () => {
  const life = new ReadLifecycle<Rows>(() => {});
  await life.request("reconcile", async () => accepted([1]), { newScope: true });
  const read = vi.fn(async () => accepted([2]));
  life.dispatch(followTransport("returned", { intent: "reconcile", execute: read }, { keep: false }));
  expect(read).not.toHaveBeenCalled();
  expect(life.state.cut?.value).toEqual([1]);
});
