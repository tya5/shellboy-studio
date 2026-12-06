// @vitest-environment happy-dom
import { domPublication } from "../../../test-support/dom-publication";
import "@preact/signals";
import { StoragePane } from "../screens/Resources";
import type { ComponentChildren } from "preact";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { formatBytes } from "../../../ui-core/src";
import { fixtureModel } from "../../../ui-core/test/fixture";

it("publishes a held Storage reply across retention hints and keeps those bytes during a later refresh", async () => {
  const f = await fixtureModel({ route: "settings", section: "general", ownerResponds: call => call.command !== "storage.status" && call.command !== "storage.collect" });
  const host = document.createElement("div");
  document.body.append(host);
  const open = async (view: "storage" | "general") => {
    await act(async () => {
      f.model.navigate(view === "storage" ? { view: "analytics", section: "storage" } : { view: "settings", section: "general" });
      render(view === "storage" ? <StoragePane model={f.model} /> : null, host);
    });
  };
  const status = () => f.t.request("storage.status", call => call.selected_instance === undefined && Object.keys(call.args as object).length === 0);
  const row = () => [...host.querySelectorAll(".fact-list-row")].find(row =>
      row.querySelector("dt")?.textContent === f.model.t.value("res.files"));
  let publication: ReturnType<typeof domPublication> | undefined;
  const publishBytes = async (id: number, bytes: number) => {
    publication = domPublication(host, () => row()?.textContent?.includes(formatBytes(bytes)) === true);
    await act(async () => { f.db.answered.add(id); f.t.ok(id, { managed_bytes: bytes, logical_managed_bytes: 2048 }); });
    await publication.promise;
  };
  try {
    const initial = status();
    await act(async () => {
      f.t.push({ t: "hello", bridge_version: "test", core_management: true, owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", capabilities: [] } } });
    });
    await open("storage");
    const first = await initial;
    expect(host.textContent).toContain(f.model.t.value("common.loading"));
    // The owner is still doing the same slow read when retention notifications arrive.
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        f.t.push({ t: "changed", config_changed: false, thread_ids: [], list: false, retention_changed: true });
      });
    }
    expect(f.t.calls("storage.status")).toHaveLength(1);
    expect(f.t.cancels()).not.toContain(first.id);
    await publishBytes(first.id, 8192);
    expect(row()?.textContent).toContain(formatBytes(8192));
    expect(row()?.textContent).not.toContain(f.model.t.value("common.loading"));
    expect(f.t.calls("storage.status")).toHaveLength(1);
    await open("general");
    expect(host.textContent).not.toContain(formatBytes(8192));
    const fresh = status();
    await open("storage");
    const receipt = await fresh;
    expect(row()?.textContent).toContain(formatBytes(8192));
    await publishBytes(receipt.id, 4096);
    expect(row()?.textContent).toContain(formatBytes(4096));
    const label = f.model.t.value("storage.reclaimNow");
    const opener = [...host.querySelectorAll("button")].find(button => button.textContent === label)!;
    act(() => opener.click());
    const group = host.querySelector(`[role="group"][aria-label="${label}"]`)!;
    const confirm = [...group.querySelectorAll("button")].find(button => button.textContent === label)!;
    const collect = f.t.request("storage.collect", call => call.selected_instance === "i1" && (call.args as { category?: string }).category === "managed_images");
    act(() => { confirm.focus(); confirm.click(); });
    const request = await collect;
    const result = domPublication(host, () => host.textContent?.includes("Managed images Core collected: 2") === true);
    try { await act(async () => { f.t.ok(request.id, { managed_deleted_count: 2 }); }); await result.promise; }
    finally { result.dispose(); }
    expect(host.querySelector(`[role="group"][aria-label="${label}"]`)).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(f.t.calls("storage.collect")).toHaveLength(1);
  } finally {
    publication?.dispose();
    render(null, host);
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
