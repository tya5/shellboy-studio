import { fixtureReadSession, fixtureSource } from "../../data/test/read-session";
import { computed, signal, type ReadonlySignal } from "@preact/signals-core";
import { Operations, type OwnerView, type PageTransport } from "../../data/src";
import { Link, MAX_IN_FLIGHT } from "../../data/src/link";
import { FakeTransport } from "../../data/test/harness";
import { expect, it, vi } from "vitest";
import { ConfigEditor } from "../src/config";
import { AppRequests } from "../src/app-request";
import { translator } from "../src/i18n";
import { classifyDiscoveryDispatch, closedPicker, ModelPicker, transitionModelPicker as picker, type PickerScope, modelChoices } from "../src/model-picker";
import { transitionPairing as pair } from "../src/pairing";
import { type ThreadUsageRead, initialThreadAnalytics, observeThreadAnalytics, transitionThreadAnalytics } from "../src/thread-analytics";
import { RightPanel, transitionPanel } from "../src/right-panel";
import { usageFacts } from "../src/usage";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function publication<T>(output: ReadonlySignal<T>, matches: (value: T) => boolean, deliver: () => void): Promise<T> {
  const accepted = deferred<T>();
  const stop = output.subscribe(value => { if (matches(value)) accepted.resolve(value); });
  try { deliver(); return await accepted.promise; } finally { stop(); }
}

const connected = (instance_id: string) => ({ state: "connected", info: { instance_id, protocol_version: 92, capabilities: [] } }) satisfies OwnerView;
const details = { thread_id: "lead", title: "Lead", cwd: "/work", connection: "provider", model: "listed", shells_count: 0 };
const scope: PickerScope = { owner: { state: "unknown" }, handle: { threadId: "lead" }, route: { view: "conversation", threadId: "lead" } };
const model = { connection: "provider", model: "listed" };
const httpKinds = new Map([["provider", "http"]] as const);
const agentKinds = new Map([["provider", "agent"]] as const);
const httpDemand = { owner: scope.owner, qualified: true, configStatus: "ready" as const, kinds: httpKinds, definitions: new Map([["provider", "http-definition"]]) };
const agentDemand = { owner: scope.owner, qualified: true, configStatus: "ready" as const, kinds: agentKinds, definitions: new Map([["provider", "agent-definition"]]) };
const catalog = { kind: "catalog", choice: model } as const;

it("requires an admitted kind for catalog, typed, and effort writes", () => {
  const opened = picker(closedPicker, { type: "open", scope }).state;
  const loading = picker(opened, { type: "list", scope, demand: httpDemand }).state;
  const receipt = loading.listings!.get("provider")!.receipt;
  const listed = picker(loading, { type: "listed", demand: httpDemand, receipt, scope, outcome: { ids: ["listed"] } }).state;
  expect(picker(listed, { type: "write", scope, demand: httpDemand, permitted: false, connection: "provider", choice: { kind: "effort", effort: "high" } }).write).toBeUndefined();
  const save = picker(listed, { type: "write", scope, demand: httpDemand, permitted: true, choice: catalog });
  expect(save.write).toMatchObject({ thread: "lead", changes: model });
  expect(picker(save.state, { type: "write", scope, demand: httpDemand, permitted: true, choice: catalog }).write).toBeUndefined();
  const refusal = picker(save.state, { type: "written", scope, receipt: save.write!.receipt, error: { kind: "owner", error: { kind: "owner", code: "fixture", diagnosticText: "Rejected" } } }).state;
  expect(refusal.view).toMatchObject({ connections: [{ connection: "provider", state: "listed", models: ["listed"] }], error: { kind: "owner", error: { kind: "owner", code: "fixture", diagnosticText: "Rejected" } } });
  const again = picker(refusal, { type: "list", scope, demand: httpDemand }).state;
  const failed = picker(again, { type: "listed", demand: httpDemand, receipt, scope, outcome: { error: "provider: unavailable" } }).state;
  expect(failed.view.connections).toMatchObject([{ state: "failed", error: "provider: unavailable" }]);
  expect(picker(failed, { type: "write", scope, demand: httpDemand, permitted: true, choice: catalog }).write).toBeUndefined();
  const typed = { kind: "typed", id: " typed/model ", connection: "provider" } as const;
  expect(picker(failed, { type: "write", scope, demand: httpDemand, permitted: true, connection: "provider", choice: { kind: "effort", effort: "high" } }).write)
    .toMatchObject({ changes: { effort: "high" } });
  expect(picker(failed, { type: "write", scope, demand: { ...httpDemand, kinds: new Map() }, permitted: true, choice: typed }).write).toBeUndefined();
  expect(picker(failed, { type: "write", scope, demand: httpDemand, permitted: true, choice: typed }).write)
    .toMatchObject({ thread: "lead", changes: { connection: "provider", model: "typed/model" } });
  const replacement = picker(again, { type: "list", scope, demand: agentDemand }).state;
  const agent = picker(replacement, { type: "listed", demand: agentDemand, receipt: replacement.listings!.get("provider")!.receipt, scope, outcome: { ids: [] }, settings: { threadId: scope.handle.threadId, connection: "another", isCurrent: () => true, commit: () => {} } }).state;
  expect(picker(agent, { type: "write", scope, demand: agentDemand, permitted: true, choice: typed }).write).toBeUndefined();
  expect(picker(agent, { type: "write", scope, demand: agentDemand, permitted: true, connection: "provider", choice: { kind: "effort", effort: "high" } }).write)
    .toMatchObject({ changes: { effort: "high" } });
  expect(picker(agent, { type: "write", scope, demand: agentDemand, permitted: true, choice: { kind: "catalog", choice: { connection: "provider", model: "" } } }).write)
    .toMatchObject({ changes: { connection: "provider", model: "" } });
});

