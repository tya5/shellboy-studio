// @vitest-environment happy-dom
import { effect, signal } from "@preact/signals";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ShellboyData, WebSocketTransport } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import type { LauncherState, Outcome, OwnerView, WorkItem } from "../../../data/src";
import { AppModel, noPending, translator } from "../../../ui-core/src";
import { readConfigFacts, valueAt } from "../../../ui-core/src/config";
import { CoreSettings } from "../screens/CoreSettings";
import { ConnectionDetail, ConnectionModelBinding, ModelCatalogView } from "../screens/SettingsConfig";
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

function withDisconnectedModel(lang: "en" | "ja", test: (model: AppModel) => void | Promise<void>) {
  const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("Connection detail must not connect"); } });
  const data = new ShellboyData({ transport, retainedBudget: new RetainedBudget() });
  const model = new AppModel({ data, lang, pending: noPending, scheduler: idleScheduler });
  const dispose = () => { model.dispose(); data.stop(); };
  try { const result = test(model); if (result) return result.finally(dispose); }
  catch (error) { dispose(); throw error; }
  dispose();
}

function publishedConfig(model: AppModel, matches: (facts: NonNullable<typeof model.config.read.value.value>) => boolean) {
  let stop = () => {};
  const published = new Promise<void>(resolve => {
    stop = effect(() => {
      const read = model.config.read.value;
      if (!read.loading && read.value && matches(read.value)) resolve();
    });
  });
  return published.finally(() => stop());
}

function publishedCheck(model: AppModel, name: string, state: string) {
  let stop = () => {};
  return new Promise<void>(resolve => {
    stop = effect(() => { if (model.config.connectionCheck(name)?.state === state) resolve(); });
  }).finally(() => stop());
}

async function acceptConnections(model: AppModel, source: string, values = { connections: { proxy: {}, other: {} }, default_connection: "proxy", default_model: "configured-model" }) {
  const read = vi.isMockFunction(model.ops.configGet) ? vi.mocked(model.ops.configGet) : vi.spyOn(model.ops, "configGet");
  read.mockResolvedValue({ ok: true, value: { loaded: { values, credential_source: { proxy: source } }, file: { valid: true, values } } });
  const published = publishedConfig(model, facts => facts.loaded.credentialSource?.proxy === source);
  if (model.config.read.value.value) model.config.configChanged(); else model.config.ensure();
  await published;
}

it.each(["en", "ja"] as const)("puts accepted credential facts and check feedback in separate rows (%s)", language => mount((host, draw) => withDisconnectedModel(language, async model => {
  const tr = translator(language);
  model.config.observeConnectionOwner("fixture", true, true);
  const check = vi.spyOn(model.ops, "connectionTest").mockImplementation(async target => ({
    ok: true, value: { ok: "connection" in target && target.connection === "proxy", models: [], env: undefined, failure: undefined, httpStatus: undefined },
  }));
  for (const source of ["stored", "env", "none", "unknown"] as const) {
    await acceptConnections(model, source);
    draw(<ConnectionDetail model={model} facts={model.config.read.value.value!} name="proxy" settings={[]} onRemove={nothing} />);
    const key = [...host.querySelectorAll(".setting-row")].find(n => n.textContent?.includes(tr("config.apiKey")))!;
    expect(key.textContent).toContain(tr(`config.keyValue.${source}`));
    expect(host.querySelector('a[href="#/settings/general"]')?.closest('.setting-row')?.textContent).toContain('configured-model');
    click(button(host, tr("config.connectionActions", { name: "proxy" })));
    expect(Boolean(button(host, tr("config.clearKey")))).toBe(source === "stored");
    click(button(host, tr("config.connectionActions", { name: "proxy" })));
  }
  const control = button(host, tr("config.check"));
  const feedback = () => [...host.querySelectorAll('[role="status"]')].find(node =>
    node.getAttribute("aria-label") === tr("config.connectionCheck"))?.textContent;
  expect(feedback()).toBe(tr("config.checkIdle"));
  const complete = publishedCheck(model, "proxy", "ok");
  click(control);
  await complete;
  draw(<ConnectionDetail model={model} facts={model.config.read.value.value!} name="proxy" settings={[]} onRemove={nothing} />);
  expect(check).toHaveBeenCalledExactlyOnceWith({ connection: "proxy" });
  expect(feedback()).toBe(tr("config.action.ok"));
  const other = model.config.testConnection(model.config.connectionAdmission("other", "check").intent);
  if ("reason" in other) throw new Error(other.reason);
  await other.settled;
  draw(<ConnectionDetail model={model} facts={model.config.read.value.value!} name="proxy" settings={[]} onRemove={nothing} />);
  expect(feedback()).toBe(tr("config.action.ok"));
})));

