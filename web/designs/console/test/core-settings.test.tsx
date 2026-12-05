// @vitest-environment happy-dom
import "@preact/signals";
import { render as drawFixture , type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { LauncherState, WorkItem } from "../../../data/src/protocol";
import type { OwnerState } from "../../../data/src/protocol";

const connected = (instance_id: string): OwnerState => ({ state: "connected", info: { instance_id, protocol_version: 23, capabilities: [] } });
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { CoreBanner, CoreSettings, CoreStatusLink } from "../screens/CoreSettings";

const launcher = (phase: LauncherState["phase"], extras: Partial<LauncherState> = {}): LauncherState => ({ phase, instance_id: null, ready_at_ms: null, automatic_restart_available: true, restarted_after: null, failure: null, ...extras });
const work: WorkItem[] = [{ kind: "run", id: "r", thread_id: "lead", thread_title: "Run Thread", state: "live" }, { kind: "shell", id: "s", thread_id: "lead", thread_title: "Shell Thread", state: "running" }];
const button = (host: ParentNode, title: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === title);

async function mount(test: (f: Awaited<ReturnType<typeof fixtureModel>>, host: HTMLElement, step: (change: () => void) => Promise<void>) => Promise<void>, items: WorkItem[] = []) {
  const f = await fixtureModel({ route: "settings", configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "status" && (call.args as { limit?: number })?.limit === 200 && !(call.args as { thread_id?: string }).thread_id
      ? { ok: true, result: { instance_id: "i1", items } }
      : call.command === "config.set"
        ? { ok: true, result: { written: true, restart_required: true, changes: [{ field: "ui.language", restart_required: true }, { field: "ui.motion", restart_required: false }] } }
      : call.command === "owner.shutdown"
        ? { ok: false, code: "invalid_state", message: "shutdown is only available for serve owners" }
        : answer(call);
  } });
  const host = document.createElement("div");
  document.body.append(host);
  const step = async (change: () => void) => { await act(async () => { change(); await settle(f.t, f.db); }); };
  try {
    await step(() => {
      f.t.push({ t: "hello", bridge_version: "fixture", owner: connected("i1"), desktop: true, core_management: true, data_dir: "/fixture path" });
      render(<><CoreBanner model={f.model} /><CoreStatusLink model={f.model} /><CoreSettings model={f.model} /></>, host);
    });
    await step(() => {});
    await test(f, host, step);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
}

it("shows the reported stage, then Start after Stop or a failed launch; no time or percentage", () => mount(async (f, host, step) => {
  await step(() => {
    f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
    f.t.push({ t: "launcher_state", state: launcher("starting") });
    f.t.push({ t: "startup_stage", stage: "database_migration" });
  });
  expect(host.textContent).toContain("Migrating the database (database_migration)");
  expect(host.textContent).not.toMatch(/%|remaining/i);
  expect(button(host, "Restart owner")).toBeUndefined();
  await step(() => button(host, "Stop Core")!.click());
  expect(f.t.sent).toContainEqual({ t: "launcher", action: "stop" });
  expect(host.querySelector("dialog")).toBeNull();
  await step(() => f.t.push({ t: "launcher_state", state: launcher("stopped") }));
  expect(host.textContent).toContain("Core stopped");
  expect(host.textContent).not.toContain("database_migration");
  await step(() => button(host, "Start Core")!.click());
  expect(f.t.sent).toContainEqual({ t: "launcher", action: "start" });
  await step(() => f.t.push({ t: "launcher_state", state: launcher("failed", { failure: { kind: "owner_failure", message: "fixture failed" }, automatic_restart_available: false }) }));
  expect(host.textContent).toContain("fixture failed");
  expect(button(host, "Start Core")).toBeDefined();
}));

it("confirms a managed Restart when work is running", () => mount(async (f, host, step) => {
  const title = "Restart owner";
  await step(() => f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1", restarted_after: "fixture crash", automatic_restart_available: false }) }));
  expect(host.textContent).toContain("fixture crash");
  const shell = [...host.querySelectorAll("a")].find(a => a.textContent?.includes("Shell Thread"))!;
  expect(shell.hash).toBe("#/conversation/lead");
  await step(() => button(host, title)!.click());
  const dialog = host.querySelector("dialog[open]")!;
  expect(dialog.textContent).toContain("Run Thread");
  expect(dialog.textContent).toContain("Shell Thread");
  expect(document.activeElement).toBe(button(dialog, "Cancel"));
  expect(f.t.sent.some(frame => frame.t === "launcher")).toBe(false);
  await step(() => button(dialog, title)!.click());
  expect(f.t.sent).toContainEqual({ t: "launcher", action: "restart", instance_id: "i1" });
  await step(() => shell.click());
  expect(f.model.route.value).toEqual({ view: "conversation", threadId: "lead" });
  expect(f.model.coreActivityThread.value).toBe("lead");
}, work));

it("shows only Stop for an external owner, then hides it after the typed TUI refusal", () => mount(async (f, host, step) => {
  expect(host.textContent).toContain("Started outside Studio");
  expect(host.textContent).toContain("shellboy serve --data-dir '/fixture path'");
  expect(button(host, "Restart owner")).toBeUndefined();
  await step(() => button(host, "Stop Core")!.click());
  expect(host.querySelector("dialog")).toBeNull();
  expect(f.t.calls("owner.shutdown")[0]).toMatchObject({ args: { instance_id: "i1" } });
  expect(host.textContent).toContain("invalid_state: shutdown is only available for serve owners");
  expect(button(host, "Stop Core")).toBeUndefined();
}));

it("explains an externally managed Stop while its reply is held", () => mount(async (f, host, step) => {
  const t = f.model.t.value;
  const stop = button(host, t("core.stop"))!;
  await act(async () => stop.click());
  const shutdowns = () => f.t.calls("owner.shutdown").filter(call => (call.args as { instance_id?: string }).instance_id === "i1");
  const request = shutdowns().find(call => call.command === "owner.shutdown");
  expect(request).toBeDefined();
  expect(stop.getAttribute("aria-disabled")).toBe("true");
  stop.focus();
  expect(document.activeElement).toBe(stop);
  expect(document.getElementById(stop.getAttribute("aria-describedby")!)?.textContent).toBe(t("core.actionPending"));
  await act(async () => stop.click());
  expect(shutdowns().map(call => call.id)).toEqual([request?.id]);
  await step(() => {});
  expect(button(host, t("core.stop"))).toBeUndefined();
}));

it("does not prompt for a managed Restart with no live work and shows pending keys for this instance", () => mount(async (f, host, step) => {
  await step(() => {
    void f.model.ops.configSet("hash", [{ field: "ui.language", value: "ja" }, { field: "ui.motion", value: "off" }]);
    f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1" }) });
  });
  expect(host.textContent).toContain("Restart pending");
  expect(host.textContent).toContain("ui.language");
  expect(host.textContent).not.toContain("ui.motion");
  await step(() => button(host, "Restart owner")!.click());
  expect(host.querySelector("dialog")).toBeNull();
  expect(f.t.sent).toContainEqual({ t: "launcher", action: "restart", instance_id: "i1" });
  await step(() => f.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
  expect(host.textContent).not.toContain("ui.language");
}));

it("keeps actions and confirmation enabled on unchanged hints, but rejects changed work", () => {
  const items = [...work];
  return mount(async (f, host, step) => {
    const hint = () => f.t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false });
    await step(() => f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1" }) }));
    const stop = button(host, "Restart owner")!;
    await act(async () => { hint(); });
    expect(stop.disabled).toBe(false);
    await step(() => stop.click());
    const dialog = host.querySelector("dialog[open]")!;
    const confirm = button(dialog, "Restart owner")!;
    items.reverse();
    await step(hint);
    expect(confirm.disabled).toBe(false);
    expect(dialog.textContent).not.toContain("Running work changed");
    items.pop();
    await step(hint);
    const t = f.model.t.value;
    confirm.focus();
    expect(document.activeElement).toBe(confirm);
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(confirm.getAttribute("aria-describedby")!)?.textContent).toBe(t("core.changed"));
    await step(() => confirm.click());
    expect(dialog.hasAttribute("open")).toBe(true);
    let pendingStatus: number | undefined;
    f.t.onCall = call => {
      if (call.command === "status" && !(call.args as { thread_id?: string }).thread_id) {
        f.db.answered.add(call.id);
        pendingStatus = call.id;
      }
    };
    await step(() => {
      f.t.push({ t: "owner", event: "restarted", owner: connected("i2") });
      f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i2" }) });
    });
    expect(pendingStatus).toBeDefined();
    const restart = button(host, t("launcher.restart"))!;
    expect(restart.getAttribute("aria-disabled")).toBe("true");
    const reason = document.getElementById(restart.getAttribute("aria-describedby")!)!;
    expect(reason.textContent).toBe(t("core.reading"));
    await step(() => button(dialog, t("core.cancel"))!.click());
    expect(document.activeElement).toBe(restart);
    await step(() => restart.click());
    expect(host.querySelector("dialog[open]")).toBeNull();
    expect(f.t.sent.some(frame => frame.t === "launcher")).toBe(false);
  }, items);
});


it("coalesces owner hints without mixing Conversation Work or resetting the accepted snapshot", () => mount(async (f, host, step) => {
  const calls = () => f.t.calls("status").filter(call => !(call.args as { thread_id?: string }).thread_id);
  const hint = (id: string) => f.t.push({ t: "changed", thread_ids: [id], list: true, config_changed: false });
  await step(() => {
    f.db.work.lead = [{ kind: "message", id: "pending", message_id: "pending", thread_id: "lead", state: "held", excerpt: "Conversation only" }];
    f.model.applyRoute({ view: "conversation", threadId: "lead" });
    f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1" }) });
  });
  expect(f.model.work.value.pending.map(row => row.id)).toEqual(["pending"]);
  const count = calls().length;
  let first = 0, second = 0;
  f.t.onCall = call => {
    if (call.command !== "status" || (call.args as { thread_id?: string }).thread_id) return;
    f.db.answered.add(call.id);
    if ((call.args as { cursor?: string }).cursor === "next") second = call.id;
    else first = call.id;
  };
  await step(() => hint("unrelated"));
  expect(first).not.toBe(0);
  await step(() => f.t.ok(first, { instance_id: "i1", items: [], next_cursor: "next" }));
  expect(second).not.toBe(0);
  expect(calls()).toHaveLength(count + 2);
  await step(() => {
    f.db.work.lead = [];
    hint("lead"); hint("unrelated"); hint("another");
  });
  expect(f.model.work.value.pending).toEqual([]);
  expect(calls()).toHaveLength(count + 2);
  expect(f.t.cancels()).not.toContain(second);
  expect(host.textContent).toContain("Run Thread");
  expect(host.textContent).toContain("Shell Thread");
  await step(() => button(host, "Stop Core")!.click());
  expect(host.querySelector("dialog")).toBeNull();
  expect(f.t.sent).toContainEqual({ t: "launcher", action: "stop", instance_id: "i1" });

  try {
    await step(() => f.t.ok(second, { instance_id: "i1", items: [work[1]] }));
    expect(calls()).toHaveLength(count + 3);
    expect(host.textContent).not.toContain("Run Thread");
    expect(host.textContent).toContain("Shell Thread");
    await step(() => f.t.ownerError(first, "unavailable", "Owner work unavailable"));
    const t = f.model.t.value;
    expect(host.querySelector("section [role=alert]")?.textContent).toContain("Owner work unavailable");
    const restart = button(host, t("launcher.restart"))!;
    expect(document.getElementById(restart.getAttribute("aria-describedby")!)?.textContent).toBe(t("core.restartWorkUnavailable"));
    expect(host.textContent).toContain("Shell Thread");
    expect(button(host, "Refresh")).toBeUndefined();
    expect(calls()).toHaveLength(count + 3);
  } finally { f.t.onCall = undefined; }
}, work));


it("reuses an accepted snapshot on reopening until the owner answers", () => mount(async (f, host, step) => {
  expect(host.textContent).toContain("Run Thread");
  await step(() => render(null, host));
  f.t.onCall = call => {
    if (call.command === "status" && !(call.args as { thread_id?: string }).thread_id) f.db.answered.add(call.id);
  };
  try {
    await step(() => render(<CoreSettings model={f.model} />, host));
    expect(host.textContent).toContain("Run Thread");
    await step(() => f.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
    expect(host.textContent).not.toContain("Run Thread");
  } finally { f.t.onCall = undefined; }
}, work));