it("decodes owner replies but not local pre-send discovery cancellation", () => {
  const cancelled = { ok: false, error: { kind: "cancelled", diagnosticText: "Cancelled" } } as const;
  const decode = vi.fn(() => ({ error: "Refused" }));
  expect(classifyDiscoveryDispatch(false, cancelled, decode)).toBe("unsent");
  expect(decode).not.toHaveBeenCalled();
  expect(classifyDiscoveryDispatch(true, cancelled, decode)).toEqual({ error: "Refused" });
  expect(classifyDiscoveryDispatch(false, { ok: false, error: { kind: "owner", code: "io_failed", diagnosticText: "Refused" } }, decode)).toEqual({ error: "Refused" });
});

it.each(["check", "catalogue"] as const)("keeps the unsent %s phase through refresh", phase => {
  const opened = picker(closedPicker, { type: "open", scope }).state;
  const loading = picker(opened, { type: "list", scope, demand: agentDemand }).state;
  const receipt = loading.listings!.get("provider")!.receipt;
  const settings = { threadId: "lead", connection: "provider", isCurrent: () => true, commit: () => {} };
  let state = picker(loading, { type: "listed", scope, demand: agentDemand, receipt, settings, outcome: { ids: [] } }).state;
  if (phase === "catalogue") state = picker(state, { type: "discovered", scope, demand: agentDemand, discovery: state.discovery!, settings, outcome: "catalogue" }).state;
  const pending = { ...agentDemand, qualified: false, configStatus: "pending" as const };
  const retained = picker(state, { type: "discovered", scope, demand: pending, discovery: state.discovery!, settings, outcome: "unsent" }).state;
  const resumed = picker(retained, { type: "list", scope, demand: agentDemand, settings }).state;
  expect(resumed.discovery?.phase).toBe(phase);
  expect(resumed.view.connections).toMatchObject([{ connection: "provider", state: "checking" }]);
});

it("keeps a later catalog and picker session safe from late results and owner ABA", () => {
  const opened = picker(closedPicker, { type: "open", scope }).state;
  const first = picker(opened, { type: "list", scope, demand: httpDemand }).state;
  const second = picker(opened, { type: "list", scope, demand: httpDemand }).state;
  expect(modelChoices(picker(second, { type: "listed", scope, demand: httpDemand, receipt: first.listings!.get("provider")!.receipt, outcome: { ids: ["listed"] } }).state.view.connections)).toEqual([]);
  const current = picker(second, { type: "listed", scope, demand: httpDemand, receipt: second.listings!.get("provider")!.receipt, outcome: { ids: ["listed"] } }).state;
  const save = picker(current, { type: "write", scope, demand: httpDemand, permitted: true, connection: "provider", choice: { kind: "effort", effort: "high" } });
  const other = { ...scope, owner: { state: "unknown" as const } };
  const retired = picker(save.state, { type: "scope", scope: other }).state;
  expect(picker(retired, { type: "write", scope, demand: httpDemand, permitted: true, choice: catalog }).write).toBeUndefined();
  const reopened = picker(retired, { type: "open", scope }).state;
  expect(picker(reopened, { type: "written", scope, receipt: save.write!.receipt, error: { kind: "owner", error: { kind: "owner", code: "fixture", diagnosticText: "old refusal" } } }).state.view).toEqual(reopened.view);
});

