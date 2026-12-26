// @vitest-environment happy-dom
import { scopeOf } from "./fixtures/screen-data";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { LauncherState } from "../../../data/src/protocol";

import { translator } from "../../../ui-core/src/i18n";
import type { ReadState } from "../../../ui-core/src/insights";
import { readStorage, type StorageFacts } from "../../../ui-core/src/resources";
import { OverlayHost } from "../system/components/OverlayHost";
import { ManagedMaintenanceSheet, useManagedMaintenanceReview } from "../screens/ManagedMaintenance";

it.each(["en", "ja"] as const)("keeps Confirm across a storage re-read, retires it on a failed read, and keeps progress and outcome separate (%s)", async lang => {
  const host = document.body.appendChild(document.createElement("div"));
  const elsewhere = document.body.appendChild(document.createElement("button"));
  const t = translator(lang);
  const label = t("res.reusable");
  const opener = document.body.appendChild(document.createElement("button"));
  let opening: { opener: HTMLButtonElement; close(): void } | undefined;
  const button = (text: string) => [...host.querySelectorAll("button")].find(node => !node.hidden && node.textContent === text);
  const owner = scopeOf({ state: "connected", info: { protocol_version: 95, instance_id: "i1", capabilities: [] } });
  const initial: LauncherState = { phase: "running", instance_id: "i1", ready_at_ms: 1, automatic_restart_available: true, restarted_after: null, failure: null };
  let launcher = initial;
  let storage: ReadState<StorageFacts> = { loading: false, readAt: "qualified", value: readStorage({ db_bytes: 8192 }), error: undefined };
  const inputs = () => ({ owner, readable: true, lifecycle: launcher, storage, enabled: true });
  const receipts: ((result: "refused" | "uncertain" | undefined) => void)[] = [];
  const send = vi.fn((_intent: { action: "vacuum" | "clear_logs"; intent_id: string }, _instance: string, canSend: () => boolean) => {
    expect(canSend()).toBe(true);
    return new Promise<"refused" | "uncertain" | undefined>(resolve => receipts.push(resolve));
  });
  function Review({ shown, facts }: { shown: typeof opening; facts: ReturnType<typeof inputs> }) {
    const review = useManagedMaintenanceReview({ t, action: "vacuum", label, facts, current: inputs,
      start() {}, send, opening: shown, language: lang });
    return <><span data-row-status>{review.rowStatus}</span><ManagedMaintenanceSheet view={review.sheet} /></>;
  }
  const draw = () => render(<OverlayHost><Review shown={opening} facts={inputs()} /></OverlayHost>, host);
  const closedStatus = () => host.querySelector("[data-row-status]")?.textContent;
  try {
    act(draw);
    const toggle = () => { opening = opening ? undefined : { opener, close: toggle }; draw(); };
    const confirm = () => button(t("storage.sheet.startShrink"));
    act(toggle);
    const shown = confirm()!;
    expect(host.textContent).toContain(t("storage.sheet.startShrink"));

    act(() => { shown.focus(); storage = { ...storage, loading: true }; draw(); });
    expect(confirm()).toBe(shown);
    act(() => { storage = { ...storage, loading: false, value: readStorage({ db_bytes: 4096 }) }; draw(); });
    expect(confirm()).toBe(shown);
    expect(document.activeElement).toBe(shown);
    act(() => { elsewhere.focus(); storage = { ...storage, error: { kind: "invalid_response", diagnosticText: "unreadable" } }; draw(); });
    expect(confirm()).toBeUndefined();
    expect(document.activeElement).toBe(elsewhere);
    act(() => { storage = { ...storage, error: undefined }; draw(); });
    expect(confirm()).toBeDefined();
    act(() => { confirm()!.focus(); confirm()!.click(); });
    expect(confirm()).toBeUndefined();
    expect(host.querySelector("dialog[open]")).not.toBeNull();
    const intent = send.mock.calls[0]![0];
    expect(intent.action).toBe("vacuum");
    expect(send).toHaveBeenCalledWith(intent, "i1", expect.any(Function));
    act(() => { launcher = { ...initial, maintenance: { attempt_id: "different-intent", action: "vacuum", phase: "ready", outcome: null } }; draw(); });
    expect(host.textContent).not.toContain(t("storage.maintenanceWaiting"));
    expect(host.textContent).toContain(t("storage.maintenanceUnavailable"));
    act(() => { launcher = initial; draw(); });
    act(toggle);
    act(toggle);
    act(() => confirm()!.click());
    const nextIntent = send.mock.calls[1]![0];
    expect(nextIntent.intent_id).not.toBe(intent.intent_id);
    receipts[0]!("uncertain");
    await Promise.resolve();
    act(draw);
    expect(host.textContent).toContain(t("storage.maintenanceWaiting"));
    expect(host.textContent).not.toContain(t("storage.maintenanceResult.unknown"));
    receipts[1]!(undefined);
    await Promise.resolve();
    act(draw);
    expect(host.textContent).not.toContain(t("storage.maintenanceWaiting"));
    expect(host.textContent).not.toContain(t("storage.maintenancePhase.stopping"));
    act(() => { launcher = { ...initial, phase: "stopping", maintenance: { attempt_id: nextIntent.intent_id, action: "vacuum", phase: "stopping", outcome: null } }; draw(); });
    expect(host.textContent).toContain(t("storage.maintenancePhase.stopping"));
    act(toggle);
    expect(closedStatus()).toBe(t("storage.maintenancePhase.stopping"));
    act(() => { launcher = { ...initial, phase: "failed", instance_id: null, ready_at_ms: null, maintenance: {
      attempt_id: nextIntent.intent_id, action: "vacuum", phase: "start_failed", outcome: { kind: "exited", success: true, status: "exit status: 0", error: null, stderr: "", truncated: true, report: {
        kind: "vacuum", bytes_freed: 4096, db_file_bytes_before: 8192, db_file_bytes_after: 4096, quick_check: "ok",
      } },
    } }; draw(); });
    expect(closedStatus()).toBe(t("storage.maintenancePhase.start_failed"));
    act(toggle);
    expect(host.querySelector("[data-sheet-outcome]")?.textContent).toContain("8 KiB");
    expect(host.querySelector("[data-sheet-outcome]")?.textContent).toContain("4 KiB");
    expect(host.textContent).toContain(t("storage.maintenancePhase.start_failed"));
    expect(host.textContent).not.toContain(t("storage.maintenanceWaiting"));
    expect(host.textContent).toContain(t("storage.maintenanceTruncated"));
    act(toggle);
    act(() => { launcher = { ...initial, maintenance: { ...launcher.maintenance!, phase: "ready" } }; draw(); });
    act(toggle);
    expect(confirm()).toBeDefined();
    expect(host.querySelector("[data-sheet-outcome]")).toBeNull();
    expect(host.textContent).toContain(t("storage.sheet.vacuumManaged"));
  } finally { act(() => render(null, host)); host.remove(); elsewhere.remove(); opener.remove(); }
});
