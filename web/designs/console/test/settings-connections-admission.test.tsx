// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import type { Prefs } from "../../../ui-core/src";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { openConnection } from "./connection-navigation";
import { accessibleDescription, buttonAccessibleName, visibleText } from "./fixtures/accessible-name";

const facts = (revision: string, source = "stored", command?: string, definition = "agent-definition-a") => {
  const side = { valid: true, present: true, content_hash: revision, values: { connections: { shared: command ? { kind: "agent", handler: { command: [command] } } : { base_url: "https://example.invalid" } } } };
  return { file: side, loaded: { ...side, values: command ? { connections: { shared: { ...side.values.connections.shared, definition_id: definition } } } : side.values, credential_source: { shared: source } } };
};
const changed = { t: "changed", config_changed: true, thread_ids: [], list: false } as const;

async function mount(lang: "en" | "ja" = "en", command?: string) {
  // The owner answers the sidebar's awaiting read, so the reads these tests hold keep their link slots.
  const { model, t, data } = await fixtureModel({ route: "settings", section: "connections", lang, capabilities: ["config.edit", "thread.settings"], desktop: !!command, operationEpoch: "a", ownerResponds: call => call.command === "thread.get" || call.command === "thread.list" && (!!(call.args as { thread_ids?: string[] }).thread_ids || (call.args as { awaiting?: string }).awaiting === "human"), configure(db) { Object.assign(db.details.lead!, { connection: "shared" }); } });
  const initial = t.calls("config.get").at(-1)!;
  const accepted = signalArrival(() => model.config.read.value.value);
  t.ok(initial.id, facts("A", "stored", command));
  await accepted.promise;
  const host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={{ model, designs: DESIGNS, prefs: signal<Prefs>({ design: "console", theme: "console", lang, weights: { cached: 0.1, output: 5 } }), updatePrefs: () => {}, submitToken: async () => true }} />, host));
  openConnection(host, "shared");
  const tr = model.t.value;
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => !node.hidden && buttonAccessibleName(node) === label)!;
  const click = (node: HTMLElement) => act(() => node.click());
  const contains = (text: string) => domPublication(host, () => host.textContent!.includes(text));
  const change = () => {
    const request = t.request("config.get", () => true);
    act(() => t.push({ ...changed, thread_ids: [] }));
    return request;
  };
  const replace = (instance = "i2", epoch = "b") => {
    const request = t.request("config.get", () => true);
    act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { instance_id: instance, operation_epoch: epoch, protocol_version: 103, capabilities: ["config.edit"] } } }));
    return request;
  };
  return { model, t, tr, host, button, click, contains, change, replace, dispose() { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); } };
}

it.each(["en", "ja"] as const)("waits for the exact same-name replacement before sending a fresh file edit (%s)", async lang => {
  const { model, t, tr, host, replace, dispose } = await mount(lang);
  try {
    const field = () => host.querySelector<HTMLInputElement>(`input[aria-label="${tr("config.conn.base_url")}"]`)!;
    const type = (value: string) => act(() => { field().value = value; field().dispatchEvent(new Event("input", { bubbles: true })); });
    const enter = () => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    act(() => field().focus());
    type("https://stale.invalid");
    const held = await replace();
    // While the replacement's settings are read the field stays typeable and says nothing: a background read is never a
    // reason (Studio issue 624), and a draft is never taken away (decision 8085062239). Enter sends nothing until the
    // replacement confirms the snapshot the draft was typed against (#676).
    expect([field().disabled, field().value, host.textContent!.includes(tr("common.loading"))]).toEqual([false, "https://stale.invalid", false]);
    enter();
    expect(t.calls("config.set")).toHaveLength(0);
    const ready = signalArrival(() => model.config.confirmed.value || undefined);
    t.ok(held.id, facts("B", "env"));
    await ready.promise;
    expect(t.calls("config.set")).toHaveLength(0);
    const request = t.request("config.set", () => true);
    type("https://fresh.invalid");
    enter();
    act(() => field().blur());
    const b = await request;
    expect(b.selected_instance).toBe("i2");
    expect(b.args).toEqual({ expected_hash: "B", changes: [{ field: "connections.shared.base_url", value: "https://fresh.invalid" }] });
    expect(t.calls("config.set")).toHaveLength(1);
  } finally { dispose(); }
});