it("keeps independent pairing hosts and rejects stale results for the same host", () => {
  const old = { host: "local", started: 1000 };
  const newer = { host: "local", started: 2000 };
  const hosts = { started: 3000 };
  const started = [old, newer, hosts].reduce((state, receipt) => pair(state, { type: "start", receipt }), { links: {} } as Parameters<typeof pair>[0]);
  expect(pair(started, { type: "refused", receipt: old }).error).toBeUndefined();
  const listed = pair(started, { type: "hosts", receipt: hosts, hosts: ["local"] });
  expect(pair(listed, { type: "link", receipt: newer, link: { url: "local-link", expires_in_seconds: 10 } }))
    .toMatchObject({ hosts: ["local"], links: { local: { url: "local-link", expires: 12000 } } });
});

it("creates a Thread before sending exact reviewed text and opens it only on accepted send", async () => {
  const events: unknown[] = [];
  const owner = connected("a");
  const tool = new AppRequests({
    threadCreate: async args => { events.push(["create", args]); return { ok: true, value: { thread_id: "new-thread", title: "New", cwd: "/work", connection: "provider", model: "listed", shells_count: 0 } }; },
    messageSend: async args => { events.push(["send", args]); return { ok: true, value: { message_id: "sent", thread_id: "new-thread" } }; },
  }, () => owner, () => translator("en"), id => events.push(["open", id]));
  const text = "First review the guide.\nMake a board.";
  const pending = tool.create(text, " /work ");
  expect(await tool.create("Duplicate", "/work")).toEqual({ kind: "not_started" });
  expect(await pending).toEqual({ kind: "accepted", thread: "new-thread" });
  expect(events).toEqual([["create", { cwd: "/work" }], ["send", { thread_id: "new-thread", text }], ["open", "new-thread"]]);
});

it("retains panel row selection after Back, rejects hidden cross-panel navigation and keeps focus with the detail", () => {
  const panel = new RightPanel();
  const write = vi.fn();
  const focus = vi.fn(() => true);
  const target = { kind: "artifact", id: "report" } as const;
  panel.bind({ visible: () => false, collapsed: () => true, write });
  panel.open(target, focus, false, false);
  expect(panel.detail.value).toBeUndefined();
  panel.open(target, focus, true, false);
  expect(panel.tab.value).toBe("outputs");
  expect(panel.detail.value?.opener?.()).toBe(true);
  expect(focus).toHaveBeenCalledOnce();
  panel.close();
  expect(panel.detail.value).toBeUndefined();
  expect(panel.opener.value.outputs).toMatchObject({ kind: "artifact", id: "report" });
  expect(write).not.toHaveBeenCalled();
  const reply = transitionPanel({ tab: "work", openers: {} }, { type: "open", target: { kind: "reply", id: "ask", replySide: "owed_by" }, allowed: true, phone: true });
  expect(reply.tab).toBe("decisions");
});


