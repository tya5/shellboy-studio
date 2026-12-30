import { parseRoute } from "../src/route";
import { arrangementIds, oneColumn } from "../src/arrangement";
import { ArrangementRecord } from "../src/arrangement-record";
import { expect, test } from "vitest";
import { MAX_WATCHED_THREADS } from "../../data/src/store";
import { signalArrival } from "../../test-support/signal-arrival";
import { firstSidebarThread } from "../src/sidebar";
import { fixtureModel } from "./fixture";

type Model = Awaited<ReturnType<typeof fixtureModel>>["model"];
const openError = (model: Model) => {
  const surface = model.surface.value;
  return surface.kind === "refused" || surface.kind === "admitted" ? surface.error : undefined;
};
const retryOpen = (model: Model) => { const surface = model.surface.value; if (surface.kind === "refused") surface.retry?.(); };
const admittedBinding = (model: Model) => { const surface = model.surface.value; return surface.kind === "admitted" ? surface.binding : undefined; };

const matchesThread = (thread_id: string) => (call: { args?: unknown }) => (call.args as { thread_id?: string } | undefined)?.thread_id === thread_id;

test("a refused target keeps its address; Retry admits that target without navigating", async () => {
  const writes: [string, string][] = [];
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _route, mode) => writes.push([hash, mode]) });
  try {
    const lease = (id: string) => {
      const out = data.observeThread(data.threadContext(id));
      if (!out.ok) throw new Error(`Unexpected refusal opening ${id}`);
      return out.value;
    };
    const holds = [lease("lead"), ...Array.from({ length: MAX_WATCHED_THREADS-1 }, (_, i) => lease(`hold-${i}`))];
    model.conversationTabAct({ kind: "place", id: "broken" });
    expect(writes).toEqual([["#/conversation/broken", "push"]]);
    expect(model.selectedId.value).toBe("broken");
    expect(openError(model)).toBeTruthy();
    expect(model.binding.value?.handle).toBeUndefined();
    holds.pop()!.close();
    const detail = t.request("thread.get", matchesThread("broken"));
    const admitted = signalArrival(() => model.details.value?.thread_id === "broken" ? true : undefined);
    try {
      retryOpen(model);
      t.ok((await detail).id, db.details.broken);
      await admitted.promise;
    } finally { admitted.dispose(); }
    expect(openError(model)).toBeUndefined();
    expect(writes).toEqual([["#/conversation/broken", "push"]]);
    for (const hold of holds) hold.close();
  } finally { model.dispose(); }
});

test("a refused destination before opening a tab leaves the existing route and reader in place", async () => {
  const writes: string[] = [];
  const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: hash => writes.push(hash) });
  try {
    for (let i = 0; i < MAX_WATCHED_THREADS - 1; i++) {
      const lease = data.observeThread(data.threadContext(`hold-${i}`));
      expect(lease.ok).toBe(true);
    }
    model.openThread("broken");
    expect(openError(model)).toBeTruthy();
    expect(model.selectedId.value).toBe("lead");
    expect(model.binding.value?.handle?.threadId).toBe("lead");
    expect(model.arrangement.value).toBeUndefined();
    expect(writes).toEqual([]);
    retryOpen(model);
    expect(openError(model)).toBeTruthy();
  } finally { model.dispose(); }
});

test("route replay and hidden close write nothing; close of selected replaces", async () => {
  const writes: [string, string][] = [];
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _route, mode) => writes.push([hash, mode]) });
  try {
    model.conversationTabAct({ kind: "place", id: "child" });
    model.conversationTabAct({ kind: "place", id: "broken" });
    model.applyRoute({ view: "conversation", threadId: "child" });
    model.conversationTabAct({ kind: "close", id: "lead" });
    model.conversationTabAct({ kind: "close", id: "child" });
    expect(model.selectedId.value).toBe("broken");
    expect(writes).toEqual([["#/conversation/child", "push"], ["#/conversation/broken", "push"], ["#/conversation/broken", "replace"]]);
  } finally { model.dispose(); }
});


test("a first-detail refusal owns the tab until Retry admits that Thread", async () => {
  const writes: string[] = [];
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: hash => writes.push(hash) });
  try {
    const target = () => t.request("thread.get", matchesThread("broken"));
    const first = target();
    model.conversationTabAct({ kind: "place", id: "broken" });
    expect(writes).toEqual(["#/conversation/broken"]);
    expect(model.surface.value.kind).toBe("pending");
    expect(model.binding.value?.longReader.value).toBeUndefined();
    const refused = signalArrival(() => model.surface.value.kind === "refused" ? true : undefined);
    try {
      t.ownerError((await first).id, "busy", "Fixture detail refusal");
      await refused.promise;
    } finally { refused.dispose(); }
    expect(openError(model)).toBeTruthy();
    expect(admittedBinding(model)).toBeUndefined();
    const retry = target();
    const admitted = signalArrival(() => admittedBinding(model)?.threadId === "broken" ? true : undefined);
    try {
      retryOpen(model);
      t.ok((await retry).id, db.details.broken);
      await admitted.promise;
    } finally { admitted.dispose(); }
    expect(openError(model)).toBeUndefined();
    expect(writes).toEqual(["#/conversation/broken"]);
  } finally { model.dispose(); }
});

