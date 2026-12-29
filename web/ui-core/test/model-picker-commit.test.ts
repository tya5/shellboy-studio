import { describe, expect, it } from "vitest";
import { details } from "../../data/test/harness";
import { signalArrival } from "../../test-support/signal-arrival";
import { closedPicker, transitionModelPicker, type PickerScope, modelChoices } from "../src/model-picker";
import { fixtureModel } from "./fixture";

const capabilities = ["thread.settings", "config.edit"];
const committed = (revision: number, model: string) => details("lead", { detail_revision: revision, connection: "provider", model });

async function pickerFixture() {
  let holdDetails = false;
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities,
    ownerResponds: call => call.command !== "thread.set" && (!holdDetails || call.command !== "thread.get"),
    configure(db) {
      Object.assign(db.details.lead!, { connection: "provider", model: "before" });
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "config.get"
        ? { ok: true, result: { loaded: { values: { connections: { provider: { kind: "http", definition_id: "provider-id" } } } } } }
        : call.command === "model.list" ? { ok: true, result: { connection: "provider", api: "responses", models: ["before", "next"] } }
          : answer(call);
    } });
  await signalArrival(() => f.model.binding.value?.handle?.savedSettings.value?.model === "before" || undefined).promise;
  f.model.openModelPicker();
  await signalArrival(() => modelChoices(f.model.modelPicker.value.connections).some(row => row.model === "next") || undefined).promise;
  return { ...f, hold: (held: boolean) => { holdDetails = held; } };
}

it("shows the committed thread.set answer when no re-read follows", async () => {
  const { t, model, data } = await pickerFixture();
  try {
    const write = t.request("thread.set", () => true);
    const done = model.selectPickerModel({ connection: "provider", model: "next" });
    const call = await write;
    expect(call.args).toMatchObject({ thread_id: "lead", connection: "provider", model: "next" });
    const reads = t.calls("thread.get").length;
    t.ok(call.id, committed(2, "next"));
    await done;
    expect(model.binding.value?.handle?.savedSettings.value).toMatchObject({ model: "next", detail_revision: 2 });
    expect(model.modelPicker.value.error).toBeUndefined();
    expect(t.calls("thread.get")).toHaveLength(reads);
  } finally { model.dispose(); data.stop(); }
});

it("sends and shows two picks in a row with no re-read in between", async () => {
  const { t, model, data } = await pickerFixture();
  try {
    const reads = t.calls("thread.get").length;
    for (const [revision, pick] of [[2, "next"], [3, "before"]] as const) {
      const write = t.request("thread.set", call => (call.args as { model?: string }).model === pick);
      const done = model.selectPickerModel({ connection: "provider", model: pick });
      const call = await write;
      t.ok(call.id, committed(revision, pick));
      await done;
      expect(model.modelPicker.value.error).toBeUndefined();
      expect(model.binding.value?.handle?.savedSettings.value).toMatchObject({ model: pick, detail_revision: revision });
    }
    expect(t.calls("thread.set").map(call => (call.args as { model?: string }).model)).toEqual(["next", "before"]);
    expect(t.calls("thread.get")).toHaveLength(reads);
  } finally { model.dispose(); data.stop(); }
});

it("keeps the committed value when an older re-read arrives after it", async () => {
  const { t, model, data, db, hold } = await pickerFixture();
  try {
    const write = t.request("thread.set", () => true);
    const done = model.selectPickerModel({ connection: "provider", model: "next" });
    const call = await write;
    t.ok(call.id, committed(2, "next"));
    await done;
    hold(true);
    const reread = t.request("thread.get", () => true);
    t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
    const older = await reread;
    t.ok(older.id, { ...db.details.lead!, detail_revision: 1, model: "before" });
    await signalArrival(() => model.binding.value?.handle?.detail.value.value?.detail_revision === 1 && !model.binding.value?.handle.detail.value.loading || undefined).promise;
    expect(model.binding.value?.handle?.savedSettings.value).toMatchObject({ model: "next", detail_revision: 2 });
    // The matching re-read certifies the committed value again.
    hold(false);
    db.threads.lead = { ...db.threads.lead!, detail_revision: 2 };
    Object.assign(db.details.lead!, { detail_revision: 2, model: "next" });
    t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false });
    await signalArrival(() => model.binding.value?.handle?.captureSavedSettings()?.isCurrent() || undefined).promise;
    expect(model.binding.value?.handle?.savedSettings.value).toMatchObject({ model: "next", detail_revision: 2 });
  } finally { model.dispose(); data.stop(); }
});

