import { expect, it, vi } from "vitest";
import { AppRequests } from "../src/app-request";
import { translator } from "../src/i18n";
import { closedPicker, dispatchPickerWrite, transitionModelPicker as picker, type PickerScope } from "../src/model-picker";
import { transitionPairing as pair } from "../src/pairing";
import { initialThreadAnalytics, transitionThreadAnalytics as analytics } from "../src/thread-analytics";
import { RightPanel, transitionPanel } from "../src/right-panel";

const scope: PickerScope = { owner: { state: "unknown" }, handle: { threadId: "lead" }, route: { view: "conversation", threadId: "lead" } };
const model = { connection: "provider", model: "listed" };
const catalog = { kind: "catalog", choice: model } as const;

it("admits an exact listed write, retains catalog facts on refusal, and accepts a typed ID even when listing fails", async () => {
  const opened = picker(closedPicker, { type: "open", scope }).state;
  const loading = picker(opened, { type: "list", scope }).state;
  const listed = picker(loading, { type: "listed", receipt: loading.list!, scope, models: [model], errors: [] }).state;
  expect(picker(listed, { type: "write", scope, permitted: false, choice: { kind: "effort", effort: "high" } }).write).toBeUndefined();
  const save = picker(listed, { type: "write", scope, permitted: true, choice: catalog });
  const sink = { setThreadModel: vi.fn(async () => ({ ok: false as const, error: { kind: "owner" as const, code: "invalid_argument", message: "Rejected" } })) };
  const error = await dispatchPickerWrite(sink, save.write!);
  expect(sink.setThreadModel.mock.calls).toEqual([["lead", model]]);
  expect(picker(save.state, { type: "write", scope, permitted: true, choice: catalog }).write).toBeUndefined();
  const refusal = picker(save.state, { type: "written", scope, receipt: save.write!.receipt, error }).state;
  expect(refusal.view).toMatchObject({ models: [model], saving: false, error: "Rejected" });
  const again = picker(refusal, { type: "list", scope }).state;
  const failed = picker(again, { type: "listed", receipt: again.list!, scope, models: [], errors: ["provider: unavailable"] }).state;
  expect(failed.view.catalogErrors).toEqual(["provider: unavailable"]);
  expect(picker(failed, { type: "write", scope, permitted: true, choice: catalog }).write).toBeUndefined();
  expect(picker(failed, { type: "write", scope, permitted: true, choice: { kind: "typed", id: " typed/model ", connection: "provider" } }).write)
    .toMatchObject({ thread: "lead", changes: { connection: "provider", model: "typed/model" } });
});

it("keeps a later catalog and picker session safe from late results and owner ABA", () => {
  const opened = picker(closedPicker, { type: "open", scope }).state;
  const first = picker(opened, { type: "list", scope }).state;
  const second = picker(first, { type: "list", scope }).state;
  expect(picker(second, { type: "listed", scope, receipt: first.list!, models: [model], errors: [] }).state.view.models).toEqual([]);
  const save = picker(second, { type: "write", scope, permitted: true, choice: { kind: "effort", effort: "high" } });
  const other = { ...scope, owner: { state: "unknown" as const } };
  const retired = picker(save.state, { type: "scope", scope: other }).state;
  expect(picker(retired, { type: "write", scope, permitted: true, choice: catalog }).write).toBeUndefined();
  const reopened = picker(retired, { type: "open", scope }).state;
  expect(picker(reopened, { type: "written", scope, receipt: save.write!.receipt, error: "old refusal" }).state).toBe(reopened);
});

it("keeps independent pairing hosts and rejects stale results for the same host", () => {
  const old = { host: "local", started: 1000 };
  const newer = { host: "local", started: 2000 };
  const hosts = { started: 3000 };
  const started = [old, newer, hosts].reduce((state, receipt) => pair(state, { type: "start", receipt }), { hosts: [] as string[], links: {} });
  expect(pair(started, { type: "refused", receipt: old })).toBe(started);
  const listed = pair(started, { type: "hosts", receipt: hosts, hosts: ["local"] });
  expect(pair(listed, { type: "link", receipt: newer, link: { url: "local-link", expires_in_seconds: 10 } }))
    .toMatchObject({ hosts: ["local"], links: { local: { url: "local-link", expires: 12000 } } });
});

it("creates a Thread before sending exact reviewed text and opens it only on accepted send", async () => {
  const events: unknown[] = [];
  const tool = new AppRequests({
    threadCreate: async args => { events.push(["create", args]); return { ok: true, value: { thread_id: "new-thread", title: "New", cwd: "/work", connection: "provider", model: "listed", shells_count: 0 } }; },
    messageSend: async args => { events.push(["send", args]); return { ok: true, value: { message_id: "sent", thread_id: "new-thread" } }; },
  }, () => translator("en"), id => events.push(["open", id]));
  const text = "First review the guide.\nMake a board.";
  const pending = tool.create(text, " /work ");
  expect(await tool.create("Duplicate", "/work")).toBe(false);
  expect(await pending).toBe(true);
  expect(events).toEqual([["create", { cwd: "/work" }], ["send", { thread_id: "new-thread", text }], ["open", "new-thread"]]);
});

it("retains panel row selection after Back, rejects hidden cross-panel navigation and keeps focus with the detail", () => {
  const panel = new RightPanel();
  const write = vi.fn();
  const focus = vi.fn(() => true);
  const target = { kind: "artifact", id: "report" } as const;
  panel.bind({ visible: () => false, collapsed: () => true, write });
  panel.open(target, focus, false, false);
  expect(panel.detail.value).toBeUndefined();
  panel.open(target, focus, true, false);
  expect(panel.tab.value).toBe("possessions");
  expect(panel.detail.value?.opener).toBe(focus);
  panel.close();
  expect(panel.detail.value).toBeUndefined();
  expect(panel.opener.value.possessions).toBe(target);
  expect(write).not.toHaveBeenCalled();
  const reply = transitionPanel({ tab: "work", openers: {} }, { type: "open", target: { kind: "reply", id: "ask", replySide: "owed_by" }, allowed: true, phone: true });
  expect(reply.tab).toBe("reply-needed");
});


it("coalesces analytics refreshes, preserves accepted compactions on failure, and drops replaced-owner results", () => {
  const owner = { state: "unknown" } as const;
  const replacement = { state: "unknown" } as const;
  const initial = analytics(initialThreadAnalytics, { type: "refresh", owner });
  const queued = analytics(initial, { type: "refresh", owner });
  const accepted = analytics(queued, { type: "completed", owner, receipt: initial.pending!, compactions: [] });
  expect(accepted.pending).toBeDefined();
  expect(accepted.pending).not.toBe(initial.pending);
  const refused = analytics(accepted, { type: "completed", owner, receipt: accepted.pending! });
  expect(refused.compactions).toEqual([]);
  expect(refused.status.compactionsFailed).toBe(true);
  const next = analytics(accepted, { type: "refresh", owner: replacement });
  expect(next.compactions).toBeUndefined();
  expect(analytics(next, { type: "completed", owner: replacement, receipt: accepted.pending!, compactions: [] })).toBe(next);
});
