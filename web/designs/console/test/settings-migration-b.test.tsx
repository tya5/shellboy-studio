// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { LauncherState, Outcome, OwnerView, WorkItem } from "../../../data/src";
import { translator, type AppModel } from "../../../ui-core/src";
import { ConfigEditor, readConfigFacts } from "../../../ui-core/src/config";
import { CoreSettings } from "../screens/CoreSettings";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import { ConnectionsDetailBinding, ConnectionModelBinding, ModelCatalogView, SecretEntries } from "../screens/SettingsConfig";
import { SettingsShareBinding, SettingsShareView } from "../screens/SettingsShare";
import { coreWorkState, transitionCoreSettings, type CoreSettingsFacts } from "../screens/core-settings-state";
import { modelCatalogView, transitionModelCatalog } from "../screens/settings-model-state";
import { initShare, projectShare, transitionShare, type ShareFacts } from "../screens/settings-share-state";
import { OverlayHost } from "../system/components/OverlayHost";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");
const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label)!;
const sheet = (root: ParentNode) => root.querySelector<HTMLDialogElement>("dialog[open]")!;
const click = (node: HTMLElement) => act(() => node.click());
const nothing = () => {};
function mount(test: (host: HTMLElement, draw: (node: ComponentChildren) => void) => void | Promise<void>) {
  const host = document.body.appendChild(document.createElement("div"));
  const cleanup = () => { act(() => render(null, host)); host.remove(); };
  try {
    const result = test(host, node => act(() => render(<OverlayHost>{node}</OverlayHost>, host)));
    if (result) return result.finally(cleanup);
  } catch (error) { cleanup(); throw error; }
  cleanup();
}

const configReply = (hash: string, { valid = true, endpoint = hash, source = "stored", present = true } = {}) => {
  const values = { connections: present ? { proxy: { base_url: `https://${endpoint}.invalid` } } : {} };
  return { loaded: { values, credential_source: { proxy: source } }, file: { valid, content_hash: hash, values } };
};

function connectionsHarness(language: "en" | "ja" = "en", mutations: Partial<Pick<ConstructorParameters<typeof ConfigEditor>[0], "credentialsClear" | "configSet">> = {}) {
  type Get = Outcome<Record<string, unknown>>;
  type Check = Awaited<ReturnType<ConstructorParameters<typeof ConfigEditor>[0]["connectionTest"]>>;
  const reads = new Map<string, (result: Get) => void>();
  const unexpected = () => { throw new Error("No destructive command should be sent"); };
  let answerCheck!: (result: Check) => void;
  let pendingCheck!: Promise<Check>;
  const check = vi.fn<ConstructorParameters<typeof ConfigEditor>[0]["connectionTest"]>((_target, options) => {
    if (!options?.canSend?.()) throw new Error("Check should be admitted");
    options.onSent?.();
    return pendingCheck = new Promise(resolve => { answerCheck = resolve; });
  });
  const config = new ConfigEditor({ configGet: unexpected, configSet: unexpected, credentialsClear: unexpected, connectionTest: check, ...mutations },
    (request, accept) => reads.set(request.selectedInstance, accept));
  const tr = translator(language);
  const model = { config, t: signal(tr), lang: signal(language) };
  const owner = (instance: string, canCheck = true) => act(() => config.observeInstance(instance, true, canCheck));
  const publish = (instance: string, hash: string, facts?: Parameters<typeof configReply>[1]) =>
    act(() => reads.get(instance)!({ ok: true, value: configReply(hash, facts) }));
  const finish = async (result: Check) => {
    const arrived = signalArrival(() => config.connectionAdmission("check", "proxy").reason !== "activity.actionPending" ? true : undefined);
    answerCheck(result);
    await pendingCheck;
    await arrived.promise;
    act(nothing);
  };
  const ok = { ok: true, value: { ok: true, models: [], httpStatus: undefined, env: undefined, failure: undefined } } as const;
  owner("A");
  config.ensure();
  return { tr, model, config, owner, publish, check, finish, ok };
}