it("awaits a pending hint's re-read before the committed value allows the next edit, matching or not", async () => {
  const { t, model, data, db, hold } = await pickerFixture();
  try {
    const first = t.request("thread.set", () => true);
    const done = model.selectPickerModel({ connection: "provider", model: "next" });
    const call = await first;
    t.ok(call.id, committed(2, "next"));
    await done;
    expect(model.binding.value?.handle?.captureSavedSettings()?.isCurrent()).toBe(true);
    hold(true);
    const reread = t.request("thread.get", () => true);
    t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
    const held = await reread;
    expect(model.binding.value?.handle?.captureSavedSettings()).toBeUndefined();
    const second = t.request("thread.set", () => true);
    const next = model.selectPickerModel({ connection: "provider", model: "before" });
    expect(t.calls("thread.set")).toHaveLength(1);
    // The re-read settles at the older revision: it does not match, and the edit still goes out.
    t.ok(held.id, { ...db.details.lead!, detail_revision: 1, model: "before" });
    const sent = await second;
    expect(sent.args).toMatchObject({ model: "before" });
    t.ok(sent.id, committed(3, "before"));
    await next;
    expect(model.modelPicker.value.error).toBeUndefined();
    expect(model.binding.value?.handle?.savedSettings.value).toMatchObject({ model: "before", detail_revision: 3 });
  } finally { model.dispose(); data.stop(); }
});

const owner = { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities } } as const;
const scope = { route: { view: "conversation", threadId: "lead" }, owner, handle: { threadId: "lead" } } as unknown as PickerScope;
const demand = (connections: Record<string, "agent" | "http">, status: "ready" | "pending" | "unavailable" = "ready") => ({
  owner: scope.owner, qualified: status === "ready", configStatus: status,
  definitions: new Map(Object.keys(connections).map(name => [name, `${name}-id`])), kinds: new Map(Object.entries(connections)),
});
const settings = { threadId: "lead", connection: "provider", isCurrent: () => true, commit: () => {} };

function listed() {
  const ready = demand({ provider: "http" });
  const opened = transitionModelPicker(closedPicker, { type: "open", scope }).state;
  const loading = transitionModelPicker(opened, { type: "list", scope, demand: ready, settings }).state;
  const receipt = loading.listings!.get("provider")!.receipt;
  return transitionModelPicker(loading, { type: "listed", scope, demand: ready, receipt, settings, outcome: { ids: ["next"] } }).state;
}

it.each([
  ["read-only Thread", { permitted: false, demand: demand({ provider: "http" }), connection: "provider", choice: { kind: "effort", effort: "high" } }, "unavailable"],
  ["loaded settings unavailable", { permitted: true, demand: demand({ provider: "http" }, "unavailable"), connection: "provider", choice: { kind: "effort", effort: "high" } }, "unavailable"],
  ["no saved settings", { permitted: true, demand: demand({ provider: "http" }), connection: undefined, choice: { kind: "effort", effort: "high" } }, "unavailable"],
  ["connection left the config", { permitted: true, demand: demand({ other: "http" }), connection: "provider", choice: { kind: "effort", effort: "high" } }, "changed"],
  ["catalogue entry gone", { permitted: true, demand: demand({ provider: "http" }), connection: "provider", choice: { kind: "catalog", choice: { connection: "provider", model: "gone" } } }, "changed"],
  ["catalogue definition replaced", { permitted: true, demand: { ...demand({ provider: "http" }), definitions: new Map([["provider", "replaced"]]) }, connection: "provider", choice: { kind: "catalog", choice: { connection: "provider", model: "next" } } }, "changed"],
  ["typed ID on an agent connection", { permitted: true, demand: demand({ provider: "agent" }), connection: "provider", choice: { kind: "typed", id: "typed" } }, "changed"],
] as const)("shows a typed outcome instead of sending: %s", (_name, event, kind) => {
  const out = transitionModelPicker(listed(), { type: "write", scope, ...event } as Parameters<typeof transitionModelPicker>[1]);
  expect(out.write).toBeUndefined();
  expect(out.state.view.error).toEqual({ kind });
});

