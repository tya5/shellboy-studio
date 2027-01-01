import { fixtureSource } from "../../../data/test/read-session";
// @vitest-environment happy-dom
import { scopeOf, screenData } from "./fixtures/screen-data";
import { signal, type ReadonlySignal } from "@preact/signals";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { ConnectionState, LauncherState, Outcome, OwnerView, WorkItem } from "../../../data/src";
import { type AppModel, translator } from "../../../ui-core/src";
import { readConfigFacts } from "../../../ui-core/src/config";
import { ModelPicker } from "../../../ui-core/src/model-picker";
import { LoginStartup } from "../screens/LoginStartup";
import { CoreSettings, coreState } from "../screens/CoreSettings";
import { AppQuit } from "../screens/AppConnection";
import { ConnectionStatus, READY, running } from "../system/connection-status";
import type { QuitView } from "../screens/app-connection-state";
import { ConnectionModelBinding } from "../system/components/ModelPicker/ConnectionModelBinding";
import { SettingsShareBinding, SettingsShareView } from "../screens/SettingsShare";
import { coreWorkState, transitionCoreSettings, type CoreSettingsFacts } from "../screens/core-settings-state";
import { initShare, projectShare, transitionShare, type ShareFacts } from "../screens/settings-share-state";
import { OverlayHost } from "../system/components/OverlayHost";
import { BandFeedback } from "../../../ui-core/src/band-feedback";
import { accessibleDescription, buttonAccessibleName } from "./fixtures/accessible-name";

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

const current = { connection: "first", model: "saved" };
const connected = (instance_id: string) => ({ state: "connected", info: { instance_id, protocol_version: 92, capabilities: [] } } satisfies OwnerView);
const catalogOwner = connected("core");
type ModelList = AppModel["ops"]["modelList"];
/** The real shared list store over a config that names `connections`; no Conversation is open. */
function modelLists(owner: ReadonlySignal<OwnerView>, modelList: ModelList, connections: readonly string[] = ["first"], kind: "agent" | "http" = "http") {
  const loaded = { values: { connections: Object.fromEntries(connections.map(name => [name, { kind, definition_id: `${name}-v1` }])) } };
  const picker = new ModelPicker({ owner, connection: signal("open"), capabilities: signal([]), operations: { modelList, setThreadModel: vi.fn(), agentConnectionTest: vi.fn() } },
    { loadedConnections: () => ({ loaded: loaded as never, status: "ready" }), settleLoadedConnections: () => undefined, ensure: nothing },
    { route: signal({ view: "settings" }), handle: signal(undefined), selected: signal(undefined) });
  return (names: () => readonly string[]) => picker.browse(names);
}
it("replaces each connection's rows as it answers and shows the accepted ones at once on the next opening", () => mount(async (host, draw) => {
  const answers = new Map<string, (models: string[] | { refused: string }) => Promise<void>>();
  const modelList = vi.fn<ModelList>(args => new Promise(resolve => answers.set(args!.connection!, async outcome => {
    await act(async () => { resolve(Array.isArray(outcome) ? { ok: true, source: fixtureSource, value: { api: "responses", connection: args!.connection!, models: outcome } }
      : { ok: false, source: fixtureSource, error: { kind: "owner", code: "io_failed", diagnosticText: outcome.refused } }); });
  })));
  const names = ["second", "third"], select = vi.fn();
  draw(<ConnectionModelBinding readConnections={() => names} browse={modelLists(signal(catalogOwner), modelList, names)} readChoice={() => current} t={t} label="Default model" control={{ state: READY }} onSave={select} />);
  const trigger = button(host, "first / saved");
  const rows = () => [...host.querySelectorAll(".model-picker-list button")].map(node => node.getAttribute("aria-label"));
  click(trigger);
  expect(rows()).toEqual([]);
  await answers.get("third")!(["t"]);
  expect(rows()).toEqual(["third / t"]);
  await answers.get("second")!(["z", "a", "a"]);
  expect(rows()).toEqual(["second / z", "second / a", "third / t"]);
  // The close is the icon at the inline end of the search row (Studio 660).
  const searchRow = host.querySelector(".model-picker-search")!;
  expect(searchRow.lastElementChild!.contains(button(host, t("model.close")))).toBe(true);
  expect(button(host, t("model.close")).textContent?.trim()).toBe("");
  click(button(host, t("model.close")));
  click(trigger);
  expect(modelList).toHaveBeenCalledTimes(4);
  expect(rows()).toEqual(["second / z", "second / a", "third / t"]);
  await answers.get("second")!(["new"]);
  expect(rows()).toEqual(["second / new", "third / t"]);
  await answers.get("third")!({ refused: "Third unavailable" });
  expect(rows()).toEqual(["second / new", "third / t"]);
  expect(host.textContent).not.toContain("Third unavailable");
  // The failure is one row of its own connection, before the rows it keeps (#589).
  expect(host.querySelector('[role="group"][aria-label="third"] .notice')?.textContent).toBe("third: Couldn't get the models from this connection. Check the connection.");
  click(button(host, "second / new"));
  expect(select).toHaveBeenCalledExactlyOnceWith({ connection: "second", model: "new" });
}));

