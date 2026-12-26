// @vitest-environment happy-dom
import { OverlayHost } from "../system/components/OverlayHost";
import { render } from "preact";
import { ShellboyData, WebSocketTransport, type CacheFact, type Operations, type OwnerView } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { AppModel, noPending, translator } from "../../../ui-core/src";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { expect, it, vi } from "vitest";
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import { IndexPane, MemoryPane, StoragePane } from "../screens/Resources";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { act } from "preact/test-utils";
import { signalArrival } from "../../../test-support/signal-arrival";
import { domPublication } from "../../../test-support/dom-publication";
import { settle } from "../../../data/test/harness";

import { startStorageConsult, storageConsultDraft, StorageIndexReviewView, StorageCollectionReviewView, storageRowStatus } from "../screens/StorageActions";
import { indexPreview, StorageReviewSession, type Attempt } from "../screens/storage-review-state";
import { readIndex, readStorage } from "../../../ui-core/src/resources";
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { AppRequests } from "../../../ui-core/src/app-request";

const published = <T,>(value: T): ReadState<T> => ({ value, loading: false, error: undefined, readAt: "2026-12-01T00:00:00Z" });
const named = (root: HTMLElement, label: string) => [...root.querySelectorAll("button")].find(b => !b.hidden && (b.querySelector(".panel-list-title")?.textContent ?? b.textContent) === label);

const cache = (name: string, retained: number | undefined, reason?: string): CacheFact => ({
 name, retained, reason, limit: 64 * 1024, entries: undefined, unit: undefined, live: undefined, pinned: undefined,
});
const noUiOwner = "UI cache owner is not available";
const ownerCaches = [cache("attachment", 0), cache("replay", 56 * 1024)];
const missingUiCaches = [cache("body", undefined, noUiOwner), cache("layout", undefined, noUiOwner)];

