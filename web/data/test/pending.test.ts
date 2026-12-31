import { RetainedBudget } from "../src/retained-budget";
import { effect } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import { ShellboyData } from "../src/store";
import { Cancel } from "../src/operations";
import { HumanInbox, HUMAN_PAGE_LIMIT, HUMAN_RETAINED, questionActable } from "../src/human-inbox";
import { FakeTransport, connected, flush, pendingReply, summary } from "./harness";

/** Every owner Studio can connect to offers the named request fence (Studio issue 620). */
const fenced = { ...connected, info: { ...(connected.state === "connected" ? connected.info : {}), capabilities: ["events.named_request_fence"] } } as typeof connected;
const ownerB = { ...fenced, info: { ...(fenced.state === "connected" ? fenced.info : {}), instance_id: "owner-b" } } as typeof connected;

async function fixture(owner: typeof connected = fenced) {
  const t = new FakeTransport(); let seq = 0;
  // #96 row reads (active `status`, `thread.list(thread_ids)`) and the #126 Archive band page are not under test here; answer them so they free their slots.
  t.onCall = c => { if (c.command === "status" || (c.command === "thread.list" && ((c.args as { thread_ids?: string[] }).thread_ids || (c.args as { archived?: string }).archived === "only"))) queueMicrotask(() => { if (t.handlers) t.ok(c.id, { items: [] }); }); };
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t, newId: () => `uuid-${++seq}` });
  // The Cancel of each human-page read, as the shared page owner hands it to the operation.
  const reads: Cancel[] = []; const humanPage = data.operations.namedHumanPage.bind(data.operations);
  data.operations.namedHumanPage = (cursor, read) => { if (read?.cancel) reads.push(read.cancel); return humanPage(cursor, read); };
  // The App holds the human questions' named demand while it is mounted.
  const inbox = new HumanInbox(data); const unobserve = inbox.observe(); const list = data.trackThreadList(); data.start(); t.open();
  t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/synthetic", owner });
  await flush(); t.ok(t.calls("thread.list").find(c => !(c.args as Record<string, unknown>).awaiting)!.id, { items: [] }); await flush();
  const close = () => { unobserve(); inbox.close(); list.close(); data.stop(); };
  return { t, data, inbox, close, lastRead: () => reads.at(-1)! };
}
const human = (id: string, thread = "a") => ({ message_id: id, thread_id: thread, asked_by: thread, sender: { kind: "model", thread_id: thread }, recipient: { kind: "name", name: "human" }, excerpt: `Question ${id}`, created_at: "2026-01-01T00:00:00Z" });
const replyResult = (call: { args?: unknown }) => {
  const args = call.args as { message_id: string };
  return { message_id: `answer-${args.message_id}`, reply_to: args.message_id };
};
async function fill(f: Awaited<ReturnType<typeof fixture>>, cursor?: string) {
  const list = f.t.calls("message.list").at(-1)!;
  expect(list.args).toEqual({ to: "human", limit: HUMAN_PAGE_LIMIT, reply_state: "awaiting", ...(cursor ? { cursor } : { include_change_cursor: true }) });
  f.t.ok(list.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
}
describe("bounded named reply inbox", () => {
  it("reads no question again and no Thread details on a list hint (Studio issue 620)", async () => {
    const f = await fixture();
    try {
      await fill(f);
      const before = f.t.calls("message.list").length;
      f.t.push({ t: "changed", thread_ids: ["unrelated-thread"], list: true, config_changed: false });
      await flush();
      expect(f.t.calls("message.list")).toHaveLength(before);
      expect(f.t.calls("thread.get")).toHaveLength(0);
      expect(f.inbox.items.value.map(item => item.id)).toEqual(["h"]);
    } finally { f.close(); }
  });
  it.each([0, 1500])("reads two cross-Thread pages and no Thread details with %i known Threads", async count => {
    const f = await fixture();
    try {
      await fill(f);
      const more = f.inbox.more(); await flush(); await fill(f, "next-key"); await more;
      expect(f.t.calls("message.list")).toHaveLength(2);
      expect(f.t.calls("thread.get")).toHaveLength(0);
    } finally { f.close(); }
  });
  it("cancels one displayed human question, which waits for the read its reply starts and closes on its page", async () => {
    const f = await fixture();
    try {
      await fill(f);
      expect((await f.inbox.cancel("other")).ok).toBe(false);
      const canceled = f.inbox.cancel("h");
      const call = f.t.calls("message.cancel")[0]!;
      expect(call.args).toEqual({ message_ids: ["h"] });
      f.t.ok(call.id, { items: [{ message_id: "h", outcome: "cancelled", archive_draft_id: "archive-h" }] });
      expect((await canceled).ok).toBe(true); await flush();
      expect(f.inbox.items.value.map(row => row.id)).toEqual(["h"]);
      expect(f.inbox.actions.value.get("h")).toEqual({ waiting: true });
      const refresh = f.t.calls("message.list");
      expect(refresh).toHaveLength(2);
      f.t.ok(refresh[1]!.id, { items: [] }); await flush();
      expect(f.inbox.items.value).toEqual([]);
      expect(f.inbox.actions.value.size).toBe(0);
    } finally { f.close(); }
  });
  it("reads only its named page, preserves creation time and keysets", async () => {
    const f = await fixture(); await fill(f);
    expect(f.inbox.items.value).toEqual([{ id: "h", threadId: "a", sender: human("h").sender, question: "Question h", askedAt: "2026-01-01T00:00:00Z" }]);
    expect(f.t.calls("thread.get")).toHaveLength(0);
    const more = f.inbox.more(); await flush(); await fill(f, "next-key"); await more;
    expect(f.t.calls("message.list")).toHaveLength(2);
    expect(f.t.calls("thread.get")).toHaveLength(0);
    f.close();
  });
  it("never sends reply for an unrelated/Thread duty, and sends one reply for a double click", async () => {
    const f = await fixture(); await fill(f);
    expect((await f.inbox.answer("q", "no")).ok).toBe(false);
    const first = f.inbox.answer("h", "answer"), duplicate = f.inbox.answer("h", "answer"); await flush();
    expect(f.t.calls("message.reply")).toHaveLength(1);
    const reply = f.t.calls("message.reply")[0]!; expect(reply.args).toEqual({ message_id: "h", text: "answer" });
    f.t.ok(reply.id, replyResult(reply)); await first; await flush(); expect(f.t.calls("message.list")).toHaveLength(2); f.t.ok(f.t.calls("message.list")[1]!.id, { items: [] }); await flush();
    // One send in flight per question: the second press sends nothing (Studio issue 602).
    expect((await first).ok).toBe(true); expect((await duplicate).ok).toBe(false); expect(f.inbox.items.value).toEqual([]); f.close();
  });
  it("reports expired cursors instead of silently scanning/restarting, keeps the loaded questions, and cancels on close", async () => {
    const f = await fixture(); await fill(f); const more = f.inbox.more(); await flush();
    const list = f.t.calls("message.list").at(-1)!; f.t.ownerError(list.id, "cursor_expired"); await more;
    expect(f.inbox.error.value).toMatchObject({ code: "cursor_expired" }); expect(f.inbox.items.value.map(i => i.id)).toEqual(["h"]);
    expect(f.inbox.hasMore.value).toBe(false); expect(f.t.calls("message.list")).toHaveLength(2); f.close();
  });
});

it("invalidates a stale read before it can publish, keeps unrelated list facts and cancels reads on shutdown", async () => {
  const f = await fixture(); const before = f.data.threadList.value;
  const call = f.t.calls("message.list").at(-1)!;
  f.inbox.close(); await flush(); expect(f.t.cancels()).toContain(call.id);
  f.t.ok(call.id, { items: [summary("unrelated")] }); await flush();
  expect(f.inbox.items.value).toEqual([]); expect(f.data.threadList.value).toEqual(before); f.close();
});

it("fails loud for oversized pages without scanning detail records", async () => {
  const f = await fixture(); const call = f.t.calls("message.list").at(-1)!;
  f.t.ok(call.id, { items: Array.from({ length: HUMAN_PAGE_LIMIT + 1 }, (_, i) => summary(String(i))) }); await flush();
  expect(f.inbox.error.value?.kind).toBe("invalid_response"); expect(f.t.calls("thread.get")).toHaveLength(0); f.close();
});

it("retains displayed questions during same-owner list invalidation and failed reread", async () => {
  const f = await fixture(); await fill(f); const previous = f.inbox.items.value;
  expect(f.inbox.items.value).toBe(previous);
  const call = await reread(f);
  f.t.ownerError(call.id,"temporarily_unavailable"); await flush();
  expect(f.inbox.items.value).toBe(previous); expect(f.inbox.error.value).toBeDefined(); f.close();
});

const humanCalls = (f: Awaited<ReturnType<typeof fixture>>) => f.t.calls("message.list");
/** Retry reads the list again; a list hint no longer does (Studio issue 620). */
async function reread(f: Awaited<ReturnType<typeof fixture>>) {
  f.inbox.retry();
  await flush(); return humanCalls(f).at(-1)!;
}
it("replaces only a complete page, applies changed same-ID content and canonical order, accepts empty success", async () => {
  const f = await fixture(); await fill(f); const previous = f.inbox.items.value;
  const page = await reread(f); expect(f.inbox.items.value).toBe(previous); expect(f.inbox.loading.value).toBe(true);
  f.t.ok(page.id,{ items:[human("z"),{...human("h"),excerpt:"Updated h"}] }); await flush();
  expect(f.inbox.items.value.map(x => x.id)).toEqual(["z","h"]); expect(f.inbox.items.value[1]!.question).toBe("Updated h"); expect(f.inbox.loading.value).toBe(false);
  const empty = await reread(f); f.t.ok(empty.id,{items:[]}); await flush(); expect(f.inbox.items.value).toEqual([]); expect(f.inbox.stale.value).toBe(false); f.close();
});
it("page error retains prior page and cancel is not an empty success", async () => {
  const f = await fixture(); await fill(f); const previous=f.inbox.items.value;
  const call=await reread(f); f.t.ownerError(call.id,"read_failed"); await flush(); expect(f.inbox.items.value).toBe(previous); expect(f.inbox.stale.value).toBe(true);
  const next=await reread(f); f.lastRead().cancel(); await flush(); expect(f.t.cancels()).toContain(next.id);
  expect(f.inbox.loading.value).toBe(false); expect(f.inbox.error.value).toMatchObject({ code: "read_failed" });
  f.t.ok(next.id,{items:[]}); await flush(); expect(f.inbox.items.value).toBe(previous); f.close();
});
it.each(["B","ABA","disconnect"])("revokes owner-scoped actions immediately, keeps the rows and ignores a late same-ID response after %s",async transition=>{
  const f=await fixture(); await fill(f); const previous=f.inbox.items.value; const call=await reread(f);
  if(transition==="disconnect") f.t.drop();
  else { f.t.push({ t: "owner", event: "connected", owner: ownerB }); if(transition==="ABA") f.t.push({ t: "owner", event: "connected", owner: connected }); }
  expect(f.inbox.items.value).toBe(previous); expect((await f.inbox.answer("h","forbidden")).ok).toBe(false); expect(f.t.calls("message.reply")).toHaveLength(0);
  f.t.ok(call.id,{items:[summary("a")]}); await flush(); expect(f.inbox.items.value).toBe(previous); f.close();
});

it.each(["loading","success","error","finally"])("synchronous %s subscriber owner transition cannot revive old page/next detail",async boundary=>{
  const f=await fixture(); await fill(f); let once=false; let shown: unknown;
  const stop=effect(()=>{
    const loading=f.inbox.loading.value,items=f.inbox.items.value,error=f.inbox.error.value;
    const hit=boundary==="loading" ? loading : boundary==="success" ? items.some(x=>x.question==="new") : boundary==="error" ? !!error : !loading && items.some(x=>x.question==="new");
    if(!once && hit){once=true;shown=items;f.t.push({ t: "owner", event: "connected", owner: ownerB });}
  });
  try{
    const count=f.t.calls("thread.get").length; const page=await reread(f);
    if(boundary==="error"){f.t.ownerError(page.id,"test_error");await flush();}
    else if(boundary!=="loading"){f.t.ok(page.id,{items:[{...human("h"),excerpt:"new"}]});await flush();}
    // The rows shown at the transition stay; nothing of the old read reaches them afterwards.
    expect(once).toBe(true); expect(f.inbox.items.value).toBe(shown); expect(f.t.calls("thread.get")).toHaveLength(count);
    expect((await f.inbox.answer("h","not current")).ok).toBe(false); expect(f.t.calls("message.reply")).toHaveLength(0);
  }finally{stop();f.close();}
});
it("observes disconnect/unknown then same owner within synchronous subscriber as a new epoch",async()=>{
  const f=await fixture();await fill(f);let once=false;
  const stop=effect(()=>{if(!once&&f.inbox.loading.value){once=true;f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/synthetic",owner:connected});}});
  const previous=f.inbox.items.value;
  try{await reread(f);expect(once).toBe(true);expect(f.inbox.items.value).toBe(previous);expect((await f.inbox.answer("h","no")).ok).toBe(false);expect(f.t.calls("message.reply")).toHaveLength(0);}finally{stop();f.close();}
});

it.each(["loading","success","error","finally"].flatMap(boundary=>["B","ABA","unknownSame","unchanged"].map(transition=>({boundary,transition}))))("AW1/R1 $boundary x $transition preserves only current owner facts",async({boundary,transition})=>{
 const f=await fixture();await fill(f);let hit=false;let shown:unknown;
 const stop=effect(()=>{
  const loading=f.inbox.loading.value,items=f.inbox.items.value,error=f.inbox.error.value;
  const ready=boundary==="loading"?loading:boundary==="success"?items.some(i=>i.question==="updated"):boundary==="error"?!!error:!loading&&items.some(i=>i.question==="updated");
  if(hit||!ready)return;hit=true;shown=items;
  if(transition==="B")f.t.push({ t: "owner", event: "connected", owner: ownerB });
  else if(transition==="ABA"){f.t.push({t:"owner",event:"restarted",owner:ownerB});f.t.push({t:"owner",event:"restarted",owner:connected});}
  else if(transition==="unknownSame"){f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/synthetic",owner:connected});}
 });
 try{
  const previous=f.inbox.items.value;const page=await reread(f);
  if(boundary!=="loading"){
   if(boundary==="error")f.t.ownerError(page.id,"test_failure");
   else{f.t.ok(page.id,{items:[{...human("h"),excerpt:"updated"}]});}
  }
  await flush();expect(hit).toBe(true);
  if(transition!=="unchanged"){expect(f.inbox.items.value).toBe(shown);expect((await f.inbox.answer("h","not current")).ok).toBe(false);expect(f.t.calls("message.reply")).toHaveLength(0);}
  else if(boundary==="loading"||boundary==="error")expect(f.inbox.items.value).toBe(previous);
  else expect(f.inbox.items.value[0]!.question).toBe("updated");
 }finally{stop();f.close();}
});
it("coalesces Retry during a page reread and keeps loadingMore specific to append", async () => {
  const f = await fixture(); await fill(f);
  expect(f.inbox.loadingMore.value).toBe(false);
  const previous = f.inbox.items.value;
  const first = await reread(f);
  expect(f.inbox.loading.value).toBe(true);
  expect(f.inbox.loadingMore.value).toBe(false);
  for (let i = 0; i < 3; i++) {
    f.inbox.retry();
    await flush();
  }
  expect(humanCalls(f)).toHaveLength(2);
  expect(f.inbox.items.value).toBe(previous);
  f.t.ok(first.id, { items: [human("h2"), human("h")], next_cursor: "next-key" }); await flush();
  expect(humanCalls(f)).toHaveLength(3);
  expect(f.inbox.items.value.map(item => item.id)).toEqual(["h2", "h"]);
  expect(f.inbox.loading.value).toBe(true);
  expect(f.inbox.loadingMore.value).toBe(false);
  const rerun = humanCalls(f).at(-1)!;
  f.t.ok(rerun.id, { items: [human("h2"), human("h")], next_cursor: "next-key" }); await flush();
  expect(f.inbox.loading.value).toBe(false);
  expect(f.inbox.items.value.map(item => item.id)).toEqual(["h2", "h"]);

  const more = f.inbox.more(); await flush();
  expect(f.inbox.loadingMore.value).toBe(true);
  const append = humanCalls(f).at(-1)!;
  f.t.ok(append.id, { items: [human("h3")] }); await more;
  expect(f.inbox.loadingMore.value).toBe(false);
  expect(f.inbox.items.value.map(item => item.id)).toEqual(["h2", "h", "h3"]);
  f.close();
});

it("same-session refresh notification reentry is finite and does not erase current page",async()=>{
 const f=await fixture();await fill(f);const previous=f.inbox.items.value;let once=false;
 const stop=effect(()=>{if(!once&&f.inbox.loading.value)once=true;});
 try{await reread(f);expect(once).toBe(true);expect(f.inbox.items.value).toBe(previous);expect(humanCalls(f).length).toBeLessThanOrEqual(3);}finally{stop();f.close();}
});

it("revokes old-page action qualification before owner reset cancellation callbacks",async()=>{
 const f=await fixture();await fill(f);await reread(f);
 const cancel=f.lastRead();
 let answer:ReturnType<typeof f.inbox.answer>|undefined;
 cancel.add(()=>{answer=f.inbox.answer("h","old-page callback");});
 f.t.push({ t: "owner", event: "connected", owner: ownerB });await flush();
 expect(answer).toBeDefined();expect(f.t.calls("message.reply")).toHaveLength(0);expect((await answer!).ok).toBe(false);f.close();
});

it.each(["B","ABA","unknownSame","moved"])("cancelcallback answer admission is zero across %s",async transition=>{
 const f=await fixture();await fill(f);await reread(f);
 let result:ReturnType<typeof f.inbox.answer>|undefined;
 f.lastRead().add(()=>{result=f.inbox.answer("h","old callback");expect(f.t.calls("message.reply")).toHaveLength(0);});
 if(transition==="B")f.t.push({ t: "owner", event: "connected", owner: ownerB });
 else if(transition==="ABA"){f.t.push({t:"owner",event:"restarted",owner:ownerB});f.t.push({t:"owner",event:"restarted",owner:connected});}
 else if(transition==="unknownSame"){f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/synthetic",owner:connected});}
 else {f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/other",owner:connected});}
 await flush();expect(result).toBeDefined();expect((await result!).ok).toBe(false);expect(f.t.calls("message.reply")).toHaveLength(0);f.close();
});
it("same-session stale page remains authorized rather than globally disabling replies",async()=>{
 const f=await fixture();await fill(f);
 const answer=f.inbox.answer("h","same scope");expect(f.t.calls("message.reply")).toHaveLength(1);
 f.t.ok(f.t.calls("message.reply")[0]!.id,replyResult(f.t.calls("message.reply")[0]!));await flush();
 const call=humanCalls(f).at(-1)!;f.t.ok(call.id,{items:[]});await flush();expect((await answer).ok).toBe(true);f.close();
});
it.each(["B","ABA","unknownSame","moved"])("a late answer after %s waits for the current scope's first read that begins after it",async transition=>{
 const f=await fixture();await fill(f);const answer=f.inbox.answer("h","original");const reply=f.t.calls("message.reply")[0]!;
 if(transition==="B")f.t.push({ t: "owner", event: "connected", owner: ownerB });
 else if(transition==="ABA"){f.t.push({t:"owner",event:"restarted",owner:ownerB});f.t.push({t:"owner",event:"restarted",owner:connected});}
 else if(transition==="unknownSame"){f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/synthetic",owner:connected});}
 else {f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/other",owner:connected});}
 await flush();const count=humanCalls(f).length;const shown=f.inbox.items.value;
 f.t.ownerError(reply.id,"delivery_unconfirmed");await flush();await answer;
 expect(f.inbox.items.value).toBe(shown);expect(f.t.calls("message.reply")).toHaveLength(1);
 // The question waits for a read that begins after the reply (the lost link settled it at the drop, before the new
 // link's read); it is the current scope's first page, never the old cursor.
 if(transition==="moved"){expect(humanCalls(f)).toHaveLength(count);expect(f.inbox.actions.value.size).toBe(0);}
 else{expect(humanCalls(f)).toHaveLength(transition==="unknownSame"?count:count+1);expect((humanCalls(f).at(-1)!.args as Record<string,unknown>).cursor).toBeUndefined();
  expect(f.inbox.actions.value.get("h")).toMatchObject({waiting:true,failure:{action:"answer"}});
  f.t.ok(humanCalls(f).at(-1)!.id,{items:[human("h")]});await flush();
  expect(f.inbox.actions.value.get("h")).toEqual({failure:expect.objectContaining({action:"answer"})});}
 f.close();
});
it("cancel callback starts a fresh owner read without outer reset erasing its new page",async()=>{
 const f=await fixture();await fill(f);await reread(f);
 f.lastRead().add(()=>{f.t.push({t:"owner",event:"restarted",owner:ownerB});});
 f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });await flush();
 const page=humanCalls(f).at(-1)!;f.t.ok(page.id,{items:[human("new", "fresh")]});await flush();
 expect(f.inbox.items.value.map(x=>x.id)).toEqual(["new"]);f.close();
});

it("a page-two answer starts a read from the first page, and that read decides the question",async()=>{
 const f=await fixture();await flush();f.t.ok(humanCalls(f).at(-1)!.id,{items:[human("h", "a")],next_cursor:"page-two"});await flush();const more=f.inbox.more();await flush();
 f.t.ok(humanCalls(f).at(-1)!.id,{items:[human("second-id", "second")]});await more;
 const before=humanCalls(f).length;const answer=f.inbox.answer("second-id","ok");f.t.ok(f.t.calls("message.reply").at(-1)!.id,replyResult(f.t.calls("message.reply").at(-1)!));await flush();
 expect(humanCalls(f)).toHaveLength(before+1);expect((humanCalls(f).at(-1)!.args as Record<string,unknown>).cursor).toBeUndefined();
 expect(f.inbox.actions.value.get("second-id")).toEqual({waiting:true});
 f.t.ok(humanCalls(f).at(-1)!.id,{items:[]});await flush();await answer;expect(f.inbox.actions.value.size).toBe(0);f.close();
});
it.each(["owner","moved"])("page-two completion reset callback %s change cannot be recaptured as a fresh first-page intent",async transition=>{
 const f=await fixture();await flush();f.t.ok(humanCalls(f).at(-1)!.id,{items:[human("h", "a")],next_cursor:"p2"});await flush();
 const more=f.inbox.more();await flush();f.t.ok(humanCalls(f).at(-1)!.id,{items:[human("h", "a")]});await more;
 const answer=f.inbox.answer("h","text");const reply=f.t.calls("message.reply").at(-1)!;
 f.lastRead().add(()=>{if(transition==="owner"){f.t.push({ t: "owner", event: "connected", owner: ownerB });}else {f.t.drop();f.t.open();f.t.push({t:"hello",enrolled_owner:null,bridge_version:"test",data_dir:"/other",owner:connected});}});
 const before=humanCalls(f).length;f.t.ok(reply.id,replyResult(reply));await flush();await answer;
 // One first-page read follows: the reset is not taken for a second one, and no old cursor is read.
 expect(humanCalls(f)).toHaveLength(before+1);expect((humanCalls(f).at(-1)!.args as Record<string,unknown>).cursor).toBeUndefined();expect(f.t.calls("message.reply")).toHaveLength(1);f.close();
});
it("different owner cannot reuse or remint an unconfirmed original-owner receipt",async()=>{
 const f=await fixture();await fill(f);const answer=f.inbox.answer("h","same text");const original=f.t.calls("message.reply").at(-1)!;
 f.t.push({ t: "owner", event: "connected", owner: ownerB });f.t.ownerError(original.id,"delivery_unconfirmed");await flush();await answer;
 const result=await f.inbox.answer("h","same text");expect(result.ok).toBe(false);expect(f.t.calls("message.reply")).toHaveLength(1);f.close();
});

it("keeps the rows unconfirmed after owner restart until a new validated page replaces them", async () => {
  const f = await fixture(); await fill(f); const previous = f.inbox.items.peek();
  f.t.push({ t: "owner", event: "restarted", owner: connected }); await flush();
  expect(f.inbox.items.peek()).toBe(previous);
  expect(f.inbox.loading.peek() || f.inbox.stale.peek()).toBe(true);
  expect((await f.inbox.answer("h", "must not send")).ok).toBe(false);
  expect(f.t.calls("message.reply")).toHaveLength(0);
  const page = humanCalls(f).at(-1)!; f.t.ok(page.id, { items: [] }); await flush();
  expect(f.inbox.items.peek()).toEqual([]); expect(f.inbox.loading.peek()).toBe(false); expect(f.inbox.stale.peek()).toBe(false);
  f.close();
});

for (const transition of ["unknown-same", "ABA"] as const) it(`confirms empty only after validated new page following ${transition}`, async () => {
  const f = await fixture(); await fill(f);
  if (transition === "unknown-same") f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
  else f.t.push({ t: "owner", event: "restarted", owner: ownerB });
  f.t.push({ t: "owner", event: "restarted", owner: connected }); await flush();
  expect(f.inbox.items.peek().map(item => item.id)).toEqual(["h"]); expect(f.inbox.stale.peek() || f.inbox.loading.peek()).toBe(true);
  const failed = humanCalls(f).at(-1)!; f.t.ownerError(failed.id, "temporarily_unavailable"); await flush();
  expect(f.inbox.stale.peek()).toBe(true); expect((await f.inbox.answer("h", "no")).ok).toBe(false);
  const page = await reread(f); f.t.ok(page.id, { items: [] }); await flush();
  expect(f.inbox.stale.peek()).toBe(false); expect(f.inbox.items.peek()).toEqual([]); expect(f.t.calls("message.reply")).toHaveLength(0); f.close();
});
it("new scope is unconfirmed before an old read cancellation callback can inspect it", async () => {
  const f = await fixture(); await fill(f); const original = f.data.operations.namedHumanPage.bind(f.data.operations); let observed: boolean | undefined;
  f.data.operations.namedHumanPage = (cursor, read) => {
    read?.cancel?.add(() => { observed = f.inbox.stale.peek() && f.inbox.items.peek().length === 1; });
    return original(cursor, read);
  };
  const page = await reread(f); f.t.push({ t: "owner", event: "restarted", owner: fenced }); await flush();
  expect(observed).toBe(true); expect(f.inbox.stale.peek()).toBe(true);
  f.t.ok(page.id, { items: [] }); await flush(); expect(f.inbox.stale.peek()).toBe(true);
  expect(f.inbox.items.peek().map(item => item.id)).toEqual(["h"]); f.close();
});

describe("Inbox over a Core restart (Studio issue 590)", () => {
  it("keeps the questions, refuses answers until the new instance's first page, then swaps rows and count together", async () => {
    const f = await fixture();
    try {
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h"), human("gone")] }); await flush();
      const previous = f.inbox.items.value;
      f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }); await flush();
      f.t.push({ t: "owner", event: "restarted", owner: ownerB }); await flush();
      expect(f.inbox.items.value).toBe(previous);
      expect(f.inbox.stale.value).toBe(true);
      expect((await f.inbox.answer("h", "too early")).ok).toBe(false);
      expect(f.t.calls("message.reply")).toHaveLength(0);
      // "gone" was answered elsewhere while Core was down; the new page leaves it out.
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h"), human("new")] }); await flush();
      expect(f.inbox.items.value.map(item => item.id)).toEqual(["h", "new"]);
      expect(f.inbox.stale.value).toBe(false);
      const answer = f.inbox.answer("h", "now");
      const reply = f.t.calls("message.reply").at(-1)!;
      expect(reply.args).toEqual({ message_id: "h", text: "now" });
      f.t.ok(reply.id, replyResult(reply)); await flush();
      f.t.ok((await reread(f)).id, { items: [] }); await flush();
      expect((await answer).ok).toBe(true);
    } finally { f.close(); }
  });
  it("clears the questions at once when the bridge serves another data directory", async () => {
    const f = await fixture();
    try {
      await fill(f);
      f.t.drop(); await flush();
      expect(f.inbox.items.value.map(item => item.id)).toEqual(["h"]);
      f.t.open(); f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/other", owner: ownerB }); await flush();
      expect(f.inbox.items.value).toEqual([]);
      expect((await f.inbox.answer("h", "other directory")).ok).toBe(false);
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("x")] }); await flush();
      expect(f.inbox.items.value.map(item => item.id)).toEqual(["x"]);
    } finally { f.close(); }
  });
});

describe("a half-written answer over a disconnect (Studio issue 602)", () => {
  it("keeps Show more placed over a loss and a new instance, reading only once the new instance's first page is in", async () => {
    const f = await fixture();
    try {
      await fill(f);
      expect([f.inbox.hasMore.value, f.inbox.moreBlocked.value]).toEqual([true, undefined]);
      f.t.drop(); await flush();
      expect([f.inbox.hasMore.value, f.inbox.moreBlocked.value]).toEqual([true, "unavailable"]);
      const before = humanCalls(f).length;
      await f.inbox.more();
      expect(humanCalls(f)).toHaveLength(before);
      f.t.open(); f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/synthetic", owner: ownerB }); await flush();
      // A press during the new instance's first read waits for that page and continues from its cursor, not the old one.
      const firstPage = humanCalls(f).at(-1)!;
      expect(firstPage.args).not.toHaveProperty("cursor");
      expect(f.inbox.moreBlocked.value).toBeUndefined();
      void f.inbox.more(); await flush();
      expect(humanCalls(f).at(-1)).toBe(firstPage);
      f.t.ok(firstPage.id, { items: [human("h")], next_cursor: "new-key" }); await flush();
      expect(humanCalls(f).at(-1)!.args).toMatchObject({ cursor: "new-key" });
    } finally { f.close(); }
  });
  const pendingAsk = (id: string, thread: string) => ({ message_id: id, thread_id: thread, delivery_status: "delivered", named_recipient: "human", expect_reply: true, reply: { state: "pending" } });
  it("keeps a handed-off question outside the loaded pages, and acts on it only after the new owner confirms it again", async () => {
    const f = await fixture();
    try {
      await fill(f);
      f.inbox.handoff("far", { context: f.data.threadContext("b"), row: pendingReply("far", "b", { kind: "name", name: "human" }, "Question far") });
      const first = f.t.calls("message.get").at(-1)!;
      f.t.ok(first.id, pendingAsk("far", "b")); await flush();
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" } });
      expect(f.inbox.canAct.value).toBe(true);
      f.t.drop(); await flush();
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" } });
      expect(f.inbox.canAct.value).toBe(false);
      f.t.open(); f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/synthetic", owner: ownerB }); await flush();
      // The question is beyond the new owner's first page too.
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      // The new owner's page is in: its rows may be acted on; the kept question is not confirmed by it yet.
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, unconfirmed: true, reading: true });
      expect(f.inbox.canAct.value).toBe(true);
      expect(questionActable(f.inbox.canAct.value, f.inbox.exact.value, "far")).toBe(false);
      expect(questionActable(f.inbox.canAct.value, f.inbox.exact.value, "h")).toBe(true);
      expect((await f.inbox.answer("far", "too early")).ok).toBe(false);
      const again = f.t.calls("message.get").at(-1)!;
      expect(again.id).not.toBe(first.id);
      f.t.ok(again.id, pendingAsk("far", "b")); await flush();
      expect(f.inbox.exact.value).toEqual({ id: "far", item: expect.objectContaining({ id: "far" }) });
      expect(questionActable(f.inbox.canAct.value, f.inbox.exact.value, "far")).toBe(true);
      void f.inbox.answer("far", "kept");
      expect(f.t.calls("message.reply").at(-1)?.args).toEqual({ message_id: "far", text: "kept" });
    } finally { f.close(); }
  });
  it("keeps a shown handed-off question over a failed reread with its failure and Retry on it alone; only a definite answer removes it", async () => {
    const f = await fixture();
    try {
      await fill(f);
      f.inbox.handoff("far", { context: f.data.threadContext("b"), row: pendingReply("far", "b", { kind: "name", name: "human" }, "Question far") });
      f.t.ok(f.t.calls("message.get").at(-1)!.id, pendingAsk("far", "b")); await flush();
      f.t.drop(); await flush();
      f.t.open(); f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/synthetic", owner: ownerB }); await flush();
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      // Core is busy: the question, its text and its blocked state stay with the failure; nothing retries on its own,
      // no read is running, and the other questions may be acted on.
      const busy = f.t.calls("message.get").at(-1)!;
      f.t.ownerError(busy.id, "busy", "busy"); await flush();
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, unconfirmed: true, error: { kind: "owner", code: "busy" } });
      expect(f.inbox.exact.value).not.toHaveProperty("reading");
      // Its Thread name is held with it, like the rows of the loaded pages.
      expect(f.data.heldThreadIds.value).toContain("b");
      expect(questionActable(f.inbox.canAct.value, f.inbox.exact.value, "far")).toBe(false);
      expect(questionActable(f.inbox.canAct.value, f.inbox.exact.value, "h")).toBe(true);
      expect(f.t.calls("message.get").at(-1)!.id).toBe(busy.id);
      // Retry reads it again, on that question; the failure stays until the read answers.
      f.inbox.retryHandoff();
      const retried = f.t.calls("message.get").at(-1)!;
      expect(retried.id).not.toBe(busy.id);
      expect(f.inbox.exact.value).toMatchObject({ reading: true, error: { code: "busy" } });
      f.t.ownerError(retried.id, "busy", "busy"); await flush();
      // A list hint reads nothing (Studio issue 620). The unresolved question still ends: a new connection reads it
      // again, and a definite "not found" removes it.
      f.data.listHint.value = (f.data.listHint.peek() ?? 0) + 1; await flush();
      expect(f.t.calls("message.get").at(-1)!.id).toBe(retried.id);
      f.t.drop(); await flush();
      f.t.open(); f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/synthetic", owner: ownerB }); await flush();
      const again = f.t.calls("message.get").at(-1)!;
      expect(again.id).not.toBe(retried.id);
      f.t.ownerError(again.id, "target_unavailable", "gone"); await flush();
      expect(f.inbox.exact.value).toEqual({ id: "far", status: "unavailable" });
    } finally { f.close(); }
  });
  it("lets the handed-off question go with another data directory", async () => {
    const f = await fixture();
    try {
      await fill(f);
      f.inbox.handoff("far", { context: f.data.threadContext("b"), row: pendingReply("far", "b", { kind: "name", name: "human" }, "Question far") });
      f.t.ok(f.t.calls("message.get").at(-1)!.id, pendingAsk("far", "b")); await flush();
      f.t.drop(); await flush();
      f.t.open(); f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/other", owner: ownerB }); await flush();
      expect(f.inbox.exact.value).toBeUndefined();
    } finally { f.close(); }
  });
});

