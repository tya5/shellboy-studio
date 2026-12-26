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
    // One Section notice with its Retry; the owner's raw text is not shown (Studio issue 674).
    const notice = host.querySelector('[data-section-state="stale"] [role=alert]')!;
    expect(notice.textContent).toContain(t("section.namedStale", { subject: t("core.work") }));
    expect(host.textContent).not.toContain("Owner work unavailable");
    const restart = button(host, t("launcher.restart"))!;
    expect(document.getElementById(restart.getAttribute("aria-describedby")!)?.textContent).toBe(t("core.restartWorkUnavailable"));
    expect(host.textContent).toContain("Shell Thread");
    expect(button(host, "Refresh")).toBeUndefined();
    expect(calls()).toHaveLength(count + 3);
    f.t.onCall = undefined;
    await step(() => button(notice, t("action.retry"))!.click());
    expect(calls()).toHaveLength(count + 4);
    expect(host.querySelector('[data-section-state="stale"]')).toBeNull();
    expect(restart.getAttribute("aria-disabled")).toBeNull();
  } finally { f.t.onCall = undefined; }
}, work));

it("shows the kept rows on reopening and over a new instance until its own answer replaces them", () => mount(async (f, host, step) => {
  expect(host.textContent).toContain("Run Thread");
  await step(() => render(null, host));
  f.t.onCall = call => {
    if (call.command === "status" && !(call.args as { thread_id?: string }).thread_id) f.db.answered.add(call.id);
  };
  try {
    await step(() => render(<CoreSettings model={f.model} />, host));
    expect(host.textContent).toContain("Run Thread");
    await step(() => f.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
    expect(host.textContent).toContain("Run Thread");
    expect(f.data.coreWork.value.proof).toBe(false);
    await step(() => f.t.ok(f.t.calls("status").at(-1)!.id, { instance_id: "i2", items: [work[1]] }));
    expect(host.textContent).not.toContain("Run Thread");
    expect(f.data.coreWork.value).toMatchObject({ snapshot: { instance: "i2" }, proof: true });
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

/** What the page holds, without the words for Core's own state, which are the live ones. */
const facts = (host: HTMLElement) => ({
  actions: [...host.querySelectorAll("button")].map(node => node.textContent?.trim()),
  rows: [...host.querySelectorAll("dl, [data-row-id], .setting-card, .list-row")].map(node => node.textContent),
  sections: [...host.querySelectorAll("section[data-section]")].slice(1).map(node => [node.getAttribute("aria-label"), node.getAttribute("data-section-state"), node.textContent]),
  notices: [...host.querySelectorAll("[role=alert], .notice")].map(node => node.textContent),
});
const lose = {
  "a closed socket": (f: Awaited<ReturnType<typeof fixtureModel>>) => f.t.drop(),
  "an unreachable owner": (f: Awaited<ReturnType<typeof fixtureModel>>) => f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }),
};
it.each([["managed", "a closed socket"], ["managed", "an unreachable owner"], ["outside", "a closed socket"]] as const)("keeps every row, action and notice of a Core started %s over %s, and blocks the actions (Studio issue 674)", (kind, loss) => mount(async (f, host, step) => {
  const t = f.model.t.value;
  await step(() => f.t.push({ t: "launcher_state", state: kind === "managed" ? launcher("running", { instance_id: "i1", ready_at_ms: 1000, restarted_after: "signal 9" }) : launcher("external") }));
  const before = facts(host);
  expect(before.rows.join()).toContain(t("core.instance"));
  expect(before.sections.flat().join()).toContain("Run Thread");
  expect(before.notices.join().includes("signal 9")).toBe(kind === "managed");
  expect(host.textContent!.includes(t("core.manualStart"))).toBe(kind === "outside");
  const actions = () => [t("launcher.restart"), t("core.stop")].map(title => button(host, title)).filter(node => !!node);
  expect(actions().map(node => node.getAttribute("aria-disabled"))).toEqual(kind === "managed" ? [null, null] : [null]);
  await step(() => lose[loss](f));
  expect(facts(host)).toEqual(before);
  expect(host.textContent!.includes(t("core.manualStart"))).toBe(kind === "outside");
  for (const node of actions()) { expect(node.getAttribute("aria-disabled")).toBe("true"); await step(() => node.click()); }
  expect(host.querySelector("dialog")).toBeNull();
  expect(f.t.sent.filter(frame => frame.t === "launcher")).toEqual([]);
}, work));

it("lets nothing of an ended Core read as still running (Studio issue 674)", () => mount(async (f, host, step) => {
  const t = f.model.t.value;
  await step(() => f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1" }) }));
  await step(() => { f.t.push({ t: "launcher_state", state: launcher("stopped") }); lose["an unreachable owner"](f); });
  expect(f.data.coreWork.value.snapshot).toBeUndefined();
  for (const words of ["Run Thread", t("core.instance"), t("core.manualStart")]) expect(host.textContent).not.toContain(words);
  expect(button(host, t("core.start"))).toBeDefined();
  await step(() => f.t.drop());
  // The closed socket takes the launcher's word away; the ended Core does not come back as one started outside Studio.
  for (const words of ["Run Thread", t("core.instance"), t("core.manualStart")]) expect(host.textContent).not.toContain(words);
}, work));

it.each(["external", "starting, then external"] as const)("keeps the work of a Core that outlived the Studio that started it, when the Studio started again says %s (Studio issue 674)", frames => mount(async (f, host, step) => {
  const t = f.model.t.value;
  await step(() => f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1" }) }));
  const reads = () => f.t.calls("status").filter(call => !(call.args as { thread_id?: string }).thread_id).length;
  const before = reads();
  await step(() => f.t.drop());
  await step(() => {
    f.t.open(); f.t.push(hello);
    for (const phase of frames.split(", then ") as LauncherState["phase"][]) {
      f.t.push({ t: "launcher_state", state: launcher(phase) });
      expect(f.data.coreWork.value.snapshot?.rows).toHaveLength(2);
    }
  });
  expect(reads()).toBe(before + 1);
  expect(f.data.coreWork.value).toMatchObject({ proof: true, readable: true });
  for (const words of ["Run Thread", "Shell Thread", t("core.external")]) expect(host.textContent).toContain(words);
  await step(() => f.t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }));
  expect(reads()).toBe(before + 2);
  const shown = facts(host);
  await step(() => f.t.drop());
  expect(facts(host)).toEqual(shown);
}, work));

it("shows the work of a Core started outside Studio while it stops, and nothing of it once its connection ends (Studio issue 674)", () => mount(async (f, host, step) => {
  const t = f.model.t.value;
  await step(() => f.t.push({ t: "launcher_state", state: launcher("external") }));
  f.t.onCall = call => { if (call.command === "owner.shutdown") { f.db.answered.add(call.id); queueMicrotask(() => f.t.ok(call.id, { instance_id: "i1", state: "accepted", shutdown_complete: false })); } };
  try {
    await step(() => button(host, t("core.stop"))!.click());
    expect(f.t.calls("owner.shutdown")).toHaveLength(1);
    expect(host.textContent).toContain("Run Thread");
    await step(() => lose["an unreachable owner"](f));
    for (const words of ["Run Thread", t("core.instance")]) expect(host.textContent).not.toContain(words);
  } finally { f.t.onCall = undefined; }
}, work));

it("holds the work list's place while its first read runs, with its Retry when that read fails (Studio issue 674)", async () => {
  const f = await fixtureModel({ route: "settings" });
  const host = document.createElement("div");
  document.body.append(host);
  const step = async (change: () => void) => { await act(async () => { change(); await settle(f.t, f.db); }); };
  let walk = 0;
  f.t.onCall = call => { if (call.command === "status" && (call.args as { limit?: number }).limit === 200 && !(call.args as { thread_id?: string }).thread_id) { f.db.answered.add(call.id); walk = call.id; } };
  const section = () => host.querySelector(`section[aria-label="${f.model.t.value("core.work")}"]`)!;
  try {
    await step(() => { f.t.push(hello); f.t.push({ t: "launcher_state", state: launcher("running", { instance_id: "i1" }) }); render(<CoreSettings model={f.model} />, host); });
    expect(section().getAttribute("data-section-state")).toBe("loading");
    await step(() => f.t.ownerError(walk, "unavailable", "Owner work unavailable"));
    expect(section().getAttribute("data-section-state")).toBe("failed");
    await step(() => button(section(), f.model.t.value("action.retry"))!.click());
    await step(() => f.t.ok(walk, { instance_id: "i1", items: [] }));
    expect(section().getAttribute("data-section-state")).toBe("empty");
  } finally { f.t.onCall = undefined; render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
