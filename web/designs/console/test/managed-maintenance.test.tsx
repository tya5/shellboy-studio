// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { LauncherState } from "../../../data/src/protocol";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { signalArrival } from "../../../test-support/signal-arrival";
import { StoragePane } from "../screens/Resources";

it.each(["en", "ja"] as const)("keeps the mounted vacuum review through native maintenance and restart failure (%s)", async lang => {
  const f = await fixtureModel({ desktop: true, lang, ownerResponds: call => call.command !== "storage.status" && call.command !== "bridge.managed_maintenance" });
  const { model, t } = f;
  const host = document.body.appendChild(document.createElement("div"));
  const label = model.t.value;
  const button = (name: Parameters<typeof label>[0]) => [...host.querySelectorAll("button")].find(node => node.textContent === label(name));
  const initial: LauncherState = { phase: "running", instance_id: "i1", ready_at_ms: 1, automatic_restart_available: true, restarted_after: null, failure: null };
  const status = t.request("storage.status", () => true);
  const published = signalArrival(() => model.insights.storage.value.readAt);
  try {
    act(() => {
      model.navigate({ view: "analytics", section: "storage" });
      t.push({ t: "launcher_state", state: initial });
      render(<StoragePane model={model} />, host);
    });
    const call = await status;
    await act(async () => { t.ok(call.id, { db_bytes: 8192 }); await published.promise; });
    act(() => button("storage.cleanupShrinkReview")!.click());
    const confirm = button("storage.maintenanceRun")!;
    expect(confirm).toBeDefined();
    const sent = t.request("bridge.managed_maintenance", () => true);
    act(() => { confirm.focus(); confirm.click(); });
    const request = await sent;
    expect(request.selected_instance).toBe("i1");
    expect(request.args).toBe("vacuum");
    act(() => t.push({ t: "launcher_state", state: { ...initial, phase: "stopping", maintenance: { action: "vacuum", phase: "stopping", outcome: null } } }));
    expect(button("storage.maintenanceRun")).toBe(confirm);
    expect(document.activeElement).toBe(confirm);
    expect(host.textContent).toContain(label("storage.maintenancePhase.stopping"));
    await act(async () => { t.ok(request.id, { accepted: true }); });
    act(() => t.push({ t: "launcher_state", state: { ...initial, phase: "failed", instance_id: null, ready_at_ms: null, maintenance: {
      action: "vacuum", phase: "start_failed", outcome: { kind: "exited", success: true, status: "exit status: 0", error: null, stderr: "", report: {
        kind: "vacuum", bytes_freed: 4096, db_file_bytes_before: 8192, db_file_bytes_after: 4096, quick_check: "ok",
      } },
    } } }));
    expect(host.textContent).toContain(label("storage.maintenanceBytes", { freed: "4 KiB", before: "8 KiB", after: "4 KiB" }));
    expect(host.textContent).toContain(label("storage.maintenancePhase.start_failed"));
  } finally { published.dispose(); act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});