it("keeps an agent's accepted rows when a later answer is empty and unconfirmed (#589)", () => mount(async (host, draw) => {
  let models = ["Sonnet"];
  const modelList = vi.fn<ModelList>(async args => ({ ok: true, source: fixtureSource, value: { api: "acp", connection: args!.connection!, models } }));
  draw(<ConnectionModelBinding readConnections={() => ["first"]} browse={modelLists(signal(catalogOwner), modelList, ["first"], "agent")} readChoice={() => current} t={t} label="Default model" control={{ state: READY }} onSave={nothing} />);
  // The opening reads in an effect; the second act lets that answer arrive.
  const open = async () => { click(button(host, "first / saved")); await act(async () => {}); };
  const rows = () => [...host.querySelectorAll(".model-picker-list button")].map(node => node.getAttribute("aria-label"));
  await open();
  expect(rows()).toEqual(["first / Sonnet"]);
  click(button(host, t("model.close")));
  models = [];
  await open();
  expect(modelList).toHaveBeenCalledTimes(2);
  expect(rows()).toEqual(["first / Sonnet"]);
}));

it("loads the configured connection on open, restores focus on Escape, and stages only an explicit pair selection", () => mount(async (host, draw) => {
  const modelList = vi.fn<ModelList>(async args => ({ ok: true, source: fixtureSource, value: { api: "responses", connection: args!.connection!, models: ["saved"] } }));
  const onSave = vi.fn();
  draw(<ConnectionModelBinding readConnections={() => ["first"]} browse={modelLists(signal(catalogOwner), modelList)} readChoice={() => current} t={t} label="Default model" control={{ state: READY }} onSave={onSave} />);
  const trigger = button(host, "first / saved");
  expect(modelList).not.toHaveBeenCalled();
  click(trigger);
  expect(modelList.mock.calls.map(([args]) => args)).toEqual([{ connection: "first" }]);
  const search = host.querySelector("input")!;
  expect(document.activeElement).toBe(search);
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(host.querySelector("input")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(onSave).not.toHaveBeenCalled();
  click(trigger);
  await act(async () => {});
  click([...host.querySelectorAll("button")].find(node => node.getAttribute("aria-selected") === "true" && buttonAccessibleName(node) === "first / saved")!);
  expect(onSave).toHaveBeenCalledExactlyOnceWith(current);
}));

it("returns the focus to the chooser's trigger after a choice, also while the save blocks it (#595)", () => mount(async (host, draw) => {
  const modelList = vi.fn<ModelList>(async args => ({ ok: true, source: fixtureSource, value: { api: "responses", connection: args!.connection!, models: ["saved", "next"] } }));
  const browse = modelLists(signal(catalogOwner), modelList);
  const saving = signal(false);
  const Chooser = () => <ConnectionModelBinding readConnections={() => ["first"]} browse={browse} readChoice={() => current} t={t}
    label="Default model" control={{ state: saving.value ? running(t("activity.actionPending")) : READY }} onSave={() => { saving.value = true; }} />;
  draw(<Chooser />);
  click(button(host, "first / saved"));
  await act(async () => {});
  click(button(host, "first / next"));
  expect(host.querySelector(".model-picker-list")).toBeNull();
  const trigger = button(host, "first / saved");
  expect([trigger.getAttribute("aria-disabled"), trigger.getAttribute("aria-busy"), accessibleDescription(trigger)]).toEqual(["true", "true", t("activity.actionPending")]);
  expect(document.activeElement).toBe(trigger);
}));

it("names the blocked Settings chooser without adding a trigger caption", () => mount((host, draw) => {
  const modelList = vi.fn<ModelList>();
  const browse = modelLists(signal(catalogOwner), modelList);
  const chooser = (saving: boolean, connections: string[]) => <ConnectionModelBinding readConnections={() => connections}
    browse={browse} readChoice={() => current} t={t} label="Default model" control={{ state: saving ? running(t("activity.actionPending")) : READY }} onSave={nothing} />;
  // No connection is the standing reason, also while a save runs (Studio issue 624).
  const reason = t("model.empty");
  for (const saving of [true, false]) {
    draw(chooser(saving, []));
    const trigger = button(host, `first / saved: ${reason}`);
    expect([trigger.getAttribute("aria-disabled"), trigger.getAttribute("aria-busy")]).toEqual(["true", saving ? "true" : null]);
    act(() => trigger.focus());
    expect(document.activeElement).toBe(trigger);
    // The standing reason stays while a save runs; no wait line comes and goes (Studio issue 629).
    expect([...host.querySelectorAll('[role="status"]')].map(status => status.textContent)).toEqual([reason]);
    click(trigger);
    expect(host.querySelector('[role="dialog"][aria-label="Default model"]')).toBeNull();
  }
}));

it("retires held and published catalog rows on replacement even with the same configured connection", () => mount(async (host, draw) => {
  type Reply = Awaited<ReturnType<AppModel["ops"]["modelList"]>>;
  const owner = signal<OwnerView>(connected("core-a"));
  let complete!: (result: Reply) => void;
  let receipt!: Promise<Reply>;
  const modelList = vi.fn<ModelList>(() => receipt = new Promise(resolve => { complete = resolve; }));
  const onSave = vi.fn();
  draw(<ConnectionModelBinding readConnections={() => ["first"]} browse={modelLists(owner, modelList)} readChoice={() => current} t={t} label="Default model" control={{ state: READY }} onSave={onSave} />);
  click(button(host, "first / saved"));
  const a = { complete, receipt };
  act(() => { owner.value = connected("core-b"); });
  expect(modelList.mock.calls.map(([args]) => args)).toEqual([{ connection: "first" }, { connection: "first" }]);
  const b = { complete, receipt };
  await act(async () => { a.complete({ ok: true, source: fixtureSource, value: { api: "responses", connection: "first", models: ["retired-model"] } }); await a.receipt; });
  expect(button(host, "first / retired-model")).toBeUndefined();
  // The saved pair is not in the list: no row stands in for it, and the trigger still shows it (#589).
  expect(host.querySelector('[role="option"][aria-selected="true"]')).toBeNull();
  expect(button(host, "first / saved")).toBeDefined();
  await act(async () => { b.complete({ ok: true, source: fixtureSource, value: { api: "responses", connection: "first", models: ["live-model"] } }); await b.receipt; });
  const live = button(host, "first / live-model");
  expect(live).toBeDefined();
  act(() => {
    owner.value = connected("core-c");
    expect(live.isConnected).toBe(true);
    live.click();
  });
  expect(button(host, "first / live-model")).toBeUndefined();
  // The saved pair is not in the list: no row stands in for it, and the trigger still shows it (#589).
  expect(host.querySelector('[role="option"][aria-selected="true"]')).toBeNull();
  expect(button(host, "first / saved")).toBeDefined();
  expect(onSave).not.toHaveBeenCalled();
}));

const work: WorkItem[] = [{ kind: "run", id: "run-1", thread_id: "a", thread_title: "Live work", state: "live" }];
const coreFacts: CoreSettingsFacts = { owner: scopeOf(catalogOwner), instance: "core", managed: true, starting: false, canStart: false, canStop: true,
  shown: { instance_id: "core", managed: { ready_at_ms: null, restarted_after: null } }, work: { instance: "core", rows: work, complete: true }, proof: true, failed: false };
const stopped: LauncherState = { phase: "stopped", instance_id: null, ready_at_ms: null, automatic_restart_available: true, restarted_after: null, failure: null };
const tuiRefusal: Outcome<true> = { ok: false, error: { kind: "owner", code: "invalid_state", diagnosticText: "shutdown is only available for serve owners", details: { reason: "not_a_serve_owner" } } };

it("qualifies Restart against instance and work coverage and ignores a shutdown failure from a replaced owner", () => {
  const review = transitionCoreSettings({ sequence: 0 }, coreFacts, { type: "restart" });
  expect(review.request).toBeUndefined();
  const changed = { ...coreFacts, work: { ...coreFacts.work!, complete: false } };
  expect(coreWorkState(changed, review).confirmationBlock).toBe("core.changed");
  expect(transitionCoreSettings(review, changed, { type: "confirmRestart" }).request).toBeUndefined();
  const empty = { ...coreFacts, work: { ...coreFacts.work!, rows: [] } };
  expect(transitionCoreSettings({ sequence: 0 }, empty, { type: "restart" }).request?.command).toEqual({ action: "restart", instance: "core" });
  const shutdown = transitionCoreSettings({ sequence: 0 }, { ...coreFacts, managed: false }, { type: "stop" });
  const result = transitionCoreSettings(shutdown, { ...coreFacts, owner: scopeOf(connected("replacement")), instance: "replacement", shown: { instance_id: "replacement" } }, { type: "shutdownResult", request: shutdown.shutdown!, result: tuiRefusal });
  expect(result.shutdown).toBeUndefined();
  expect(result.feedback).toBeUndefined();
  expect(result.refusal).toBeUndefined();
});

function coreInput(launcher: LauncherState | null) {
  type Input = Parameters<typeof CoreSettings>[0]["model"];
  const shutdown = vi.fn<Input["data"]["shutdownCore"]>();
  const launcherAction = vi.fn<Input["data"]["bridge"]["launcherAction"]>(() => true);
  const close = vi.fn();
  const watchCoreStatus = vi.fn(() => ({ close }));
  const owner = signal<OwnerView>(connected("core"));
  const lifecycle = signal<LauncherState | null>(launcher);
  const stage = signal<Input["data"]["startupStage"]["value"]>(null);
  const connection = signal<ConnectionState>("open");
  const model: Input = { t: signal(t), lang: signal("en"), coreActivityThread: signal(undefined), navigate: vi.fn(), coreShutdownRefusal: signal(undefined),
    config: { pendingRestart: signal<readonly string[]>(["ui.language"]) }, data: screenData({
      owner, launcher: lifecycle, startupStage: stage, connection, coreWork: signal({ snapshot: { instance: "core", rows: work, complete: true }, proof: true, error: undefined, reading: false, readable: true }), refreshCoreWork: vi.fn(), shutdownCore: shutdown,
      runningCore: signal(launcher?.phase === "stopped" ? undefined : { instance_id: "core", ...(launcher?.phase === "running" && { managed: launcher }) }),
      coreManagement: signal(true), desktop: signal(true), dataDir: signal("/synthetic path"), bridge: { launcherAction }, watchCoreStatus,
    }) };
  return { model, owner, lifecycle, stage, connection, launcherAction, shutdown, watchCoreStatus, close };
}

it("uses the Core status watch and restarts the exact managed instance after confirmation", () => mount((host, draw) => {
  const { model, launcherAction, shutdown, watchCoreStatus, close } = coreInput({ ...stopped, phase: "running", instance_id: "core" });
  draw(<CoreSettings model={model} />);
  expect(watchCoreStatus).toHaveBeenCalledOnce();
  expect(host.textContent).toContain(`${t("set.models.defaults")} / ${t("set.coreLanguage")}`);
  expect(host.textContent).not.toContain("ui.language");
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
  expect(host.textContent).toContain("This Core can't be stopped from here.");
  expect(button(host, t("core.stop"))).toBeUndefined();
  draw(null);
  draw(<CoreSettings model={model} />);
  expect(host.textContent).toContain("This Core can't be stopped from here.");
  expect(button(host, t("core.stop"))).toBeUndefined();
}));

it("starts and stops startup with the exact launcher commands and quits only through the App's shared Quit after confirming", () => mount((host, draw) => {
  const { model, owner, lifecycle, stage, launcherAction, shutdown } = coreInput(stopped);
  owner.value = { state: "unreachable" };
  const quit = vi.fn();
  draw(<AppQuit.Provider value={{ quit, view: { quitting: false } }}><CoreSettings model={model} /></AppQuit.Provider>);
  expect(host.querySelector(`[data-section-slot="actions"] .btn-primary`)?.textContent).toBe(t("core.start"));
  expect(host.textContent).not.toContain(t("launcher.exit"));
  click(button(host, t("core.start")));
  expect(launcherAction.mock.calls).toEqual([["start"]]);
  act(() => { lifecycle.value = { ...stopped, phase: "starting" }; stage.value = "database_migration"; });
  expect(host.textContent).toContain("database_migration");
  click(button(host, t("core.stop")));
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  draw(<AppQuit.Provider value={{ quit, view: { quitting: false } }}><LoginStartup t={t} login={false} linkOpen /></AppQuit.Provider>);
  expect(host.querySelector(`[data-section-slot="actions"]`)?.textContent).toBe(t("launcher.exit"));
  click(button(host, t("launcher.exit")));
  click(button(sheet(host), t("core.cancel")));
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  click(button(host, t("launcher.exit")));
  expect(sheet(host)).not.toBeNull();
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  expect(quit).not.toHaveBeenCalled();
  click(button(sheet(host), t("launcher.exit")));
  expect(launcherAction.mock.calls).toEqual([["start"], ["stop", undefined]]);
  expect(quit).toHaveBeenCalledTimes(1);
  expect(sheet(host)).toBeNull();
  expect(shutdown).not.toHaveBeenCalled();
}));

it("shows the shared Quit state on Settings: disabled while quitting, then the bridge's refusal with Quit available again", () => mount((host, draw) => {
  const quit = vi.fn();
  const show = (view: QuitView) => draw(<AppQuit.Provider value={{ quit, view }}><LoginStartup t={t} login={false} linkOpen /></AppQuit.Provider>);
  show({ quitting: true });
  expect(button(host, t("launcher.exit")).disabled).toBe(true);
  show({ quitting: false, problem: { error: { kind: "bridge", code: "unavailable", diagnosticText: "Quitting Studio requires the desktop launcher" } } });
  expect(button(host, t("launcher.exit")).disabled).toBe(false);
  expect(host.textContent).toContain(t("refusal.action.studio.quit"));
  show({ quitting: false, problem: { key: "launcher.exitNotSent" } });
  expect(host.textContent).toContain(t("launcher.exitNotSent"));
}));

it("keeps Quit in place over a closed link, blocked by the status bar, and quits again once the link is open (Studio issue 603)", () => mount((host, draw) => {
  const quit = vi.fn();
  const show = (linkOpen: boolean) => draw(<ConnectionStatus.Provider value="connection-status"><AppQuit.Provider value={{ quit, view: { quitting: false } }}><LoginStartup t={t} login={false} linkOpen={linkOpen} /></AppQuit.Provider></ConnectionStatus.Provider>);
  show(false);
  const exit = () => button(host, t("launcher.exit"));
  expect([exit().disabled, exit().getAttribute("aria-disabled"), exit().getAttribute("aria-describedby")?.split(" ")])
    .toEqual([false, "true", expect.arrayContaining(["connection-status"])]);
  click(exit());
  expect(sheet(host)).toBeNull();
  show(true);
  expect(exit().getAttribute("aria-disabled")).toBeNull();
  click(exit());
  click(button(sheet(host), t("launcher.exit")));
  expect(quit).toHaveBeenCalledTimes(1);
}));

it("reads Connecting to Core only while Link really attempts a connection", () => {
  const { model, owner, connection } = coreInput(null);
  owner.value = { state: "unknown" };
  connection.value = "connecting";
  expect(coreState(model).phase).toBe("connecting");
  connection.value = "open";
  expect(coreState(model).phase).toBe("connecting");
  connection.value = "closed";
  expect(coreState(model).phase).not.toBe("connecting");
  expect(coreState(model).label).not.toBe(t("core.connecting"));
});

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
  expect(host.textContent).not.toContain(tuiRefusal.error.diagnosticText);
  expect(button(host, t("core.stop")).getAttribute("aria-disabled")).not.toBe("true");
  click(button(host, t("core.stop")));
  expect(shutdown.mock.calls).toEqual([["core"], ["core-b"]]);
}));