it("retires the original Command, explicitly reopens the replacement, and shows its Save refusal", async () => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount("en", "agent-a");
  const command = () => [...host.querySelectorAll("input")].find(input => input.labels?.[0]?.textContent?.includes(tr("agentConnection.command")));
  const type = (value: string) => act(() => {
    command()!.value = value;
    command()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    type("stale-agent");
    const held = await replace();
    const changed = domPublication(host, () => {
      const reopen = button(tr("agentConnection.reopenCommand"));
      return !!reopen && !reopen.disabled && reopen.getAttribute("aria-disabled") !== "true";
    });
    t.ok(held.id, facts("B", "none", "agent-b"));
    await changed.promise;
    expect(button(tr("agentConnection.reopenCommand"))?.closest('[role="status"]')?.textContent).toContain(tr("agentConnection.commandChanged"));
    expect(command()).toBeUndefined();
    expect(t.calls("config.set")).toHaveLength(0);
    const reopened = domPublication(host, () => command()?.value === "agent-b");
    click(button(tr("agentConnection.reopenCommand")));
    await reopened.promise;
    type("new-agent");
    const request = t.request("config.set", () => true);
    click(button(tr("agentConnection.save")));
    const call = await request;
    expect(call.selected_instance).toBe("i2");
    expect(call.args).toEqual({ expected_hash: "B", changes: [{ field: "connections.shared.handler.command", value: ["new-agent"] }] });
    const refused = contains("This setting can't be changed as it is.");
    t.ownerError(call.id, "config_invalid", "Command update refused");
    await refused.promise;
  } finally { dispose(); }
});

it.each([true, false])("keeps both original settlements visible when the first settlement is A: %s", async firstA => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount();
  const check = async () => {
    const request = t.request("connection.test", () => true);
    click(button(tr("agentConnection.check")));
    return request;
  };
  const accept = async (id: string, instance: string, epoch: string, source: "env" | "none") => {
    const held = await replace(instance, epoch);
    const visible = contains(tr(`config.keyValue.${source}`));
    t.ok(held.id, facts(id, source));
    await visible.promise;
  };
  try {
    const a = await check();
    expect(a.args).toEqual({ connection: "shared", expected_hash: "A" });
    await accept("B", "i2", "b", "env");
    const b = await check();
    await accept("C", "i3", "c", "none");
    click(button(tr("agentConnection.check")));
    expect(t.calls("connection.test")).toHaveLength(2);
    for (const [call, message] of (firstA ? [[a, "Original A refused"], [b, "Original B refused"]] : [[b, "Original B refused"], [a, "Original A refused"]]) as [typeof a, string][]) {
      const code = message.includes(" A ") ? "invalid_argument" : "io_failed";
      const words = code === "invalid_argument" ? "Change the setting didn't go through." : "Couldn't confirm whether the settings were saved.";
      const settled = contains(words);
      t.ownerError(call.id, code, message);
      await settled.promise;

    }
    expect(host.textContent).toContain("shared: Change the setting didn't go through.");
    expect(host.textContent).toContain("shared: Couldn't confirm whether the settings were saved.");
  } finally { dispose(); }
});

