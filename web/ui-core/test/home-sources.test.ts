import { signal } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import { pendingReply } from "../../data/test/harness";
import { signalArrival } from "../../test-support/signal-arrival";
import { homeSources, type HomeSourceView, type VisibleHomeSources } from "../src/home-sources";
import { fixtureModel, usageItem, usagePage } from "./fixture";

const directory = "/temp/owner-a";
const clockAt = (iso: string, offsetMinutes = 540) => ({ now: Date.parse(iso), offsetMinutes });
const noon = clockAt("2026-12-30T12:00:00+09:00");
const today = "2026-12-30T12:30:00+09:00";
const enabled = (id: string, next_at?: string) => ({ schedule_id: id, enabled: true, command: id, cwd: "/tmp", latest: null, next_at });
const series = (input: number) => usageItem("2026-12-30T11:00:00+09:00", { input, cached: 0, output: 50 });
const owner = { state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "epoch-1", capabilities: ["history.window", "events.named_request_fence"] } } as const;

async function rig(sources: VisibleHomeSources["sources"]) {
  let holdDetail = false;
  const fetched = (args: unknown) => !holdDetail || (args as { thread_id: string }).thread_id !== "lead";
  const f = await fixtureModel({ route: "settings", realPending: true, ownerResponds: c =>
    !["schedule.list", "service.list", "usage.get", "message.list"].includes(c.command) &&
    (c.command !== "thread.get" || !!fetched(c.args)) });
  const visible = signal<VisibleHomeSources>();
  const clock = signal(noon);
  const home = homeSources(f.data, f.model.pending, visible, clock);
  const req = (command: string) => f.t.request(command, () => true);
  const show = () => { visible.value = { directory, sources, scheduleThreadId: "lead" }; };
  function outcome<K extends HomeSourceView["kind"]>(kind: K, match: (v: Extract<HomeSourceView, { kind: K }>) => boolean) {
    type Row = Extract<HomeSourceView, { kind: K }>;
    return signalArrival(() => {
      const row = home.view.value.find(v => v.kind === kind) as Row | undefined;
      return row && match(row) ? row : undefined;
    });
  }
  function reconnect(instance = "i1", dir = directory) {
    f.t.open();
    f.t.push({ t: "hello", bridge_version: "test", enrolled_owner: null, data_dir: dir,
      owner: { ...owner, info: { ...owner.info, instance_id: instance, capabilities: [...owner.info.capabilities] } } });
  }
  return { ...f, home, visible, clock, req, show, outcome, reconnect,
    holdLeadDetail() { holdDetail = true; },
    deleteLead() { delete f.db.details.lead; delete f.db.threads.lead; },
    close() { home.close(); f.model.dispose(); f.data.stop(); } };
}

it("uses the already watched Inbox and publishes an accepted named removal without a new read", async () => {
  const f = await rig(["questions"]);
  const pending = f.req("message.list");
  const release = f.model.pending.observe?.();
  const question = f.outcome("questions", v => v.rows.some(r => r.question === "Where is the map?"));
  const removed = f.outcome("questions", v => v.state === "empty");
  try {
    const request = await pending;
    f.show();
    expect(request.args).toMatchObject({ to: "human", reply_state: "awaiting", limit: 16, include_change_cursor: true });
    f.t.okRaw(request.id, { items: [{ ...pendingReply("map", "lead", { kind: "name", name: "human" }, "Where is the map?"),
      order_key: ["2026-01-01T00:00:00Z", "receipt-map"] }], limit: 16, filters: { reply_state: "awaiting" }, change_cursor: "fence-1" });
    expect((await question.promise).count).toEqual({ count: 1, exact: true });
    f.t.push({ t: "named_requests", offer: { reset: false, unit_cursor: "unit-1", changes: { gap: false,
      facts: [{ recipient: "human", message_id: "map", disposition: "replied" }] } } });
    f.t.push({ t: "named_requests", offer: { request: { page_cursor: "fence-1", unit_cursor: "unit-1" },
      fence: { position: "before", coverage: "apply_unit" }, reset: false } });
    await removed.promise;
    expect(f.t.calls("message.list").map(c => c.id)).toEqual([request.id]);
  } finally { question.dispose(); removed.dispose(); release?.(); f.close(); }
});

