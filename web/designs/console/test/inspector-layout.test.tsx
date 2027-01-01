import { countFact } from "../system/components/StableValue";
// @vitest-environment happy-dom

import { expectSectionAnatomy } from "./fixtures/section-invariant";
import { buttonAccessibleName } from "./fixtures/accessible-name";

import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { expect, expectTypeOf, it } from "vitest";
import { details, pendingReply, settle, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { ConversationInspectorParts } from "../screens/Conversation";
import { translator } from "../../../ui-core/src/i18n";
import type { ListRowSpec } from "../system/section/spec";

import type { InspectorPart } from "../screens/inspector-layout";

import { SectionPages } from "../system/section/navigation";
import { InspectorTab, conversationInspectorLayout, type ThreadPart } from "../screens/inspector-layout";

it("passes an exact Thread context to independently ordered parts", () => {
  expectTypeOf<VNode>().not.toMatchTypeOf<ReturnType<ThreadPart>>();
  expectTypeOf<VNode>().not.toMatchTypeOf<ListRowSpec>();
  const host = document.createElement("div");
  const owner = { endpoint: "fixture" };
  const context = { owner, threadId: "thread-b" };
  const part = (subject: "work" | "direct-children", name: string): ThreadPart => context => ({ subject, t: translator("en"), spec: { title: `${name}: ${context.threadId}`, state: "ready", rows: [] } });
  // Without a recovery wait the recovery part publishes nothing.
  const parts = { "stop-settlement": () => null, recovery: () => null, work: part("work", "Work"), "direct-children": part("direct-children", "Direct children") };
  act(() => render(<InspectorTab context={context} sections={conversationInspectorLayout.work} parts={parts} />, host));
  expect([...host.querySelectorAll("h3")].map(row => row.textContent)).toEqual(["Work: thread-b", "Direct children: thread-b"]);
  act(() => render(<InspectorTab context={context} sections={["direct-children"]} parts={parts} />, host));
  expect(host.textContent).toBe("Direct children: thread-b");
  act(() => render(null, host));
});

function published(host: Element, fact: string): Promise<void> {
  if (host.textContent?.includes(fact)) return Promise.resolve();
  return new Promise(resolve => {
    const observer = new MutationObserver(() => {
      if (!host.textContent?.includes(fact)) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(host, { childList: true, characterData: true, subtree: true });
  });
}

const publications = [
  ["for-you", "B human decision", "A human decision"],
  ["thread-requests", "B peer request", "A peer request"],
  ["work", "B execution", "A execution"],
  ["direct-children", "B direct child", "A direct child"],
  ["outputs", "B-attachment.txt", "A-attachment.txt"],
  ["usage", "75%", "25%"],
  ["settings", "B saved model", "A saved model"],
  ["automation", "B context command", "A context command"],
] as const satisfies readonly (readonly [InspectorPart, string, string])[];

it.each(publications)("publishes only the exact Thread facts for standalone %s", async (part, bFact, aFact) => {
  const [command, field] = {
    "for-you": ["thread.list", "parent"], "direct-children": ["thread.list", "parent"],
    "thread-requests": ["message.list", "owed_by_thread_id"], work: ["status", "thread_id"],
    outputs: ["attachment.list", "thread_id"], usage: ["usage.get", "thread_id"],
    settings: ["thread.get", "thread_id"], automation: ["context.list", "thread_id"],
  }[part] as [string, string];
  const isNamedB = (call: { command: string; args?: unknown }) => call.command === command
    && (call.args as Record<string, unknown>)[field] === "other" && !(call.args as { count_only?: boolean }).count_only && (call.args as { cursor?: string }).cursor === undefined;
  const f = await fixtureModel({ ownerResponds: call => !isNamedB(call), route: "conversation", threadId: "lead", realPending: true, capabilities: ["attachment.list.page", "thread.settings"], configure(db) {
    for (const [id, label] of [["lead", "A"], ["other", "B"]] as const) {
      db.threads[id] = summary(id, { title: `Thread ${label}`, has_children: true });
      const child = `child-${id}`;
      db.threads[child] = summary(child, { title: `${label} direct child`, parent_thread_id: id });
      db.details[id] = details(id, { detail_revision: 1, model: `${label} saved model`, run_id: `run-${id}`, pending_replies: { owed_by: { count: 1, exact: true }, asked_by: { count: 1, exact: true } } });
      db.replies.push(pendingReply(`human-${id}`, child, { kind: "name", name: "human" }, `${label} human decision`),
        pendingReply(`peer-${id}`, child, { kind: "thread", thread_id: id }, `${label} peer request`));
      db.work[id] = [{kind:"turn",id:`turn-${id}`,thread_id:id,run_id:`run-${id}`,state:"running"},{ kind: "shell", id: `exec-${id}`, execution_id: `exec-${id}`, thread_id: id, run_id: `run-${id}`, state: "running", description: `${label} execution` }];
      db.shells[id] = [{ execution_id: `exec-${id}`, thread_id: id, state: "running", description: `${label} execution` }];
    }
    db.work.other!.push({ kind: "shell", id: "exec-continued", execution_id: "exec-continued", thread_id: "other", run_id: "run-other", state: "running" });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const { thread_id: id, cursor } = call.args as { thread_id?: string; cursor?: string };
      if (call.command === "shell.list" && id === "other") return { ok: true, result: cursor === "shell-cut"
        ? { items: [{ execution_id: "exec-continued", thread_id: id, state: "running", description: "B continued execution" }] }
        : { items: db.shells.other, next_cursor: "shell-cut" } };
      const label = id === "other" ? "B" : "A";
      if (call.command === "attachment.list") return { ok: true, result: { items: [{ attachment_id: `attachment-${id}`, source_node_id: `node-${id}`, thread_id: id, path: `/fixture/${label}-attachment.txt`, kind: "file", delivery_status: "applied", selected: true, managed: false }] } };
      if (call.command === "context.list") return { ok: true, result: { thread_id: id, items: [{ name: `${label} context command`, command: "echo context", timeout_ms: 500 }] } };
      if (call.command === "usage.get") return { ok: true, result: { thread_id: id, coverage: { scope_complete: true }, model_attempts: { completed: { count: 1,
        input_tokens: { known_sum: 400, overflow: false, unknown_count: 0 }, cached_tokens: { known_sum: id === "other" ? 300 : 100, overflow: false, unknown_count: 0 }, output_tokens: { known_sum: 20, overflow: false, unknown_count: 0 },
      } } } };
      return answer(call);
    };
  } });
  // The App holds the human questions' named demand while it is mounted; these parts are drawn without it.
  if (part === "for-you") f.model.pending.observe?.();
  const host = document.createElement("div");
  const runtime = { model: f.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined,
    disclosure: { kind: "info" as const, key: 1 } };
  const draw = (id: string) => act(() => render(
    <ConversationInspectorParts context={f.data.threadContext(id)} sections={[part]} runtime={runtime} />, host));
  try {
    draw("lead");
    await published(host, aFact);
    expect(host.textContent).toContain(aFact);
    const reply = f.t.request(command, isNamedB);
    draw("other");
    expect(host.textContent).not.toContain(aFact);
    const call = await reply;
    expect(host.textContent).not.toContain(bFact);
    const answer = f.db.answer(call);
    if (!answer.ok) throw new Error(`Fixture refused ${command}`);
    act(() => f.t.ok(call.id, answer.result));
    await published(host, bFact);
    expect(host.textContent).toContain(bFact);
    expectSectionAnatomy(host, 1);
    expect(host.textContent).not.toContain(aFact);
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");
    if (part === "work") {
      expect(host.querySelector(".sect-count")?.textContent).toBe("2");
      expect(host.querySelector("[data-section-slot=show-all], [data-section-slot=continuation]")).toBeNull();
      expect(host.querySelector('[data-panel-row-id="exec-continued"] [data-row-title]')?.textContent).toBe(f.model.t.value("output.shellSummary"));
      expect(host.textContent).not.toContain("exec-continued");
      expect(host.textContent).not.toContain("B continued execution");
    }
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it.each([
  ["for-you", "Question from B child", "Question from A child"],
  ["direct-children", "B child", "A child"],
] as const)("renders %s for a populated nonselected Thread", async (part, expected, unrelated) => {
  const f = await fixtureModel({ ownerResponds: () => true, realPending: true, configure(db) {
    db.threads.lead!.has_children = true;
    db.threads.other = summary("other", { title: "Thread B", has_children: true });
    db.threads.childA = summary("childA", { title: "A child", parent_thread_id: "lead" });
    db.threads.childB = summary("childB", { title: "B child", parent_thread_id: "other" });
    db.replies = [
      pendingReply("ask-a", "childA", { kind: "name", name: "human" }, "Question from A child"),
      pendingReply("ask-b", "childB", { kind: "name", name: "human" }, "Question from B child"),
    ];
  } });
  // The App holds the human questions' named demand while it is mounted; these parts are drawn without it.
  if (part === "for-you") f.model.pending.observe?.();
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined };
  const context = f.data.threadContext("other");
  try {
    act(() => render(<ConversationInspectorParts context={context} sections={[part]} runtime={runtime} />, host));
    await published(host, expected);
    expect(host.textContent).toContain(expected);
    expect(host.textContent).not.toContain(unrelated);
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");

  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("switches the standalone Usage lease to B while Conversation A stays selected", async () => {
  const f = await fixtureModel({ ownerResponds: () => true, configure(db) {
    // The section's first load waits for B's Thread detail as well (Studio issue 637).
    db.details.other = details("other");
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command === "usage.get" && (call.args as { thread_id?: string }).thread_id === "other") {
        return { ok: true, result: { thread_id: "other", coverage: { scope_complete: true }, model_attempts: { completed: {
          count: 1,
          input_tokens: { known_sum: 400, overflow: false, unknown_count: 0 },
          cached_tokens: { known_sum: 100, overflow: false, unknown_count: 0 },
          output_tokens: { known_sum: 20, overflow: false, unknown_count: 0 },
        } } } };
      }
      return answer(call);
    };
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined,
    disclosure: { kind: "info" as const, key: 1 } };
  const draw = (id: string) => act(() => render(
    <ConversationInspectorParts context={f.data.threadContext(id)} sections={["usage"]} runtime={runtime} />, host));
  try {
    draw("lead");
    await published(host, "75%");
    expect(host.textContent).toContain("75%");
    draw("other");
    expect(host.textContent).not.toContain("75%");
    await published(host, "25%");
    expect(host.textContent).toContain("25%");
    expect(host.textContent).not.toContain("75%");
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("leads Usage with the model the Thread detail reports, and keeps it over a failed reread", async () => {
  let detailFails = false;
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, configure(db) {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "usage.get" ? { ok: true, result: { thread_id: "lead", coverage: { scope_complete: true }, model_attempts: { completed: {
      count: 1, input_tokens: { known_sum: 400, overflow: false, unknown_count: 0 }, cached_tokens: { known_sum: 100, overflow: false, unknown_count: 0 },
      output_tokens: { known_sum: 20, overflow: false, unknown_count: 0 } } } } }
      : call.command === "thread.get" && detailFails ? { ok: false, code: "storage" } : answer(call);
    db.details.lead = { ...db.details.lead!, last_reported_selection: { model: "opus", model_name: "Opus 5.5" } };
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined };
  const state = () => host.querySelector("[data-section-state]")?.getAttribute("data-section-state");
  const firstRow = () => [...host.querySelector("[data-row-family=metric]")?.children ?? []].map(cell => cell.textContent);
  const changed = async () => { act(() => f.t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false })); await settle(f.t, f.db); };
  try {
    act(() => render(<ConversationInspectorParts context={f.data.threadContext("lead")} sections={["usage"]} runtime={runtime} />, host));
    await settle(f.t, f.db);
    expect(state()).toBe("ready");
    expect(firstRow()).toEqual(["Model", "opus", "Opus 5.5"]);
    expect(host.textContent).toContain("25%");
    // A failed reread keeps the accepted value.
    detailFails = true;
    await changed();
    expect(firstRow()).toEqual(["Model", "opus", "Opus 5.5"]);
    detailFails = false;
    f.db.details.lead = { ...f.db.details.lead!, last_reported_selection: undefined };
    await changed();
    expect(firstRow()).toEqual(["Model", "No value"]);
    expectSectionAnatomy(host, 1);
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("offers a named Requests continuation without inventing hidden rows", async () => {
  const f = await fixtureModel({ ownerResponds: () => true, configure(db) {
    db.threads.other = summary("other", { title: "Thread B" });
    db.details.other = details("other");
    const answer = db.answer.bind(db);
    db.answer = call => {
      const args = call.args as { owed_by_thread_id?: string; cursor?: string };
      if (call.command !== "message.list" || args.owed_by_thread_id !== "other") return answer(call);
      return { ok: true, result: args.cursor === "owed-next"
        ? { items: [pendingReply("owed-b", "lead", { kind: "thread", thread_id: "other" }, "B continued duty")] }
        : { items: [], next_cursor: "owed-next" } };
    };
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined };
  const context = f.data.threadContext("other");
  const label = f.model.t.value("panel.heading.reply_needed");
  const more = f.model.t.value("panel.attachmentsMore");
  const card = () => host.querySelector(`section[aria-label="${label}"]`);
  try {
    act(() => render(<ConversationInspectorParts context={context} sections={["thread-requests"]} runtime={runtime} />, host));
    expect(card()?.getAttribute("data-section-state")).toBe("loading");
    await published(host, f.model.t.value("section.showMore"));
    expect(card()?.querySelector("[data-panel-row-id]")).toBeNull();
    expect(card()?.querySelector("[data-section-slot=show-all]")).toBeNull();
    const continuation = card()?.querySelector<HTMLButtonElement>("[data-section-slot=continuation]");
    expect(continuation?.textContent).toBe(more);
    act(() => continuation?.click());
    await published(host, "B continued duty");
    expect(card()?.textContent).toContain("B continued duty");
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});


it("publishes renewed Work labels independently of a held shell page", async () => {
  let hold = true;
  const isBPage = (call: { command: string; args?: unknown }) => call.command === "shell.list" && (call.args as { thread_id?: string }).thread_id === "other";
  const work = (id: string, description: string) => [{kind:"turn",id:"turn-b",thread_id:"other",run_id:"run-b",state:"running"}, { kind: "shell", id, execution_id: id, thread_id: "other", run_id: "run-b", state: "running", description }];
  const shell = (id: string, description: string) => ({ execution_id: id, thread_id: "other", state: "running", description });
  const f = await fixtureModel({ ownerResponds: call => !(hold && isBPage(call)), configure(db) {
    db.threads.other = summary("other", { title: "Thread B" });
    db.details.other = details("other", { run_id: "run-b" });
    db.work.other = work("exec-b-old", "Old shell label");
    db.shells.other = [shell("exec-b-old", "Old shell label")];
  } });
  const host = document.createElement("div");
  const runtime = { model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined };
  const context = f.data.threadContext("other");
  const heldPage = f.t.request("shell.list", isBPage);
  try {
    act(() => render(<ConversationInspectorParts context={context} sections={["work"]} runtime={runtime} />, host));
    const old = await heldPage;
    f.db.work.other = work("exec-b-new", "Renewed B shell label");
    f.db.shells.other = [shell("exec-b-new", "Renewed B shell label")];
    act(() => f.t.push({ t: "changed", config_changed: false, list: false, thread_ids: ["other"] }));
    const newRow = () => host.querySelector('[data-panel-row-id="exec-b-new"] [data-row-title]');
    await domPublication(host, () => newRow() !== null).promise;
    expect(newRow()?.textContent).toBe("Renewed B shell label");
    hold = false;
    await act(async () => { f.t.ok(old.id, { items: [shell("exec-b-old", "Old shell label")] }); });
    expect(newRow()?.textContent).toBe("Renewed B shell label");
    expect(host.textContent).not.toContain("Old shell label");
    expect(f.model.selectedThreadContext.value?.threadId).toBe("lead");
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("keeps Work loading, failure and partial coverage distinct from accepted empty", async () => {
  const isWork = (call: { command: string; args?: unknown }) => call.command === "status"
    && (call.args as { thread_id?: string }).thread_id === "other";
  const f = await fixtureModel({ ownerResponds: call => !isWork(call), threadId: "lead", configure(db) {
    db.threads.other = summary("other", { title: "Other work", activity: "idle" });
    db.details.other = details("other", { run_id: "previous-run" });
    db.work.other = [];
  } });
  const host = document.createElement("div");
  const t = f.model.t.value;
  const section = () => host.querySelector(`section[aria-label="${t("panel.liveWork")}"]`);
  try {
    const first = f.t.request("status", isWork);
    act(() => render(<ConversationInspectorParts sections={["work"]} context={f.data.threadContext("other")}
      runtime={{ model: f.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined }} />, host));
    const call = await first;
    expect(section()?.querySelector('[role="status"]')?.textContent).toBe(t("common.loading"));
    expect(section()?.textContent).not.toContain(t("panel.emptyList"));
    act(() => f.t.ownerError(call.id, "internal", "Work unavailable"));
    await published(host, t("section.readFailed"));
    expect(section()?.textContent).not.toContain(t("panel.emptyList"));
    const next = f.t.request("status", isWork);
    act(() => f.t.push({ t: "changed", config_changed: false, thread_ids: ["other"], list: false }));
    const refresh = await next;
    act(() => f.t.ok(refresh.id, { items: [], next_cursor: "more" }));
    await published(host, t("panel.partial"));
    expect(section()?.querySelector('[role="status"]')?.textContent).toBe(t("panel.partial"));
    // #558 step 10: an accepted partial empty cut is the lower bound 0+, not an unknown count.
    expect(section()?.querySelector('.sect-count')?.getAttribute('title')).toBe("0+");
    expect(section()?.querySelector('[data-section-slot=continuation]')).toBeNull();
    const complete = f.t.request("status", isWork);
    f.db.work.other = [];
    act(() => f.t.push({ t: "changed", config_changed: false, thread_ids: ["other"], list: false }));
    const settled = await complete;
    const empty = f.db.answer(settled);
    if (!empty.ok) throw Error("Fixture refused complete Work");
    act(() => f.t.ok(settled.id, empty.result));
    await published(host, t("panel.emptyList"));
    expect(section()?.querySelector('[role="status"]')).toBeNull();
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("keeps a named list open when its subject labels change", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const context = { owner: { endpoint: "fixture" }, threadId: "lead" };
  const draw = (title: string, lang: "en" | "ja") => {
    const t = translator(lang);
    const outputs: ThreadPart = () => [{ subject: "attachments", t, spec: { title, state: "ready", rows:
      Array.from({ length: 6 }, (_, i): ListRowSpec => ({ family: "list", id: String(i), title: `Report ${i + 1}`, mark: { kind: "icon", icon: "panel.attachment" }, target: { kind: "none" } })),
      count: countFact(6) } }, { subject: "direct-children", t, spec: { title: "Direct children", state: "ready", rows: [] } }];
    act(() => render(<SectionPages tabLabel={t("panel.tab.outputs")}><InspectorTab context={context} sections={["outputs"]} parts={{ outputs }} /></SectionPages>, host));
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label);
  try {
    draw("Artifacts", "en");
    act(() => button(translator("en")("panel.showAll", { n: 1 }))!.click());
    expect(host.textContent).toContain("Report 6");
    draw("成果物", "ja");
    expect(host.textContent).toContain("Report 6");
    expect(host.textContent).not.toContain("Direct children");
    act(() => button(translator("ja")("panel.backToTab", { tab: translator("ja")("panel.tab.outputs") }))!.click());
    expect(host.textContent).not.toContain("Report 6");
    expect(host.textContent).toContain("Direct children");
    expect(document.activeElement).toBe(button(translator("ja")("panel.showAll", { n: 1 })));
  } finally { act(() => render(null, host)); host.remove(); }
});

it("opens only negotiated Output subjects and settles the held first read", async () => {
  const f = await fixtureModel({ capabilities: ["attachment.list.page"], threadId: "lead", ownerResponds: call => call.command !== "attachment.list" });
  const host = document.createElement("div");
  const t = f.model.t.value;
  const subject = (title: string) => host.querySelector(`section[aria-label="${title}"]`);
  try {
    const first = f.t.request("attachment.list", call => (call.args as { thread_id: string }).thread_id === "lead");
    act(() => render(<ConversationInspectorParts context={f.data.threadContext("lead")} sections={["outputs"]}
      runtime={{ model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined }} />, host));
    const call = await first;
    await published(host, t("common.loading"));
    expect(subject(t("artifact.band"))).toBeNull();
    act(() => f.t.ok(call.id, { thread_id: "lead", items: [], next_cursor: null }));
    await published(host, t("panel.emptyList"));
    expect(subject(t("artifact.band"))).toBeNull();
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});


it("reopens Settings with a newer exact summary and publishes only the matching saved detail", async () => {
  const id = "reopened";
  let held = false;
  const detailRequest = (call: { command: string; args?: unknown }) => call.command === "thread.get" && (call.args as { thread_id?: string }).thread_id === id;
  const f = await fixtureModel({ route: "settings", ownerResponds: call => !held || !detailRequest(call), configure(db) {
    db.threads[id] = summary(id, { detail_revision: 1 });
    db.details[id] = details(id, { detail_revision: 1, model: "Previously qualified model" });
  } });
  const host = document.createElement("div");
  const context = f.data.threadContext(id);
  const runtime = { model: f.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined };
  const draw = () => render(<ConversationInspectorParts context={context} sections={["settings"]} runtime={runtime} />, host);
  const row = () => host.querySelector('[data-setting-id="thread.model"]');
  const observations: { dispose(): void }[] = [];
  const watch = (text: string) => {
    const result = domPublication(host, () => row()?.textContent?.includes(text) === true);
    observations.push(result);
    return result.promise;
  };
  let handle: ReturnType<typeof f.data.openThread> | undefined;
  try {
    const original = watch("Previously qualified model");
    act(draw);
    await original;
    handle = f.data.openThread(context, () => 0);
    if (!handle.ok) throw new Error(handle.error.diagnosticText);
    const retired = handle.value.captureSavedSettings();
    expect(retired?.isCurrent()).toBe(true);
    act(() => render(null, host));
    handle.value.close();
    expect(retired?.isCurrent()).toBe(false);

    // Publish a newer exact row without invalidating the retained detail cache.
    f.db.threads[id] = summary(id, { title: "New header", detail_revision: 2 });
    await f.data.holdThreadRows([id]);
    held = true;
    const match = f.t.request("thread.get", detailRequest);
    const reopened = f.data.openThread(context, () => 0);
    if (!reopened.ok) throw new Error(reopened.error.diagnosticText);
    handle = reopened;
    await act(async () => { draw(); });
    expect(reopened.value.detail.value.value?.model).toBe("Previously qualified model");
    expect(row()).toBeNull();
    expect(host.querySelector('[data-section-state="loading"]')).not.toBeNull();
    expect(reopened.value.captureSavedSettings()).toBeUndefined();

    const qualified = watch("Qualified replacement model");
    const matchedRead = await match;
    act(() => f.t.ok(matchedRead.id, details(id, { detail_revision: 2, model: "Qualified replacement model", run_id: "new-run" })));
    await qualified;
    expect(reopened.value.captureSavedSettings()?.isCurrent()).toBe(true);
    expect(retired?.isCurrent()).toBe(false);
    expect(host.textContent).not.toContain("Previously qualified model");
  } finally {
    for (const observation of observations) observation.dispose();
    act(() => render(null, host));
    if (handle?.ok) handle.value.close();
    f.model.dispose();
    f.data.stop();
  }
});

it("drops the previous backend's inspector model on a same-path move, before the new detail is read", async () => {
  const id = "lead";
  let held = false;
  const detail = (call: { command: string; args?: unknown }) => call.command === "thread.get" && (call.args as { thread_id?: string }).thread_id === id;
  const f = await fixtureModel({ route: "conversation", threadId: id, dataDir: "/data", ownerMark: "a".repeat(64),
    ownerResponds: call => !held || !detail(call), configure(db) {
      db.threads[id] = summary(id, { detail_revision: 1 });
      db.details[id] = details(id, { detail_revision: 1, model: "Model from A" });
    } });
  const host = document.createElement("div");
  const context = f.data.threadContext(id);
  const runtime = { model: f.model, visible: true, shown: true, jumpQueued() { return false; }, artifactPlatform: undefined };
  const show = async (predicate: () => boolean, action: () => void) => {
    const publication = domPublication(host, predicate);
    try { act(action); await publication.promise; } finally { publication.dispose(); }
  };
  const row = () => host.querySelector('[data-setting-id="thread.model"]')?.textContent ?? "";
  try {
    await show(() => row().includes("Model from A"), () => render(<ConversationInspectorParts context={context} sections={["settings"]} runtime={runtime} />, host));
    held = true;
    const read = f.t.request("thread.get", detail);
    await show(() => !row().includes("Model from A"), () => {
      f.t.drop(); f.t.open();
      f.t.push({ t: "hello", bridge_version: "test", enrolled_owner: null, data_dir: "/data", owner_mark: "b".repeat(64), owner: { state: "unreachable" } });
    });
    act(() => f.t.push({ t: "owner", event: "connected", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window", "events.named_request_fence"] } } }));
    const pending = await read;
    expect(row()).not.toContain("Model from A");
    await show(() => row().includes("Model from B"), () => f.t.ok(pending.id, details(id, { detail_revision: 1, model: "Model from B" })));
  } finally { act(() => render(null, host)); f.model.dispose(); }
});

it("keeps all three Decisions Sections with one empty line through a refresh in flight (#546)", async () => {
  let hold = false;
  const isList = (call: { command: string }) => call.command === "message.list";
  const f = await fixtureModel({ realPending: true, ownerResponds: call => !(hold && isList(call)), configure(db) {
    db.threads.other = summary("other", { title: "Quiet Thread" });
    db.details.other = details("other");
  } });
  const host = document.createElement("div");
  const t = f.model.t.value;
  const titles = [t("panel.forYou"), t("panel.heading.reply_needed"), t("panel.heading.awaiting_reply")];
  const sections = () => titles.map(title => host.querySelector(`section[aria-label="${title}"]`));
  const allEmpty = () => sections().every(section => section?.getAttribute("data-section-state") === "empty"
    && [...section.querySelectorAll("[data-section-body] p")].map(line => line.textContent).join("|") === t("panel.emptyList"));
  const stopInbox = f.model.pending.observe?.();
  try {
    act(() => render(<ConversationInspectorParts context={f.data.threadContext("other")} sections={["for-you", "thread-requests"]}
      runtime={{ model: f.model, shown: true, visible: true, jumpQueued() { return false; }, artifactPlatform: undefined }} />, host));
    expect(sections().every(section => section !== null && section.getAttribute("data-section-state") !== "empty")).toBe(true);
    await domPublication(host, allEmpty).promise;
    hold = true;
    const refresh = f.t.request("message.list", isList);
    act(() => f.t.push({ t: "changed", config_changed: false, list: true, thread_ids: ["other"] }));
    const held = await refresh;
    expect(allEmpty()).toBe(true);
    hold = false;
    const answer = f.db.answer(held);
    if (!answer.ok) throw Error("Fixture refused the reply list");
    await act(async () => { f.t.ok(held.id, answer.result); });
    expect(allEmpty()).toBe(true);
  } finally { act(() => render(null, host)); stopInbox?.(); f.model.dispose(); f.data.stop(); }
});