it("keeps an expired Clear confirmation sheet until its own close, and a new one sends (Studio 660)", async () => {
  const { model, t, tr, host, button, click, replace, dispose } = await mount();
  const menu = () => button(tr("config.connectionActions", { name: "shared" }));
  const sheet = () => host.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]');
  const confirm = () => sheet()!.querySelector<HTMLButtonElement>(".work-sheet-confirmation")!;
  try {
    click(menu());
    click(button(tr("config.clearKey")));
    expect(confirm().hidden).toBe(false);
    expect(buttonAccessibleName(confirm())).toBe(tr("config.clearKey"));
    expect(sheet()!.textContent).toContain(tr("sheet.clearKey.effect"));
    const held = await replace();
    // The replacement's snapshot is confirmed once its read answers; only then is the menu usable (#676).
    const expired = domPublication(host, () => host.textContent!.includes(tr("config.targetExpired")) && model.config.confirmed.peek());
    t.ok(held.id, facts("B"));
    await expired.promise;
    expect(sheet()!.querySelector('[data-sheet-outcome="changed"]')!.textContent).toContain(tr("config.targetExpired"));
    expect(confirm().hidden).toBe(true);
    expect(t.calls("credentials.clear")).toHaveLength(0);
    const x = sheet()!.querySelector<HTMLButtonElement>("[data-sheet-head] button")!;
    click(x);
    expect(sheet()).toBeNull();
    click(menu());
    click(button(tr("config.clearKey")));
    expect(sheet()!.textContent).not.toContain(tr("config.targetExpired"));
    const request = t.request("credentials.clear", () => true);
    click(confirm());
    const call = await request;
    expect(call.selected_instance).toBe("i2");
    expect(call.args).toEqual({ connection: "shared", expected_hash: "B" });
    expect(t.calls("credentials.clear")).toHaveLength(1);
  } finally { dispose(); }
});

it("does not show an old Check, allow Try, or restrict Conversation cwd after the loaded definition changes", async () => {
  const { model, t, tr, host, button, click, change, dispose } = await mount("en", "agent-a");
  try {
    const first = t.request("connection.test", () => true);
    click(button(tr("agentConnection.check")));
    const check = await first;
    expect(check.args).toEqual({ connection: "shared", expected_hash: "A" });
    const publication = await change();
    const ready = domPublication(host, () => !button(tr("agentConnection.check"))?.disabled);
    t.ok(publication.id, facts("A", "stored", "agent-a", "agent-definition-b"));
    await act(async () => { t.ok(check.id, { stage: "handshake", disposition: "reported", launchable: true, protocol_supported: true,
      auth: "unknown", capabilities: { resume: false, cwd_change: false } }); });
    await ready.promise;
    expect(host.textContent).not.toContain(tr("config.checkReadyValue"));
    expect(button(tr("agentConnection.tryReply")).getAttribute("aria-disabled")).toBe("true");
    expect(t.calls("connection.test")).toHaveLength(1);

    const cwd = () => host.querySelector<HTMLElement>('[data-setting-id="thread.cwd"]');
    const visible = domPublication(host, () => !!cwd());
    act(() => { model.applyRoute({ view: "conversation", threadId: "lead" }); model.setPanelTab("thread"); });
    await visible.promise;
    expect(cwd()?.textContent).not.toContain(tr("agentConnection.cwdUnsupported"));
    expect([...cwd()!.querySelectorAll("button")].some(node => buttonAccessibleName(node) === tr("threadSettings.changeNamed", { field: tr("threadSettings.cwd") }))).toBe(true);
  } finally { dispose(); }
});

