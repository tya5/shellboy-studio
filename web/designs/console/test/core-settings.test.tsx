// @vitest-environment happy-dom
import "@preact/signals";
import { effect } from "@preact/signals-core";
import { render } from "preact";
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

it.each(["Restart owner", "Stop Core"] as const)("confirms %s only while work is running", title => mount(async (f, host, step) => {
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
  expect(f.t.sent).toContainEqual({ t: "launcher", action: title === "Stop Core" ? "stop" : "restart", instance_id: "i1" });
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
    const stop = button(host, "Stop Core")!;
    await act(async () => { hint(); });
    expect(stop.disabled).toBe(false);
    await step(() => stop.click());
    const dialog = host.querySelector("dialog[open]")!;
    const confirm = button(dialog, "Stop Core")!;
    items.reverse();
    await step(hint);
    expect(confirm.disabled).toBe(false);
    expect(dialog.textContent).not.toContain("Running work changed");
    items.pop();
    await step(hint);
    expect(confirm.disabled).toBe(true);
    expect(dialog.textContent).toContain("Running work changed");
    expect(f.t.sent.some(frame => frame.t === "launcher")).toBe(false);
  }, items);
});


it("finishes the current owner walk, coalesces hints and applies a stopped Run with Thread Work", () => mount(async (f, host, step) => {
  const calls = () => f.t.calls("status").filter(call => !(call.args as { thread_id?: string }).thread_id);
  const hold = () => {
    const call = calls().at(-1)!;
    f.db.answered.add(call.id); // leave this particular request on the wire
    return call;
  };
  const hint = (id: string) => f.t.push({ t: "changed", thread_ids: [id], list: true, config_changed: false });
  const opened = f.data.openThread("lead", () => 0);
  if (!opened.ok) throw new Error(opened.error.message);
  const thread = opened.value;
  f.db.work.lead = work.map(row => ({ ...row }));
  try {
    await step(() => thread.setWorkActive(true));
    await step(() => button(host, "Stop Core")!.click());
    const dialog = host.querySelector("dialog[open]")!;
    const count = calls().length;
    let first = 0, second = 0;
    await step(() => { hint("unrelated"); first = hold().id; });
    await step(() => {
      f.t.ok(first, { instance_id: "i1", items: [], next_cursor: "next" });
      // The next page is held after its request is sent, before fixture settlement.
      f.t.onCall = call => {
        if (call.command === "status" && (call.args as { cursor?: string }).cursor === "next") {
          second = call.id;
          f.db.answered.add(call.id);
        }
      };
    });
    expect(second).not.toBe(0);
    const beforeHints = calls().length;
    expect(beforeHints).toBe(count + 2);
    await step(() => { hint("unrelated"); hint("another"); });
    expect(calls()).toHaveLength(beforeHints);
    expect(f.t.cancels()).not.toContain(second);
    expect(dialog.textContent).toContain("Run Thread");
    expect(button(dialog, "Stop Core")!.disabled).toBe(false);

    // A bounded Thread page can update a known row, but its omissions prove nothing.
    f.t.onCall = call => {
      if (call.command !== "status" || (call.args as { thread_id?: string }).thread_id !== "lead") return;
      f.db.answered.add(call.id);
      f.t.ok(call.id, { items: [work[1]], next_cursor: "thread-tail" });
    };
    await step(() => hint("lead"));
    expect(thread.work.value.value?.next_cursor).toBe("thread-tail");
    expect(dialog.textContent).toContain("Run Thread");
    f.t.onCall = undefined;

    // Only the Thread page is allowed to settle the Run for now.
    f.db.work.lead = [{ ...work[1]! }];
    await step(() => hint("lead"));
    expect(thread.work.value.value?.items.map(row => row.id)).toEqual(["s"]);
    expect(host.textContent).not.toContain("Run Thread");
    expect(host.textContent).toContain("Shell Thread");
    expect(button(dialog, "Stop Core")!.disabled).toBe(true);
    expect(calls()).toHaveLength(beforeHints);

    // The older owner walk may still contain the stopped ID. One follow-up reconciles it.
    const observed: string[][] = [];
    const dispose = effect(() => { observed.push(f.data.coreWork.value.snapshot?.rows.map(row => row.id) ?? []); });
    try {
      f.t.onCall = call => {
        if (call.command !== "status" || (call.args as { thread_id?: string }).thread_id) return;
        f.db.answered.add(call.id);
        f.t.ok(call.id, { instance_id: "i1", items: [work[1]] });
      };
      await step(() => f.t.ok(second, { instance_id: "i1", items: work }));
      expect(calls()).toHaveLength(beforeHints + 1);
      expect(observed.every(rows => rows.length === 1 && rows[0] === "s")).toBe(true);
    } finally { dispose(); f.t.onCall = undefined; }
  } finally { thread.close(); }
}, work));