it("holds picker writes during a config hint and retires only the replaced definition and receipt", async () => {
  const owner = signal<OwnerView>(connected("a"));
  type Catalog = Awaited<ReturnType<Operations["modelList"]>>;
  type Config = Awaited<ReturnType<Operations["configGet"]>>;
  const initial = deferred<Config>(), unrelated = deferred<Config>(), replacement = deferred<Config>();
  const publishConfig = (connections: object): Config => ({ ok: true, source: fixtureSource, value: { loaded: { values: { connections }, redacted_fields: ["connections.stable.base_url", "connections.accepted.base_url"] }, file: {} } });
  const configGet = vi.fn<Operations["configGet"]>().mockReturnValueOnce(initial.promise).mockReturnValueOnce(unrelated.promise).mockReturnValueOnce(replacement.promise);
  const config = new ConfigEditor({ configGet, configSet: vi.fn(), agentConnectionTest: vi.fn(), agentTryReply: vi.fn(), settingsConnectionTest: vi.fn(), credentialsClear: vi.fn() }, { observePageTransport: () => () => {}, readable: () => true }, () => translator("en"));
  config.observeInstance("a");
  const old = deferred<Catalog>(), fresh = deferred<Catalog>(), stable = deferred<Catalog>();
  const delivered = (connection: string, model: string): Catalog => ({ ok: true, source: fixtureSource, value: { connection, api: "responses", models: [model] } });
  let providerReads = 0;
  const modelList = vi.fn<Operations["modelList"]>((args) => args?.connection === "stable" ? stable.promise
    : args?.connection === "provider" ? ++providerReads === 1 ? old.promise : fresh.promise
    : Promise.resolve(delivered("accepted", "keep")));
  const setThreadModel = vi.fn<Operations["setThreadModel"]>(async () => ({ ok: false, error: { kind: "owner", code: "io_failed", diagnosticText: "Write refused" } }));
  const picker = new ModelPicker({ owner, connection: signal("open"), capabilities: signal(["thread.settings", "config.edit"]), operations: { modelList, setThreadModel, agentConnectionTest: vi.fn(async () => ({ ok: false as const, error: { kind: "cancelled" as const, diagnosticText: "Cancelled" } })) } }, config,
    { route: signal({ view: "conversation", threadId: "lead" }), selected: signal("lead"),
      handle: signal({ threadId: "lead", detail: signal({ loading: false, stale: false, error: undefined, value: { ...details, detail_revision: 0 } }), savedSettings: signal({ ...details, detail_revision: 0 }), captureSavedSettings: () => ({ threadId: "lead", connection: details.connection, isCurrent: () => true, commit: () => {} }), savedSettingsPublication: () => undefined }) });
  const manual = { kind: "typed", id: "typed/id", connection: "provider" } as const;
  const effort = { kind: "effort", effort: "high" } as const;
  const accepted = { kind: "catalog", choice: { connection: "accepted", model: "keep" } } as const;
  const same = () => ({ provider: { api: "responses", definition_id: "provider-v1" }, stable: { api: "responses", definition_id: "stable-id", base_url: "https://stable.example/" }, accepted: { api: "responses", definition_id: "accepted-id", base_url: "https://accepted.example/" } });
  try {
    picker.open();
    expect(modelList).not.toHaveBeenCalled();
    await publication(picker.view, view => modelChoices(view.connections).some(entry => entry.connection === "accepted"), () => initial.resolve(publishConfig(same())));
    expect(modelList).toHaveBeenCalledTimes(3);
    config.configChanged();
    expect(picker.view.value).toMatchObject({ qualified: true, configStatus: "ready" });
    expect(modelChoices(picker.view.value.connections)).toEqual([{ connection: "accepted", model: "keep" }]);
    expect(configGet).toHaveBeenCalledTimes(2);
    const submit = picker.write(accepted);
    for (const choice of [manual, effort]) await picker.write(choice);
    expect(setThreadModel).not.toHaveBeenCalled();
    await publication(picker.view, view => view.qualified, () => unrelated.resolve(publishConfig(same())));
    await submit;
    expect(setThreadModel).toHaveBeenCalledOnce();
    setThreadModel.mockClear();
    expect(modelChoices(picker.view.value.connections)).toEqual([{ connection: "accepted", model: "keep" }]);
    expect(modelList).toHaveBeenCalledTimes(3);
    config.configChanged();
    const obsolete = picker.write(manual);
    await publication(picker.view, view => view.qualified && view.kinds.get("provider") === "agent", () => replacement.resolve(publishConfig({ ...same(), provider: { definition_id: "provider-v2", kind: "agent", handler: { command: ["replacement"] } } })));
    await obsolete;
    expect(setThreadModel).not.toHaveBeenCalled();
    expect(picker.view.value.error).toEqual({ kind: "changed" });
    expect(modelList.mock.calls.map(([args]) => args?.connection)).toEqual(["provider", "stable", "accepted", "provider"]);
    old.resolve(delivered("provider", "old"));
    await old.promise;
    await picker.write({ kind: "catalog", choice: { connection: "provider", model: "old" } });
    await picker.write(manual);
    expect(setThreadModel).not.toHaveBeenCalled();
    await publication(picker.view, view => modelChoices(view.connections).some(entry => entry.connection === "stable"), () => stable.resolve(delivered("stable", "held")));
    await publication(picker.view, view => modelChoices(view.connections).some(entry => entry.model === "listed"), () => fresh.resolve(delivered("provider", "listed")));
    expect(modelChoices(picker.view.value.connections).map(entry => entry.model)).toEqual(["listed", "held", "keep"]);
    await picker.write(catalog);
    owner.value = connected("b");
    await picker.write(catalog);
    expect(setThreadModel.mock.calls.map(([thread, changes]) => [thread, changes])).toEqual([["lead", { connection: "provider", model: "listed" }]]);
    expect(setThreadModel.mock.calls[0]?.[2]?.canSend()).toBe(false);
  } finally { picker.dispose(); config.leave(); }
});

// #589: Settings and Conversation share the accepted lists. An answer enters them at the transition that receives it,
// so a later answer for another connection cannot copy an older list back over a newer one.
it("lets an answer enter the accepted lists once, at the transition that receives it", () => {
  const owner = connected("core"), live = { ...scope, owner };
  const demand = { owner, qualified: true, configStatus: "ready" as const, kinds: new Map([["x", "http"], ["y", "http"]] as const), definitions: new Map([["x", "x-def"], ["y", "y-def"]]) };
  const listing = picker(picker(closedPicker, { type: "open", scope: live }).state, { type: "list", scope: live, demand }).state;
  const receipt = (connection: string) => listing.listings!.get(connection)!.receipt;
  const older = picker(listing, { type: "listed", scope: live, demand, receipt: receipt("x"), outcome: { ids: ["old"] } }).state;
  const newer = picker(older, { type: "accepted", demand, connection: "x", definition: "x-def", list: { ids: ["new"] } }).state;
  const after = picker(newer, { type: "listed", scope: live, demand, receipt: receipt("y"), outcome: { ids: ["y1"] } }).state;
  expect(Object.fromEntries([...after.accepted!.lists].map(([connection, { list }]) => [connection, list.ids]))).toEqual({ x: ["new"], y: ["y1"] });
});

