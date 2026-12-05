// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { LauncherState, Outcome, WorkItem } from "../../../data/src";
import { translator, type AppModel } from "../../../ui-core/src";
import { readConfigFacts } from "../../../ui-core/src/config";
import { CoreSettings } from "../screens/CoreSettings";
import { ConnectionModelBinding, ModelCatalogView } from "../screens/SettingsConfig";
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

const current = { connection: "first", model: "saved" };
it("renders the configured pair and accepts only the current catalog, preserving connection order", () => mount((host, draw) => {
  const first = transitionModelCatalog({ sequence: 0 }, { type: "load", connections: ["first"] });
  const second = transitionModelCatalog(first, { type: "load", connections: ["second", "third"] });
  const old = transitionModelCatalog(second, { type: "result", id: first.request!.id, results: [{ models: ["stale"] }] });
  expect(modelCatalogView(old, current)).toEqual({ choices: [current], loading: true, errors: [] });
  const done = transitionModelCatalog(old, { type: "result", id: second.request!.id, results: [{ models: ["z", "a", "a"] }, { models: [], error: "Third unavailable" }] });
  const select = vi.fn();
  draw(<ModelCatalogView state={done} current={current} t={t} onSelect={select} />);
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
  draw(<ConnectionModelBinding connections={["first"]} ops={{ modelList }} choice={current} t={t} label="Default model" saving={false} onSave={onSave} />);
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

const work: WorkItem[] = [{ kind: "run", id: "run-1", thread_id: "a", thread_title: "Live work", state: "live" }];
const coreFacts: CoreSettingsFacts = { instance: "core", managed: true, starting: false, desktop: true, canStart: false, canStop: true,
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
  const result = transitionCoreSettings(shutdown, { ...coreFacts, instance: "replacement" }, { type: "shutdownResult", request: shutdown.shutdown!, result: tuiRefusal });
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
  const model: Input = { t: signal(t), lang: signal("en"), coreActivityThread: signal(undefined), navigate: vi.fn(), coreShutdownRefusal: signal(undefined),
    config: { pendingRestart: signal<readonly string[]>(["ui.language"]) }, ops: { ownerShutdown: shutdown }, data: {
      owner: signal({ state: "connected", info: { instance_id: "core", protocol_version: 92, capabilities: [] } }),
      launcher: signal(launcher), startupStage: signal(null), coreWork: signal({ snapshot: { instance: "core", rows: work, complete: true }, error: undefined }),
      coreManagement: signal(true), desktop: signal(true), dataDir: signal("/synthetic path"), link: { launcherAction }, watchCoreStatus,
    } };
  return { model, launcherAction, shutdown, watchCoreStatus, close };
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
  const credentialsSet = vi.fn<AppModel["ops"]["credentialsSet"]>(() => new Promise(() => {}));
  let admit!: (result: Awaited<ReturnType<typeof applyChanges>>) => void;
  applyChanges.mockImplementation(() => new Promise(resolve => { admit = resolve; }));
  draw(<SettingsShareBinding facts={() => currentFacts.value} applyChanges={applyChanges} ops={{ credentialsSet }} t={t} firstRun onCredentialStored={nothing} onStart={nothing} />);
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
