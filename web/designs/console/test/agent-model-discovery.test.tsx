// @vitest-environment happy-dom
import "@preact/signals";
import { MAX_IN_FLIGHT } from "../../../data/src/link";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { ModelPicker } from "../system/components/ModelPicker";

const capabilities = ["thread.settings", "config.edit"];
const checkResult = { stage: "handshake", disposition: "reported", launchable: true, protocol_supported: true,
  auth: "unknown", capabilities: { resume: false, cwd_change: false } };
const namesConnection = (call: { args?: unknown }, connection: string) => typeof call.args === "object" && call.args !== null
  && "connection" in call.args && call.args.connection === connection;
const catalogue = (models: string[]) => ({ connection: "local-agent", api: "agent", models });

it.each(["ready", "catalogue first", "settings refreshed", "sent check", "queued check", "queued catalogue", "replaced", "cannot start", "unsupported protocol"] as const)("opens the agent picker with an empty catalogue: %s", async scenario => {
  let holdDetails = false, holdConfig = false;
  let forbidCheck = false, forbidCatalogue = false;
  const unexpected: string[] = [];
  let settled = false;
  let unexpectedDiscovery: string | undefined;
  const { t, model, data, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities, operationEpoch: "epoch-a",
    ownerResponds: call => (!holdConfig || call.command !== "config.get") && !namesConnection(call, "filler") && ((settled && (call.command === "model.list" || call.command === "connection.test")) || (call.command !== "model.list" || namesConnection(call, "other")) && call.command !== "connection.test" && (!holdDetails || call.command !== "thread.get")),
    configure(db) {
      Object.assign(db.details.lead!, { connection: "local-agent", model: "" });
      const answer = db.answer.bind(db);
      db.answer = call => {
        if (settled && namesConnection(call, "local-agent") && (call.command === "model.list" || call.command === "connection.test")) {
          unexpectedDiscovery = call.command;
          return { ok: false, code: "invalid_state", message: "Settled listing requested again" };
        }
        return call.command === "config.get" ? { ok: true, result: {
        loaded: { values: { connections: { "local-agent": { kind: "agent", definition_id: "opaque-definition" },
          "other": { kind: "http", definition_id: "http-definition" } } } },
      } } : call.command === "model.list" ? { ok: true, result: { connection: "other", api: "http", models: ["Independent"] } } : answer(call);
      };
    } });
  const host = document.body.appendChild(document.createElement("div"));
  try {
    await signalArrival(() => model.details.value?.connection === "local-agent" ? true : undefined).promise;
    const Picker = () => model.details.value ? <ModelPicker model={model} details={model.details.value} onThreadSettings={() => {}} /> : null;
    act(() => { render(<Picker />, host); });
    const search = () => host.querySelector(`[aria-label="${model.t.value("model.search")}"]`);
    let pendingSettings;
    if (scenario === "catalogue first") {
      holdDetails = true;
      const refresh = t.request("thread.get", () => true);
      await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); });
      pendingSettings = await refresh;
    }
    const first = t.request("model.list", call => namesConnection(call, "local-agent"));
    act(() => host.querySelector("button")!.click());
    const initial = await first;
    expect(search()).not.toBeNull();
    const discovery = t.request("connection.test", call => namesConnection(call, "local-agent"));
    const observeCall = t.onCall;
    t.onCall = call => {
      observeCall?.(call);
      if (!namesConnection(call, "local-agent")) return;
      if (call.command === "connection.test" && forbidCheck || call.command === "model.list" && forbidCatalogue) unexpected.push(call.command);
    };
    const fillers = () => Array.from({ length: MAX_IN_FLIGHT }, (_, i) => {
      const pending = t.request("model.list", call => namesConnection(call, "filler") && (call.args as { thread_id: string }).thread_id === `filler-${i}`);
      void data.operations.modelList({ thread_id: `filler-${i}`, connection: "filler" });
      return pending;
    });
    const invalidate = async () => {
      holdConfig = true;
      const refresh = t.request("config.get", () => true);
      await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, config_changed: true }); });
      return { refresh };
    };
    const restore = async (pending: Awaited<ReturnType<typeof t.request>>) => {
      holdConfig = false;
      const response = db.answer(pending);
      if (!response.ok) throw new Error("Fixture refused config refresh");
      await act(async () => { t.ok(pending.id, response.result); });
    };
    const release = async (pending: Awaited<ReturnType<typeof t.request>>) => {
      await act(async () => { t.ok(pending.id, { connection: "filler", api: "http", models: [] }); });
    };
    const checkFill = scenario === "queued check" ? fillers() : undefined;
    act(() => t.ok(initial.id, catalogue([])));
    if (pendingSettings) {
      const other = domPublication(host, () => [...host.querySelectorAll(".model-picker-list button")].some(button => button.textContent === "other / Independent"));
      await other.promise;
      expect(host.textContent).not.toContain("local-agent / ");
      holdDetails = false;
      const details = db.details.lead!;
      await act(async () => { t.ok(pendingSettings.id, details); });
    }
    if (checkFill) {
      const full = await Promise.all(checkFill);
      forbidCheck = true;
      const { refresh } = await invalidate();
      await release(full[0]!);
      const config = await refresh;
      forbidCheck = false;
      await restore(config);
      for (const filler of full.slice(1)) await release(filler);
    }
    const check = await discovery;
    const emptyAgentRow = () => [...host.querySelectorAll(".model-picker-list button")].find(button => button.textContent === "local-agent");
    expect(emptyAgentRow()).toBeUndefined();
    if (scenario === "settings refreshed") {
      holdDetails = true;
      const refresh = t.request("thread.get", () => true);
      await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); });
      const held = await refresh;
      forbidCheck = true;
      holdDetails = false;
      await act(async () => { t.ok(held.id, db.details.lead!); });
    }
    expect(check.selected_instance).toBe("i1");
    expect(check.args).toEqual({ connection: "local-agent" });
    if (scenario === "replaced") {
      const closed = domPublication(host, () => !search());
      act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: {
        instance_id: "i2", operation_epoch: "epoch-b", protocol_version: 5, capabilities,
      } } }));
      await closed.promise;
      await act(async () => { t.ok(check.id, checkResult); });
      expect(search()).toBeNull();
    } else if (scenario === "cannot start" || scenario === "unsupported protocol") {
      const launchRefused = scenario === "cannot start";
      const reason = model.t.value(launchRefused ? "agentConnection.checkUnavailable" : "agentConnection.unsupportedProtocol");
      const refusal = domPublication(host, () => host.textContent!.includes(`local-agent: ${reason}`));
      act(() => t.ok(check.id, launchRefused
        ? { stage: "handshake", disposition: "unavailable", launchable: false, launch_failure: { kind: "not_found" } }
        : { ...checkResult, protocol_supported: false }));
      await refusal.promise;
    } else {
      const reread = t.request("model.list", call => namesConnection(call, "local-agent"));
      forbidCheck = true;
      if (scenario === "sent check") {
        const { refresh } = await invalidate();
        const config = await refresh;
        forbidCatalogue = true;
        await act(async () => { t.ok(check.id, checkResult); });
        forbidCatalogue = false;
        await restore(config);
      } else if (scenario === "queued catalogue") {
        const fill = fillers();
        await act(async () => { t.ok(check.id, checkResult); });
        const full = await Promise.all(fill);
        forbidCatalogue = true;
        const { refresh } = await invalidate();
        for (const filler of full.slice(0, 2)) await release(filler);
        const config = await refresh;
        forbidCatalogue = false;
        await restore(config);
        for (const filler of full.slice(2)) await release(filler);
      } else act(() => t.ok(check.id, checkResult));
      const listed = await reread;
      expect(listed.selected_instance).toBe("i1");
      expect(listed.args).toEqual({ thread_id: "lead", connection: "local-agent" });
      const visible = () => [...host.querySelectorAll("[role=group] button")]
        .map(button => button.textContent).filter(text => text?.startsWith("local-agent / "));
      const rows = domPublication(host, () => visible().length === 2);
      act(() => t.ok(listed.id, catalogue(["Zulu", "Alpha"])));
      await rows.promise;
      expect(visible()).toEqual(["local-agent / Zulu", "local-agent / Alpha"]);
      expect(unexpected).toEqual([]);
      if (scenario === "ready") {
        settled = true;
        const choice = () => [...host.querySelectorAll<HTMLButtonElement>(".model-picker-list button")].find(button => button.textContent === "local-agent / Zulu");
        const focused = choice()!;
        act(() => focused.focus());
        holdDetails = true;
        const refresh = t.request("thread.get", () => true);
        await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); });
        const held = await refresh;
        expect(choice()).toBe(focused);
        expect(document.activeElement).toBe(focused);
        expect(focused.getAttribute("aria-disabled")).toBeNull();
        holdDetails = false;
        await act(async () => { t.ok(held.id, db.details.lead!); });
        expect(choice()).toBe(focused);
        expect(document.activeElement).toBe(focused);
        expect(unexpectedDiscovery).toBeUndefined();
      }
    }
  } finally {
    act(() => render(null, host));
    host.remove();
    model.dispose();
    data.stop();
  }
});