it("settles an empty agent catalogue separately from refusal and keeps declared order", () => {
  const opened = picker(closedPicker, { type: "open", scope }).state;
  const loading = picker(opened, { type: "list", scope, demand: agentDemand }).state;
  const receipt = loading.listings!.get("provider")!.receipt;
  const empty = picker(loading, { type: "listed", scope, demand: agentDemand, receipt, outcome: { ids: [] }, settings: { threadId: scope.handle.threadId, connection: "another", isCurrent: () => true, commit: () => {} } }).state;
  expect(empty.view.connections).toEqual([{ connection: "provider", kind: "agent", state: "listed", models: [] }]);
  expect(modelChoices(empty.view.connections)).toEqual([{ connection: "provider", model: "" }]);
  const error = "provider: unavailable";
  const refused = picker(loading, { type: "listed", scope, demand: agentDemand, receipt, outcome: { error } }).state;
  expect(refused.view.connections).toEqual([{ connection: "provider", kind: "agent", state: "failed", error, models: undefined }]);
  expect(modelChoices(refused.view.connections)).toEqual([]);
  const nextDemand = { ...agentDemand, definitions: new Map([["provider", "replacement"]]) };
  const replacement = picker(empty, { type: "list", scope, demand: nextDemand }).state;
  expect(picker(replacement, { type: "listed", scope, demand: nextDemand, receipt, outcome: { error } }).state).toBe(replacement);
  const ids = ["sonnet", "haiku", "sonnet"];
  const fresh = replacement.listings!.get("provider")!.receipt;
  const accepted = picker(replacement, { type: "listed", scope, demand: nextDemand, receipt: fresh, outcome: { ids } }).state;
  expect(modelChoices(accepted.view.connections)).toEqual([{ connection: "provider", model: "sonnet" }, { connection: "provider", model: "haiku" }]);
  const http = picker(opened, { type: "list", scope, demand: httpDemand }).state;
  expect(modelChoices(picker(http, { type: "listed", scope, demand: httpDemand, receipt: http.listings!.get("provider")!.receipt, outcome: { ids } }).state.view.connections))
    .toEqual([{ connection: "provider", model: "sonnet" }, { connection: "provider", model: "haiku" }]);
});