it.each(["check", "try"] as const)("shows Changed/Reopen for the original Agent %s hash refusal", async action => {
  const { t, tr, host, button, click, contains, replace, dispose } = await mount("en", "agent-a");
  try {
    const checkRequest = t.request("connection.test", () => true);
    click(button(tr("agentConnection.check")));
    const check = await checkRequest;
    expect(check.args).toEqual({ connection: "shared", expected_hash: "A" });
    let actionCall = check;
    if (action === "try") {
      const ready = contains(tr("config.checkReadyValue"));
      t.ok(check.id, { stage: "handshake", disposition: "reported", launchable: true, protocol_supported: true,
        auth: "unknown", capabilities: { resume: false, cwd_change: true } });
      await ready.promise;
      const request = t.request("connection.test", () => true);
      click(button(tr("agentConnection.tryReply")));
      actionCall = await request;
      expect(actionCall.args).toEqual({ connection: "shared", try_reply: true, expected_hash: "A" });
    }
    const checkButton = () => button(tr("agentConnection.check"));
    const actionButton = () => action === "check" ? checkButton() : button(tr("agentConnection.tryReply"));
    const expiry = tr("config.targetExpired");
    const expired = domPublication(host, () => actionButton()?.closest('section')?.textContent?.includes(expiry) === true);
    t.ownerError(actionCall.id, "operation_conflict", "Saved configuration changed", {
      reason: "expected_hash_changed", request_may_have_been_applied: false,
    });
    await expired.promise;
    expect(host.textContent).not.toContain(tr("agentConnection.checkUnavailable"));
    expect(host.textContent).not.toContain(tr("agentConnection.reply.failed"));

    const accepted = await replace();
    const fresh = domPublication(host, () => !!button(tr("agentConnection.check")) && !button(tr("agentConnection.check")).disabled);
    t.ok(accepted.id, facts("B", "stored", "agent-b", "agent-definition-b"));
    await fresh.promise;
    expect(checkButton().closest('section')?.textContent).not.toContain(expiry);
    expect(button(tr("agentConnection.tryReply")).getAttribute("aria-disabled")).toBe("true");
    expect(t.calls("connection.test")).toHaveLength(action === "try" ? 2 : 1);
  } finally { dispose(); }
});

it("keeps the Agent check ready and sends the accepted hash while a hint re-read is held, and Core's hash refusal still shows Changed (#532)", async () => {
  const { t, tr, host, button, click, change, dispose } = await mount("en", "agent-a");
  try {
    const held = await change();
    expect(host.textContent).not.toContain(tr("common.loading"));
    expect(button(tr("agentConnection.check")).disabled).toBe(false);
    const checkRequest = t.request("connection.test", () => true);
    click(button(tr("agentConnection.check")));
    const check = await checkRequest;
    expect(check.args).toEqual({ connection: "shared", expected_hash: "A" });
    const expiry = tr("config.targetExpired");
    const expired = domPublication(host, () => button(tr("agentConnection.check"))?.closest('section')?.textContent?.includes(expiry) === true);
    t.ownerError(check.id, "operation_conflict", "Saved configuration changed", { reason: "expected_hash_changed", request_may_have_been_applied: false });
    await expired.promise;
    act(() => { t.ok(held.id, facts("B", "stored", "agent-a")); });
  } finally { dispose(); }
});

it.each([true, false])("renders the optional typed auth label in agent detail: %s", async labeled => {
  const { t, tr, host, button, click, contains, dispose } = await mount("en", "agent-a");
  try {
    const authLabel = "Plan <opaque> / API";
    const request = t.request("connection.test", () => true);
    click(button(tr("agentConnection.check")));
    const call = await request;
    const ready = contains(tr("config.checkReadyValue"));
    t.ok(call.id, { stage: "handshake", disposition: "reported", launchable: true, protocol_supported: true,
      auth: "unknown", capabilities: { resume: false, cwd_change: true }, ...(labeled && { auth_label: authLabel }) });
    await ready.promise;
    expect(host.textContent!.includes(authLabel)).toBe(labeled);
  } finally { dispose(); }
});