const profile = { default_connection: "proxy", default_model: "chat", connections: { proxy: { api: "responses", base_url: "https://fixture.test/v1" } } };
const shareFacts = (hash: string, values: Record<string, unknown> = {}, sources: Record<string, string> = {}): ShareFacts => ({
  connected: true, supported: true, admission: "ready", saved: undefined,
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

it("keeps Share ready and confirmed across a held re-read; a failed read or a changed accepted hash still withholds it (#532)", () => {
  const held = (facts: ShareFacts): ShareFacts => ({ ...facts, read: { ...facts.read, loading: true } });
  const before = shareFacts("fresh", { connections: { proxy: { api: "responses", base_url: "https://old.test/v1" } } }, { proxy: "stored" });
  const start = picked(before);
  expect(projectShare(start, held(before)).ready).toBe(true);
  const ack = transitionShare(start, before, { type: "ack", checked: true });
  const applying = transitionShare(ack, held(before), { type: "apply" });
  expect(applying.request).toMatchObject({ kind: "apply", plan: { hash: "fresh" } });
  const receipt = transitionShare(applying, before, { type: "applyResult", id: applying.request!.id, result: { kind: "admitted", hash: "saved" } });
  const after = shareFacts("saved", profile, { proxy: "stored" });
  after.saved = { hash: "saved", field: "", path: [], undo: [], restartRequired: false };
  expect(projectShare(receipt, after)).toMatchObject({ confirmed: true, invalidated: false });
  expect(projectShare(receipt, held(after))).toMatchObject({ ready: true, confirmed: true, invalidated: false });
  const failed: ShareFacts = { ...after, read: { ...after.read, error: { kind: "invalid_response", diagnosticText: "unreadable" } } };
  expect(projectShare(receipt, failed)).toMatchObject({ ready: false, confirmed: false, invalidated: true });
  const elsewhere = { ...shareFacts("elsewhere", profile, { proxy: "stored" }), saved: after.saved };
  expect(projectShare(receipt, held(elsewhere))).toMatchObject({ confirmed: false, invalidated: true });
});

it("applies the exact preview and sends the credential only from the confirmed key form", () => mount(async (host, draw) => {
  const currentFacts = signal(shareFacts("fresh"));
  const applyChanges = vi.fn<AppModel["config"]["applyChanges"]>();
  let stored!: (result: Awaited<ReturnType<AppModel["ops"]["credentialsSet"]>>) => void;
  const credentialsSet = vi.fn<AppModel["ops"]["credentialsSet"]>(() => new Promise(resolve => { stored = resolve; }));
  let admit!: (result: Awaited<ReturnType<typeof applyChanges>>) => void;
  applyChanges.mockImplementation(() => new Promise(resolve => { admit = resolve; }));
  draw(<SettingsShareBinding facts={() => currentFacts.value} applyChanges={applyChanges} ops={{ credentialsSet }} t={t} firstRun onStart={nothing} claim={() => new BandFeedback().claim()} />);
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

it("hands a refusal that arrives after the share form is gone to the band, in its own words (Studio 635)", () => mount(async (host, draw) => {
  const band = new BandFeedback();
  const applyChanges = vi.fn<AppModel["config"]["applyChanges"]>();
  let refuse!: (result: Awaited<ReturnType<typeof applyChanges>>) => void;
  applyChanges.mockImplementation(() => new Promise(resolve => { refuse = resolve; }));
  draw(<SettingsShareBinding facts={() => shareFacts("fresh")} applyChanges={applyChanges} ops={{ credentialsSet: vi.fn() }} t={t} firstRun onStart={nothing} claim={() => band.claim()} />);
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const text = '[connections.proxy]\napi = "responses"\nbase_url = "https://fixture.test/v1"';
  const file = new File([text], "team.toml");
  const bytes = Promise.resolve(new TextEncoder().encode(text).buffer);
  Object.defineProperty(file, "arrayBuffer", { value: () => bytes });
  Object.defineProperty(picker, "files", { value: [file] });
  await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); await bytes; });
  click(button(host, t("share.apply")));
  expect(applyChanges).toHaveBeenCalledOnce();
  draw(null);
  await act(async () => { refuse({ kind: "refused", error: { kind: "owner", code: "config_invalid", diagnosticText: "Core is busy" } }); });
  expect(band.feedback.value).toBe(`${t("refusal.action.config.set")} ${t("refusal.row.config.set.config_invalid")}`);
}));

it("applies refusals to the submitted scope, even when a new config regroups the preview", () => mount((host, draw) => {
  const secretLikeName = "sk-fixture0000000000000000000000";
  const imported = { ...profile, connections: { proxy: { ...profile.connections.proxy, api_key_env: secretLikeName } } };
  const before = shareFacts("present", { connections: { proxy: profile.connections.proxy } });
  const facts = before.read.value!;
  before.read.value = { ...facts, loaded: { ...facts.loaded, values: facts.file.values } };
  const submitted = transitionShare(picked(before, imported), before, { type: "apply" });
  const request = submitted.request!;
  expect(request.kind).toBe("apply");
  if (request.kind !== "apply") throw new Error("Expected an Apply request");
  const index = request.plan.operations.findIndex(({ change }) => change.field === "connections.proxy.api_key_env");
  expect(index).toBeGreaterThanOrEqual(0);
  const latest = shareFacts("now-missing");
  const event = { type: "applyResult", id: request.id, result: { kind: "refused", error: { kind: "owner", code: "invalid_argument", diagnosticText: "The field path was refused", details: { written: false, change_index: index } } } } as const;
  const refused = transitionShare(submitted, latest, event);
  draw(<SettingsShareView state={refused} facts={latest} t={t} firstRun onIntent={nothing} />);
  expect(host.textContent).toContain(t("refusal.action.config.set"));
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

it("draws the Share sheet's options with the same controls as the page: blocked Export says why, the import toggle is expanded and running (Studio 640)", () => mount((host, draw) => {
  const disconnected: ShareFacts = { ...shareFacts("present"), connected: false };
  draw(<SettingsShareView inSheet state={initShare(false)} facts={disconnected} t={t} firstRun={false} onIntent={nothing} />);
  const exportAction = host.querySelector<HTMLButtonElement>(`button[aria-label="${t("sheet.trim.exportAction")} ${t("share.export")}"]`)!;
  expect(exportAction.getAttribute("aria-disabled")).toBe("true");
  const described = (button: HTMLElement) => (button.getAttribute("aria-describedby") ?? "").split(" ").map(id => document.getElementById(id)?.textContent);
  expect(described(exportAction)).toContain(t("activity.actionDisconnected"));
  const connected = shareFacts("present");
  const pending = transitionShare(transitionShare(initShare(false), connected, { type: "toggle" }), connected, { type: "pick" });
  draw(<SettingsShareView inSheet state={pending} facts={connected} t={t} firstRun={false} onIntent={nothing} />);
  const toggle = host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("sheet.share.choose")} "], button[aria-label^="${t("threadSettings.change")} "]`)!;
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(toggle.getAttribute("aria-busy")).toBe("true");
}));