it("replaces a redacted definition only when the loaded ID changes, not on a refusal or file change", async () => {
  const owner = signal<OwnerView>(connected("a"));
  type Catalog = Awaited<ReturnType<Operations["modelList"]>>;
  type Config = Awaited<ReturnType<Operations["configGet"]>>;
  // The hidden component was removed from the URL, not replaced by a marker.
  const wire = (change: string, loadedId: string): Config => ({ ok: true, source: fixtureSource, value: { loaded: {
    content_hash: change, values: { connections: { provider: { base_url: "https://provider.example/", definition_id: loadedId }, stable: { api: "responses", definition_id: "stable-id" }, missing: { kind: "http" } } },
    redacted_fields: ["connections.provider.base_url"],
  }, file: { values: { connections: { provider: { definition_id: change }, missing: { definition_id: "file-only" } } } } } });
  const refused = deferred<Config>(), unchanged = deferred<Config>(), replaced = deferred<Config>();
  const configGet = vi.fn<Operations["configGet"]>().mockResolvedValueOnce(wire("saved-before", "loaded-before"))
    .mockReturnValueOnce(refused.promise).mockReturnValueOnce(unchanged.promise).mockReturnValueOnce(replaced.promise);
  const config = new ConfigEditor({ configGet, configSet: vi.fn(), agentConnectionTest: vi.fn(), agentTryReply: vi.fn(), settingsConnectionTest: vi.fn(), credentialsClear: vi.fn() }, { observePageTransport: () => () => {}, readable: () => true }, () => translator("en"));
  config.observeInstance("a");
  const fresh = deferred<Catalog>();
  const delivered = (connection: string, model: string): Catalog => ({ ok: true, source: fixtureSource, value: { connection, api: "responses", models: [model] } });
  let providerReads = 0;
  const modelList = vi.fn<Operations["modelList"]>(args => args?.connection === "provider"
    ? ++providerReads === 1 ? Promise.resolve(delivered("provider", "old")) : fresh.promise
    : Promise.resolve(delivered("stable", "unchanged")));
  const setThreadModel = vi.fn<Operations["setThreadModel"]>(async () => ({ ok: true, value: details }));
  const picker = new ModelPicker({ owner, connection: signal("open"), capabilities: signal(["thread.settings", "config.edit"]), operations: { modelList, setThreadModel, agentConnectionTest: vi.fn(async () => ({ ok: false as const, error: { kind: "cancelled" as const, diagnosticText: "Cancelled" } })) } }, config,
    { route: signal({ view: "conversation", threadId: "lead" }), selected: signal("lead"),
      handle: signal({ threadId: "lead", detail: signal({ loading: false, stale: false, error: undefined, value: { ...details, detail_revision: 0 } }), savedSettings: signal({ ...details, detail_revision: 0 }), captureSavedSettings: () => ({ threadId: "lead", connection: details.connection, isCurrent: () => true, commit: () => {} }), savedSettingsPublication: () => undefined }) });
  const old = { kind: "catalog", choice: { connection: "provider", model: "old" } } as const;
  try {
    const catalogue = await publication(picker.view, view => modelChoices(view.connections).length === 2, () => picker.open());
    expect(catalogue.configStatus).toBe("ready");
    config.configChanged();
    expect(picker.view.value).toMatchObject({ configStatus: "ready", qualified: true, connections: catalogue.connections });
    await publication(picker.view, view => view.configStatus === "unavailable", () => refused.resolve({ ok: false, source: fixtureSource, error: { kind: "owner", code: "io_failed", diagnosticText: "Read refused" } }));
    expect(picker.view.value.connections).toEqual(catalogue.connections);
    await picker.write(old);
    await picker.write({ kind: "typed", id: "manual", connection: "provider" });
    await picker.write({ kind: "effort", effort: "high" });
    expect(setThreadModel).not.toHaveBeenCalled();
    expect(configGet).toHaveBeenCalledTimes(2);
    config.configChanged();
    await publication(picker.view, view => view.configStatus === "ready", () => unchanged.resolve(wire("saved-changed", "loaded-before")));
    expect(picker.view.value.connections).toEqual(catalogue.connections);
    expect(picker.view.value.kinds.has("missing")).toBe(false);
    expect(modelList).toHaveBeenCalledTimes(2);
    config.configChanged();
    await publication(picker.view, view => view.configStatus === "ready" && modelChoices(view.connections).length === 1, () => replaced.resolve(wire("saved-changed", "loaded-after")));
    expect(modelChoices(picker.view.value.connections)).toEqual([{ connection: "stable", model: "unchanged" }]);
    expect(modelList.mock.calls.map(([args]) => args?.connection)).toEqual(["provider", "stable", "provider"]);
    await picker.write(old);
    expect(setThreadModel).not.toHaveBeenCalled();
    await publication(picker.view, view => modelChoices(view.connections).some(row => row.model === "listed"), () => fresh.resolve(delivered("provider", "listed")));
    await picker.write(catalog);
    expect(setThreadModel).toHaveBeenCalledWith("lead", model, expect.anything());
  } finally { picker.dispose(); config.leave(); }
});