test("confirmed deletion stays visible only while the deleted tab is open with others", async () => {
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
  try {
    model.conversationTabAct({ kind: "place", id: "broken" });
    model.onThreadSetDeleted(["lead"]);
    expect(model.tabDeleted("lead")).toBe(true);
    expect((model.surface.value.kind === "deleted")).toBe(false);
    model.conversationTabAct({ kind: "close", id: "lead" });
    expect(model.tabDeleted("lead")).toBe(false);
    expect(model.selectedId.value).toBe("broken");
  } finally { model.dispose(); }
});

test.each(["delete then close", "close then delete"])("uses today's fallback when the last tab is deleted: %s", async order => {
  const writes: [string, string][] = [];
  const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _route, mode) => writes.push([hash, mode]) });
  try {
    const sidebar = signalArrival(() => firstSidebarThread(data) ?? undefined);
    try { await sidebar.promise; } finally { sidebar.dispose(); }
    model.conversationTabAct({ kind: "place", id: "broken" });
    const close = () => model.conversationTabAct({ kind: "close", id: "lead" });
    const remove = () => model.onThreadSetDeleted(["broken"]);
    if (order === "delete then close") {
      remove();
      expect((model.surface.value.kind === "deleted")).toBe(true);
      expect(model.binding.value?.handle).toBeUndefined();
      expect(writes).toEqual([["#/conversation/broken", "push"]]);
      close();
    } else {
      close();
      expect(arrangementIds(model.arrangement.value)).toEqual(["broken"]);
      remove();
    }
    expect(model.arrangement.value).toBeUndefined();
    expect(model.tabDeleted("broken")).toBe(false);
    expect(model.selectedId.value).toBe("lead");
    expect(writes).toEqual([["#/conversation/broken", "push"], ["#/conversation/lead", "push"]]);
  } finally { model.dispose(); }
});

test("the last deleted tab returns to the empty Conversation when no Thread remains", async () => {
  const writes: [string, string][] = [];
  const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    configure(db) { db.threads = { lead: db.threads.lead!, broken: db.threads.broken! }; },
    onNavigate: (hash, _route, mode) => writes.push([hash, mode]) });
  try {
    const sidebar = signalArrival(() => firstSidebarThread(data) ?? undefined);
    try { await sidebar.promise; } finally { sidebar.dispose(); }
    model.conversationTabAct({ kind: "place", id: "broken" });
    const noOtherThread = signalArrival(() => firstSidebarThread(data, new Set(["lead", "broken"])) === null ? true : undefined);
    try { await noOtherThread.promise; } finally { noOtherThread.dispose(); }
    model.onThreadSetDeleted(["lead", "broken"]);
    model.conversationTabAct({ kind: "close", id: "lead" });
    expect(model.route.value).toEqual({ view: "conversation" });
    expect(model.arrangement.value).toBeUndefined();
    expect(model.binding.value?.handle).toBeUndefined();
    expect(model.selectedId.value).toBeUndefined();
    expect((model.surface.value.kind === "pending")).toBe(false);
    expect(writes).toEqual([["#/conversation/broken", "push"], ["#/conversation", "push"]]);
  } finally { model.dispose(); }
});

test('confirmed deletion retires a paused selected watch without leaving Settings', async () => {
  const { model } = await fixtureModel({ route: 'conversation', threadId: 'lead', ownerResponds: () => true });
  try {
    model.conversationTabAct({ kind: 'place', id: 'broken' });
    const admitted = signalArrival(() => admittedBinding(model)?.threadId === 'broken' ? true : undefined);
    try { await admitted.promise; } finally { admitted.dispose(); }
    const settings = { view: 'settings', section: 'connections' } as const;
    model.navigateToSettingFocus(settings, 'connections.mock.max_tokens');
    model.onThreadSetDeleted(['broken']);
    expect(model.route.value).toEqual(settings);
    expect(model.binding.value?.handle).toBeUndefined();
    model.applyRoute({ view: 'conversation', threadId: 'broken' });
    expect((model.surface.value.kind === "deleted")).toBe(true);
    expect(model.binding.value?.handle).toBeUndefined();
  } finally { model.dispose(); }
});