// Studio issue 602, decision 8019942866: an answer is the draft of its question. Core accepts one reply per question, so a
// question a confirmed page still lists is unanswered and pressing again can never deliver twice.
describe("an answer is the draft of its question (Studio issue 602)", () => {
  const typedRow = { ...human("h"), answer_schema: { type: "object", properties: { value: { type: "string" } } } };
  const inputs = {
    text: { row: human("h"), draft: { text: "answer" }, input: "answer" as const },
    typed: { row: typedRow, draft: { fields: new Map([["value", "private draft"]]) }, input: { action: "accept", answer: { value: "private draft" } } as const },
  };
  const opened = async (kind: keyof typeof inputs) => {
    const f = await fixture();
    f.t.ok(humanCalls(f).at(-1)!.id, { items: [inputs[kind].row] }); await flush();
    expect(f.inbox.editDraft("h", inputs[kind].draft)).toBe(true);
    return f;
  };
  const replies = (f: Awaited<ReturnType<typeof fixture>>) => f.t.calls("message.reply").filter(call => (call.args as { message_id?: string }).message_id === "h");
  const restart = (f: Awaited<ReturnType<typeof fixture>>, how: "same instance" | "new instance") => {
    f.t.drop(); f.t.open();
    f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/synthetic", owner: how === "same instance" ? connected : ownerB });
  };
  const unknown = async (f: Awaited<ReturnType<typeof fixture>>, press: Promise<unknown>) => {
    const sent = replies(f).at(-1)!;
    f.t.announce(sent.id, "owner-a:reply");
    f.t.ownerError(sent.id, "delivery_unconfirmed", "unconfirmed", { request_may_have_been_applied: true });
    await press; await flush();
  };

  it.each([["same instance", "text"], ["same instance", "typed"], ["new instance", "text"], ["new instance", "typed"]] as const)(
    "keeps the draft over an unknown outcome and a restart (%s, %s), then sends once per press when the page lists it", async (how, kind) => {
      const f = await opened(kind);
      try {
        const lists = humanCalls(f).length;
        await unknown(f, f.inbox.answer("h", inputs[kind].input));
        expect(f.inbox.drafts.value.get("h")).toEqual(inputs[kind].draft);
        expect(f.inbox.actions.value.get("h")).toMatchObject({ waiting: true, failure: { action: "answer", error: { kind: "unconfirmed" } } });
        // The reply starts the read that decides.
        expect(humanCalls(f)).toHaveLength(lists + 1);
        restart(f, how); await flush();
        // Still waiting: blocked until the restarted Core's page lists the question.
        expect((await f.inbox.answer("h", inputs[kind].input)).ok).toBe(false);
        expect(replies(f)).toHaveLength(1);
        expect(f.inbox.drafts.value.get("h")).toEqual(inputs[kind].draft);
        f.t.ok(humanCalls(f).at(-1)!.id, { items: [inputs[kind].row] }); await flush();
        expect(f.inbox.actions.value.get("h")).toEqual({ failure: expect.objectContaining({ action: "answer" }) });
        const press = f.inbox.answer("h", inputs[kind].input), twice = f.inbox.answer("h", inputs[kind].input);
        expect(replies(f)).toHaveLength(2);
        expect((await twice).ok).toBe(false);
        const sent = replies(f).at(-1)!;
        expect(sent.operation_id).toBeUndefined();
        f.t.ok(sent.id, replyResult(sent));
        expect((await press).ok).toBe(true); await flush();
        expect(f.inbox.actions.value.get("h")).toEqual({ waiting: true });
        // The page of the read the reply started, without the question, closes it with its draft.
        f.t.ok(humanCalls(f).at(-1)!.id, { items: [] }); await flush();
        expect([f.inbox.drafts.value.has("h"), f.inbox.actions.value.has("h"), replies(f).length]).toEqual([false, false, 2]);
      } finally { f.close(); }
    });

  it.each(["same instance", "new instance"] as const)("closes the question without a second reply when the lost response had committed (%s)", async how => {
    const f = await opened("text");
    try {
      await unknown(f, f.inbox.answer("h", "answer"));
      restart(f, how); await flush();
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [] }); await flush();
      expect([f.inbox.items.value, f.inbox.drafts.value.has("h"), f.inbox.actions.value.has("h")]).toEqual([[], false, false]);
      expect((await f.inbox.answer("h", "answer")).ok).toBe(false);
      expect(replies(f)).toHaveLength(1);
    } finally { f.close(); }
  });

  it("drops drafts and failures with another data directory", async () => {
    const f = await opened("text");
    try {
      await unknown(f, f.inbox.answer("h", "answer"));
      f.t.drop(); f.t.open();
      f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/other", owner: ownerB }); await flush();
      expect([f.inbox.drafts.value.size, f.inbox.actions.value.size]).toEqual([0, 0]);
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")] }); await flush();
      expect(f.inbox.drafts.value.has("h")).toBe(false);
    } finally { f.close(); }
  });

  // Core's real refusals (decision 8027030980): "not now" and "closed" share invalid_state, so no reply decides; the read
  // the reply starts does.
  const refusals = {
    shutdown: { code: "invalid_state", message: "Owner is shutting down" },
    capacity: { code: "invalid_state", message: "Local IPC work capacity is busy; this request was not accepted",
      details: { phase: "admission", request_may_have_been_applied: false, retry_after_ms: 250 } },
    terminal: { code: "invalid_state", message: "reply is already terminal", details: { reply_state: "replied" } },
  } as const;
  const presses = {
    text: { id: "h", row: human("h"), draft: { text: "answer" }, press: (f: Awaited<ReturnType<typeof fixture>>) => f.inbox.answer("h", "answer"), action: "answer" },
    typed: { id: "h", row: typedRow, draft: inputs.typed.draft, press: (f: Awaited<ReturnType<typeof fixture>>) => f.inbox.answer("h", inputs.typed.input), action: "answer" },
    withdraw: { id: "h", row: human("h"), draft: { text: "answer" }, press: (f: Awaited<ReturnType<typeof fixture>>) => f.inbox.cancel("h"), action: "withdraw" },
    handoff: { id: "far", row: human("h"), draft: { text: "answer" }, press: (f: Awaited<ReturnType<typeof fixture>>) => f.inbox.answer("far", "answer"), action: "answer" },
  } as const;
  const sends = (f: Awaited<ReturnType<typeof fixture>>, kind: keyof typeof presses) => f.t.calls(kind === "withdraw" ? "message.cancel" : "message.reply");
  const ask = (id: string, state: string) => ({ message_id: id, thread_id: "b", delivery_status: "delivered", named_recipient: "human", expect_reply: true, reply: { state } });
  /** The question shown with its draft; the handed-off one is outside the loaded pages. */
  const shown = async (kind: keyof typeof presses) => {
    const f = await fixture();
    if (kind === "handoff") {
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      f.inbox.handoff("far", { context: f.data.threadContext("b"), row: pendingReply("far", "b", { kind: "name", name: "human" }, "Question far") });
      f.t.ok(f.t.calls("message.get").at(-1)!.id, ask("far", "pending")); await flush();
    } else { f.t.ok(humanCalls(f).at(-1)!.id, { items: [presses[kind].row] }); await flush(); }
    expect(f.inbox.editDraft(presses[kind].id, presses[kind].draft)).toBe(true);
    return f;
  };
  const refuse = (f: Awaited<ReturnType<typeof fixture>>, kind: keyof typeof presses, refusal: keyof typeof refusals) => {
    const sent = sends(f, kind).at(-1)!;
    // Withdraw of a closed question is refused per item; a refusal of the whole request is the same for both.
    if (kind === "withdraw" && refusal === "terminal") f.t.ok(sent.id, { items: [{ message_id: "h", outcome: "unavailable" }] });
    else { const r: { code: string; message: string; details?: unknown } = refusals[refusal]; f.t.ownerError(sent.id, r.code, r.message, r.details); }
  };

  it.each((["text", "typed", "withdraw", "handoff"] as const).flatMap(kind => (["shutdown", "capacity", "terminal"] as const).map(refusal => [kind, refusal] as const)))(
    "%s refused by Core (%s): the question waits with its draft and failure, and the read the refusal starts decides", async (kind, refusal) => {
      const f = await shown(kind);
      const { id, draft, action } = presses[kind];
      try {
        const lists = humanCalls(f).length;
        const press = presses[kind].press(f);
        refuse(f, kind, refusal);
        expect((await press).ok).toBe(false); await flush();
        expect(f.inbox.actions.value.get(id)).toMatchObject({ waiting: true, failure: { action } });
        expect(f.inbox.drafts.value.get(id)).toEqual(draft);
        // Waiting blocks a second press, whatever the refusal said.
        expect((await presses[kind].press(f)).ok).toBe(false);
        expect(sends(f, kind)).toHaveLength(1);
        expect(humanCalls(f)).toHaveLength(lists + 1);
        expect(humanCalls(f).at(-1)!.args).toEqual({ to: "human", limit: HUMAN_PAGE_LIMIT, reply_state: "awaiting", include_change_cursor: true });
        const open = refusal !== "terminal";
        if (kind === "handoff") {
          // A partial page without it proves nothing: its own read decides.
          f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
          expect(f.inbox.actions.value.get(id)).toMatchObject({ waiting: true });
          f.t.ok(f.t.calls("message.get").at(-1)!.id, ask("far", open ? "pending" : "replied")); await flush();
          expect(f.inbox.exact.value).toEqual(open ? { id, item: expect.objectContaining({ id }) } : { id, status: "unavailable" });
        } else f.t.ok(humanCalls(f).at(-1)!.id, { items: open ? [presses[kind].row] : [] }); await flush();
        if (open) {
          // Listed: free again, with the failure of the last press on its card; the next press sends.
          expect(f.inbox.actions.value.get(id)).toEqual({ failure: expect.objectContaining({ action }) });
          expect(f.inbox.drafts.value.get(id)).toEqual(draft);
          void presses[kind].press(f);
          expect(sends(f, kind)).toHaveLength(2);
        } else expect([f.inbox.drafts.value.has(id), f.inbox.actions.value.has(id)]).toEqual([false, false]);
      } finally { f.close(); }
    });

  it("lets no read that began before the reply decide the question", async () => {
    const f = await opened("text");
    try {
      const older = await reread(f);
      const press = f.inbox.answer("h", "answer");
      f.t.ownerError(replies(f).at(-1)!.id, refusals.capacity.code, refusals.capacity.message, refusals.capacity.details);
      await press; await flush();
      // The reply's read replaced the older one: its page, without the question, lands too late to count.
      expect(f.t.cancels()).toContain(older.id);
      f.t.ok(older.id, { items: [] }); await flush();
      expect(f.inbox.actions.value.get("h")).toMatchObject({ waiting: true });
      expect(f.inbox.drafts.value.get("h")).toEqual({ text: "answer" });
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")] }); await flush();
      expect(f.inbox.actions.value.get("h")).toEqual({ failure: expect.objectContaining({ action: "answer" }) });
    } finally { f.close(); }
  });

  it("keeps a waiting question over leaving and coming back, and reads it again on return", async () => {
    const f = await opened("text");
    try {
      const leave = f.inbox.observe();
      const press = f.inbox.answer("h", "answer");
      leave();
      f.t.ownerError(replies(f).at(-1)!.id, refusals.shutdown.code, refusals.shutdown.message);
      await press; await flush();
      // The read the reply started fails: the question still waits.
      f.t.ownerError(humanCalls(f).at(-1)!.id, "read_failed"); await flush();
      expect(f.inbox.actions.value.get("h")).toMatchObject({ waiting: true });
      const lists = humanCalls(f).length;
      const back = f.inbox.observe();
      expect(humanCalls(f).length).toBeGreaterThan(lists);
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")] }); await flush();
      expect(f.inbox.actions.value.get("h")).toEqual({ failure: expect.objectContaining({ action: "answer" }) });
      expect(f.inbox.drafts.value.get("h")).toEqual({ text: "answer" });
      back();
    } finally { f.close(); }
  });

  it("decides a waiting question that a partial page does not list by its own read", async () => {
    const f = await fixture();
    try {
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      const more = f.inbox.more(); await flush();
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("q2", "c")] }); await more;
      expect(f.inbox.editDraft("q2", { text: "answer" })).toBe(true);
      const press = f.inbox.answer("q2", "answer");
      f.t.ownerError(f.t.calls("message.reply").at(-1)!.id, refusals.terminal.code, refusals.terminal.message, refusals.terminal.details);
      await press; await flush();
      // The first page of the read the reply started; the question moved past what it brings.
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      if ((humanCalls(f).at(-1)!.args as { cursor?: string }).cursor) { f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("z")], next_cursor: "later" }); await flush(); }
      expect(f.inbox.actions.value.get("q2")).toMatchObject({ waiting: true });
      const read = f.t.calls("message.get").at(-1)!;
      expect(read.args).toEqual({ message_id: "q2" });
      f.t.ok(read.id, { ...ask("q2", "replied"), thread_id: "c" }); await flush();
      expect([f.inbox.drafts.value.has("q2"), f.inbox.actions.value.has("q2")]).toEqual([false, false]);
    } finally { f.close(); }
  });

  // Decisions 8028744707 and 8028885890 (REVISE #5): one exact read per question, owned by the question.
  const far = (f: Awaited<ReturnType<typeof fixture>>) =>
    f.inbox.handoff("far", { context: f.data.threadContext("b"), row: pendingReply("far", "b", { kind: "name", name: "human" }, "Question far") });
  const reads = (f: Awaited<ReturnType<typeof fixture>>) => f.t.calls("message.get");
  /** The handed-off question, answered and refused "not now"; the reply's page is partial and does not list it. */
  const refusedFar = async () => {
    const f = await shown("handoff");
    const press = f.inbox.answer("far", "answer");
    refuse(f, "handoff", "capacity");
    await press; await flush();
    f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
    return f;
  };
  const free = (f: Awaited<ReturnType<typeof fixture>>, id: string) =>
    expect([f.inbox.actions.value.get(id)?.waiting, questionActable(f.inbox.canAct.value, f.inbox.exact.value, id)]).toEqual([undefined, true]);

  it("reads a waiting handed-off question again by its Retry after its own read failed, and frees it on pending", async () => {
    const f = await refusedFar();
    try {
      f.t.ownerError(reads(f).at(-1)!.id, "busy", "busy"); await flush();
      // On screen with its failure and Retry; still waiting, with its draft.
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, unconfirmed: true, error: { code: "busy" } });
      expect(f.inbox.actions.value.get("far")).toMatchObject({ waiting: true });
      const failed = reads(f).at(-1)!;
      f.inbox.retryHandoff();
      expect(reads(f).at(-1)!.id).not.toBe(failed.id);
      f.t.ok(reads(f).at(-1)!.id, ask("far", "pending")); await flush();
      free(f, "far");
      expect(f.inbox.actions.value.get("far")).toEqual({ failure: expect.objectContaining({ action: "answer" }) });
      expect(f.inbox.drafts.value.get("far")).toEqual({ text: "answer" });
    } finally { f.close(); }
  });

  it("keeps a waiting question's read over leaving its screen, and shows its answer when the person comes back", async () => {
    const f = await refusedFar();
    try {
      const running = reads(f).at(-1)!;
      f.inbox.keepHandoff(undefined);
      expect(f.t.cancels()).not.toContain(running.id);
      // Back to the Inbox with its ID: the held question is shown again at once, its read still running.
      f.inbox.keepHandoff("far");
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, reading: true });
      expect(reads(f).at(-1)!.id).toBe(running.id);
      f.t.ok(running.id, ask("far", "pending")); await flush();
      free(f, "far");
    } finally { f.close(); }
  });

  it("keeps a handed-off question the list had listed on screen while its own read runs and after it fails", async () => {
    const f = await fixture();
    try {
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      far(f);
      f.t.ok(reads(f).at(-1)!.id, ask("far", "pending")); await flush();
      // The list takes it over: a reread lists it.
      const listing = await reread(f);
      f.t.ok(listing.id, { items: [human("h"), { ...human("far", "b") }], next_cursor: "next-key" }); await flush();
      expect(f.inbox.items.value.map(item => item.id)).toContain("far");
      expect(f.inbox.editDraft("far", { text: "answer" })).toBe(true);
      const press = f.inbox.answer("far", "answer");
      f.t.ownerError(f.t.calls("message.reply").at(-1)!.id, refusals.capacity.code, refusals.capacity.message, refusals.capacity.details);
      await press; await flush();
      // The reply's page does not bring it: its card stays, with its item, while its own read runs.
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, reading: true });
      f.t.ownerError(reads(f).at(-1)!.id, "busy", "busy"); await flush();
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, unconfirmed: true, error: { code: "busy" } });
      expect(f.inbox.exact.value).not.toHaveProperty("status");
    } finally { f.close(); }
  });

  it("blocks Show more after the reply's read failed, so no older rows free the question; Retry's page frees it", async () => {
    const f = await fixture();
    try {
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      expect(f.inbox.editDraft("h", { text: "answer" })).toBe(true);
      const press = f.inbox.answer("h", "answer");
      f.t.ok(replies(f).at(-1)!.id, replyResult(replies(f).at(-1)!));
      await press; await flush();
      f.t.ownerError(humanCalls(f).at(-1)!.id, "read_failed"); await flush();
      expect(f.inbox.moreBlocked.value).toBe("failed");
      const lists = humanCalls(f).length;
      await f.inbox.more(); await flush();
      expect(humanCalls(f)).toHaveLength(lists);
      expect(f.inbox.actions.value.get("h")).toEqual({ waiting: true });
      f.inbox.retry(); await flush();
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      expect(f.inbox.moreBlocked.value).toBeUndefined();
      expect(f.inbox.actions.value.has("h")).toBe(false);
    } finally { f.close(); }
  });

  it("keeps a question that leaves the screen during its send, and shows it again by Back with its read", async () => {
    const f = await shown("handoff");
    try {
      const press = f.inbox.answer("far", "answer");
      f.inbox.keepHandoff(undefined);
      refuse(f, "handoff", "shutdown");
      await press; await flush();
      f.t.ok(humanCalls(f).at(-1)!.id, { items: [human("h")], next_cursor: "next-key" }); await flush();
      expect(f.inbox.actions.value.get("far")).toMatchObject({ waiting: true });
      const read = reads(f).at(-1)!;
      expect(read.args).toEqual({ message_id: "far" });
      f.inbox.keepHandoff("far");
      expect(f.inbox.exact.value).toMatchObject({ id: "far", item: { id: "far" }, reading: true });
      f.t.ok(read.id, ask("far", "pending")); await flush();
      free(f, "far");
      expect(f.inbox.drafts.value.get("far")).toEqual({ text: "answer" });
    } finally { f.close(); }
  });

  /** The named watch on: the page carries its fence, and the owner's facts arrive on the watch. */
  const watched = async () => {
    const f = await fixture({ ...connected, info: { ...(connected.state === "connected" ? connected.info : {}), capabilities: ["events.named_request_fence"] } } as typeof connected);
    const stop = f.inbox.observe(); await flush();
    f.t.okRaw(humanCalls(f).at(-1)!.id, { items: [named("h")], limit: HUMAN_PAGE_LIMIT, filters: { reply_state: "awaiting" }, change_cursor: "fence-1" }); await flush();
    expect(f.inbox.editDraft("h", { text: "answer" })).toBe(true);
    let unit = 0;
    const fact = async (id: string, disposition: string) => {
      const cursor = `unit-${++unit}`;
      f.t.push({ t: "named_requests", offer: { reset: false, unit_cursor: cursor, changes: { gap: false, facts: [{ recipient: "human", message_id: id, disposition }] } } });
      f.t.push({ t: "named_requests", offer: { request: { page_cursor: "fence-1", unit_cursor: cursor }, fence: { position: "before", coverage: "apply_unit" }, reset: false } });
      await flush();
    };
    return { ...f, stop, fact };
  };
  const named = (id: string, thread = "a") => ({ ...human(id, thread), order_key: ["2026-01-01T00:00:00Z", `receipt-${id}`] });

  it("ends a question by the owner's terminal fact that arrives before its reply: nothing waits and nothing reads", async () => {
    const f = await watched();
    try {
      const press = f.inbox.answer("h", "answer");
      await f.fact("h", "replied");
      expect([f.inbox.drafts.value.has("h"), f.inbox.actions.value.has("h")]).toEqual([false, false]);
      const lists = humanCalls(f).length;
      f.t.ok(replies(f).at(-1)!.id, replyResult(replies(f).at(-1)!));
      await press; await flush();
      expect(f.inbox.actions.value.has("h")).toBe(false);
      expect(humanCalls(f)).toHaveLength(lists);
    } finally { f.stop(); f.close(); }
  });

  it("reopens nothing when a question's read answers pending after the owner's terminal fact", async () => {
    const f = await watched();
    try {
      f.inbox.handoff("far", { context: f.data.threadContext("b"), row: pendingReply("far", "b", { kind: "name", name: "human" }, "Question far") });
      const read = reads(f).at(-1)!;
      await f.fact("far", "cancelled");
      expect(f.inbox.exact.value).toEqual({ id: "far", status: "unavailable", disposition: "cancelled" });
      f.t.ok(read.id, ask("far", "pending")); await flush();
      expect(f.inbox.exact.value).toEqual({ id: "far", status: "unavailable", disposition: "cancelled" });
      expect([f.inbox.drafts.value.has("far"), f.inbox.actions.value.has("far")]).toEqual([false, false]);
    } finally { f.stop(); f.close(); }
  });

  it("keeps a waiting question over leaving the Inbox with the named watch, and its return reads and frees it", async () => {
    const f = await watched();
    try {
      const press = f.inbox.answer("h", "answer");
      f.stop();
      f.t.ownerError(replies(f).at(-1)!.id, refusals.shutdown.code, refusals.shutdown.message);
      await press; await flush();
      const open = humanCalls(f).at(-1)!;
      if (!f.t.cancels().includes(open.id)) { f.t.ownerError(open.id, "read_failed"); await flush(); }
      expect(f.inbox.actions.value.get("h")).toMatchObject({ waiting: true });
      const lists = humanCalls(f).length;
      const back = f.inbox.observe(); await flush();
      expect(humanCalls(f).length).toBeGreaterThan(lists);
      f.t.okRaw(humanCalls(f).at(-1)!.id, { items: [named("h")], limit: HUMAN_PAGE_LIMIT, filters: { reply_state: "awaiting" }, change_cursor: "fence-2" }); await flush();
      expect(f.inbox.actions.value.get("h")).toEqual({ failure: expect.objectContaining({ action: "answer" }) });
      expect(f.inbox.drafts.value.get("h")).toEqual({ text: "answer" });
      back();
    } finally { f.close(); }
  });

  it("refuses a new draft at the retained bound and keeps every unsent one", async () => {
    const f = await opened("text");
    try {
      for (let i = 1; i < HUMAN_RETAINED; i++) expect(f.inbox.editDraft(`q${i}`, { text: `draft ${i}` })).toBe(true);
      expect(f.inbox.editDraft("one-more", { text: "refused" })).toBe(false);
      expect(f.inbox.editDraft("h", { text: "changed" })).toBe(true);
      expect(f.inbox.drafts.value.size).toBe(HUMAN_RETAINED);
      expect(f.inbox.editDraft("h", undefined)).toBe(true);
      expect(f.inbox.editDraft("one-more", { text: "now there is room" })).toBe(true);
    } finally { f.close(); }
  });
});