it("uses the same Section anatomy for an accepted Index table and an authoritative empty read", async () => {
 const f = await fixtureModel();
 const host = document.createElement("div");
 try {
  const facts = readIndex({});
  f.model.insights.index.value = published({ ...facts, spaces: [{ id: "main", connection: "local", model: "vectors", dimension: 768, segments: 2, vectorBytes: 1024, state: "ready", selected: true, retained: true }], spacesTotal: 1 });
  act(() => render(<IndexPane model={f.model} />, host));
  expectSectionAnatomy(host, 1);
  expect(host.querySelector("tbody")?.textContent).toContain("local / vectors");
  expect(host.querySelector("tbody")?.textContent).toContain("1 KiB");
  act(() => { f.model.insights.index.value = published(facts); });
  expectSectionAnatomy(host, 1);
  expect(host.querySelector("table")).toBeNull();
  expect(host.querySelector('[data-section-slot="empty"]')?.textContent).toBe(f.model.t.value("panel.emptyList"));
 } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it.each([
 { name: "serve", caches: [...missingUiCaches, ...ownerCaches] },
 { name: "TUI", caches: [cache("body", 1024), cache("layout", 2048), ...ownerCaches] },
 { name: "another unavailable reason", caches: [cache("body", undefined, "UI cache accounting failed"), ...ownerCaches] },
 { name: "all caches omitted", caches: missingUiCaches },
] as const)("renders accepted cache facts for $name", ({ name, caches }) => {
 const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("Memory view must not connect"); } });
 const data = new ShellboyData({ ownerContext: { endpoint: "test" }, connect: () => transport, retainedBudget: new RetainedBudget() });
 const model = new AppModel({ data, pending: noPending, scheduler: idleScheduler });
 const host = document.body.appendChild(document.createElement("div"));
 const show = (caches: readonly CacheFact[]) => act(() => {
  model.insights.memory.value = { loading: false, value: { caches: [...caches], metrics: [{ name: "rss", bytes: 1024, reason: undefined }], platform: undefined, observedAt: undefined, accounting: undefined }, error: undefined };
  render(<MemoryPane model={model} />, host);
 });
 try {
  show(caches);
  const t = model.t.value;
  expectSectionAnatomy(host, name === "all caches omitted" ? 2 : 3);
  const section = host.querySelector(`section[aria-label="${t("res.caches")}"]`);
  expect(host.querySelector(`section[aria-label="${t("res.memory")}"]`)?.textContent).toContain("1 KiB");
  if (name === "all caches omitted") {
   expect(section).toBeNull();
   return;
  }
  expect(section).not.toBeNull();
  const metric = (name: string) => [...section!.querySelectorAll('[data-row-family="metric"]')].find(row => row.querySelector("dt")?.textContent === name)?.querySelector("dd")?.textContent;
  expect(metric(t("res.cache.attachment"))).toContain("0 B");
  expect(metric(t("res.cache.replay"))).toContain("56 KiB");
  if (name === "serve") {
   expect(host.textContent).not.toContain(t("res.cache.body"));
   expect(host.textContent).not.toContain(t("res.cache.layout"));
   // Reporting absent UI caches must render the same text as not reporting them at all.
   const withAbsentCaches = host.textContent;
   show(ownerCaches);
   expect(host.textContent).toBe(withAbsentCaches);
  } else if (name === "TUI") {
   expect(metric(t("res.cache.body"))).toContain("1 KiB");
   expect(metric(t("res.cache.layout"))).toContain("2 KiB");
  } else {
   expect(section!.textContent).toContain(t("res.cache.body"));
   expect(section!.textContent).toContain(t("common.notReported"));
  }
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each(["unsupported", "invalid_response", "disconnected"] as const)("renders a stable localized cache failure for %s without changing owner state", async issue => {
 for (const lang of ["en", "ja"] as const) {
  const f=await fixtureModel();const host=document.createElement("div");document.body.append(host);
  try {
   f.model.lang.value=lang;
   f.model.insights.memory.value={loading:false,value:undefined,error:issue === "unsupported"
     ? {kind:"owner",code:"invalid_argument",diagnosticText:"synthetic",details:{reason:"unknown_field",name:"memory",command:"status"}}
     : {kind:issue === "disconnected" ? "connection_lost" : "invalid_response",diagnosticText:"synthetic"}};
   f.model.insights.bridge.value={loading:false,value:{rssBytes:1024,reason:undefined},error:undefined};
   const ownerBefore=f.data.owner.peek();
   render(<MemoryPane model={f.model}/>,host);
   expectSectionAnatomy(host, 3);
   const card = host.querySelector(`section[aria-label="${f.model.t.value('res.caches')}"]`)!;
   expect(card.getAttribute('data-section-state')).toBe('failed');
   expect(card.querySelector('[data-section-slot="status"]')?.textContent).toBe(f.model.t.value('section.readFailed'));
   expect(host.textContent).toContain(f.model.t.value(`res.memory.${issue}`));
   const bridge=[...host.querySelectorAll('section')].find(section=>section.getAttribute('aria-label')===f.model.t.value('res.bridge'));
   expect(bridge).not.toBeNull();expect(bridge?.textContent).toContain("1 KiB");
   expect(f.data.owner.peek()).toBe(ownerBefore);
   expect(host.textContent).not.toContain('owner is not available');
  } finally { render(null,host);host.remove();f.model.dispose();f.data.stop(); }
 }
});



it.each(["en", "ja"] as const)("shows a localized failed-refresh state while retaining the previous memory facts (%s)", async lang => {
 let failed = false;
 const f=await fixtureModel({configure(db){const answer=db.answer.bind(db);db.answer=call=>call.command==="status"&&(call.args as {memory?:boolean}).memory&&failed?{ok:false,code:"invalid_argument",message:"unsupported memory field",details:{reason:"unknown_field",name:"memory",command:"status",request_may_have_been_applied:false}}:answer(call);}});
 const host=document.createElement("div");document.body.append(host);
 try {
  f.model.lang.value=lang;
  f.model.insights.refreshRead("memory");await settle(f.t,f.db);
  expect(f.model.insights.memory.peek().value).toBeDefined();
  failed=true;f.model.insights.refreshRead("memory");await settle(f.t,f.db);
  expect(f.model.insights.memory.peek().value?.caches).toHaveLength(4);
  expect(f.model.insights.memory.peek().error).toMatchObject({kind:"owner",code:"invalid_argument"});
  render(<MemoryPane model={f.model}/>,host);
  const cacheSection=[...host.querySelectorAll("section")].find(section=>section.getAttribute("aria-label")===f.model.t.value("res.caches"))!;
  expect(cacheSection.textContent).toContain(f.model.t.value("res.cache.attachment"));
  expect(cacheSection.textContent).toContain(f.model.t.value("res.cache.replay"));
  expectSectionAnatomy(host, 3);
  const diagnostic = [...host.querySelectorAll('[role="status"]')].find(node => node.textContent?.includes(f.model.t.value("res.memory.unsupported")));
  expect(diagnostic?.textContent).toContain(f.model.t.value("res.memory.readFailedStale"));
  expect(cacheSection.textContent).toContain("56 KiB");
 } finally {render(null,host);host.remove();f.model.dispose();f.data.stop();}
});


it("renders one localized first-failure Section without stale-value wording or raw transport text", async () => {
 const f=await fixtureModel();const host=document.createElement("div");document.body.append(host);
 try {
  f.model.lang.value="ja";
  f.model.insights.memory.value={loading:false,value:undefined,error:{kind:"busy",diagnosticText:"PRIVATE TRANSPORT DETAIL"}};
  render(<MemoryPane model={f.model}/>,host);
  const cards = [...host.querySelectorAll('section[data-section-state="failed"]')];
  expect(cards.some(c => c.getAttribute('aria-label') === f.model.t.value('res.caches'))).toBe(true);
  expect(host.textContent).toContain(f.model.t.value("res.memory.readFailed"));
  expect(host.textContent).not.toContain("PRIVATE TRANSPORT DETAIL");
  expect(host.textContent).not.toContain(f.model.t.value("res.memory.readFailedStale"));
 } finally {render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("keeps the global owner connected when only the memory status operation is unsupported", async () => {
 const f=await fixtureModel({configure(db){const answer=db.answer.bind(db);db.answer=call=>call.command==="status"&&(call.args as {memory?:boolean}).memory?{ok:false,code:"invalid_argument",message:"unsupported memory field",details:{reason:"unknown_field",name:"memory",command:"status",request_may_have_been_applied:false}}:answer(call);}});
 try {
  const before=f.data.owner.peek();expect(before.state).toBe("connected");
  f.model.insights.refreshRead("memory");await settle(f.t,f.db);
  expect(f.model.insights.memory.peek().error).toMatchObject({kind:"owner",code:"invalid_argument"});
  expect(f.data.owner.peek()).toBe(before);
 } finally {f.model.dispose();f.data.stop();}
});

it.each(["en", "ja"] as const)("retries an owner admission refusal only on click (%s)", async lang => {
 let refuse = true;
 const f = await fixtureModel({ configure(db) {
  const answer = db.answer.bind(db);
  db.answer = call => refuse && call.command === "status" && (call.args as { memory?: boolean }).memory
   ? { ok: false, code: "invalid_state", message: "PRIVATE TRANSPORT DETAIL", details: { phase: "admission", request_may_have_been_applied: false } }
   : answer(call);
 } });
 const host = document.createElement("div"); document.body.append(host);
 try {
  f.model.lang.value = lang;
  const calls = () => f.t.calls("status").filter(call => (call.args as { memory?: boolean }).memory);
  const ownerBefore = f.data.owner.peek();
  f.model.applyRoute({ view: "analytics", section: "memory" }); await settle(f.t, f.db);
  render(<MemoryPane model={f.model} />, host);
  const card = [...host.querySelectorAll("[role=status]")].find(node => node.textContent?.includes(f.model.t.value("res.memory.ownerBusy")))!;
  expect(card.textContent).toContain(lang === "en" ? "Core is busy." : "Core が処理中です。");
  expect(card.textContent).not.toContain("PRIVATE TRANSPORT DETAIL");
  expect(f.data.owner.peek()).toBe(ownerBefore);
  const before = calls().length;
  const bridgeBefore = f.t.calls("bridge.memory").length;
  f.model.applyRoute({ view: "analytics", section: "memory" }); await settle(f.t, f.db);
  expect(calls()).toHaveLength(before);
  const retry = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent === f.model.t.value("action.retry"));
  expect(retry).toBeDefined();
  refuse = false;
  retry!.click(); await settle(f.t, f.db);
  expect(calls()).toHaveLength(before + 1);
  expect(f.t.calls("bridge.memory")).toHaveLength(bridgeBefore);
  expect(f.model.insights.memory.peek().value?.caches).toHaveLength(4);
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});


it("renders the owner's typed storage failure and hint verbatim", async () => {
 const f = await fixtureModel();
 const host = document.createElement("div");
 document.body.append(host);
 try {
  f.model.insights.refreshRead("storage");
  const call = f.t.calls("storage.status").at(-1)!;
  f.db.answered.add(call.id);
  f.t.push({ t: "result", id: call.id, response: { protocol_version: 5, operation_id: "storage-receipt", ok: false,
   error: { code: "io_failed", message: "Storage facts unavailable", hint: "Inspect the owner log before retrying." } } });
  await settle(f.t, f.db);
  render(<StoragePane model={f.model} />, host);
  const text = host.querySelector("[data-owner-diagnostic]")?.textContent;
  expect(text).toBe("Code: io_failed Storage facts unavailable Next action: Inspect the owner log before retrying. Operation ID: storage-receipt");
  expect(f.t.calls("storage.status")).toHaveLength(1);
 } finally { render(null,host); host.remove(); f.model.dispose(); f.data.stop(); }
});


it.each(["en", "ja"] as const)("shows owner storage composition and separates limits and disk headroom (%s)", async lang => {
 const f = await fixtureModel();
 const host = document.createElement("div");
 document.body.append(host);
 try {
  f.model.lang.value = lang;
  render(<StoragePane model={f.model} />, host);
  const request = f.t.request("storage.status", call => call.selected_instance === undefined && Object.keys(call.args as object).length === 0);
  f.model.insights.refreshRead("storage");
  const call = await request;
  const accepted = signalArrival(() => {
   const storage = f.model.insights.storage.value;
   return !storage.loading && storage.value?.dbBytes === 16 * 1024 && storage.value.reusableBytes === 2 * 1024 ? true : undefined;
  });
  try { await act(async () => {
    f.db.answered.add(call.id);
    f.t.push({ t: "result", id: call.id, response: { protocol_version: 5, operation_id: "storage-structure-receipt", ok: true, result: {
     db_bytes: 16 * 1024, logical_live_bytes: 8 * 1024, logical_history_bytes: 5 * 1024,
     logical_raw_bytes: 1024, logical_index_bytes: 1024, logical_managed_bytes: 1024,
     database_reusable_bytes: 2 * 1024, warning_bytes: 10 * 1024, limit_bytes: 20 * 1024,
     filesystem_free_bytes: 24 * 1024, disk_free_min_bytes: 4 * 1024,
    } } });
    await accepted.promise;
  }); } finally { accepted.dispose(); }
  const t = f.model.t.value;
  const fact = (label: string) => [...host.querySelectorAll("[data-storage-row]")].find(node => node.querySelector(".panel-list-title")?.textContent === label)?.querySelector("[data-storage-size]")?.textContent;
  expect(fact(t("res.db"))).toBe("16 KiB");
  expect(fact(t("res.logicalSubtotal"))).toBe("8 KiB");
  expect(host.querySelectorAll("[data-storage-disclosure]")).toHaveLength(host.querySelectorAll("[data-storage-row]").length);
  expect(host.querySelector(".composition-bar")?.getAttribute("aria-hidden")).toBe("true");
  expect(fact(t("res.overhead"))).toBe("8 KiB");
  expect(fact(t("res.reusable"))).toBe("2 KiB");
  expect(fact(t("res.thresholdLimit"))).toBe("20 KiB");
  expect(fact(t("res.minimumFree"))).toBe("4 KiB");
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});


it.each([
 ["storage.sheet.raw", "storage.sheet.collect", "raw"],
 ["res.files", "storage.sheet.collect", "managed_images"],
] as const)("binds %s to the selected Core and category", async (review, confirm, category) => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => call.command !== "storage.collect" });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 try {
  act(() => {
   model.insights.storage.value = published(readStorage({ reclaimable_bytes: 2048, reclaimable_is_lower_bound: true, managed_bytes: 2048 }));
   render(<OverlayHost><StoragePane model={model} /></OverlayHost>, host);
  });
  expect(host.querySelector('[data-panel-row-id="raw-reclaim"] [data-stable-value="size"]')?.textContent).toBe("≥ 2 KiB");
  act(() => named(host, model.t.value(review))!.click());
  expect(t.calls("storage.collect")).toHaveLength(0);
  const collect = t.request("storage.collect", call => call.selected_instance === "i1" && (call.args as { category?: string }).category === category);
  act(() => named(host, model.t.value(confirm))!.click());
  const receipt = await collect;
  await act(async () => { t.ok(receipt.id, category === "raw" ? { raw_bytes_collected: 1024, nodes_tombstoned: 3, deferred: false }
   : { managed_deleted_count: 2, managed_failure_count: 0, managed_failures: [], deferred: false, managed_details_truncated: false }); });
  act(() => host.querySelector<HTMLButtonElement>("dialog[open] [data-sheet-head] button")!.click());
  const state = host.querySelector(`[data-panel-row-id=${category === "raw" ? "raw-reclaim" : "files"}] .panel-storage-fact`);
  expect(state?.textContent).toBe(category === "raw" ? model.t.value("storage.sheet.rawCollected", { amount: "1 KiB" })
   : model.t.value("storage.sheet.managedCollected", { count: 2 }));
  expect(t.calls("storage.collect")).toHaveLength(1);
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("consults through an ordinary message to the new Thread using accepted storage facts", async () => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => !["thread.create", "message.send"].includes(call.command) });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 try {
  act(() => {
   model.insights.storage.value = published(readStorage({ db_bytes: 8192, logical_raw_bytes: 1024 }));
   render(<OverlayHost><StoragePane model={model} /></OverlayHost>, host);
  });
  const input = host.querySelector("input")!;
  act(() => { input.value = "Free disk space"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const created = t.request("thread.create", call => call.selected_instance === "i1" && !(call.args as { parent_thread_id?: string }).parent_thread_id);
  const sent = t.request("message.send", call => call.selected_instance === "i1" && (call.args as { thread_id?: string }).thread_id === "consult");
  const form = input.form!;
  const current = model.insights.storage.peek();
  act(() => { model.insights.storage.value = { ...current, readAt: undefined }; });
  expect(named(host, model.t.value("storage.cleanupConsult"))?.disabled).toBe(true);
  act(() => { model.insights.storage.value = current; });
  act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const create = await created;
  await act(async () => { t.ok(create.id, { ...f.db.details.lead, thread_id: "consult" }); await sent; });
  const message = await sent;
  await act(async () => { t.ok(message.id, { thread_id: "consult", message_id: "consult-message" }); });
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("passes typed Consult facts through the existing create/send owner", async () => {
 const facts = readStorage({ db_bytes: 8192, logical_raw_bytes: 1024 });
 const draft = storageConsultDraft(facts, " Free disk space ");
 expect(draft.goal).toBe("Free disk space");
 expect(draft.amounts).toContainEqual(["res.cat.raw", 1024]);
 expect(draft.amounts).toContainEqual(["res.wal", undefined]);
 expect(draft.threadSizes).toBe("unmeasured");
 expect(draft.safeguards).toEqual(["preview_first", "confirm_destructive"]);
 const owner: OwnerView = { state: "connected", info: { instance_id: "consult-core", protocol_version: 95, capabilities: [] } };
 const t = translator("en");
 type Created = Awaited<ReturnType<Operations["threadCreate"]>>;
 type Sent = Awaited<ReturnType<Operations["messageSend"]>>;
 let acceptCreate!: (outcome: Created) => void;
 let acceptSend!: (outcome: Sent) => void;
 let didSend!: (args: Parameters<Operations["messageSend"]>[0]) => void;
 const sent = new Promise<Parameters<Operations["messageSend"]>[0]>(resolve => { didSend = resolve; });
 const opened: string[] = [];
 const requests = new AppRequests({
  threadCreate: () => new Promise(resolve => { acceptCreate = resolve; }),
  messageSend: args => { didSend(args); return new Promise(resolve => { acceptSend = resolve; }); },
 }, () => owner, () => t, thread => opened.push(thread));
 const result = startStorageConsult(requests, t, draft);
 expect(requests.view.peek()).toBe("sending");
 acceptCreate({ ok: true, value: { thread_id: "consult", title: "Consult", cwd: "/work", connection: "provider", model: "model", shells_count: 0 } });
 expect(await sent).toMatchObject({ thread_id: "consult", text: expect.stringContaining(draft.goal!) });
 expect(opened).toEqual([]);
 acceptSend({ ok: true, value: { thread_id: "consult", message_id: "written" } });
 expect(await result).toEqual({ kind: "accepted", thread: "consult" });
 expect(opened).toEqual(["consult"]);
});

it("retires Raw confirmation on send, keeps the attempt across a re-read and the result, and requires a fresh review", () => {
 const host = document.body.appendChild(document.createElement("div"));
 const opener = document.body.appendChild(document.createElement("button"));
 let opening: { opener: HTMLButtonElement; close(): void } | undefined;
 const owner = {}, session = new StorageReviewSession(), t = translator("en");
 const attempts: Attempt[] = [];
 const port = { owner, session, t, available: true, qualifies: (read: ReadState<unknown>) => qualifiedResource(read) !== undefined, send: (attempt: Attempt) => { attempts.push(attempt); } };
 const initial = published(readStorage({ reclaimable_bytes: 2048, reclaimable_is_lower_bound: true }));
 const next = published(readStorage({ reclaimable_bytes: 1024 }));
 const show = (publication = initial) => act(() => render(<OverlayHost><StorageCollectionReviewView locale="en" category="raw" opening={opening} port={port} publication={publication} /></OverlayHost>, host));
 try {
  show();
  opening = { opener, close: () => {} };
  show();
  expect(host.textContent).toContain("≥ 2 KiB");
  const confirm = named(host, t("storage.sheet.collect"))!;
  act(() => { confirm.focus(); confirm.click(); });
  const [attempt] = attempts;
  expect(session.admitsSend(attempt!, { owner })).toBe(true);
  show(next);
  expect(session.admitsSend(attempt!, { owner })).toBe(true);
  expect(session.admitsSend(attempt!, { owner: {} })).toBe(false);
  act(() => { session.accept({ type: "result", attempt: attempt!, owner, receipt: { ok: true, value: { kind: "raw", bytes: 1024, nodes: 3, deferred: true } } }); });
  expect(host.querySelector("dialog[open]")).not.toBeNull();
  expect(host.textContent).toContain(t("storage.sheet.items") + "3");
  expect(host.textContent).toContain(t("storage.reclaimDeferred"));
  opening = undefined; show(next);
  expect(storageRowStatus(port)).toBe(t("storage.sheet.rawCollected", { amount: "1 KiB" }));
  opening = { opener, close: () => {} }; show(next);
  expect(named(host, t("storage.sheet.collect"))?.disabled).toBe(false);
  expect(host.querySelector("[data-sheet-outcome]")).toBeNull();
  expect(host.textContent).toContain(t("storage.sheet.rawEffect"));

  expect(attempts).toHaveLength(1);
 } finally { act(() => render(null, host)); host.remove(); opener.remove(); }
});

it("rejects an invalidated but retained Index cut at the removal entry", () => {
 const host = document.body.appendChild(document.createElement("div"));
 const opener = document.body.appendChild(document.createElement("button"));
 let opening: { opener: HTMLButtonElement; close(): void } | undefined;
 const owner = {}, session = new StorageReviewSession(), t = translator("en");
 const sent: Attempt[] = [];
 const first = published(readIndex({ spaces: [{ space_id: "older", retained_remove_with: "index remove older" }] }));
 const stale = { ...first, readAt: undefined };
 const replacement = published(readIndex({ spaces: [{ space_id: "newer", retained_remove_with: "index remove newer" }] }));
 let current = first;
 const port = { owner, session, t, available: true, qualifies: (read: ReadState<unknown>) => current === read && qualifiedResource(read) !== undefined,
  send: (attempt: Attempt) => { sent.push(attempt); } };
 const show = () => act(() => render(<OverlayHost><StorageIndexReviewView locale="en" opening={opening} port={port} catalogue={current}  /></OverlayHost>, host));
 const choose = (space: string) => act(() => named(host, t("storage.sheet.remove", { name: space }))!.click());
 const allowRemoval = (space: string) => {
  choose(space);
  const request = session.state.peek().review!.request;
  expect(request.action).toMatchObject({ kind: "remove", space });
  act(() => { session.accept({ type: "preview", request, receipt: { ok: true, value: { kind: "remove", removable: true } } }); });
  return named(host, t("studioStorage.delete"))!;
 };
 try {
  show();
  opening = { opener, close: () => {} };
  show();
  const confirm = allowRemoval("older");
  // The owner can invalidate between the last paint and a user intent.
  current = stale;
  act(() => confirm.click());
  expect(sent).toHaveLength(0);
  show();
  expect(named(host, t("storage.sheet.remove", { name: "older" }))?.disabled).toBe(true);
  expect(named(host, t("studioStorage.delete"))).toBeUndefined();
  current = replacement;
  show();
  const newConfirm = allowRemoval("newer");
  act(() => newConfirm.click());
  expect(sent.map(attempt => attempt.action)).toEqual([{ kind: "remove", space: "newer" }]);
 } finally { act(() => render(null, host)); host.remove(); opener.remove(); }
});

it("retires stale Index confirmation with focus return and localizes shrink and revert evidence", () => {
 const host = document.body.appendChild(document.createElement("div"));
 const opener = document.body.appendChild(document.createElement("button"));
 let opening: { opener: HTMLButtonElement; close(): void } | undefined;
 const owner = {}, session = new StorageReviewSession(), t = translator("ja");
 const attempts: Attempt[] = [];
 const port = { owner, session, t, available: true, qualifies: (read: ReadState<unknown>) => qualifiedResource(read) !== undefined, send: (attempt: Attempt) => { attempts.push(attempt); } };
 const initial = published(readIndex({ spaces: [{ space_id: "older", retained_remove_with: "index remove older" }] }));
 const partial = published(readIndex({ spaces: [], spaces_truncated: true }));
 const show = (catalogue = initial) => act(() => render(<OverlayHost><StorageIndexReviewView locale="en" opening={opening} port={port} catalogue={catalogue}  /></OverlayHost>, host));
 const preview = (label: string, value: Record<string, unknown>) => {
  act(() => named(host, label)!.click());
  const request = session.state.peek().review!.request;
  if (request.action.kind === "raw" || request.action.kind === "managed") throw new Error("Expected an Index preview");
  const receipt = indexPreview(request.action, { ok: true, value });
  act(() => { session.accept({ type: "preview", request, receipt }); });
 };
 try {
  show();
  opening = { opener, close: () => {} };
  show();
  preview(t("storage.sheet.shrink"), { state: "running", conversion: { phase: "copy" } });
  const stop = named(host, t("storage.cleanupIndexCancel"));
  expect(stop?.classList.contains("btn-ghost")).toBe(true);
  preview(t("storage.sheet.remove", { name: "older" }), { removable: true, vector_payload_bytes_freed: 2048 });
  act(() => named(host, t("studioStorage.delete"))!.focus());
  show(partial);
  expect(host.querySelector("dialog[open]")).not.toBeNull();
  expect(named(host, t("studioStorage.delete"))).toBeUndefined();
  expect(host.textContent).toContain(t("storage.cleanupIndexPartial"));
  expect(host.textContent).not.toContain(t("storage.cleanupNoIndexes"));
  preview(t("storage.sheet.shrink"), { state: "low_disk", effects: "Untranslated Core text", added_vector_payload_bytes: 2048 });
  expect(host.textContent).not.toContain("Untranslated Core text");
  expect(host.textContent).toContain(t("storage.cleanupIndexState.low_disk"));
  expect(host.textContent).toContain(t("storage.sheet.added") + "2 KiB");
  expect(named(host, t("storage.sheet.startShrink"))).toBeUndefined();
  preview(t("storage.sheet.revert"), { state: "ready", missing_segments: 5 });
  expect(host.querySelector(".work-sheet-confirmation:not([hidden])")).toBeNull();
  preview(t("storage.sheet.revert"), { state: "ready", requeue: "automatic", missing_segments: 5 });
  expect(host.textContent).toContain(t("storage.sheet.indexAutomatic"));
  expect(host.textContent).toContain(t("storage.sheet.missing") + "5");
  const confirm = named(host, t("storage.sheet.confirmRevert"))!;
  expect(confirm.disabled).toBe(false);
  act(() => { confirm.focus(); confirm.click(); });
  expect(attempts).toHaveLength(1);
  expect(attempts[0]?.action.kind).toBe("revert");
  act(() => { session.accept({ type: "result", attempt: attempts[0]!, owner, receipt: { ok: true, value: { kind: "revert" } } }); });
  expect(host.querySelector("dialog[open]")).not.toBeNull();
  expect(host.textContent).toContain(t("storage.cleanupIndexAccepted"));
 } finally { act(() => render(null, host)); host.remove(); opener.remove(); }
});

it("keeps Index Confirm across a held read and equal publication but retires it on failure", () => {
 const host = document.body.appendChild(document.createElement("div"));
 const opener = document.body.appendChild(document.createElement("button"));
 let opening: { opener: HTMLButtonElement; close(): void } | undefined;
 const owner = {}, session = new StorageReviewSession(), t = translator("en");
 const sent: Attempt[] = [];
 const port = { owner, session, t, available: true, qualifies: (read: ReadState<unknown>) => qualifiedResource(read) !== undefined, send: (attempt: Attempt) => { sent.push(attempt); } };
 const listing = () => published(readIndex({ spaces: [{ space_id: "older", retained_remove_with: "index remove older" }] }));
 const first = listing();
 const show = (catalogue: ReadState<ReturnType<typeof readIndex>>) => act(() => render(<OverlayHost><StorageIndexReviewView locale="en" opening={opening} port={port} catalogue={catalogue}  /></OverlayHost>, host));
 try {
  show(first);
  opening = { opener, close: () => {} };
  show(first);
  act(() => named(host, t("storage.sheet.remove", { name: "older" }))!.click());
  const request = session.state.peek().review!.request;
  act(() => { session.accept({ type: "preview", request, receipt: { ok: true, value: { kind: "remove", removable: true } } }); });
  const confirm = named(host, t("studioStorage.delete"))!;
  act(() => confirm.focus());
  show({ ...first, loading: true });
  expect(named(host, t("studioStorage.delete"))).toBe(confirm);
  expect(host.textContent).not.toContain(t("common.loading"));
  show(listing());
  expect(named(host, t("studioStorage.delete"))).toBe(confirm);
  expect(document.activeElement).toBe(confirm);
  expect(host.querySelector("[data-panel-row-id=older][data-row-selected=true]")).not.toBeNull();
  show({ ...listing(), error: { kind: "invalid_response", diagnosticText: "unreadable" } });
  expect(named(host, t("studioStorage.delete"))).toBeUndefined();
  expect(host.textContent).toContain("Couldn't read the answer.");
  show(listing());
  expect(named(host, t("studioStorage.delete"))).toBeUndefined();
  act(() => named(host, t("storage.sheet.remove", { name: "older" }))!.click());
  const fresh = session.state.peek().review!.request;
  act(() => { session.accept({ type: "preview", request: fresh, receipt: { ok: true, value: { kind: "remove", removable: true } } }); });
  act(() => named(host, t("studioStorage.delete"))!.click());
  expect(sent.map(attempt => attempt.action)).toEqual([{ kind: "remove", space: "older" }]);
 } finally { act(() => render(null, host)); host.remove(); opener.remove(); }
});

it("previews Shrink on opening and sends only another Revert preview on that choice's Retry", async () => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => call.command !== "index.shrink" });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 const tr = model.t.value;
 const answer = async (reply: () => void, visible: () => boolean) => {
  const seen = domPublication(host, visible);
  try { await act(async () => { reply(); }); await seen.promise; }
  finally { seen.dispose(); }
 };
 const preview = (revert: boolean) => t.request("index.shrink", call => call.selected_instance === "i1" &&
  (call.args as { dry_run?: boolean; revert?: boolean }).dry_run === true && (call.args as { revert?: boolean }).revert === revert);
 try {
  act(() => {
   model.insights.storage.value = published(readStorage({ db_bytes: 4096, logical_index_bytes: 1024 }));
   model.insights.index.value = published(readIndex({}));
   render(<OverlayHost><StoragePane model={model} /></OverlayHost>, host);
  });
  const shrink = preview(false);
  act(() => named(host, tr("res.cat.index"))!.click());
  const first = await shrink;
  await answer(() => t.ok(first.id, { dry_run: true, revert: false, state: "low_disk" }), () => host.querySelector("dialog [data-panel-row-id=run][data-row-selected=true]")?.textContent?.includes(tr("storage.cleanupIndexState.low_disk")) === true);
  expect(host.querySelector("dialog [data-panel-row-id=run][data-row-selected=true]")?.textContent).toContain(tr("storage.cleanupIndexState.low_disk"));
  const revert = preview(true);
  act(() => named(host, tr("storage.sheet.revert"))!.click());
  const failed = await revert;
  await answer(() => t.ok(failed.id, { dry_run: true, revert: true }), () => !!host.querySelector('[data-sheet-outcome="refused"]') && !!named(host, tr("action.retry")));
  expect(host.querySelector("dialog [data-panel-row-id=revert][data-row-selected=true]")).not.toBeNull();
  expect(host.querySelector(".work-sheet-confirmation:not([hidden])")).toBeNull();
  const retried = preview(true);
  act(() => named(host, tr("action.retry"))!.click());
  const retry = await retried;
  expect(retry.id).not.toBe(failed.id);
  expect(host.querySelector("dialog [data-panel-row-id=revert][data-row-selected=true]")).not.toBeNull();
  expect(host.querySelector(".work-sheet-confirmation:not([hidden])")).toBeNull();
  expect(t.calls("index.shrink").map(call => call.args)).toEqual([
   { dry_run: true, revert: false }, { dry_run: true, revert: true }, { dry_run: true, revert: true },
  ]);
  await answer(() => t.ok(retry.id, { dry_run: true, revert: true, state: "ready", requeue: "automatic" }), () => !!named(host, tr("storage.sheet.confirmRevert")));
  expect(named(host, tr("storage.sheet.confirmRevert"))).toBeDefined();
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});


it.each(["running", "shrink", "conversion ended", "paused", "auto history"])("checks Index review against action facts: %s", async scenario => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => call.command !== "index.shrink" });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 const tr = model.t.value;
 const running = scenario === "running" || scenario === "conversion ended";
 const publish = (done: number, loading = false, changes: Record<string, unknown> = {}) => {
  act(() => { model.insights.index.value = { ...published(readIndex({ done, shrink: running ? { phase: "copy" } : undefined, ...changes })), loading }; });
 };
 const observe = async (action: () => void, visible: () => boolean) => {
  const seen = domPublication(host, visible);
  try { await act(async () => { action(); }); await seen.promise; }
  finally { seen.dispose(); }
 };
 const label = tr(running ? "storage.cleanupIndexCancel" : "storage.sheet.startShrink");
 try {
  publish(1);
  act(() => {
   model.insights.storage.value = published(readStorage({ db_bytes: 4096, logical_index_bytes: 1024 }));
   render(<OverlayHost><StoragePane model={model} /></OverlayHost>, host);
  });
  const preview = t.request("index.shrink", call => (call.args as { dry_run?: boolean }).dry_run === true);
  act(() => named(host, tr("res.cat.index"))!.click());
  const first = await preview;
  publish(2, true);
  await observe(() => t.ok(first.id, { dry_run: true, revert: false, state: running ? "running" : "ready", conversion: running ? { phase: "copy" } : undefined, added_vector_payload_bytes: 2048 }), () => !!named(host, label));
  const action = named(host, label)!;
  publish(3);
  publish(4);
  expect(named(host, label)).toBe(action);
  expect(t.calls("index.shrink")).toHaveLength(1);
  if (scenario === "running" || scenario === "shrink") {
   const sent = t.request("index.shrink", call => (call.args as { cancel?: boolean }).cancel === running);
   act(() => { action.click(); action.click(); });
   const dispatch = await sent;
   expect(t.calls("index.shrink").map(call => call.args)).toEqual([{ dry_run: true, revert: false }, { revert: false, cancel: running }]);
   if (running) {
    publish(5, false, { shrink: undefined });
    const refusal = "The conversion already finished";
    await observe(() => t.ownerError(dispatch.id, "invalid_state", refusal), () => host.querySelector('[data-sheet-outcome="refused"]')?.textContent?.includes("This can't be done right now.") === true);
    expect(host.querySelector('[data-panel-row-id="index"]')?.textContent).not.toContain(refusal);
    expect(named(host, label)).toBeUndefined();
   }
  } else {
   publish(5, false, scenario === "paused" ? { paused: true } : scenario === "auto history" ? { auto_history: true } : { shrink: undefined });
   expect(named(host, label)).toBeUndefined();
   expect(named(host, tr("action.retry"))).toBeDefined();
   publish(6);
   expect(named(host, label)).toBeUndefined();
   expect(t.calls("index.shrink")).toHaveLength(1);
  }
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("opens zero-byte scratch diagnostics from the Storage row without a cleanup action", async () => {
 const f = await fixtureModel({ desktop: true });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 try {
  act(() => {
   model.insights.storage.value = published(readStorage({ db_bytes: 4096, scratch: { installer: { bytes: 0, omitted_items: 2, failures: [{}] } } }));
   render(<OverlayHost><StoragePane model={model} /></OverlayHost>, host);
  });
  const opener = host.querySelector<HTMLButtonElement>("[data-panel-row-id=installer] > button")!;
  expect(opener.querySelector("[data-storage-size]")?.textContent).toBe("0 B");
  act(() => opener.click());
  const dialog = host.querySelector("dialog[open]")!;
  expect(dialog.querySelector("[data-sheet-part=facts]")?.textContent).toContain(model.t.value("storage.sheet.omittedItems") + "2");
  expect(dialog.querySelector("footer")?.hidden).toBe(true);
  expect(t.calls("storage.collect")).toHaveLength(0);
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("shows closed Index conversion state only from the retained catalogue", async () => {
 const f = await fixtureModel({ desktop: true });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 const row = () => host.querySelector('[data-panel-row-id=index] .panel-storage-fact')?.textContent;
 try {
  act(() => {
   model.insights.storage.value = published(readStorage({ db_bytes: 4096, logical_index_bytes: 1024 }));
   model.insights.index.value = published(readIndex({ shrink: { phase: "copy", error: null } }));
   render(<OverlayHost><StoragePane model={model} /></OverlayHost>, host);
  });
  expect(row()).toBe(model.t.value("storage.cleanupIndexState.running"));
  act(() => { model.insights.indexChanged(); });
  expect(qualifiedResource(model.insights.index.peek())).toBeUndefined();
  expect(row()).toBe(model.t.value("storage.cleanupIndexState.running"));
  act(() => { model.insights.index.value = published(readIndex({ shrink: { phase: "copy", error: { code: "disk" } } })); });
  expect(row()).toBe(model.t.value("storage.cleanupIndexState.failed"));
  act(() => { model.insights.index.value = published(readIndex({})); });
  expect(row()).toBeUndefined();
  expect(t.calls("index.shrink")).toHaveLength(0);
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("shows Index Reading, offers catalogue Retry on refusal and never previews an unread catalogue", () => {
 const host = document.body.appendChild(document.createElement("div"));
 const opener = document.body.appendChild(document.createElement("button"));
 const t = translator("en"), session = new StorageReviewSession(), retry = vi.fn();
 const opening = { opener, close() {} };
 const port = { owner: {}, session, t, available: true, qualifies: (read: ReadState<unknown>) => qualifiedResource(read) !== undefined, send: vi.fn() };
 const reading: ReadState<ReturnType<typeof readIndex>> = { loading: true, value: undefined, readAt: undefined, error: undefined };
 const draw = (catalogue: typeof reading) => act(() => render(<OverlayHost><StorageIndexReviewView locale="en" port={port} catalogue={catalogue} opening={opening} retryCatalogue={retry} /></OverlayHost>, host));
 try {
  draw(reading);
  expect(host.textContent).toContain(t("common.loading"));
  expect(session.state.peek().review).toBeUndefined();
  draw({ ...reading, loading: false, error: { kind: "invalid_response", diagnosticText: "catalogue refused" } });
  expect(host.textContent).toContain("Couldn't read the answer.");
  act(() => named(host, t("action.retry"))!.click());
  expect(retry).toHaveBeenCalledOnce();
  expect(session.state.peek().review).toBeUndefined();
 } finally { act(() => render(null, host)); host.remove(); opener.remove(); }
});
