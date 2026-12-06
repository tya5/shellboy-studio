// @vitest-environment happy-dom
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "preact";
import { ShellboyData, WebSocketTransport, type CacheFact } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { AppModel, noPending } from "../../../ui-core/src";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { expect, it } from "vitest";
import { MemoryPane, StoragePane } from "../screens/Resources";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { act } from "preact/test-utils";
import { signalArrival } from "../../../test-support/signal-arrival";
import { settle } from "../../../data/test/harness";

const cache = (name: string, retained: number | undefined, reason?: string): CacheFact => ({
 name, retained, reason, limit: 64 * 1024, entries: undefined, unit: undefined, live: undefined, pinned: undefined,
});
const noUiOwner = "UI cache owner is not available";
const ownerCaches = [cache("attachment", 0), cache("replay", 56 * 1024)];
const missingUiCaches = [cache("body", undefined, noUiOwner), cache("layout", undefined, noUiOwner)];

it.each([
 { name: "serve", caches: [...missingUiCaches, ...ownerCaches] },
 { name: "TUI", caches: [cache("body", 1024), cache("layout", 2048), ...ownerCaches] },
 { name: "another unavailable reason", caches: [cache("body", undefined, "UI cache accounting failed"), ...ownerCaches] },
 { name: "all caches omitted", caches: missingUiCaches },
] as const)("renders accepted cache facts for $name", ({ name, caches }) => {
 const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("Memory view must not connect"); } });
 const data = new ShellboyData({ transport, retainedBudget: new RetainedBudget() });
 const model = new AppModel({ data, pending: noPending, scheduler: idleScheduler });
 const host = document.body.appendChild(document.createElement("div"));
 const show = (caches: readonly CacheFact[]) => act(() => {
  model.insights.memory.value = { loading: false, value: { caches: [...caches], metrics: [{ name: "rss", bytes: 1024, reason: undefined }], platform: undefined, observedAt: undefined, accounting: undefined }, error: undefined };
  render(<MemoryPane model={model} />, host);
 });
 try {
  show(caches);
  const t = model.t.value;
  const section = host.querySelector(`section[aria-label="${t("res.caches")}"]`);
  expect(host.querySelector(`section[aria-label="${t("res.memory")}"]`)?.textContent).toContain("1 KiB");
  if (name === "all caches omitted") {
   expect(section).toBeNull();
   return;
  }
  expect(section).not.toBeNull();
  const meter = (name: string, used: number) => section!.querySelector(`[role="meter"][aria-label="${t("res.cacheAria", { name, used, limit: 65536 })}"]`);
  expect(meter(t("res.cache.attachment"), 0)?.getAttribute("aria-valuemax")).toBe("65536");
  expect(meter(t("res.cache.replay"), 56 * 1024)).not.toBeNull();
  if (name === "serve") {
   expect(host.textContent).not.toContain(t("res.cache.body"));
   expect(host.textContent).not.toContain(t("res.cache.layout"));
   // Reporting absent UI caches must render the same text as not reporting them at all.
   const withAbsentCaches = host.textContent;
   show(ownerCaches);
   expect(host.textContent).toBe(withAbsentCaches);
  } else if (name === "TUI") {
   expect(meter(t("res.cache.body"), 1024)).not.toBeNull();
   expect(meter(t("res.cache.layout"), 2048)).not.toBeNull();
  } else {
   expect(section!.textContent).toContain(t("res.cache.body"));
   expect(section!.textContent).toContain(t("common.notReported"));
  }
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each(["unsupported", "invalid_response", "disconnected"] as const)("renders a stable localized cache card for %s without changing owner state", async issue => {
 for (const lang of ["en", "ja"] as const) {
  const f=await fixtureModel();const host=document.createElement("div");document.body.append(host);
  try {
   f.model.lang.value=lang;
   f.model.insights.memory.value={loading:false,value:undefined,error:issue === "unsupported"
     ? {kind:"owner",code:"invalid_argument",message:"synthetic",details:{reason:"unknown_field",name:"memory",command:"status"}}
     : {kind:issue === "disconnected" ? "connection_lost" : "invalid_response",message:"synthetic"}};
   f.model.insights.bridge.value={loading:false,value:{rssBytes:1024,reason:undefined},error:undefined};
   const ownerBefore=f.model.data.owner.peek();
   render(<MemoryPane model={f.model}/>,host);
   const memory=host.querySelector('.meters[data-memory-cache-cards]');
   const card=memory?.querySelector('.meters .meter');
   expect(memory).not.toBeNull();expect(card).not.toBeNull();
   expect(card?.querySelector('.meter-text span')?.textContent).toBe(f.model.t.value('res.caches'));
   expect(card?.querySelector('.meter-text .caption')?.textContent).toBe(f.model.t.value(`res.memory.${issue}`));
   expect(card?.querySelector('[role="meter"]')).toBeNull();
   const bridge=[...host.querySelectorAll('section')].find(section=>section.getAttribute('aria-label')===f.model.t.value('res.bridge'));
   expect(bridge).not.toBeNull();expect(bridge?.textContent).toContain("1 KiB");
   expect(f.model.data.owner.peek()).toBe(ownerBefore);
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
  expect(host.querySelector('[role="status"]')?.textContent).toContain(f.model.t.value("res.memory.unsupported"));
  expect(host.querySelector('[role="status"]')?.textContent).toContain(f.model.t.value("res.memory.readFailedStale"));
  expect(cacheSection.textContent).toContain("56 KiB");
 } finally {render(null,host);host.remove();f.model.dispose();f.data.stop();}
});


it("renders one localized first-failure Meter without stale-value wording or raw transport text", async () => {
 const f=await fixtureModel();const host=document.createElement("div");document.body.append(host);
 try {
  f.model.lang.value="ja";
  f.model.insights.memory.value={loading:false,value:undefined,error:{kind:"busy",message:"PRIVATE TRANSPORT DETAIL"}};
  render(<MemoryPane model={f.model}/>,host);
  const cards=host.querySelectorAll('.meters[data-memory-cache-cards] .meter');
  expect(cards).toHaveLength(1);
  expect(cards[0]?.textContent).toContain(f.model.t.value("res.memory.readFailed"));
  expect(host.textContent).not.toContain("PRIVATE TRANSPORT DETAIL");
  expect(host.textContent).not.toContain(f.model.t.value("res.memory.readFailedStale"));
 } finally {render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("keeps the global owner connected when only the memory status operation is unsupported", async () => {
 const f=await fixtureModel({configure(db){const answer=db.answer.bind(db);db.answer=call=>call.command==="status"&&(call.args as {memory?:boolean}).memory?{ok:false,code:"invalid_argument",message:"unsupported memory field",details:{reason:"unknown_field",name:"memory",command:"status",request_may_have_been_applied:false}}:answer(call);}});
 try {
  const before=f.model.data.owner.peek();expect(before.state).toBe("connected");
  f.model.insights.refreshRead("memory");await settle(f.t,f.db);
  expect(f.model.insights.memory.peek().error).toMatchObject({kind:"owner",code:"invalid_argument"});
  expect(f.model.data.owner.peek()).toBe(before);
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
  const ownerBefore = f.model.data.owner.peek();
  f.model.applyRoute({ view: "analytics", section: "memory" }); await settle(f.t, f.db);
  render(<MemoryPane model={f.model} />, host);
  const card = host.querySelector("[data-memory-cache-cards] .meter")!;
  expect(card.textContent).toContain(lang === "en" ? "Core is busy." : "Core が処理中です。");
  expect(card.textContent).not.toContain("PRIVATE TRANSPORT DETAIL");
  expect(f.model.data.owner.peek()).toBe(ownerBefore);
  const before = calls().length;
  const bridgeBefore = f.t.calls("bridge.memory").length;
  f.model.applyRoute({ view: "analytics", section: "memory" }); await settle(f.t, f.db);
  expect(calls()).toHaveLength(before);
  const retry = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent === f.model.t.value("convo.retryLoad"));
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
  expect(text).toBe("Code: io_failed Couldn't read this: Storage facts unavailable Next action: Inspect the owner log before retrying. Operation ID: storage-receipt");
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
  const fact = (label: string) => [...host.querySelectorAll("dt")].find(node => node.textContent === label)?.nextElementSibling?.textContent;
  expect(host.textContent).toContain(`${t("res.db")} 16 KiB`);
  expect(host.textContent).toContain(`${t("res.logicalSubtotal")} 8 KiB`);
  expect(fact(t("res.overhead"))).toContain(`${t("res.reusable")}: 2 KiB`);
  expect(host.textContent).toContain(`${t("res.thresholdLimit")}: 20 KiB`);
  expect(fact(t("res.minimumFree"))).toBe("4 KiB");
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});


it("confirms raw cleanup in place and shows the accepted collection result", async () => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => call.command !== "storage.collect" && call.command !== "storage.status" });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label)!;
 const storage = () => t.request("storage.status", call => call.selected_instance === undefined);
 try {
  const initial = storage();
  model.insights.refreshRead("storage");
  const read = await initial;
  const accepted = signalArrival(() => model.insights.storage.value.value?.reclaimableBytes);
  try { await act(async () => {
   t.ok(read.id, { db_bytes: 8192, logical_raw_bytes: 4096, reclaimable_bytes: 2048, reclaimable_is_lower_bound: true });
   await accepted.promise;
   render(<StoragePane model={model} />, host);
  }); } finally { accepted.dispose(); }
  const confirm = "Collect expired output";
  expect(button(confirm).closest("[hidden]")).not.toBeNull();
  act(() => button("Review expired output").click());
  expect(host.textContent).toContain("Amount Core reports as reclaimable (lower bound): 2 KiB");
  const collect = t.request("storage.collect", call => call.selected_instance === "i1" && (call.args as { category?: string }).category === "raw");
  act(() => button(confirm).click());
  expect(button(confirm).disabled).toBe(true);
  const receipt = await collect;
  const output = domPublication(host, () => host.textContent?.includes("Output records collected: 3.") === true);
  try { await act(async () => { t.ok(receipt.id, { raw_bytes_collected: 1024, nodes_tombstoned: 3, deferred: true }); }); await output.promise; }
  finally { output.dispose(); }
  expect(host.textContent).toContain("Raw output Core collected: 1 KiB");
  expect(host.textContent).toContain("Core deferred some reclamation work.");
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("consults through an ordinary message to the new Thread using accepted storage facts", async () => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => !["storage.status", "thread.create", "message.send"].includes(call.command) });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 try {
  const read = t.request("storage.status", call => call.selected_instance === undefined);
  model.insights.refreshRead("storage");
  const receipt = await read;
  const accepted = signalArrival(() => model.insights.storage.value.value?.dbBytes);
  try { await act(async () => {
   t.ok(receipt.id, { db_bytes: 8192, logical_raw_bytes: 1024 });
   await accepted.promise;
   render(<StoragePane model={model} />, host);
  }); } finally { accepted.dispose(); }
  const input = host.querySelector("input")!;
  act(() => { input.value = "Free disk space"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const created = t.request("thread.create", call => call.selected_instance === "i1" && !(call.args as { parent_thread_id?: string }).parent_thread_id);
  const sent = t.request("message.send", call => call.selected_instance === "i1" && (call.args as { thread_id?: string }).thread_id === "consult");
  const form = input.form!;
  act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const create = await created;
  await act(async () => { t.ok(create.id, { ...f.db.details.lead, thread_id: "consult" }); await sent; });
  const message = await sent;
  const { text } = message.args as { text: string };
  expect(text).toContain("Free disk space");
  expect(text).toContain(`${model.t.value("res.cat.raw")}: 1024 B`);
  expect(text).toContain("Per-Thread sizes: unknown; none measured.");
  expect(text).toContain("ask me before anything destructive");
  const opened = signalArrival(() => {
   const route = model.route.value;
   return route.view === "conversation" && route.threadId === "consult" ? route : undefined;
  });
  try { await act(async () => { t.ok(message.id, { thread_id: "consult", message_id: "consult-message" }); await opened.promise; }); }
  finally { opened.dispose(); }
  expect(model.route.value).toMatchObject({ view: "conversation", threadId: "consult" });
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("expires a retained index preview when Core publishes another catalogue for the same owner", async () => {
 const f = await fixtureModel({ desktop: true, ownerResponds: call => !["index.status", "index.remove"].includes(call.command) });
 const { model, t } = f;
 const host = document.body.appendChild(document.createElement("div"));
 const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
 const status = () => t.request("index.status", call => call.selected_instance === undefined);
 const accept = async (id: number, spaces: unknown[], partial = false) => {
  const published = signalArrival(() => {
   const current = model.insights.index.value;
   return !current.loading && current.value?.truncated === partial ? current : undefined;
  });
  try { await act(async () => { t.ok(id, { spaces, spaces_truncated: partial }); await published.promise; }); }
  finally { published.dispose(); }
 };
 try {
  const initial = status();
  act(() => model.navigate({ view: "analytics", section: "storage" }));
  const space = { space_id: "older", retained_remove_with: "index remove older" };
  await accept((await initial).id, [space]);
  act(() => render(<StoragePane model={model} />, host));
  act(() => button("Review retained indexes")!.click());
  const preview = t.request("index.remove", call => call.selected_instance === "i1" && (call.args as { space_id?: string; dry_run?: boolean }).space_id === "older" && (call.args as { dry_run?: boolean }).dry_run === true);
  act(() => button("older")!.click());
  const p = await preview;
  const committed = domPublication(host, () => host.textContent?.includes("Vector payload in the preview: 2 KiB") === true);
  try { await act(async () => { t.ok(p.id, { space_id: "older", dry_run: true, removable: true, vector_payload_bytes_freed: 2048 }); }); await committed.promise; }
  finally { committed.dispose(); }
  expect(button("Remove this index")?.disabled).toBe(false);
  const next = status();
  act(() => t.push({ t: "changed", thread_ids: [], list: false, config_changed: false, index_changed: true }));
  await accept((await next).id, [], true);
  expect(button("Remove this index")).toBeUndefined();
  expect(host.textContent).toContain("Core reported only part of the index catalogue");
  expect(host.textContent).not.toContain("No removable candidates");
  expect(t.calls("index.remove")).toHaveLength(1);
 } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});