it("keeps the saved schedule live after Conversation parks, then releases its watch when Home leaves", async () => {
  const f = await rig(["schedule"]);

  const conversation = f.data.openThread(f.data.threadContext("lead"), () => 0);
  if (!conversation.ok) throw new Error("Could not open the fixture conversation");
  const handle = conversation.value;
  const detail = signalArrival(() => handle.detail.value.value);
  const schedule = f.req("schedule.list"), service = f.req("service.list");
  const releaseConversation = handle.observeDefinitions();
  const fresh = f.outcome("schedule", v => v.canOpen && v.rows.some(r => r.id === "new"));
  try {
    await detail.promise;
    f.show();
    f.t.ok((await schedule).id, { thread_id: "lead", items: [enabled("new", today)] });
    f.t.ok((await service).id, { thread_id: "lead", items: [] });
    await fresh.promise;
    handle.pause();
    releaseConversation();
    expect(f.home.view.value[0]).toMatchObject({ kind: "schedule", canOpen: true, rows: [{ id: "new" }] });

    f.visible.value = undefined;
    expect(f.home.view.value).toEqual([]);
    const before = f.t.calls().length;
    await f.data.resyncAll();
    expect(f.t.calls().slice(before).filter(call => ["schedule.list", "service.list"].includes(call.command)
      && (call.args as { thread_id?: string }).thread_id === "lead")).toEqual([]);
  } finally { fresh.dispose(); detail.dispose(); releaseConversation(); handle.close(); f.close(); }
});

it.each(["inspector only", "inspector closes first", "conversation parks first"] as const)("resync reads only definitions after the last ordinary holder leaves: %s", async order => {
  const f = await rig(["schedule"]);
  f.holdLeadDetail();
  const context = f.data.threadContext("lead");
  const answer = f.t.onOwnerCall;
  f.t.onOwnerCall = call => {
    // Refused reads do not seed the cache, so each round exposes its demand on the wire.
    if (["thread.get", "schedule.list", "service.list"].includes(call.command)
      && (call.args as { thread_id?: string }).thread_id === "lead") queueMicrotask(() => f.t.ownerError(call.id, "not_applied"));
    else answer?.(call);
  };
  const conversation = order !== "inspector only" ? f.data.openThread(context, () => 0) : undefined;
  if (conversation?.ok === false) throw new Error("Could not open the fixture conversation");
  f.show();
  const inspector = f.data.observeThread(context);
  if (!inspector.ok) throw new Error("Could not open the fixture inspector");
  const detail = signalArrival(() => inspector.value.detail.value.error);
  const threadReads = (before: number) => f.t.calls().slice(before).filter(call =>
    (call.args as { thread_id?: string }).thread_id === "lead").map(call => call.command);
  try {
    await detail.promise;
    const handle = conversation?.value;
    if (order === "conversation parks first") { handle?.pause(); handle?.pause(); }
    else inspector.value.close();
    if (handle) {
      const before = f.t.calls().length;
      await f.data.resyncAll();
      expect(threadReads(before)).toContain("thread.get");
      if (order === "conversation parks first") inspector.value.close();
      else { handle.pause(); handle.pause(); }
      handle.close();
    }
    const before = f.t.calls().length;
    await f.data.resyncAll();
    const reads = threadReads(before);
    expect(reads).toEqual(expect.arrayContaining(["schedule.list", "service.list"]));
    expect(reads).not.toContain("thread.get");
    expect(reads).not.toContain("history.window");
  } finally { detail.dispose(); inspector.value.close(); conversation?.value.close(); f.close(); }
});

it("opens Home on a parked Thread and retries definitions without asking for detail", async () => {
  const f = await rig(["schedule"]);
  const conversation = f.data.openThread(f.data.threadContext("lead"), () => 0);
  if (!conversation.ok) throw new Error("Could not open the fixture conversation");
  conversation.value.pause();
  const before = f.t.calls().length;
  const schedule = f.req("schedule.list"), service = f.req("service.list");
  const failure = f.outcome("schedule", v => !!v.retry);
  const opened = f.outcome("schedule", v => v.canOpen && v.rows.some(r => r.id === "new"));
  try {
    f.show();
    f.t.ownerError((await schedule).id, "not_applied");
    f.t.ok((await service).id, { thread_id: "lead", items: [] });
    const retry = f.req("schedule.list");
    (await failure.promise).retry?.();
    f.t.ok((await retry).id, { thread_id: "lead", items: [enabled("new", today)] });
    await opened.promise;
    expect(f.t.calls().slice(before).some(c => c.command === "thread.get")).toBe(false);
  } finally { failure.dispose(); opened.dispose(); conversation.value.close(); f.close(); }
});