it("closes an inline header editor with one icon at the end of its row: the name row first, then the value row (Studio 660)", async () => {
  const { tr, host, click, dispose } = await mount();
  try {
    act(() => { host.querySelector<HTMLElement>("details > summary")!.click(); });
    const group = host.querySelector<HTMLElement>("[role=group][data-setting-id]")!;
    click([...group.querySelectorAll<HTMLButtonElement>("button")].find(node => buttonAccessibleName(node) === tr("config.add"))!);
    const rows = () => [...group.querySelectorAll<HTMLElement>(".close-row")];
    const closes = () => [...group.querySelectorAll<HTMLButtonElement>("button")].filter(node => buttonAccessibleName(node) === tr("common.close"));
    expect(rows()).toHaveLength(1);
    expect(closes()).toHaveLength(1);
    expect(rows()[0]!.lastElementChild!.contains(closes()[0]!)).toBe(true);
    const name = rows()[0]!.querySelector("input")!;
    act(() => { name.value = "X-Report"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(rows()).toHaveLength(2);
    expect(closes()).toHaveLength(1);
    expect(rows()[1]!.querySelector("input[type=password]")).not.toBeNull();
    expect(rows()[1]!.lastElementChild!.contains(closes()[0]!)).toBe(true);
    click(closes()[0]!);
    expect(rows()).toHaveLength(0);
  } finally { dispose(); }
});

it.each(["refused", "changed", "unconfirmed"] as const)("a Clear that fails after its sheet closed goes to the band: %s (Studio 660)", async cause => {
  const { model, t, tr, host, button, click, dispose } = await mount();
  const sheet = () => host.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]');
  const band = () => model.bandFeedback.peek().feedback.value;
  try {
    click(button(tr("config.connectionActions", { name: "shared" })));
    click(button(tr("config.clearKey")));
    const request = t.request("credentials.clear", () => true);
    click(sheet()!.querySelector<HTMLButtonElement>(".work-sheet-confirmation")!);
    const call = await request;
    click(sheet()!.querySelector<HTMLButtonElement>("[data-sheet-head] button")!);
    expect(sheet()).toBeNull();
    expect(band()).toBeUndefined();
    const told = signalArrival(band);
    if (cause === "refused") t.ownerError(call.id, "invalid_argument", "Clear refused");
    else if (cause === "changed") t.ownerError(call.id, "operation_conflict", "Saved configuration changed", { reason: "expected_hash_changed", request_may_have_been_applied: false });
    else act(() => t.drop());
    await told.promise;
    expect(band()).toContain(tr(cause === "unconfirmed" ? "config.keyRemovalUnconfirmed" : "config.keyNotRemoved", { name: "shared" }));
    if (cause === "refused") expect(band()).toContain("Change the setting didn't go through.");
  } finally { dispose(); }
});

it.each(["close", "leave"] as const)("a secret value is discarded by the row's own close and saved by leaving the row: %s (Studio 660)", async how => {
  const { t, tr, host, button, click, dispose } = await mount();
  try {
    act(() => { host.querySelector<HTMLElement>("details > summary")!.click(); });
    const group = host.querySelector<HTMLElement>("[role=group][data-setting-id]")!;
    click([...group.querySelectorAll<HTMLButtonElement>("button")].find(node => buttonAccessibleName(node) === tr("config.add"))!);
    const type = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    type(group.querySelector<HTMLInputElement>(".close-row input")!, "X-Report");
    const value = group.querySelector<HTMLInputElement>("input[type=password]")!;
    act(() => value.focus());
    type(value, "partial");
    if (how === "close") {
      const x = [...group.querySelectorAll<HTMLButtonElement>("button")].find(node => buttonAccessibleName(node) === tr("common.close"))!;
      // The press itself does not move the focus; the keyboard's way to the close does, within the row.
      expect(x.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))).toBe(false);
      act(() => x.focus());
      expect(document.activeElement).toBe(x);
      click(x);
      expect(group.querySelector("input[type=password]")).toBeNull();
      expect(t.calls("config.set")).toHaveLength(0);
    } else {
      const request = t.request("config.set", () => true);
      act(() => button(tr("agentConnection.check")).focus());
      expect((await request).args).toMatchObject({ changes: [{ value: "partial" }] });
    }
  } finally { dispose(); }
});