it.each(["sheet", "menu", "key focused", "key focus moved"] as const)("expires the old Connections %s on the same-name owner swap", surface => mount(async (host, draw) => {
  type Clear = Awaited<ReturnType<ConstructorParameters<typeof ConfigEditor>[0]["credentialsClear"]>>;
  let answerClear!: (reply: Clear) => void;
  const clear = vi.fn<ConstructorParameters<typeof ConfigEditor>[0]["credentialsClear"]>((name, _operationId, dispatch) => {
    expect(name).toBe("proxy");
    expect(dispatch).toMatchObject({ selectedInstance: "A" });
    dispatch?.onSent();
    return new Promise(resolve => { answerClear = resolve; });
  });
  const h = connectionsHarness(surface === "menu" ? "ja" : "en", { credentialsClear: clear });
  const { tr, check, config } = h;
  const menuButton = () => button(host, tr("config.connectionActions", { name: "proxy" }));
  const checkButton = () => button(host, tr("config.check"));
  const status = () => [...host.querySelectorAll('[role="status"]')].find(node => node.getAttribute("aria-label") === tr("config.connectionCheck"));
  const back = () => button(host, tr("panel.backToTab", { tab: tr("set.section.connections") }));
  h.publish("A", "a");
  draw(<><button>Other Settings control</button><ConnectionsDetailBinding model={h.model} selectedName="proxy" settings={[]} getSurvivingFocusTarget={back}
    toolbar={<button>{tr("panel.backToTab", { tab: tr("set.section.connections") })}</button>}>{detail => detail ?? <button>{tr("panel.backToTab", { tab: tr("set.section.connections") })}</button>}</ConnectionsDetailBinding></>);
  click(menuButton());
  const removal = () => button(host, tr("config.removeConnection"));
  if (surface === "sheet") click(removal());
  const key = surface.startsWith("key");
  const other = button(host, "Other Settings control");
  if (key) {
    click(button(host, tr("config.clearKey")));
    const confirm = button(host, tr("config.confirmClear"));
    expect(document.activeElement).toBe(confirm);
    click(confirm);
    expect(clear).toHaveBeenCalledTimes(1);
    if (surface === "key focus moved") other.focus();
  }
  if (surface === "sheet") expect(sheet(host)).toBeDefined();
  config.configChanged();
  if (surface === "menu") {
    const formerlyAdmitted = removal();
    expect(formerlyAdmitted.getAttribute("aria-disabled")).not.toBe("true");
    act(() => { config.observeInstance("B", true, false); formerlyAdmitted.click(); });
  } else h.owner("B");
  expect(status()?.textContent).toBe(tr(surface === "menu" ? "config.action.testUnavailable" : "config.connectionWaiting"));
  if (surface === "menu") {
    expect(removal().getAttribute("aria-disabled")).toBe("true");
    expect(sheet(host)).toBeNull();
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
  } else {
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(tr(surface === "sheet" ? "config.removeConnectionExpired" : "config.clearKeyExpired", { name: "proxy" }));
    expect(button(host, tr("config.confirmClear"))).toBeUndefined();
  }
  click(checkButton());
  expect(check).not.toHaveBeenCalled();
  h.publish("A", "late-a");
  expect(config.read.value.value?.file.contentHash).toBe("a");
  h.publish("B", "b", { source: "env", valid: surface !== "menu" });
  if (surface === "menu") {
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(back());
  } else if (key) {
    expect(checkButton()?.getAttribute("aria-disabled")).not.toBe("true");
    expect(status()?.textContent).toBe(tr("config.checkIdle"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(tr("config.clearKeyExpired", { name: "proxy" }));
    const close = button(host, tr("common.close"));
    const expectedFocus = surface === "key focused" ? close : other;
    expect(document.activeElement).toBe(expectedFocus);
    answerClear({ ok: true, value: { connection: "proxy", cleared: true, key_source: "none", credentials_path: "test", changed_by: null } });
    await clear.mock.results[0]?.value;
    expect(button(host, tr("common.close"))).toBe(close);
    expect(document.activeElement).toBe(expectedFocus);
    close.focus();
    click(close);
    expect(document.activeElement).toBe(menuButton());
    click(checkButton());
    expect(check).toHaveBeenCalledExactlyOnceWith({ connection: "proxy" }, expect.objectContaining({ selectedInstance: "B" }));
    await h.finish({ ok: true, value: { ...h.ok.value, models: [] } });
    expect(status()?.textContent).toBe(tr("config.action.ok"));
  } else {
    expect(status()?.textContent).toBe(tr("config.checkIdle"));
    expect(sheet(host).textContent).toContain(tr(surface === "sheet" ? "config.removeConnectionExpired" : "config.clearKeyExpired", { name: "proxy" }));
    click(button(sheet(host), tr("common.close")));
    click(checkButton());
    expect(check).toHaveBeenCalledExactlyOnceWith({ connection: "proxy" }, expect.objectContaining({ selectedInstance: "B" }));
    await h.finish({ ok: true, value: { ...h.ok.value, models: [] } });
    expect(status()?.textContent).toBe(tr("config.action.ok"));
  }
  config.leave();
}));

it.each(["before-send", "unconfirmed"] as const)("applies the editor's secret draft disposition: %s", mode => mount(async (host, draw) => {
  type Reply = Awaited<ReturnType<ConstructorParameters<typeof ConfigEditor>[0]["configSet"]>>;
  let reply!: (result: Reply) => void;
  const set = vi.fn<ConstructorParameters<typeof ConfigEditor>[0]["configSet"]>((_hash, _changes, _id, dispatch) => {
    if (mode === "unconfirmed") dispatch?.onSent();
    return new Promise(resolve => { reply = resolve; });
  });
  const { model, publish } = connectionsHarness("en", { configSet: set });
  publish("A", "a");
  draw(<SecretEntries model={model} path={["connections", "proxy", "headers"]} label="Headers" json={false} />);
  click(button(host, t("config.add")));
  const input = (node: HTMLInputElement, value: string) => act(() => { node.value = value; node.dispatchEvent(new Event("input", { bubbles: true })); });
  input(host.querySelector("input")!, "sample");
  const draft = () => host.querySelector<HTMLInputElement>('input[type="password"]')!;
  input(draft(), "draft");
  const enter = () => act(() => { draft().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  enter();
  expect(set).toHaveBeenCalledTimes(1);
  const settled = domPublication(host, () => !!host.querySelector('[role="alert"]') && !draft()?.disabled);
  reply({ ok: false, error: { kind: mode === "unconfirmed" ? "unconfirmed" : "busy", message: "Queue full" } });
  await settled.promise;
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe(mode === "unconfirmed" ? "" : "draft");
  if (mode === "unconfirmed") {
    enter();
    act(() => { draft().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(set).toHaveBeenCalledTimes(1);
  }
}));

it("shows the Check refusal but retires same-name results on endpoint replacement", () => mount(async (host, draw) => {
  const h = connectionsHarness();
  h.publish("A", "a");
  draw(<ConnectionsDetailBinding model={h.model} selectedName="proxy" settings={[]} getSurvivingFocusTarget={() => null}>{detail => detail}</ConnectionsDetailBinding>);
  const check = () => button(host, t("config.check"));
  const alert = () => host.querySelector('[role="alert"]');
  const status = () => [...host.querySelectorAll('[role="status"]')].find(node => node.getAttribute("aria-label") === t("config.connectionCheck"));
  click(check());
  await h.finish({ ok: true, value: { ...h.ok.value, models: [], ok: false, httpStatus: 500, failure: { kind: "other", message: undefined } } });
  expect(alert()?.textContent).toContain(t("setup.test.fail.other", { status: t("setup.status", { n: 500 }) }));
  click(check());
  h.config.configChanged();
  h.publish("A", "changed");
  await h.finish({ ok: true, value: { ...h.ok.value, models: [] } });
  expect(alert()).toBeNull();
  expect(status()?.textContent).toBe(t("config.checkIdle"));
  h.owner("A", false);
  expect(status()?.textContent).toBe(t("config.action.testUnavailable"));
}));

const current = { connection: "first", model: "saved" };
const connected = (instance_id: string) => ({ state: "connected", info: { instance_id, protocol_version: 92, capabilities: [] } } satisfies OwnerView);
const catalogOwner = connected("core");
it("renders the configured pair and accepts only the current catalog, preserving connection order", () => mount((host, draw) => {
  const demand = { owner: catalogOwner, connections: ["second", "third"] };
  const first = transitionModelCatalog({}, { ...demand, connections: ["first"] }, { type: "load" }).state;
  const second = transitionModelCatalog(first, demand, { type: "load" }).state;
  const old = transitionModelCatalog(second, demand, { type: "result", request: first.request!, results: [{ models: ["stale"] }] }).state;
  expect(modelCatalogView(old, demand, current)).toEqual({ choices: [current], loading: true, errors: [] });
  const done = transitionModelCatalog(old, demand, { type: "result", request: second.request!, results: [{ models: ["z", "a", "a"] }, { models: [], error: "Third unavailable" }] }).state;
  const select = vi.fn();
  draw(<ModelCatalogView state={done} demand={demand} current={current} t={t} onSelect={select} />);
  expect(button(host, "first / saved").getAttribute("aria-pressed")).toBe("true");
  expect(host.textContent).toContain("Third unavailable");
  const search = host.querySelector("input")!;
  act(() => { search.value = "second / a"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(button(host, "second / z")).toBeUndefined();
  click(button(host, "second / a"));
  expect(select).toHaveBeenCalledExactlyOnceWith({ connection: "second", model: "a" });
}));

it("loads the configured connection on open, restores focus on Escape, and stages only an explicit pair selection", () => mount((host, draw) => {
  const modelList = vi.fn<AppModel["ops"]["modelList"]>(() => new Promise(() => {}));
  const onSave = vi.fn();
  draw(<ConnectionModelBinding readConnections={() => ["first"]} owner={signal(catalogOwner)} ops={{ modelList }} readChoice={() => current} t={t} label="Default model" saving={false} onSave={onSave} />);
  const trigger = button(host, "first / saved");
  expect(modelList).not.toHaveBeenCalled();
  click(trigger);
  expect(modelList).toHaveBeenCalledExactlyOnceWith({ connection: "first" });
  const search = host.querySelector("input")!;
  expect(document.activeElement).toBe(search);
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(host.querySelector("input")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(onSave).not.toHaveBeenCalled();
  click(trigger);
  click([...host.querySelectorAll("button")].find(node => node.getAttribute("aria-pressed") === "true" && buttonAccessibleName(node) === "first / saved")!);
  expect(onSave).toHaveBeenCalledExactlyOnceWith(current);
}));

it("retires held and published catalog rows on replacement even with the same configured connection", () => mount(async (host, draw) => {
  type Reply = Awaited<ReturnType<AppModel["ops"]["modelList"]>>;
  const owner = signal<OwnerView>(connected("core-a"));
  let complete!: (result: Reply) => void;
  let receipt!: Promise<Reply>;
  const modelList = vi.fn<AppModel["ops"]["modelList"]>(() => receipt = new Promise(resolve => { complete = resolve; }));
  const onSave = vi.fn();
  draw(<ConnectionModelBinding readConnections={() => ["first"]} owner={owner} ops={{ modelList }} readChoice={() => current} t={t} label="Default model" saving={false} onSave={onSave} />);
  click(button(host, "first / saved"));
  const a = { complete, receipt };
  act(() => { owner.value = connected("core-b"); });
  expect(modelList.mock.calls).toEqual([[{ connection: "first" }], [{ connection: "first" }]]);
  const b = { complete, receipt };
  await act(async () => { a.complete({ ok: true, value: { api: "responses", connection: "first", models: ["retired-model"] } }); await a.receipt; });
  expect(button(host, "first / retired-model")).toBeUndefined();
  expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("first / saved");
  await act(async () => { b.complete({ ok: true, value: { api: "responses", connection: "first", models: ["live-model"] } }); await b.receipt; });
  const live = button(host, "first / live-model");
  expect(live).toBeDefined();
  act(() => {
    owner.value = connected("core-b");
    expect(live.isConnected).toBe(true);
    live.click();
  });
  expect(button(host, "first / live-model")).toBeUndefined();
  expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("first / saved");
  expect(onSave).not.toHaveBeenCalled();
}));

const work: WorkItem[] = [{ kind: "run", id: "run-1", thread_id: "a", thread_title: "Live work", state: "live" }];
const coreFacts: CoreSettingsFacts = { owner: catalogOwner, instance: "core", managed: true, starting: false, desktop: true, canStart: false, canStop: true,
  current: { instance: "core", rows: work, complete: true } };
const stopped: LauncherState = { phase: "stopped", instance_id: null, ready_at_ms: null, automatic_restart_available: true, restarted_after: null, failure: null };
const tuiRefusal: Outcome<true> = { ok: false, error: { kind: "owner", code: "invalid_state", message: "shutdown is only available for serve owners" } };

it("qualifies Restart against instance and work coverage and ignores a shutdown failure from a replaced owner", () => {
  const review = transitionCoreSettings({ sequence: 0 }, coreFacts, { type: "restart" });
  expect(review.request).toBeUndefined();
  const changed = { ...coreFacts, current: { ...coreFacts.current!, complete: false } };
  expect(coreWorkState(changed, review).confirmationBlock).toBe("core.changed");
  expect(transitionCoreSettings(review, changed, { type: "confirmRestart" }).request).toBeUndefined();
  const empty = { ...coreFacts, current: { ...coreFacts.current!, rows: [] } };
  expect(transitionCoreSettings({ sequence: 0 }, empty, { type: "restart" }).request?.command).toEqual({ action: "restart", instance: "core" });
  const shutdown = transitionCoreSettings({ sequence: 0 }, { ...coreFacts, managed: false }, { type: "stop" });
  const result = transitionCoreSettings(shutdown, { ...coreFacts, owner: connected("replacement"), instance: "replacement" }, { type: "shutdownResult", request: shutdown.shutdown!, result: tuiRefusal });
  expect(result.shutdown).toBeUndefined();
  expect(result.feedback).toBeUndefined();
  expect(result.refusal).toBeUndefined();
});

function coreInput(launcher: LauncherState | null) {
  type Input = Parameters<typeof CoreSettings>[0]["model"];
  const shutdown = vi.fn<Input["ops"]["ownerShutdown"]>();
  const launcherAction = vi.fn<Input["data"]["link"]["launcherAction"]>(() => true);
  const close = vi.fn();
  const watchCoreStatus = vi.fn(() => ({ close }));
  const owner = signal<OwnerView>(connected("core"));
  const lifecycle = signal<LauncherState | null>(launcher);
  const stage = signal<Input["data"]["startupStage"]["value"]>(null);
  const model: Input = { t: signal(t), lang: signal("en"), coreActivityThread: signal(undefined), navigate: vi.fn(), coreShutdownRefusal: signal(undefined),
    config: { pendingRestart: signal<readonly string[]>(["ui.language"]) }, ops: { ownerShutdown: shutdown }, data: {
      owner, launcher: lifecycle, startupStage: stage, coreWork: signal({ snapshot: { instance: "core", rows: work, complete: true }, error: undefined }),
      coreManagement: signal(true), desktop: signal(true), dataDir: signal("/synthetic path"), link: { launcherAction }, watchCoreStatus,
    } };
  return { model, owner, lifecycle, stage, launcherAction, shutdown, watchCoreStatus, close };
}

it("uses the Core status watch and restarts the exact managed instance after confirmation", () => mount((host, draw) => {
  const { model, launcherAction, shutdown, watchCoreStatus, close } = coreInput({ ...stopped, phase: "running", instance_id: "core" });
  draw(<CoreSettings model={model} />);
  expect(watchCoreStatus).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("ui.language");
  const opener = button(host, t("launcher.restart"));
  click(opener);
  expect(launcherAction).not.toHaveBeenCalled();
  expect(sheet(host).textContent).toContain("Live work");
  expect(document.activeElement).toBe(button(sheet(host), t("core.cancel")));
  click(button(sheet(host), t("launcher.restart")));
  expect(launcherAction).toHaveBeenCalledExactlyOnceWith("restart", "core");
  expect(shutdown).not.toHaveBeenCalled();
  expect(sheet(host)).toBeNull();
  draw(null);
  expect(close).toHaveBeenCalledOnce();
}));

it("stops the exact external owner and displays its typed refusal", () => mount(async (host, draw) => {
  const { model, shutdown, launcherAction } = coreInput(null);
  let answer!: (result: Outcome<true>) => void;
  shutdown.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  draw(<CoreSettings model={model} />);
  click(button(host, t("core.stop")));
  expect(shutdown).toHaveBeenCalledExactlyOnceWith("core");
  expect(button(host, t("core.stop")).getAttribute("aria-disabled")).toBe("true");
  expect(launcherAction).not.toHaveBeenCalled();
  await act(async () => { answer(tuiRefusal); });
  expect(host.textContent).toContain("shutdown is only available for serve owners");
  expect(button(host, t("core.stop"))).toBeUndefined();
  draw(null);
  draw(<CoreSettings model={model} />);
  expect(host.textContent).toContain("shutdown is only available for serve owners");
  expect(button(host, t("core.stop"))).toBeUndefined();
}));

it("starts, stops startup, and exits only after confirming using the exact launcher commands", () => mount((host, draw) => {
  const { model, owner, lifecycle, stage, launcherAction, shutdown } = coreInput(stopped);
  owner.value = { state: "unreachable" };
  draw(<CoreSettings model={model} />);
  click(button(host, t("core.start")));
  expect(launcherAction.mock.calls).toEqual([["start"]]);
  act(() => { lifecycle.value = { ...stopped, phase: "starting" }; stage.value = "database_migration"; });
  expect(host.textContent).toContain("database_migration");
  click(button(host, t("core.stop")));
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  click(button(host, t("launcher.exit")));
  click(button(sheet(host), t("core.cancel")));
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  click(button(host, t("launcher.exit")));
  expect(sheet(host)).not.toBeNull();
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  click(button(sheet(host), t("launcher.exit")));
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined], ["exit"]]);
  expect(shutdown).not.toHaveBeenCalled();
}));

it("allows replacement B to Stop while A's shutdown is held and ignores A's late refusal", () => mount(async (host, draw) => {
  const { model, owner, shutdown } = coreInput(null);
  let answerA!: (result: Outcome<true>) => void;
  const held = new Promise<Outcome<true>>(resolve => { answerA = resolve; });
  shutdown.mockImplementationOnce(() => held).mockImplementationOnce(() => new Promise(() => {}));
  draw(<CoreSettings model={model} />);
  click(button(host, t("core.stop")));
  expect(shutdown).toHaveBeenCalledExactlyOnceWith("core");
  expect(button(host, t("core.stop")).getAttribute("aria-disabled")).toBe("true");
  act(() => { owner.value = connected("core-b"); });
  expect(button(host, t("core.stop")).getAttribute("aria-disabled")).not.toBe("true");
  await act(async () => { answerA(tuiRefusal); await held; });
  expect(host.textContent).not.toContain(tuiRefusal.error.message);
  expect(button(host, t("core.stop")).getAttribute("aria-disabled")).not.toBe("true");
  click(button(host, t("core.stop")));
  expect(shutdown.mock.calls).toEqual([["core"], ["core-b"]]);
}));

const profile = { default_connection: "proxy", default_model: "chat", connections: { proxy: { api: "responses", base_url: "https://fixture.test/v1" } } };
const shareFacts = (hash: string, values: Record<string, unknown> = {}, sources: Record<string, string> = {}): ShareFacts => ({
  connected: true, supported: true, saving: false, saved: undefined,
  read: { loading: false, error: undefined, value: readConfigFacts({ file: { valid: true, content_hash: hash, values, credential_source: sources } }) },
});
function picked(input: ShareFacts, imported = profile) {
  const pending = transitionShare(initShare(true), input, { type: "pick" });
  return transitionShare(pending, input, { type: "fileResult", id: pending.request!.id, name: "team.toml", result: { ok: true, settings: imported } });
}

it("requires fresh routing consent and owner readback, not a successful apply receipt", () => mount((host, draw) => {
  const before = shareFacts("fresh", { connections: { proxy: { api: "responses", base_url: "https://old.test/v1" } } }, { proxy: "stored" });
  const start = picked(before);
  expect(projectShare(start, before).block).toBe("share.confirmRoutingNeeded");
  draw(<SettingsShareView state={start} facts={before} t={t} firstRun onIntent={nothing} />);
  expect(host.textContent).toContain("https://old.test/v1 → https://fixture.test/v1");
  expect(button(host, t("share.apply")).getAttribute("aria-disabled")).toBe("true");
  const ack = transitionShare(start, before, { type: "ack", checked: true });
  const changed = shareFacts("elsewhere", { connections: { proxy: { api: "responses", base_url: "https://changed.test/v1" } } }, { proxy: "stored" });
  expect(projectShare(ack, changed).block).toBe("share.confirmRoutingNeeded");
  const applying = transitionShare(ack, before, { type: "apply" });
  expect(applying.request).toMatchObject({ kind: "apply", plan: { hash: "fresh" } });
  const receipt = transitionShare(applying, before, { type: "applyResult", id: applying.request!.id, result: { kind: "admitted", hash: "saved" } });
  const after = shareFacts("saved", profile, { proxy: "stored" });
  expect(projectShare(receipt, after).confirmed).toBe(false);
  after.saved = { hash: "saved", field: "", path: [], undo: [], restartRequired: false };
  draw(<SettingsShareView state={receipt} facts={after} t={t} firstRun onIntent={nothing} />);
  expect(host.querySelector('a[href="#/conversation"]')?.textContent).toBe(t("share.start"));
  expect(host.textContent).toContain(t("share.keyAvailable"));
}));

it("applies the exact preview and sends the credential only from the confirmed key form", () => mount(async (host, draw) => {
  const currentFacts = signal(shareFacts("fresh"));
  const applyChanges = vi.fn<AppModel["config"]["applyChanges"]>();
  let stored!: (result: Awaited<ReturnType<AppModel["ops"]["credentialsSet"]>>) => void;
  const credentialsSet = vi.fn<AppModel["ops"]["credentialsSet"]>(() => new Promise(resolve => { stored = resolve; }));
  let admit!: (result: Awaited<ReturnType<typeof applyChanges>>) => void;
  applyChanges.mockImplementation(() => new Promise(resolve => { admit = resolve; }));
  draw(<SettingsShareBinding facts={() => currentFacts.value} applyChanges={applyChanges} ops={{ credentialsSet }} t={t} firstRun onStart={nothing} />);
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const text = 'default_connection = "proxy"\ndefault_model = "chat"\n[connections.proxy]\napi = "responses"\nbase_url = "https://fixture.test/v1"';
  const file = new File([text], "team.toml");
  const bytes = Promise.resolve(new TextEncoder().encode(text).buffer);
  Object.defineProperty(file, "arrayBuffer", { value: () => bytes });
  Object.defineProperty(picker, "files", { value: [file] });
  await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); await bytes; });
  expect(applyChanges).not.toHaveBeenCalled();
  expect(host.textContent).toContain(t("share.preview", { name: file.name }));
  click(button(host, t("share.apply")));
  expect(applyChanges).toHaveBeenCalledExactlyOnceWith("fresh", expect.arrayContaining([{ field: "connections.proxy", value: profile.connections.proxy }]));
  await act(async () => { admit({ kind: "admitted", hash: "saved" }); });
  expect(host.querySelector('input[type="password"]')).toBeNull();
  act(() => { currentFacts.value = { ...shareFacts("saved", profile), saved: { hash: "saved", field: "", path: [], undo: [], restartRequired: false } }; });
  click(button(host, t("share.skipKey")));
  expect(credentialsSet).not.toHaveBeenCalled();
  click(button(host, t("share.enterKey")));
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  input.value = "synthetic-test-value";
  click(button(host, t("share.saveKey")));
  expect(credentialsSet).toHaveBeenCalledExactlyOnceWith("proxy", "synthetic-test-value");
  expect(input.value).toBe("");
  await act(async () => { stored({ ok: true, value: { stored: true, connection: "proxy", replaced: false, key_source: "stored", credentials_path: "/fixture/credentials.toml", permissions_tightened: false, changed_by: null } }); });
  expect(host.querySelector('input[type="password"]')).toBe(input);
  expect(host.querySelector('a[href="#/conversation"]')).toBeNull();
  act(() => { currentFacts.value = { ...shareFacts("saved", profile, { proxy: "stored" }), saved: currentFacts.peek().saved }; });
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.querySelector('a[href="#/conversation"]')?.textContent).toBe(t("share.start"));
}));

it("applies refusals to the submitted scope, even when a new config regroups the preview", () => mount((host, draw) => {
  const secretLikeName = "sk-fixture0000000000000000000000";
  const imported = { ...profile, connections: { proxy: { ...profile.connections.proxy, api_key_env: secretLikeName } } };
  const before = shareFacts("present", { connections: { proxy: profile.connections.proxy } });
  const submitted = transitionShare(picked(before, imported), before, { type: "apply" });
  const request = submitted.request!;
  expect(request.kind).toBe("apply");
  if (request.kind !== "apply") throw new Error("Expected an Apply request");
  const index = request.plan.operations.findIndex(({ change }) => change.field === "connections.proxy.api_key_env");
  expect(index).toBeGreaterThanOrEqual(0);
  const latest = shareFacts("now-missing");
  const event = { type: "applyResult", id: request.id, result: { kind: "refused", error: { kind: "owner", code: "invalid_argument", message: "The field path was refused", details: { written: false, change_index: index } } } } as const;
  const refused = transitionShare(submitted, latest, event);
  draw(<SettingsShareView state={refused} facts={latest} t={t} firstRun onIntent={nothing} />);
  expect(host.textContent).toContain("The field path was refused");
  expect(host.textContent).not.toContain(secretLikeName);
  expect(button(host, t("share.apply")).getAttribute("aria-disabled")).toBe("true");
  const omitted = transitionShare(refused, latest, { type: "omitRefused" });
  const retry = transitionShare(omitted, latest, { type: "apply" });
  if (retry.request?.kind !== "apply") throw new Error("Expected a retry");
  expect(retry.request.plan.hash).toBe("now-missing");
  expect(retry.request.plan.operations.find(({ change }) => change.field === "connections.proxy")?.change.value).toEqual(profile.connections.proxy);
  const late = transitionShare(retry, latest, event);
  expect(late.refusal).toBeUndefined();
  expect(projectShare(late, latest).block).toBe("activity.actionPending");
}));

it("blocks Apply for an oversized batch and maps file refusals without opening a preview", () => mount((host, draw) => {
  const facts = shareFacts("fresh");
  const tooMany = Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`setting_${index}`, true]));
  const preview = picked(facts, { ...profile, ...tooMany });
  draw(<SettingsShareView state={preview} facts={facts} t={t} firstRun onIntent={nothing} />);
  expect(button(host, t("share.apply")).getAttribute("aria-disabled")).toBe("true");
  expect(transitionShare(preview, facts, { type: "apply" }).request).toBeUndefined();
  const pending = transitionShare(initShare(true), facts, { type: "pick" });
  const failed = transitionShare(pending, facts, { type: "fileResult", id: pending.request!.id, name: "bad.toml", result: { ok: false, error: { kind: "syntax", line: 2, column: 3 } } });
  draw(<SettingsShareView state={failed} facts={facts} t={t} firstRun onIntent={nothing} />);
  expect(host.textContent).toContain(t("share.syntax", { line: 2, column: 3 }));
  expect(button(host, t("share.apply"))).toBeUndefined();
}));