it("blocks retained connection actions until the replacement owner's config publishes", () => mount((host, draw) => withDisconnectedModel("en", async model => {
  const editor = model.config;
  editor.observeConnectionOwner("first", true, true);
  await acceptConnections(model, "stored");
  const show = () => draw(<ConnectionDetail model={model} name="proxy" settings={[]} onRemove={nothing} facts={editor.read.value.value!} />);
  const check = vi.spyOn(model.ops, "connectionTest").mockResolvedValue({ ok: true, value: { ok: true, models: [], env: undefined, failure: undefined, httpStatus: undefined } });
  const set = vi.spyOn(model.ops, "credentialsSet");
  const clear = vi.spyOn(model.ops, "credentialsClear");
  const remove = vi.spyOn(model.ops, "configSet");
  const old = { check: editor.connectionAdmission("proxy", "check").intent,
    set: editor.connectionAdmission("proxy", "setKey").intent, clear: editor.connectionAdmission("proxy", "clearKey").intent,
    remove: editor.connectionAdmission("proxy", "remove").intent };
  show();
  const opener = button(host, t("config.connectionActions", { name: "proxy" }));
  act(() => { opener.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  const staleItem = button(host, t("config.clearKey"));
  const menuFocus = new Promise<void>(resolve => staleItem.addEventListener("focus", () => resolve(), { once: true }));
  if (document.activeElement !== staleItem) await menuFocus;
  const configRead = vi.mocked(model.ops.configGet);
  let reply!: (outcome: Awaited<ReturnType<typeof model.ops.configGet>>) => void;
  const held = new Promise<Awaited<ReturnType<typeof model.ops.configGet>>>(resolve => { reply = resolve; });
  configRead.mockReturnValueOnce(held);
  act(() => {
    editor.observeConnectionOwner("replacement", true, true);
    editor.configChanged();
    staleItem.click();
  });
  expect(document.activeElement).toBe(opener);
  expect(button(host, t("config.confirmClear"))).toBeUndefined();
  expect(host.textContent).toContain(t("config.connectionActionWaiting"));
  show();
  const control = () => button(host, t("config.check"));
  expect(control().getAttribute("aria-disabled")).toBe("true");
  const reason = control().getAttribute("aria-describedby");
  expect(document.getElementById(reason!)?.textContent).toBe(t("config.connectionActionWaiting"));
  click(control());
  const waiting = { reason: "config.connectionActionWaiting" };
  expect(editor.testConnection(old.check)).toEqual(waiting);
  expect(editor.setCredential(old.set, "fixture")).toEqual(waiting);
  expect(editor.clearCredential(old.clear)).toEqual(waiting);
  expect(editor.removeConnection(old.remove)).toEqual(waiting);
  expect(check).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  const accepted = publishedConfig(model, facts => facts.file.contentHash === "replacement");
  const values = { connections: { proxy: {} } };
  reply({ ok: true, value: { loaded: { values, credential_source: { proxy: "stored" } }, file: { valid: true, values, content_hash: "replacement" } } });
  await accepted;
  expect(editor.removeConnection(old.remove)).toEqual({ reason: "config.connectionActionChanged" });
  expect(remove).not.toHaveBeenCalled();
  editor.observeConnectionOwner("replacement", true, false);
  show();
  expect(document.getElementById(control().getAttribute("aria-describedby")!)?.textContent).toBe(t("config.connectionActionUnsupported"));
  expect(editor.testConnection(old.check)).toEqual({ reason: "config.connectionActionUnsupported" });
  expect(check).not.toHaveBeenCalled();
  editor.observeConnectionOwner("replacement", true, true);
  show();
  expect(control().hasAttribute("aria-disabled")).toBe(false);
  const complete = publishedCheck(model, "proxy", "ok");
  click(control());
  await complete;
  expect(check).toHaveBeenCalledExactlyOnceWith({ connection: "proxy" });
})));

it("publishes Check retirement to a Check-only observer while retaining the request lease", () => withDisconnectedModel("en", async model => {
  const facts = (url: string) => ({ connections: { proxy: { base_url: url } } });
  const read = vi.spyOn(model.ops, "configGet");
  function replyConfig(url: string) {
    const values = facts(url);
    read.mockResolvedValue({ ok: true, value: { loaded: { values }, file: { valid: true, values } } });
  }
  const original = "https://original.invalid";
  replyConfig(original);
  model.config.observeConnectionOwner("fixture", true, true);
  const accepted = (url: string) => publishedConfig(model, facts => valueAt(facts.loaded.values, ["connections", "proxy", "base_url"]) === url);
  const initialized = accepted(original);
  model.config.ensure();
  await initialized;
  const observed = signal<string | undefined>();
  const unsubscribe = effect(() => { observed.value = model.config.connectionCheck("proxy")?.state; });
  let replyCheck!: (outcome: Awaited<ReturnType<typeof model.ops.connectionTest>>) => void;
  const check = vi.spyOn(model.ops, "connectionTest").mockImplementation(() => new Promise(resolve => { replyCheck = resolve; }));
  try {
    const pending = model.config.testConnection(model.config.connectionAdmission("proxy", "check").intent);
    if ("reason" in pending) throw new Error(pending.reason);
    expect(observed.value).toBe("testing");
    replyConfig("https://changed.invalid");
    const changed = accepted("https://changed.invalid");
    model.config.configChanged();
    await changed;
    expect(observed.value).toBeUndefined();
    expect(model.config.connectionBusy).toBe(true);
    replyConfig(original);
    const restored = accepted(original);
    model.config.configChanged();
    await restored;
    expect(model.config.testConnection(model.config.connectionAdmission("proxy", "check").intent)).toEqual({ reason: "activity.actionPending" });
    expect(check).toHaveBeenCalledExactlyOnceWith({ connection: "proxy" });
    replyCheck({ ok: true, value: { ok: true, models: [], env: undefined, failure: undefined, httpStatus: undefined } });
    await pending.settled;
    expect(model.config.connectionBusy).toBe(false);
    expect(observed.value).toBeUndefined();
  } finally { unsubscribe(); }
}));

it("retires saved-key confirmation without replacing the surviving connection controls", () => mount((host, draw) => withDisconnectedModel("en", async model => {
  model.config.observeConnectionOwner("fixture", true, true);
  const show = async (source: "stored" | "env") => {
    await acceptConnections(model, source);
    draw(<ConnectionDetail model={model} facts={model.config.read.value.value!} name="proxy" settings={[]} onRemove={nothing} />);
  };
  const trigger = () => button(host, t("config.connectionActions", { name: "proxy" }));
  await show("stored");
  const check = button(host, t("config.check"));
  const menu = trigger();
  click(menu);
  click(button(host, t("config.clearKey")));
  expect(host.textContent).toContain(t("config.clearKeyWarning"));
  click(button(host, t("common.close")));
  expect(document.activeElement).toBe(menu);
  click(menu);
  click(button(host, t("config.clearKey")));
  expect(document.activeElement).toBe(button(host, t("config.confirmClear")));
  await show("env");
  expect(host.textContent).toContain(t("config.keyValue.env"));
  expect(host.textContent).not.toContain(t("config.clearKeyWarning"));
  expect(button(host, t("config.confirmClear"))).toBeUndefined();
  expect(button(host, t("config.check"))).toBe(check);
  expect(trigger()).toBe(menu);
  expect(document.activeElement).toBe(menu);
  await show("stored");
  click(menu);
  expect(button(host, t("config.clearKey"))).toBeTruthy();
  expect(button(host, t("config.confirmClear"))).toBeUndefined();
})));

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

it("submits a key once without projecting credential source from its receipt", async () => mount(async (host, draw) => {
  const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("unexpected connection"); } });
  const data = new ShellboyData({ transport, retainedBudget: new RetainedBudget() });
  Object.defineProperty(data, "owner", { value: signal(connected("fixture")) });
  Object.defineProperty(data, "capabilities", { value: signal(["config.edit", "connection.setup"]) });
  const model = new AppModel({ data, lang: "en", pending: noPending, scheduler: idleScheduler });
  const store = vi.spyOn(model.ops, "credentialsSet").mockResolvedValue({ ok: true, value: { stored: true, replaced: false, permissions_tightened: false, connection: "proxy", key_source: "stored", credentials_path: "fixture", changed_by: null } });
  const show = async (source: "none" | "stored" | "env") => {
    await acceptConnections(model, source, { connections: { proxy: {}, other: {} }, default_connection: "other", default_model: "configured-model" });
    draw(<ConnectionDetail model={model} name="proxy" settings={[]} onRemove={nothing} facts={model.config.read.value.value!} />);
  };
  try {
    await show("none");
    click(button(host, t("config.setKey")));
    expect(host.querySelector('input[type="password"]')).not.toBeNull();
    await show("env");
    expect(host.querySelector('input[type="password"]')).toBeNull();
    await show("none");
    expect(host.querySelector('input[type="password"]')).toBeNull();
    click(button(host, t("config.setKey")));
    const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    input.value = "synthetic-key";
    let stop = () => {};
    const receipt = new Promise<void>(resolve => {
      stop = effect(() => { if (model.config.connectionAction.value?.state === "setSubmitted") resolve(); });
    });
    act(() => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await receipt.finally(() => stop());
    expect(input.value).toBe("");
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(store).toHaveBeenCalledExactlyOnceWith("proxy", "synthetic-key");
    expect(host.textContent).toContain(t("config.keyValue.none"));
    expect(button(host, t("config.replace"))).toBeUndefined();
    await show("stored");
    expect(host.textContent).toContain(t("config.keyValue.stored"));
    expect(button(host, t("config.replace"))).toBeDefined();
    expect(host.textContent).not.toContain(t("set.models.defaultModel"));
  } finally { model.dispose(); data.stop(); }
}));
