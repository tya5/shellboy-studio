// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { details } from "../../../data/test/harness";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { readConfigFacts } from "../../../ui-core/src/config";
import { exportableSettings } from "../../../ui-core/src/settings-share";
import { parseRoute } from "../../../ui-core/src/route";
import { SettingsShare } from "../screens/SettingsShare";

it.each([false, true])("imports an exported profile and opens a conversation (existing key: %s)", async existing => {
  const profile = { default_connection: "proxy", default_model: "chat", connections: { proxy: { api: "chat_completions", base_url: "https://proxy.example.test/v1", api_key_env: "TEAM_KEY", models: { include: ["chat"] } } } };
  const { text } = exportableSettings(readConfigFacts({ file: { valid: true, content_hash: "source", values: { ...profile, data_dir: "/fixture/source" } } }));
  const input = existing ? `\uFEFFdata_dir = "/fixture/source"\n${text}` : text;
  let hash = "fresh", values: Record<string, unknown> = {}, sources: Record<string, string> = {};
  if (existing) {
    values = { connections: { proxy: { api: "responses", base_url: "https://old.example.test/v1", api_key_header: "x-old-key" } } };
    sources = { proxy: "env" };
  }
  const f = await fixtureModel({ capabilities: ["config.edit", "history.window"], configure(db) {
    const other = db.answer.bind(db);
    db.answer = call => {
      switch (call.command) {
        case "config.get": return { ok: true, result: { config_path: "/fixture/target/config.toml", file: { present: hash !== "fresh", valid: true, content_hash: hash, values, credential_source: sources }, loaded: { values, credential_source: existing && hash === "fresh" ? { proxy: "none" } : sources } } };
        case "config.set": {
          const changes = (call.args as { changes: { field: string }[] }).changes;
          const change_index = changes.findIndex(({ field }) => field === "data_dir");
          if (change_index >= 0) return { ok: false, code: "invalid_argument", message: "Core refused data_dir", details: { change_index, written: false } };
          values = profile;
          sources = { proxy: existing ? "stored" : "none" };
          return { ok: true, result: { written: true, content_hash: "imported", changes: [], restart_required: true } };
        }
        case "credentials.set": sources = { proxy: "stored" }; return { ok: true, result: { connection: "proxy", stored: true, replaced: false, key_source: "stored", credentials_path: "/fixture/target/credentials.toml", permissions_tightened: false, changed_by: null } };
        case "thread.create": return { ok: true, result: details("lead") };
        default: return other(call);
      }
    };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const select = (caption: string) => [...host.querySelectorAll("button")].find(b => b.textContent === caption)!;
  const step = (work: () => void) => act(async () => { work(); await settle(f.t, f.db); });
  try {
    await step(() => { f.model.applyRoute({ view: "setup", step: "share" }); render(<SettingsShare model={f.model} firstRun />, host); });
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(picker, "files", { value: [new File([input], "shared.toml", { type: "application/toml" })] });
    await step(() => picker.dispatchEvent(new Event("change", { bubbles: true })));
    expect(host.textContent).toContain(existing ? "Overwrite connection" : "Add connection");
    expect(host.textContent).toContain("Not set → chat");
    if (existing) {
      expect(host.textContent).toContain("https://old.example.test/v1 → https://proxy.example.test/v1");
      expect(host.textContent).toContain("responses → chat_completions");

      expect(select("Apply settings").getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(select("Apply settings").getAttribute("aria-describedby")!)?.textContent).toBe(f.model.t.value("share.confirmRoutingNeeded"));
      await step(() => select("Apply settings").click());
      expect(f.t.calls("config.set")).toHaveLength(0);
      await step(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
      expect(select("Apply settings").disabled).toBe(false);
    }
    expect(f.t.calls("config.set")).toHaveLength(0);
    await step(() => select("Apply settings").click());
    if (existing) {
      expect(f.t.calls("config.set")).toHaveLength(1);
      await step(() => select("Remove from this import").click());
      expect(f.t.calls("config.set")).toHaveLength(1);
      expect(select("Apply settings").getAttribute("aria-disabled")).toBe("true");
      await step(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
      await step(() => select("Apply settings").click());
      expect(f.t.calls("config.set")).toHaveLength(2);
      const first = f.t.calls("config.set")[0]?.args as { changes: { field: string }[] };
      expect(f.t.calls("config.set")[1]?.args).toMatchObject({ changes: first.changes.filter(({ field }) => field !== "data_dir") });
    }
    expect(f.t.calls("config.set").at(-1)?.args).toMatchObject({ expected_hash: "fresh", changes: expect.arrayContaining([existing ? { field: "connections.proxy.api_key_env", value: "TEAM_KEY" } : { field: "connections.proxy", value: profile.connections.proxy }]) });
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(host.querySelector('a[href="#/conversation"]')).toBeNull();
    if (existing) {
      await step(() => f.t.push({ t: "changed", config_changed: true, thread_ids: [], list: false }));
      expect(host.querySelector('a[href="#/conversation"]')).toBeNull();
    }
    hash = "imported";
    await step(() => f.t.push({ t: "changed", config_changed: true, thread_ids: [], list: false }));
    if (!existing) {
      await step(() => select("This connection does not need a key").click());
      expect(host.textContent).toContain("You marked this connection as not needing a key.");
      expect(f.t.calls("credentials.set")).toHaveLength(0);
      await step(() => select("Enter a key instead").click());
      const key = host.querySelector<HTMLInputElement>('input[type="password"]')!;
      expect(key).not.toBeNull();
      key.value = "fixture-key";
      await step(() => select("Save key").click());
      expect(f.t.calls("credentials.set")[0]?.args).toEqual({ connection: "proxy", value: "fixture-key" });
      expect(key.value).toBe("");
    } else {
      expect(f.t.calls("config.set")[0]?.args).not.toMatchObject({ changes: expect.arrayContaining([{ field: "connections.proxy.api_key_header" }]) });
      expect(f.t.calls("credentials.set")).toHaveLength(0);
    }
    expect(host.textContent).toContain('First conversation: proxy / chat');
    expect(host.textContent).toContain('A key is available; the provider has not verified it.');
    expect(select("Restart owner")).toBeUndefined();
    await step(() => f.t.push({ t: "launcher_state", state: { phase: "running", instance_id: "i1", ready_at_ms: null, automatic_restart_available: true, restarted_after: null, failure: null } }));
    await step(() => select("Restart owner").click());
    expect(f.model.route.value).toEqual({ view: "settings", section: "core" });
    const start = host.querySelector('a[href="#/conversation"]');
    expect(start?.textContent).toBe("Start a conversation");
    await act(async () => { f.model.applyRoute(parseRoute(start!.getAttribute("href")!)); void f.model.createThread(); await settle(f.t, f.db); });
    expect(f.t.calls("thread.create")).toHaveLength(1);
    expect(f.model.route.value.view).toBe("conversation");
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});


it.each(["sensitive", "over-limit", "grouped", "regrouped"] as const)("keeps the import preview and submitted scope safe (%s)", async mode => {
  const credentialLikeName = "sk-fixture0000000000000000000000";
  const coreLabel = (mode === "grouped" || mode === "regrouped") ? "connections.proxy.api_key_env" : "The field path";
  let present = mode === "regrouped";
  let confirmedImport = false;
  const remainingConnection = { api: "responses", base_url: "https://fixture.test/v1" };
  const f = await fixtureModel({ capabilities: ["config.edit"], configure(db) {
    const other = db.answer.bind(db);
    db.answer = call => {
      if (call.command === "config.get") return { ok: true, result: { file: { present: true, valid: true, content_hash: confirmedImport ? "imported" : present ? "with-connection" : "fresh", values: confirmedImport ? { connections: { proxy: remainingConnection } } : present ? { connections: { proxy: { api: "responses", base_url: "https://old.test/v1" } } } : {}, credential_source: confirmedImport ? { proxy: "stored" } : {} } } };
      if (call.command === "config.set") {
        const { changes } = call.args as { changes: { field: string }[] };
        const change_index = changes.findIndex(({ field }) => field === (mode === "grouped" ? "connections.proxy" : mode === "regrouped" ? coreLabel : credentialLikeName));
        if (change_index >= 0) return { ok: false, code: "invalid_argument", details: { written: false, change_index, field: coreLabel } };
        return { ok: true, result: { written: true, content_hash: "imported" } };
      }
      return other(call);
    };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const step = (work: () => void) => act(async () => { work(); await settle(f.t, f.db); });
  const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent === label)!;
  try {
    await step(() => { f.model.applyRoute({ view: "setup", step: "share" }); render(<SettingsShare model={f.model} firstRun />, host); });
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const input = mode === "regrouped" ? `[connections.proxy]\napi = "responses"\nbase_url = "https://fixture.test/v1"\napi_key_env = "${credentialLikeName}"`
      : mode === "grouped" ? `default_model = "chat"\n[connections.proxy]\napi = "responses"\nbase_url = "https://fixture.test/v1"\napi_key_env = "${credentialLikeName}"`
      : mode === "sensitive" ? `"${credentialLikeName}" = "${credentialLikeName}"\ndefault_model = "chat"`
      : Array.from({ length: 65 }, (_, index) => `setting_${index} = true`).join("\n");
    Object.defineProperty(picker, "files", { value: [new File([input], "config.toml")] });
    await step(() => picker.dispatchEvent(new Event("change", { bubbles: true })));
    const apply = button("Apply settings");
    if (mode === "over-limit") {
      expect(apply.getAttribute("aria-disabled")).toBe("true");
      await step(() => apply.click());
      expect(f.t.calls("config.set")).toHaveLength(0);
    } else if (mode === "regrouped") {
      const hint = () => f.t.push({ t: "changed", config_changed: true, thread_ids: [], list: false });
      const success = () => host.querySelector('a[href="#/conversation"]');
      await step(() => apply.click());
      const reads = f.t.calls("config.get").length;
      present = false;
      await step(hint);
      expect(f.t.calls("config.get").length).toBeGreaterThan(reads);
      expect(button("Apply settings").getAttribute("aria-disabled")).toBe("true");
      await step(() => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
      expect(f.t.calls("config.set")).toHaveLength(1);
      expect(success()).toBeNull();
      await step(() => button("Apply settings").click());
      expect(f.t.calls("config.set")).toHaveLength(2);
      expect(f.t.calls("config.set")[1]?.args).toMatchObject({ expected_hash: "fresh" });
      expect((f.t.calls("config.set")[1]?.args as { changes: unknown }).changes)
        .toEqual([{ field: "connections.proxy", value: remainingConnection }]);
      expect(success()).toBeNull();
      await step(hint);
      expect(success()).toBeNull();
      confirmedImport = true;
      await step(hint);
      expect(success()).not.toBeNull();
    } else if (mode === "grouped") {
      await step(() => apply.click());
      expect(host.textContent).toContain(coreLabel);
      await step(() => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
      expect(host.textContent).not.toContain(coreLabel);
      expect(f.t.calls("config.set")).toHaveLength(1);
      await step(() => button("Apply settings").click());
      expect(f.t.calls("config.set")[1]?.args).toMatchObject({ changes: [{ field: "default_model", value: "chat" }] });
    } else {
      expect(host.textContent).not.toContain(credentialLikeName);
      await step(() => apply.click());
      expect(f.t.calls("config.set")[0]?.args).toMatchObject({ changes: expect.arrayContaining([{ field: credentialLikeName, value: credentialLikeName }]) });
      expect(host.textContent).toContain(coreLabel);
      expect(host.textContent).not.toContain(credentialLikeName);
      await step(() => button("Remove from this import").click());
      expect(host.textContent).not.toContain(credentialLikeName);
      expect(f.t.calls("config.set")).toHaveLength(1);
    }
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