it("reads only the configured Thread's observed schedule and does not retarget after deletion", async () => {
  const f = await rig(["questions", "schedule", "usage"]);
  const badgeRead = f.req("message.list");
  const releaseBadge = f.model.pending.observe?.();
  const empty = f.outcome("questions", v => v.state === "empty");
  const used = f.outcome("usage", v => v.state === "ready" && v.input?.known === 40);
  const shown = f.outcome("schedule", v => v.canOpen && v.rows.some(r => r.id === "first"));
  const due = f.outcome("schedule", v => v.state === "partial" && !v.rows.length && v.canOpen);
  const gone = f.outcome("schedule", v => v.state === "empty" && !v.rows.length);
  try {
    const badge = await badgeRead;
    f.t.ok(badge.id, { items: [] });
    const schedule = f.req("schedule.list"), service = f.req("service.list");
    const usage = f.req("usage.get");
    f.show();
    f.t.ok((await usage).id, usagePage([series(40)]));
    const a = await schedule, b = await service;
    expect([a.args, b.args]).toEqual([{ thread_id: "lead" }, { thread_id: "lead" }]);
    f.t.ok(a.id, { thread_id: "lead", items: [enabled("late", "2026-12-31T00:00:00+09:00"), enabled("first", today), enabled("unknown")] });
    f.t.ok(b.id, { thread_id: "lead", items: [] });
    expect(await shown.promise).toMatchObject({ threadId: "lead", state: "ready", rows: [{ id: "first" }], count: { count: 1, exact: false } });
    const refreshedSchedule = f.t.request("schedule.list", c => (c.args as { thread_id: string }).thread_id === "lead");
    const refreshedService = f.t.request("service.list", c => (c.args as { thread_id: string }).thread_id === "lead");
    f.t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false });
    const reopened = f.outcome("schedule", v => v.canOpen && v.rows.some(r => r.id === "refreshed"));
    try {
      f.t.ok((await refreshedSchedule).id, { thread_id: "lead", items: [enabled("refreshed", today), enabled("unknown")] });
      f.t.ok((await refreshedService).id, { thread_id: "lead", items: [] });
      await reopened.promise;
    } finally { reopened.dispose(); }
    await empty.promise;
    await used.promise;
    f.clock.value = clockAt("2026-12-30T12:31:00+09:00");
    await due.promise;
    const removed = f.t.request("schedule.list", c => (c.args as { thread_id: string }).thread_id === "lead");
    const removedService = f.req("service.list");
    f.deleteLead();
    f.t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false });
    f.t.ok((await removed).id, { thread_id: "lead", items: [] });
    f.t.ok((await removedService).id, { thread_id: "lead", items: [] });
    expect(await gone.promise).toMatchObject({ threadId: "lead", rows: [] });
  } finally { empty.dispose(); used.dispose(); shown.dispose(); due.dispose(); gone.dispose(); releaseBadge?.(); f.close(); }
});

it("keeps usable usage after a skipped group and a failed continuation; Retry resumes the exact walk", async () => {
  const f = await rig(["usage"]);
  const failed = f.outcome("usage", v => v.state === "stale" && !!v.retry);
  const partial = f.outcome("usage", v => v.state === "ready" && v.input.known === 150 && v.input.lowerBound);
  try {
    const first = f.req("usage.get");
    f.show();
    const request = await first;
    expect(request.args).toEqual({ group_by: "hour", since: "2026-12-29T15:00:00.000Z", until: "2026-12-30T03:00:00.000Z", timezone: "+09:00", limit: 168 });
    const second = f.req("usage.get");
    f.t.ok(request.id, usagePage([series(100), { model_attempts: {} }], "next"));
    const continuation = await second;
    expect(continuation.args).toMatchObject({ cursor: "next" });
    f.t.ownerError(continuation.id, "internal");
    const stale = await failed.promise;
    expect(stale.input?.known).toBe(100);
    const retry = f.req("usage.get");
    stale.retry!();
    const resumed = await retry;
    expect(resumed.args).toEqual(continuation.args);
    f.t.ok(resumed.id, usagePage([series(50)]));
    expect(await partial.promise).toMatchObject({ asOf: (request.args as { until: string }).until, coverage: { scopeIncomplete: true } });
  } finally { failed.dispose(); partial.dispose(); f.close(); }
});

