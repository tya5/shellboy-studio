// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { SettingsView } from "../screens/SettingsView";
import { render as drawFixture , type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { waitForCondition } from "../../../test-support/wait-for-condition.mjs";
import { formatBytes } from "../../../ui-core/src";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { ManagedAttachmentStorage } from "../screens/ManagedAttachmentStorage";

it("uses Core's byte count and shows the Core reason when managed collection fails", async () => {
  let managedBytes = 8192;
  const f = await fixtureModel({ route:"settings", section:"storage", configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "storage.status"
      ? { ok:true, result:{ managed_bytes:managedBytes, logical_managed_bytes:2048 } } : answer(call);
  } });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    await act(async () => {
      f.t.push({ t:"hello", bridge_version:"test", core_management:true, owner:{ state:"connected", info:{ protocol_version:85, instance_id:"i1", capabilities:[] } } });
      await settle(f.t, f.db);
      render(<ManagedAttachmentStorage model={f.model} />, host);
    });
    const t = f.model.t.value;
    expect(host.textContent).toContain(formatBytes(8192));
    const button = () => [...host.querySelectorAll("button")].find(b => b.textContent === t("storage.reclaimNow"))!;
    await act(async () => button().click());
    expect(f.t.calls("storage.collect")).toHaveLength(0);
    const dialog = host.querySelector('dialog[role="alertdialog"]')!;
    await act(async () => [...dialog.querySelectorAll("button")].find(b => b.textContent === t("storage.reclaimNow"))!.click());
    const call = f.t.calls("storage.collect")[0]!;
    expect(call).toMatchObject({ selected_instance:"i1", args:{ category:"managed_images" } });
    const reads = f.t.calls("storage.status").length;
    await act(async () => f.t.ok(call.id, { managed_failure_count:1, managed_failures:[["a1", "Core could not reclaim this file"]] }));
    await waitForCondition("Core reclaim failure appears", () => host.textContent?.includes("Core could not reclaim this file"));
    expect(host.textContent).toContain(formatBytes(8192));
    expect(f.t.calls("storage.status")).toHaveLength(reads);
    managedBytes = 4096;
    await act(async () => {
      f.t.push({t:"changed", config_changed:false, thread_ids:[], list:false, retention_changed:true});
      await settle(f.t, f.db);
    });
    expect(host.textContent).toContain(formatBytes(4096));
    expect(f.t.calls("storage.collect")).toHaveLength(1);
  } finally {
    render(null, host);
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});


it("keeps accepted bytes while reopening Storage after an offscreen retention event", async () => {
  const f = await fixtureModel({ route: "settings", section: "storage", configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "storage.status"
      ? { ok: true, result: { managed_bytes: 8192, logical_managed_bytes: 2048 } } : answer(call);
  } });
  const host = document.createElement("div");
  document.body.append(host);
  const context = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} },
    [{ name: "console", themes: [{ name: "light" }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  const open = async (section: "storage" | "general") => {
    await act(async () => f.model.navigate({ view: "settings", section }));
  };
  try {
    await act(async () => {
      f.t.push({ t: "hello", bridge_version: "test", core_management: true, owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", capabilities: [] } } });
      render(<SettingsView narrow={false} context={context} />, host);
      await settle(f.t, f.db);
    });
    expect(host.textContent).toContain(formatBytes(8192));
    await open("general");
    expect(host.textContent).not.toContain(formatBytes(8192));
    const existing = new Set(f.t.calls("storage.status").map(call => call.id));
    const reopened = () => f.t.calls("storage.status").filter(call => !existing.has(call.id));
    await act(async () => {
      f.t.push({ t: "changed", config_changed: false, thread_ids: [], list: false, retention_changed: true });
      await settle(f.t, f.db);
    });
    expect(reopened()).toHaveLength(0);
    const fresh = new Promise<number>(resolve => {
      f.t.onCall = call => {
        if (call.command === "storage.status" && !existing.has(call.id)) {
          f.t.onCall = undefined;
          resolve(call.id);
        }
      };
    });
    await open("storage");
    const receiptId = await fresh;
    expect(host.textContent).toContain(formatBytes(8192));
    await act(async () => f.t.ok(receiptId, { managed_bytes: 4096, logical_managed_bytes: 2048 }));
    await waitForCondition("the matched Storage reply updates the rendered bytes", () => host.textContent?.includes(formatBytes(4096)));
    expect(f.t.calls("storage.collect")).toHaveLength(0);
  } finally {
    render(null, host);
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