test("tabs survive a Core restart and reload, but another store does not restore them", async () => {
  const directory = "/temp/owner-a";
  let stored: string | null = null;
  const record = new ArrangementRecord(() => ({ getItem: () => stored, setItem: (_, text) => { stored = text; }, removeItem: () => { stored = null; } }));
  record.write(directory, oneColumn(["lead", "child"], "child"));
  const options = { route: "conversation", threadId: "lead", arrangementRecord: record, ownerResponds: () => true } as const;
  const owner = (instance_id: string) => ({ state: "connected" as const, info: { instance_id, protocol_version: 5, capabilities: ["history.window"] } });
  const f = await fixtureModel(options);
  const admitted = (model: Model) => signalArrival(() => admittedBinding(model)?.threadId === "lead" ? true : undefined);
  try {
    await admitted(f.model).promise;
    expect(arrangementIds(f.model.arrangement.value)).toEqual(["lead", "child"]);
    const announce = (data_dir: string, instance_id: string) => f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir,
      owner: owner(instance_id) });
    const saved = stored;
    announce(directory, "restarted");
    await admitted(f.model).promise;
    expect(arrangementIds(f.model.arrangement.value)).toEqual(["lead", "child"]);
    expect(stored).toBe(saved);
    announce("/temp/owner-b", "other");
    expect(f.model.arrangement.value).toBeUndefined();
    expect(stored).toBe(saved);
    announce(directory, "restarted");
    await admitted(f.model).promise;
    expect(arrangementIds(f.model.arrangement.value)).toEqual(["lead", "child"]);
  } finally { f.model.dispose(); }

  const reload = await fixtureModel({ ...options, initialOwner: owner("restarted") });
  try {
    await admitted(reload.model).promise;
    expect(arrangementIds(reload.model.arrangement.value)).toEqual(["lead", "child"]);
  } finally { reload.model.dispose(); }
});

test.each(["cold address", "previously ready"])("a deleted single Conversation is unavailable to following Apps from a %s", async path => {
  const readyFirst = path === "previously ready";
  const { model, data, t } = await fixtureModel({ route: "conversation", threadId: "lead",
    ownerResponds: call => readyFirst || call.command !== "thread.get" || !matchesThread("lead")(call) });
  const screen = (state: "ready" | "unavailable", id: string) => signalArrival(() => {
    const value = model.appScreen(false);
    return value.state === state && value.thread_id === id ? value : undefined;
  });
  const ready = readyFirst ? screen("ready", "lead") : undefined;
  const missing = screen("unavailable", "lead");
  try {
    if (ready) await ready.promise;
    // The cold-address request may already be sent when the fixture returns.
    const detail = readyFirst ? t.request("thread.get", matchesThread("lead"))
      : t.calls("thread.get").find(matchesThread("lead")) ?? t.request("thread.get", matchesThread("lead"));
    if (readyFirst) t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false });
    t.ownerError((await detail).id, "thread_not_found");
    expect(await missing.promise).toEqual({ state: "unavailable", thread_id: "lead" });
  } finally { ready?.dispose(); missing.dispose(); model.dispose(); data.stop(); }
});

test("deleting the last formerly split tab shows the fallback and does not restore the deleted tab on reload", async () => {
  let saved: string | null = null;
  const record = new ArrangementRecord(() => ({ getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; } }));
  let address = "#/conversation/lead";
  const options = { route: "conversation", ownerResponds: () => true, arrangementRecord: record } as const;
  const { model, data, t, db } = await fixtureModel({ ...options, threadId: parseRoute(address).threadId,
    onNavigate: hash => { address = hash; } });
  const shown = (model: Model, id: string) => signalArrival(() => {
    const screen = model.appScreen(false);
    return screen.state === "ready" && screen.thread_id === id ? screen : undefined;
  });
  const initial = shown(model, "lead");
  const neighbour = shown(model, "broken");
  try {
    await initial.promise;
    model.setConversationSize({ width: 1050, height: 710 });
    expect(model.conversationTabAct({ kind: "right", id: "broken" })).toBe(true);
    await neighbour.promise;
    expect(model.conversationTabAct({ kind: "close", id: "lead" })).toBe(true);
    const detail = t.request("thread.get", matchesThread("broken"));
    const fallback = shown(model, "lead");
    try {
      delete db.threads.broken;
      delete db.details.broken;
      t.push({ t: "changed", thread_ids: ["broken"], list: true, config_changed: false });
      t.ownerError((await detail).id, "thread_not_found");
      await fallback.promise;
      expect(address).toBe("#/conversation/lead");
    } finally { fallback.dispose(); }
  } finally { initial.dispose(); neighbour.dispose(); model.dispose(); data.stop(); }

  const reload = await fixtureModel({ ...options, threadId: parseRoute(address).threadId, configure(db) {
    delete db.threads.broken;
    delete db.details.broken;
  } });
  const reopened = shown(reload.model, "lead");
  try {
    await reopened.promise;
    const { projection } = reload.model.conversationView(false);
    expect(projection?.panes.flatMap(pane => pane.tabs) ?? []).not.toContain("broken");
  } finally { reopened.dispose(); reload.model.dispose(); reload.data.stop(); }
});