it("retires the old day, does not read an empty midnight interval, and ignores old replies after exit", async () => {
  const f = await rig(["usage"]);
  const ready = f.outcome("usage", v => v.state === "ready" && v.input?.known === 42);
  try {
    const first = f.req("usage.get");
    f.show();
    const old = await first;
    f.clock.value = clockAt("2026-12-31T00:00:00+09:00");
    expect(f.home.view.value.find(v => v.kind === "usage")?.state).toBe("empty");
    expect(f.t.calls("usage.get")).toHaveLength(1);
    const current = f.req("usage.get");
    f.clock.value = clockAt("2026-12-31T00:05:00+10:00", 600);
    const request = await current;
    expect(request.args).toMatchObject({ since: "2026-12-30T14:00:00.000Z", until: "2026-12-30T14:05:00.000Z", timezone: "+10:00" });
    f.t.ok(old.id, usagePage([series(900)]));
    f.t.ok(request.id, usagePage([series(42)]));
    const accepted = await ready.promise;
    const refresh = f.req("usage.get");
    accepted.refresh!();
    const late = await refresh;
    f.visible.value = undefined;
    f.t.ok(late.id, usagePage([series(900)]));
    accepted.refresh!();
    expect(f.home.view.value).toEqual([]);
    expect(f.t.calls("usage.get").map(c => c.id)).toEqual([old.id, request.id, late.id]);
  } finally { ready.dispose(); f.close(); }
});

it("retains a confirmed contribution on loss but never uses it for a different owner instance", async () => {
  const f = await rig(["usage"]);
  const firstCut = f.outcome("usage", v => v.state === "ready" && v.input?.known === 40);
  const sameOwner = f.outcome("usage", v => v.state === "ready" && v.input?.known === 60);
  const newCut = f.outcome("usage", v => v.state === "ready" && v.input?.known === 20);
  try {
    const first = f.req("usage.get");
    f.show();
    f.t.ok((await first).id, usagePage([series(40)]));
    const accepted = await firstCut.promise;
    f.t.drop();
    expect(f.home.view.value.find(v => v.kind === "usage")).toMatchObject({ input: { known: 40 }, refresh: undefined });
    accepted.refresh!();
    f.clock.value = clockAt("2026-12-30T12:05:00+09:00");
    const renewal = f.t.request("usage.get", c => (c.args as { until: string }).until === "2026-12-30T03:05:00.000Z");
    f.reconnect();
    const refreshed = await renewal;
    expect(f.home.view.value.find(v => v.kind === "usage")).toMatchObject({ input: { known: 40 }, reading: true, asOf: "2026-12-30T03:00:00.000Z" });
    f.t.ok(refreshed.id, usagePage([series(60)]));
    await sameOwner.promise;
    f.t.drop();
    const next = f.req("usage.get");
    f.reconnect("i2");
    const request = await next;
    expect(f.home.view.value.find(v => v.kind === "usage")).toMatchObject({ state: "loading", input: { known: undefined } });
    f.t.ok(request.id, usagePage([series(20)]));
    await newCut.promise;
    f.t.drop();
    f.reconnect("i3", "/temp/owner-b");
    expect(f.home.view.value).toEqual([]);
  } finally { firstCut.dispose(); sameOwner.dispose(); newCut.dispose(); f.close(); }
});

it("does not call unreadable accepted usage empty or invent a token value", async () => {
  const f = await rig(["usage"]);
  const partial = f.outcome("usage", v => v.state === "partial" && v.coverage.scopeIncomplete === true);
  try {
    const first = f.req("usage.get");
    f.show();
    f.t.ok((await first).id, usagePage([{ model_attempts: {} }]));
    expect(await partial.promise).toMatchObject({ input: { known: undefined }, output: { known: undefined } });
  } finally { partial.dispose(); f.close(); }
});