it("does not send or navigate when an admitted Create completes after Core replacement", async () => {
  let owner = connected("a");
  const create = deferred<Awaited<ReturnType<Operations["threadCreate"]>>>();
  const threadCreate = vi.fn<Operations["threadCreate"]>(() => create.promise);
  const messageSend = vi.fn<Operations["messageSend"]>();
  const navigate = vi.fn();
  const tool = new AppRequests({ threadCreate, messageSend }, () => owner, () => translator("en"), navigate);
  const pending = tool.create("Reviewed", "/work");
  const dispatch = threadCreate.mock.calls[0]?.[2];
  expect(dispatch?.selectedInstance).toBe("a");
  expect(dispatch?.canSend()).toBe(true);
  owner = connected("b");
  expect(dispatch?.canSend()).toBe(false);
  create.resolve({ ok: true, value: details });
  expect(await pending).toMatchObject({ kind: "partial", thread: "lead" });
  expect(messageSend).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

it("does not navigate after an accepted Send from the previous Core", async () => {
  let owner = connected("a");
  const sent = deferred<Awaited<ReturnType<Operations["messageSend"]>>>();
  const started = deferred<void>();
  const navigate = vi.fn();
  const messageSend = vi.fn<Operations["messageSend"]>(() => { started.resolve(); return sent.promise; });
  const tool = new AppRequests({ threadCreate: async () => ({ ok: true, value: details }), messageSend },
    () => owner, () => translator("en"), navigate);
  const pending = tool.create("Reviewed", "/work");
  await started.promise;
  const [args, , dispatch] = messageSend.mock.calls[0]!;
  expect(args).toEqual({ thread_id: "lead", text: "Reviewed" });
  expect(dispatch?.selectedInstance).toBe("a");
  owner = connected("b");
  expect(dispatch?.canSend()).toBe(false);
  sent.resolve({ ok: true, value: { message_id: "sent", thread_id: "lead" } });
  expect(await pending).toEqual({ kind: "accepted", thread: "lead" });
  expect(navigate).not.toHaveBeenCalled();
});

it.each([false, true])("distinguishes a queued refusal from a lost dispatched Send (sent: %s)", async sent => {
  let owner = connected("a");
  const transport = new FakeTransport();
  const link = new Link(transport);
  link.start(); transport.open();
  const operations = new Operations(link, () => "test-operation", undefined, undefined, fixtureReadSession);
  const queued = deferred<void>();
  const threadCreate = vi.fn<Operations["threadCreate"]>(async () => ({ ok: true, value: details }));
  const tool = new AppRequests({ threadCreate, messageSend: (...args) => {
    const outcome = operations.messageSend(...args);
    queued.resolve();
    return outcome;
  } }, () => owner, () => translator("en"), vi.fn());
  try {
    if (!sent) for (let i = 0; i < MAX_IN_FLIGHT; i++) link.call("thread.get", { thread_id: "lead" });
    const pending = tool.create("Reviewed", "/work");
    await queued.promise;
    expect(transport.calls("message.send")).toHaveLength(sent ? 1 : 0);
    owner = connected("b");
    if (sent) transport.drop();
    else transport.ok(transport.calls("thread.get")[0]!.id, details);
    expect(await pending).toMatchObject(sent ? { kind: "unconfirmed", thread: "lead" }
      : { kind: "partial", thread: "lead", message: expect.stringContaining("the request was not applied") });
    expect(transport.calls("message.send")).toHaveLength(sent ? 1 : 0);
    expect(tool.view.value).toBe(sent ? "unconfirmed" : "ready");
    expect(threadCreate).toHaveBeenCalledTimes(1);
  } finally { link.stop(); }
});

const analyticsTotals = (count: number) => ({ thread_id: "lead", model_attempts: { completed: { count } } });

const analyticsCompactions = (id: string) => ({ items: [{ event_id: id }], limit: 3,
  filters: { thread_id: "lead" }, more: false, period: null, coverage: { candidate_limit_reached: false } });

it("rejects an old analytics settlement while the replacement receipt is pending", () => {
  const old = transitionThreadAnalytics(initialThreadAnalytics, { type: "transport", event: "available" });
  const current = transitionThreadAnalytics(old, { type: "transport", event: "owner-moved" });
  const retired = transitionThreadAnalytics(current, { type: "completed", receipt: old.pending!,
    usage: usageFacts(analyticsTotals(7))!, recent: { ok: true, value: analyticsCompactions("retired") } });
  expect(retired.usage).toBeUndefined();
  expect(retired.compactions.cut).toBeUndefined();
  expect(retired.status).toMatchObject({ loading: true, usageLoaded: false });
  const accepted = transitionThreadAnalytics(retired, { type: "completed", receipt: current.pending!,
    usage: usageFacts(analyticsTotals(19))!, recent: { ok: true, value: analyticsCompactions("replacement") } });
  expect(accepted.usage?.attempts).toBe(19);
});

it("keeps the usage over a loss and a new instance of the same directory, drops it on a move, and takes a cancelled or unanswered read as no result (Studio issue 603)", () => {
  const step = transitionThreadAnalytics;
  const recent = { ok: true as const, value: analyticsCompactions("e") };
  const settle = (state: typeof initialThreadAnalytics, outcome: { usage?: ReturnType<typeof usageFacts>; error?: unknown }) =>
    step(state, { type: "completed", receipt: state.pending!, recent, ...outcome.usage ? { usage: outcome.usage } : { error: outcome.error } });
  const shown = settle(step(initialThreadAnalytics, { type: "transport", event: "available" }), { usage: usageFacts(analyticsTotals(7)) });
  expect(shown).toMatchObject({ usage: { attempts: 7 }, status: { loading: false, usageFailed: false } });
  const lost = step(shown, { type: "transport", event: "unavailable" });
  expect([lost.usage, lost.pending]).toEqual([shown.usage, undefined]);
  expect(step(lost, { type: "hint" })).toBe(lost);
  expect(step(lost, { type: "completed", receipt: shown.pending ?? { read: true }, recent, error: { kind: "connection_lost", diagnosticText: "lost" } })).toBe(lost);
  const replaced = step(lost, { type: "transport", event: "owner-replaced" });
  expect([replaced.usage, !!replaced.pending]).toEqual([shown.usage, true]);
  const cancelled = settle(replaced, { error: { kind: "cancelled", diagnosticText: "Read session retired" } });
  expect(cancelled).toMatchObject({ usage: { attempts: 7 }, pending: undefined, status: { usageFailed: false } });
  const refused = settle(step(cancelled, { type: "hint" }), { error: { kind: "owner", code: "internal", diagnosticText: "refused" } });
  expect(refused).toMatchObject({ usage: { attempts: 7 }, status: { usageFailed: true } });
  const moved = step(refused, { type: "transport", event: "owner-moved" });
  expect([moved.usage, !!moved.pending, moved.status.loading]).toEqual([undefined, true, true]);
  // A first read the loss ended stays loading, and the return asks again.
  const first = settle(step(initialThreadAnalytics, { type: "transport", event: "available" }), { error: { kind: "connection_lost", diagnosticText: "lost" } });
  expect(first.status).toEqual({ loading: true, usageLoaded: false, usageFailed: false });
  expect(step(step(first, { type: "transport", event: "unavailable" }), { type: "transport", event: "returned" }).pending).toBeDefined();
});

it("publishes exact analytics pairs without a lifecycle duplicate and admits one trailing data refresh", async () => {
  let transport: ((event: PageTransport) => void) | undefined;
  let notify: ((kind: "owner" | "data") => void) | undefined;
  const pairs = [
    { count: 7, event: "retired" }, { count: 19, event: "replacement" },
    { count: 27, event: "hint" }, { count: 36, event: "trailing" },
  ].map(({ count, event }) => ({ count, event,
    usage: deferred<Awaited<ReturnType<ThreadUsageRead>>>(),
    compact: deferred<Awaited<ReturnType<Operations["compactList"]>>>(),
    usageSent: deferred<Parameters<Operations["usageGet"]>[0]>(),
    compactSent: deferred<Parameters<Operations["compactList"]>[1]>(),
  }));
  const usageGet = vi.fn<ThreadUsageRead>();
  const compactList = vi.fn<Operations["compactList"]>();
  for (const pair of pairs) {
    usageGet.mockImplementationOnce(args => { pair.usageSent.resolve(args); return pair.usage.promise; });
    compactList.mockImplementationOnce((_context, args) => { pair.compactSent.resolve(args); return pair.compact.promise; });
  }
  const context = { owner: { endpoint: "test" }, threadId: "lead" };
  const result = observeThreadAnalytics({ ownerContext: context.owner, operations: { usageGet, compactList },
    observePageTransport: receive => { transport = receive; receive("unavailable"); return () => { transport = undefined; }; },
    watchHints: (id, receive) => { expect(id).toBe("lead"); notify = receive; return { cool() {}, close() {} }; } }, context);
  const accepted = computed(() => ({ count: result.usage.value?.attempts, events: result.compactions.value.cut?.rows.map(row => row.id),
    status: result.status.value }));
  async function expectDispatch(pair: typeof pairs[number], total: number) {
    expect(await pair.usageSent.promise).toBe(context);
    expect(await pair.compactSent.promise).toEqual({ limit: 3 });
    expect(usageGet).toHaveBeenCalledTimes(total);
    expect(compactList).toHaveBeenCalledTimes(total);
  }
  function accept(pair: typeof pairs[number]) {
    return publication(accepted, value => value.count === pair.count && value.events?.join() === pair.event, () => {
      pair.usage.resolve({ ok: true, source: { ...fixtureSource, thread: context }, value: analyticsTotals(pair.count) });
      pair.compact.resolve({ ok: true, source: { ...fixtureSource, thread: context }, value: analyticsCompactions(pair.event) });
    });
  }
  try {
    expect(usageGet).not.toHaveBeenCalled();
    notify!("owner");
    expect(usageGet).not.toHaveBeenCalled();
    transport!("returned");
    await expectDispatch(pairs[0]!, 1);
    transport!("owner-replaced");
    await expectDispatch(pairs[1]!, 2);
    expect(usageGet.mock.calls[0]?.[2]?.cancel?.cancelled).toBe(true);
    expect((await accept(pairs[1]!)).status).toMatchObject({ loading: false, usageLoaded: true });
    expect(usageGet).toHaveBeenCalledTimes(2);
    expect(compactList).toHaveBeenCalledTimes(2);
    notify!("data");
    await expectDispatch(pairs[2]!, 3);
    notify!("data");
    expect(usageGet).toHaveBeenCalledTimes(3);
    expect(compactList).toHaveBeenCalledTimes(3);
    await accept(pairs[2]!);
    await expectDispatch(pairs[3]!, 4);
    await accept(pairs[3]!);
    expect(usageGet).toHaveBeenCalledTimes(4);
    expect(compactList).toHaveBeenCalledTimes(4);
  } finally { result.close(); }
});