it("sends a secret value that did not go out only on Enter, and the row's close still discards it (Studio 660, 676)", async () => {
  const { model, tr, host, button, click, dispose } = await mount();
  const save = vi.spyOn(model.ops, "configSet").mockResolvedValue({ ok: false, error: { kind: "unavailable", message: "not sent" } } as never);
  try {
    act(() => { host.querySelector<HTMLElement>("details > summary")!.click(); });
    const group = host.querySelector<HTMLElement>("[role=group][data-setting-id]")!;
    const add = () => click([...group.querySelectorAll<HTMLButtonElement>("button")].find(node => buttonAccessibleName(node) === tr("config.add"))!);
    const type = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const value = () => group.querySelector<HTMLInputElement>("input[type=password]")!;
    const enter = () => act(async () => { value().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const leave = async () => { act(() => value().focus()); await act(async () => { button(tr("agentConnection.check")).focus(); }); };
    add();
    type(group.querySelector<HTMLInputElement>(".close-row input")!, "X-Report");
    act(() => value().focus());
    type(value(), "partial");
    await enter();
    expect([save.mock.calls.length, value().value, host.textContent!.includes(tr("config.notSent"))]).toEqual([1, "partial", true]);
    await leave(); await leave();
    expect(save).toHaveBeenCalledTimes(1);
    await enter();
    expect(save).toHaveBeenCalledTimes(2);
    type(value(), "another");
    act(() => value().focus());
    const close = [...group.querySelectorAll<HTMLButtonElement>("button")].find(node => buttonAccessibleName(node) === tr("common.close"))!;
    act(() => close.focus());
    click(close);
    expect(value()).toBeNull();
    expect(save).toHaveBeenCalledTimes(2);
  } finally { save.mockRestore(); dispose(); }
});

function selectedCheck(tryReply = false) {
  return (call: { args?: unknown }) => {
    const args = call.args as { connection?: string; expected_hash?: string; try_reply?: boolean } | undefined;
    return args?.connection === "shared" && args.expected_hash === "A" && (args.try_reply === true) === tryReply;
  };
}

const namedSurface = (host: HTMLElement, label: string) => [...host.querySelectorAll<HTMLElement>("[aria-label]")]
  .find(node => node.getAttribute("aria-label") === label);
const checkStatus = (host: HTMLElement, label: string, text: string) =>
  namedSurface(host, label)?.querySelector('[role="status"]')?.textContent === text;

function namedFact(surface: HTMLElement, label: string) {
  const term = [...surface.querySelectorAll('dt, [role="term"]')].find(node => node.textContent === label);
  const value = term?.nextElementSibling;
  return value?.matches('dd, [role="definition"]') ? visibleText(value).trim() : undefined;
}

const readyAgent = { stage: "handshake", disposition: "reported", launchable: true, protocol_supported: true,
  auth: "signed_in", capabilities: { resume: true, cwd_change: false }, auth_label: "Account shown only on success" };

it("blocks the named reply action before Check and clears ready facts on the next check", async () => {
  const { t, tr, host, button, click, contains, dispose } = await mount("ja", "agent-a");
  const check = () => button("接続を確認");
  const reply = () => button("応答を試す");
  try {
    expect(check().textContent).toContain("確認");
    expect(reply().textContent).toContain("試す");
    expect(accessibleDescription(reply())).toBe(tr("agentConnection.checkFirst"));
    click(reply());
    expect(t.calls("connection.test").filter(selectedCheck(true))).toHaveLength(0);
    expect(checkStatus(host, tr("config.connectionCheck"), tr("config.checkIdle"))).toBe(true);
    const first = t.request("connection.test", selectedCheck());
    click(check());
    const ready = domPublication(host, () => checkStatus(host, tr("config.connectionCheck"), tr("config.checkReadyValue")));
    t.ok((await first).id, readyAgent);
    await ready.promise;
    const card = () => namedSurface(host, tr("config.connectionCheck"))!;
    const facts = [
      [tr("agentConnection.login"), tr("agentConnection.login.signedIn")],
      [tr("agentConnection.resumeLabel"), tr("agentConnection.supported")],
      [tr("agentConnection.cwdLabel"), tr("agentConnection.unsupported")],
    ] as const;
    expect(visibleText(card())).toContain(readyAgent.auth_label);
    for (const [label, value] of facts) expect(namedFact(card(), label)).toBe(value);
    const second = t.request("connection.test", selectedCheck());
    click(check());
    expect(host.textContent).not.toContain(readyAgent.auth_label);
    const refused = contains(tr("agentConnection.unsupportedProtocol"));
    t.ok((await second).id, { ...readyAgent, protocol_supported: false });
    await refused.promise;
    expect(visibleText(card())).not.toContain(readyAgent.auth_label);
    for (const [label] of facts) expect(namedFact(card(), label)).toBe(tr("config.checkIdle"));
    click(reply());
    expect(t.calls("connection.test").filter(selectedCheck())).toHaveLength(2);
    expect(t.calls("connection.test").filter(selectedCheck(true))).toHaveLength(0);
  } finally { dispose(); }
});

it.each(["received", "failed", "uncertain"] as const)("renders the %s reply through the named action without repeating it", async outcome => {
  const { t, tr, host, button, click, contains, dispose } = await mount("en", "agent-a");
  try {
    const first = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    const ready = contains(readyAgent.auth_label);
    t.ok((await first).id, readyAgent);
    await ready.promise;
    const tried = t.request("connection.test", selectedCheck(true));
    click(button(tr("agentConnection.tryReply")));
    const call = await tried;
    const result = outcome === "received"
      ? domPublication(host, () => checkStatus(host, tr("agentConnection.replyTest"), tr("agentConnection.reply.received")))
      : contains(tr(`agentConnection.reply.${outcome}`));
    t.ok(call.id, outcome === "uncertain" ? { stage: "reply", disposition: "uncertain" }
      : { stage: "reply", disposition: "reported", received_reply: outcome === "received" });
    await result.promise;
    expect(t.calls("connection.test").filter(selectedCheck(true))).toHaveLength(1);
  } finally { dispose(); }
});

it.each(["auth", "url", "unreachable", "timeout", "tls", "rate_limit", "server", "other"] as const)("shows the typed HTTP %s refusal in the check card", async kind => {
  const { t, tr, host, button, click, contains, dispose } = await mount();
  try {
    const request = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    const call = await request;
    const words = tr(`setup.test.fail.${kind}`, { status: tr("setup.status", { n: 404 }) }).replaceAll("`", "");
    const result = contains(words);
    t.ok(call.id, { ok: false, sent: true, http_status: 404, failure: { class: kind } });
    await result.promise;
    expect(host.textContent).not.toContain(tr("config.checkReadyValue"));
    expect(t.calls("connection.test").filter(selectedCheck())).toHaveLength(1);
  } finally { dispose(); }
});

it.each([undefined, "agent-a"])("shows an unconfirmed check result until the person checks again (%s)", async command => {
  const { t, tr, host, button, click, contains, dispose } = await mount("en", command);
  try {
    const request = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    const call = await request;
    const result = contains(tr("config.sentUnconfirmed"));
    t.ok(call.id, null);
    await result.promise;
    expect(t.calls("connection.test").filter(selectedCheck())).toHaveLength(1);
    const next = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    await next;
    expect(host.textContent).not.toContain(tr("config.sentUnconfirmed"));
    expect(t.calls("connection.test").filter(selectedCheck())).toHaveLength(2);
  } finally { dispose(); }
});

it.each([
  [{ kind: "not_found" }, "agentConnection.launchMissing", undefined],
  [{ kind: "not_executable" }, "agentConnection.launchNotExecutable", undefined],
  [{ kind: "exited", code: 2 }, "agentConnection.launchExitCode", { status: 2 }],
  [{ kind: "exited", signal: 15 }, "agentConnection.launchExitSignal", { status: 15 }],
  [{ kind: "exited" }, "agentConnection.launchExited", undefined],
] as const)("shows a launch failure and leaves Try blocked (%j)", async (failure, key, params) => {
  const { t, tr, button, click, contains, dispose } = await mount("en", "agent-a");
  try {
    const request = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    const result = contains(tr("agentConnection.cannotStart", { explanation: tr(key, params) }));
    t.ok((await request).id, { stage: "handshake", disposition: "unavailable", launchable: false, launch_failure: failure });
    await result.promise;
    click(button(tr("agentConnection.tryReply")));
    expect(t.calls("connection.test").filter(selectedCheck())).toHaveLength(1);
    expect(t.calls("connection.test").filter(selectedCheck(true))).toHaveLength(0);
  } finally { dispose(); }
});

it.each([
  ["en", { kind: "not_found" }, "The executable in Command was not found."],
  ["ja", { kind: "not_found" }, "コマンドに指定した実行ファイルが見つかりません。"],
  ["en", { kind: "not_executable" }, "not_executable"],
  ["en", { kind: "exited", code: 17 }, "exit17"],
  ["en", { kind: "unknown" }, "The owner could not complete this check."],
] as const)("shows the form outcome for a typed owner refusal (%s %j)", async (lang, failure, expected) => {
  const { t, tr, host, button, click, dispose } = await mount(lang, "agent-a");
  try {
    const request = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    const generic = tr("agentConnection.checkUnavailable");
    const words = expected === "not_executable" ? tr("agentConnection.launchNotExecutable")
      : expected === "exit17" ? tr("agentConnection.launchExitCode", { status: 17 }) : expected;
    const outcome = domPublication(host, () => host.textContent!.includes(words) || host.textContent!.includes(generic));
    try {
      t.ownerError((await request).id, "io_failed", "The handler could not start", { launch_failure: failure });
      await outcome.promise;
      expect(host.textContent).toContain(words);
    } finally { outcome.dispose(); }
  } finally { dispose(); }
});

it("gives the HTTP format choices one shared unreadable-setting explanation", async () => {
  const { t, tr, host, button, click, change, dispose } = await mount();
  try {
    const update = await change();
    const unavailable = facts("");
    const reason = tr("config.fileUnavailable");
    const actions = () => ["responses", "chat_completions", "anthropic_messages"].map(button);
    const ready = domPublication(host, () => actions().every(b => b?.getAttribute("aria-disabled") === "true"));
    t.ok(update.id, unavailable);
    await ready.promise;
    const properties = namedSurface(host, tr("set.section.connections"))!;
    expect(properties.innerText.split(reason)).toHaveLength(2);
    for (const action of actions()) {
      expect(accessibleDescription(action)).toBe(reason);
      click(action);
    }
    expect(t.calls("config.set")).toHaveLength(0);
  } finally { dispose(); }
});

it("reports an unsent Try without claiming it failed or used quota", async () => {
  const { t, tr, host, button, click, contains, dispose } = await mount("en", "agent-a");
  try {
    const check = t.request("connection.test", selectedCheck());
    click(button(tr("agentConnection.check")));
    const ready = contains(readyAgent.auth_label);
    t.ok((await check).id, readyAgent);
    await ready.promise;
    const send = t.send.bind(t);
    const match = selectedCheck(true);
    const attempts = vi.spyOn(t, "send").mockImplementation(frame => frame.t === "call" && frame.command === "connection.test" && match(frame) ? false : send(frame));
    try {
      const notSent = contains(tr("config.notSent"));
      click(button(tr("agentConnection.tryReply")));
      await notSent.promise;
      expect(host.textContent).not.toContain(tr("agentConnection.reply.failed"));
      expect(host.textContent).not.toContain(tr("agentConnection.reply.uncertain"));
      expect(t.calls("connection.test").filter(match)).toHaveLength(0);
      expect(attempts.mock.calls.filter(([frame]) => frame.t === "call" && frame.command === "connection.test" && match(frame))).toHaveLength(1);
    } finally { attempts.mockRestore(); }
  } finally { dispose(); }
});