describe("a held schedule across a change hint", () => {
  /** The Thread is held all the time by an ordinary reader that asks for no definitions; Home comes and goes. */
  async function held() {
    const f = await rig(["schedule"]);
    const conversation = f.data.openThread(f.data.threadContext("lead"), () => 0);
    if (!conversation.ok) throw new Error("Could not open the fixture conversation");
    const lead = (command: string) => f.t.request(command, c => (c.args as { thread_id?: string }).thread_id === "lead");
    const shown = (id: string) => f.outcome("schedule", v => v.canOpen && v.rows.length === 1 && v.rows[0]!.id === id);
    const answer = async (id: string, reads: { schedule: ReturnType<typeof lead>; service: ReturnType<typeof lead> }) => {
      const rows = shown(id);
      try {
        f.t.ok((await reads.schedule).id, { thread_id: "lead", items: [enabled(id, today)] });
        f.t.ok((await reads.service).id, { thread_id: "lead", items: [] });
        await rows.promise;
      } finally { rows.dispose(); }
    };
    const ask = () => ({ schedule: lead("schedule.list"), service: lead("service.list") });
    const change = () => f.t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
    const first = ask();
    f.show();
    await answer("old", first);
    return { ...f, handle: conversation.value, ask, answer, change, leave() { f.visible.value = undefined; },
      schedules: () => f.t.calls("schedule.list").filter(c => (c.args as { thread_id?: string }).thread_id === "lead").length,
      close() { conversation.value.close(); f.close(); } };
  }

  it.each(["before the reply", "before the queued read starts"])("reads it once for the next reader when the last one left %s", async moment => {
    const f = await held();
    try {
      const sent = f.req("schedule.list");
      f.change();
      await sent;
      // A second change queues its read behind the one on the wire.
      if (moment === "before the queued read starts") f.change();
      f.leave();
      // Away for a while: a cancelled read answers at once, so these later round trips find its queue empty.
      for (const id of ["child", "broken", "hold"]) await f.data.operations.threadGet(f.data.threadContext(id));
      const before = f.schedules();
      const next = f.ask();
      f.show();
      await f.answer("new", next);
      expect(f.schedules() - before).toBe(1);
    } finally { f.close(); }
  });

  it("loses nothing when one of two definition readers leaves", async () => {
    const f = await held();
    const release = f.handle.observeDefinitions();
    try {
      const reads = f.ask();
      f.change();
      const { id } = await reads.schedule, before = f.schedules();
      f.leave();
      f.t.ok(id, { thread_id: "lead", items: [enabled("new", today)] });
      f.t.ok((await reads.service).id, { thread_id: "lead", items: [] });
      const rows = f.outcome("schedule", v => v.canOpen && v.rows[0]?.id === "new");
      try { f.show(); await rows.promise; } finally { rows.dispose(); }
      expect(f.schedules()).toBe(before);
    } finally { release(); f.close(); }
  });

  it("asks nothing on return without a hint", async () => {
    const f = await held();
    try {
      const before = f.schedules();
      f.leave();
      f.show();
      expect(f.home.view.value[0]).toMatchObject({ canOpen: true, rows: [{ id: "old" }] });
      // A read asked on return would be on the wire before this later one is answered.
      await f.data.operations.threadGet(f.data.threadContext("lead"));
      expect(f.schedules()).toBe(before);
    } finally { f.close(); }
  });

  it("takes the answer to a read that went out after the last change", async () => {
    const f = await held();
    try {
      // Four other reads fill the wire, so the read for the first change is still unsent when the second one comes.
      const other = () => f.t.calls("service.list").filter(c => (c.args as { thread_id?: string }).thread_id === "child");
      const busy = Array.from({ length: 4 }, () => f.data.operations.definitions("service", f.data.threadContext("child")));
      expect(other()).toHaveLength(4);
      const before = f.schedules(), reads = f.ask();
      f.change();
      f.change();
      expect(f.schedules()).toBe(before);
      for (const { id } of other()) f.t.ok(id, { thread_id: "child", items: [] });
      await Promise.all(busy);
      await f.answer("new", reads);
      expect(f.schedules() - before).toBe(1);
    } finally { f.close(); }
  });

  it("keeps the shown rows, openable, until the answer to the last change replaces them", async () => {
    const f = await held();
    try {
      const first = f.ask();
      f.change();
      const overtaken = await first.schedule;
      const next = f.ask();
      f.change();
      f.t.ok(overtaken.id, { thread_id: "lead", items: [enabled("overtaken", today)] });
      f.t.ok((await first.service).id, { thread_id: "lead", items: [] });
      // The queued read goes out once the overtaken answer has been handled.
      await next.schedule;
      expect(f.home.view.value[0]).toMatchObject({ canOpen: true, rows: [{ id: "old" }] });
      await f.answer("new", next);
    } finally { f.close(); }
  });
});