it("leaves the outcome slot to a write already in flight", () => {
  const ready = demand({ provider: "http" });
  const first = transitionModelPicker(listed(), { type: "write", scope, demand: ready, permitted: true, connection: "provider", choice: { kind: "effort", effort: "high" } });
  expect(first.write).toBeDefined();
  const second = transitionModelPicker(first.state, { type: "write", scope, demand: ready, permitted: true, connection: "provider", choice: { kind: "effort", effort: "low" } });
  expect(second.write).toBeUndefined();
  expect(second.state).toBe(first.state);
});

it("lets the owner validate a typed ID, including an empty one", () => {
  const out = transitionModelPicker(listed(), { type: "write", scope, demand: demand({ provider: "http" }), permitted: true, connection: "provider", choice: { kind: "typed", id: "  " } });
  expect(out.write?.changes).toEqual({ connection: "provider", model: "" });
});

describe("accepted lists across openings (#589)", () => {
  type State = ReturnType<typeof listed>;
  const reopen = (state: State, next = demand({ provider: "http" }), at = scope) => {
    const closed = transitionModelPicker(state, { type: "close" }).state;
    expect(closed.view.connections).toEqual([]);
    return transitionModelPicker(transitionModelPicker(closed, { type: "open", scope: at }).state, { type: "list", scope: at, demand: next, settings }).state;
  };
  const answer = (state: State, outcome: { ids: string[]; names?: Record<string, string> } | { error: string }) => transitionModelPicker(state,
    { type: "listed", scope, demand: demand({ provider: "http" }), receipt: state.listings!.get("provider")!.receipt, settings, outcome }).state;
  const shown = (state: State) => ({ rows: modelChoices(state.view.connections).map(row => row.model), states: state.view.connections.map(entry => entry.state) });

  it("shows the accepted rows at once and replaces them when the new answer arrives", () => {
    const reopened = reopen(listed());
    expect(shown(reopened)).toEqual({ rows: ["next"], states: ["listed"] });
    expect(reopened.listings!.get("provider")!.outcome).toBeUndefined();
    expect(shown(answer(reopened, { ids: ["later"] }))).toEqual({ rows: ["later"], states: ["listed"] });
    expect(shown(answer(reopened, { error: "refused" }))).toEqual({ rows: ["next"], states: ["failed"] });
  });

  it("keeps the agent's names with the accepted rows, also under a failure, until an answer replaces them (#597)", () => {
    const named = (state: State) => state.view.connections.map(entry => "names" in entry ? entry.names : undefined);
    const reopened = reopen(answer(reopen(listed()), { ids: ["opus", "plain"], names: { opus: "Opus 5.5" } }));
    expect(named(reopened)).toEqual([{ opus: "Opus 5.5" }]);
    expect(named(answer(reopened, { error: "refused" }))).toEqual([{ opus: "Opus 5.5" }]);
    expect(named(answer(reopened, { ids: ["opus"] }))).toEqual([undefined]);
  });

  it("drops them for a replaced definition, a removed connection and another Core instance", () => {
    const empty = { rows: [], states: ["waiting"] };
    expect(shown(reopen(listed(), { ...demand({ provider: "http" }), definitions: new Map([["provider", "replaced"]]) }))).toEqual(empty);
    // The configuration changes while no picker is open: the removed connection's list leaves at once.
    const closed = transitionModelPicker(listed(), { type: "close" }).state;
    expect(transitionModelPicker(closed, { type: "configured", demand: demand({ other: "http" }, "pending") }).state).toBe(closed);
    const removed = transitionModelPicker(closed, { type: "configured", demand: demand({ other: "http" }) }).state;
    expect([...removed.accepted!.lists.keys()]).toEqual([]);
    expect(shown(reopen(removed))).toEqual(empty);
    const other = { ...owner, info: { ...owner.info, instance_id: "i2" } };
    expect(shown(reopen(listed(), { ...demand({ provider: "http" }), owner: other }, { ...scope, owner: other }))).toEqual(empty);
  });

  it("never keeps an agent's unconfirmed empty answer for the Thread that uses that agent", () => {
    const both = demand({ alpha: "http", robot: "agent" });
    const thread = (id: string, connection: string) => ({ scope: { ...scope, handle: { ...scope.handle, threadId: id } }, settings: { ...settings, connection } });
    const open = (state: State, { scope, settings }: ReturnType<typeof thread>) => transitionModelPicker(transitionModelPicker(transitionModelPicker(state, { type: "close" }).state,
      { type: "open", scope }).state, { type: "list", scope, demand: both, settings }).state;
    const robot = (state: State, { scope, settings }: ReturnType<typeof thread>, ids: string[]) => transitionModelPicker(state,
      { type: "listed", scope, demand: both, receipt: state.listings!.get("robot")!.receipt, settings, outcome: { ids } }).state;
    const http = thread("http-thread", "alpha"), agent = thread("agent-thread", "robot");

    const inHttp = robot(open(closedPicker, http), http, []);
    expect(modelChoices(inHttp.view.connections)).toEqual([{ connection: "robot", model: "" }]);
    expect(shown(open(inHttp, agent))).toEqual({ rows: [], states: ["waiting", "waiting"] });
    expect(shown(robot(open(inHttp, agent), agent, []))).toEqual({ rows: [], states: ["waiting", "checking"] });

    const kept = robot(open(closedPicker, http), http, ["Sonnet"]);
    const reread = robot(open(kept, http), http, []);
    expect(shown(reread).rows).toEqual(["Sonnet"]);
    expect(shown(open(reread, agent)).rows).toEqual(["Sonnet"]);
    expect(transitionModelPicker(kept, { type: "accepted", demand: both, connection: "robot", definition: "robot-id", list: { ids: [] } }).state).toBe(kept);
  });

  it("uses a list Settings accepted, and keeps an agent's rows while its empty answer is checked", () => {
    const agent = demand({ provider: "agent" });
    const accepted = transitionModelPicker(closedPicker, { type: "accepted", demand: agent, connection: "provider", definition: "provider-id", list: { ids: ["Zulu", "Alpha"] } }).state;
    const opened = reopen(accepted, agent);
    expect(shown(opened).rows).toEqual(["Zulu", "Alpha"]);
    const checking = transitionModelPicker(opened, { type: "listed", scope, demand: agent, receipt: opened.listings!.get("provider")!.receipt, settings, outcome: { ids: [] } }).state;
    expect(checking.discovery?.phase).toBe("check");
    expect(shown(checking).rows).toEqual(["Zulu", "Alpha"]);
    const refused = transitionModelPicker(checking, { type: "discovered", scope, demand: agent, discovery: checking.discovery!, settings, outcome: { error: "refused" } }).state;
    expect(shown(refused)).toEqual({ rows: ["Zulu", "Alpha"], states: ["failed"] });
    expect(transitionModelPicker(closedPicker, { type: "accepted", demand: agent, connection: "provider", definition: "old", list: { ids: ["stale"] } }).state).toBe(closedPicker);
  });
});
