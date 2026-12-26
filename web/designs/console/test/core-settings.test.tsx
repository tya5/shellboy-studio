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
import { CoreSettings, CoreStatusLink } from "../screens/CoreSettings";

const launcher = (phase: LauncherState["phase"], extras: Partial<LauncherState> = {}): LauncherState => ({ phase, instance_id: null, ready_at_ms: null, automatic_restart_available: true, restarted_after: null, failure: null, ...extras });
const work: WorkItem[] = [{ kind: "run", id: "r", thread_id: "lead", thread_title: "Run Thread", state: "live" }, { kind: "shell", id: "s", thread_id: "lead", thread_title: "Shell Thread", state: "running" }];
const button = (host: ParentNode, title: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === title);

async function mount(test: (f: Awaited<ReturnType<typeof fixtureModel>>, host: HTMLElement, step: (change: () => void) => Promise<void>) => Promise<void>, items: WorkItem[] = []) {
  const f = await fixtureModel({ route: "settings", configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "status" && (call.args as { limit?: number })?.limit === 200 && !(call.args as { thread_id?: string }).thread_id
      ? { ok: true, result: { instance_id: "i1", items } }
        : answer(call);
  } });
  const host = document.createElement("div");
  document.body.append(host);
  const step = async (change: () => void) => { await act(async () => { change(); await settle(f.t, f.db); }); };
  try {
    await step(() => {
      f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "fixture", owner: connected("i1"), desktop: true, core_management: true, data_dir: "/fixture path" });
      render(<><CoreStatusLink model={f.model} /><CoreSettings model={f.model} /></>, host);
    });
    await step(() => {});
    await test(f, host, step);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
}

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
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Owner work unavailable");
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

// The gap: another client starts a run while this page is away. Only the walk after the return can name it (Studio issue 674).
const hello = { t: "hello", enrolled_owner: null, bridge_version: "fixture", owner: connected("i1"), desktop: true, core_management: true, data_dir: "/fixture path" } as const;
it.each(["a lost connection", "a resync", "leaving Core settings"] as const)("holds Restart on a kept empty work list after %s until the current Core answers", gap => mount(async (f, host, step) => {
  const t = f.model.t.value;
  const running = { t: "launcher_state", state: launcher("running", { instance_id: "i1" }) } as const;
  const restarts = () => f.t.sent.filter(frame => frame.t === "launcher" && frame.action === "restart");
  const restart = () => button(host, t("launcher.restart"))!;
  await step(() => f.t.push(running));
  expect(restart().getAttribute("aria-disabled")).toBeNull();
  let walk = 0;
  f.t.onCall = call => {
    if (call.command !== "status" || (call.args as { limit?: number }).limit !== 200 || (call.args as { thread_id?: string }).thread_id) return;
    f.db.answered.add(call.id);
    walk = call.id;
  };
  try {
    if (gap === "a lost connection") {
      await step(() => f.t.drop());
      await step(() => { f.t.open(); f.t.push(hello); f.t.push(running); });
    } else if (gap === "a resync") await step(() => f.t.push({ t: "resync" }));
    else {
      await step(() => render(null, host));
      await step(() => render(<CoreSettings model={f.model} />, host));
    }
    expect(walk).not.toBe(0);
    expect(f.data.coreWork.value).toMatchObject({ snapshot: { rows: [], complete: true }, proof: false });
    // Held without words (Studio issue 624), and a press sends nothing.
    expect([restart().getAttribute("aria-disabled"), restart().getAttribute("aria-describedby")]).toEqual(["true", null]);
    await step(() => restart().click());
    expect(restarts()).toEqual([]);
    expect(host.querySelector("dialog")).toBeNull();
    await step(() => f.t.ok(walk, { instance_id: "i1", items: work }));
    await step(() => restart().click());
    expect(restarts()).toEqual([]);
    expect(host.querySelector("dialog")!.textContent).toContain("Run Thread");
  } finally { f.t.onCall = undefined; }
}));

it("keeps the open Restart sheet over a loss, and the walk after the return decides whether it still holds (Studio issue 674)", () => mount(async (f, host, step) => {
  const t = f.model.t.value;
  const running = { t: "launcher_state", state: launcher("running", { instance_id: "i1" }) } as const;
  const confirm = () => button(host.querySelector("dialog")!, t("launcher.restart"))!;
  const says = () => { const id = confirm().getAttribute("aria-describedby"); return id ? document.getElementById(id)?.textContent : undefined; };
  await step(() => f.t.push(running));
  await step(() => button(host, t("launcher.restart"))!.click());
  expect(confirm().getAttribute("aria-disabled")).toBeNull();
  let walk = 0;
  f.t.onCall = call => {
    if (call.command !== "status" || (call.args as { limit?: number }).limit !== 200 || (call.args as { thread_id?: string }).thread_id) return;
    f.db.answered.add(call.id);
    walk = call.id;
  };
  const away = async () => {
    await step(() => f.t.drop());
    expect(confirm().getAttribute("aria-disabled")).toBe("true");
    await step(() => { f.t.open(); f.t.push(hello); f.t.push(running); });
    expect([confirm().getAttribute("aria-disabled"), says()]).toEqual(["true", undefined]);
  };
  try {
    await away();
    await step(() => f.t.ok(walk, { instance_id: "i1", items: work }));
    expect(confirm().getAttribute("aria-disabled")).toBeNull();
    await away();
    await step(() => f.t.ok(walk, { instance_id: "i1", items: [work[1]!] }));
    expect(says()).toBe(t("core.changed"));
    await step(() => confirm().click());
    expect(f.t.sent.filter(frame => frame.t === "launcher")).toEqual([]);
  } finally { f.t.onCall = undefined; }
}, work));
