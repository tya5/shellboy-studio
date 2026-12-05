// @vitest-environment happy-dom
import '@preact/signals';
import {signal} from '@preact/signals-core';
import { render as drawFixture, type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import {useState} from 'preact/hooks';
import {act} from 'preact/test-utils';
import {describe,expect,it} from 'vitest';
import {waitForCondition} from '../../../test-support/wait-for-condition.mjs';
import {fixtureConversation,fixtureModel} from '../../../ui-core/test/fixture';
import {summary,details,settle,flush, type FakeTransport, type FakeOwnerDb} from '../../../data/test/harness';
import type {HistoryItem} from '../../../data/src/protocol';
import type {DesignContext} from '../../../ui-core/src';
import {loadPrefs} from '../../../ui-core/src/prefs';
import {DESIGNS} from '../../registry';
import {App} from '../screens/App';
import {Conversation,OrderedHistory} from '../screens/Conversation';
import {Composer} from '../system/components/Composer';
import {canonicalAttemptId} from '../../../data/test/work-fixture';

type HistoryReadCall = { args?: unknown };
const receiptId = (t: FakeTransport, call: { id: number; operation_id?: string }) => t.announcedIds.get(call.id) ?? call.operation_id;
function requestedHistoryNode(call: HistoryReadCall): string {
 const args=call.args;
 if (args===null || typeof args!=="object" || !("node_id" in args) || typeof args.node_id!=="string") throw new Error("history.read missing string node_id");
 return args.node_id;
}

async function answerMountedAncillary(f: { t: FakeTransport; db: FakeOwnerDb }): Promise<void> {
 for (let pass = 0; pass < 4; pass++) {
  const pending = f.t.calls().filter(call => call.command !== "history.read" && !f.db.answered.has(call.id) && !f.t.cancels().includes(call.id));
  if (!pending.length) break;
  for (const call of pending) {
   f.db.answered.add(call.id); const result = f.db.answer(call);
   if (result.ok) f.t.ok(call.id, result.result); else f.t.ownerError(call.id, result.code, result.message ?? result.code, result.details);
  }
  await flush(2);
 }
}
function installMountedWindowResponder(f: { t: FakeTransport; db: FakeOwnerDb }): () => void {
 const previous = f.t.onCall; let alive = true; let replies = 0;
 f.t.onCall = call => { previous?.(call); if (!alive || replies >= 4 || call.command !== "history.window" || f.db.answered.has(call.id) || f.t.cancels().includes(call.id)) return;
  queueMicrotask(() => { if (!alive || replies >= 4 || f.db.answered.has(call.id) || f.t.cancels().includes(call.id)) return; replies++; f.db.answered.add(call.id); const result = f.db.answer(call); if (result.ok) f.t.ok(call.id, result.result); else f.t.ownerError(call.id, result.code, result.message ?? result.code, result.details); });
 };
 return () => { alive = false; f.t.onCall = previous; };
}

async function bodyReadControlCase(partial: boolean) {
 let rows: HistoryItem[] = [{ node_id: "savedassistant", kind: "assistant_response", selection: { ordinal: 0 },
  ...(partial ? { items: [{ kind: "text" as const, item_identity: "answer", text: "typed prefix", text_complete: false }] } : { items: null, items_unavailable_reason: "response_budget" as const }),
  excerpt: "typed prefix" }, partial ? { node_id: "newer-assistant", kind: "assistant_response", selection: { ordinal: 1 }, items: [{ kind: "text", item_identity: "newer", text: "newer complete", text_complete: true }] } : { node_id: "newer-deferred", kind: "assistant_response", selection: { ordinal: 1 }, items: null, items_unavailable_reason: "response_budget" as const, excerpt: "newer deferred" }];
 const f = await fixtureModel({capabilities: ["history.window"], route: "conversation", threadId: "t", configure(db) {
  db.threads = { t: summary("t") }; db.details.t = details("t"); db.history.t = rows;
  const base = db.answer.bind(db);
  db.answer = call => call.command === "history.read"
   ? { ok: true, result: { node_id: requestedHistoryNode(call), kind: "assistant_response", text: requestedHistoryNode(call)==="savedassistant" ? (partial ? "older full" : "older deferred full") : "newer automatic full", provenance: { sender: { kind: "assistant" } } } }
   : call.command === "history.window" ? { ok: true, result: { thread_id: "t", revision: 1, total: rows.length, items: rows } } : base(call);
 }});
 const host = document.createElement("div"); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
 try {
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  const automatic = f.t.calls("history.read").map(call => requestedHistoryNode(call));
  expect(automatic).toEqual([]);
  if (!partial) await act(async () => {
    const t = f.model.t.value;
    const category = t('work.summary.notShown', {n: 2});
    const heading = [...host.querySelectorAll<HTMLElement>('summary[aria-label]')].find(summary => summary.getAttribute('aria-label')?.startsWith(`${t('work.group')}: ${category}`));
    expect(heading, category).toBeDefined();
    heading!.click();
  });
  const olderRow = host.querySelector('[data-node="savedassistant"]');
  expect(olderRow).toBeDefined();
  const button = [...olderRow!.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.includes(f.model.t.value("convo.fullMessage")));
  expect(button).toBeDefined();
  const beforeClick = f.t.calls("history.read").length;
  await act(async () => { button!.click(); await settle(f.t, f.db); });
  const fresh = f.t.calls("history.read").slice(beforeClick);
  expect(fresh).toHaveLength(1);
  expect(requestedHistoryNode(fresh[0]!)).toBe("savedassistant");
  expect(olderRow!.querySelector(".message-markdown")?.textContent).toContain(partial ? "older full" : "older deferred full");
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
}


it("auto-loads one authoritative body for ordered prose leaves", async () => {
 const rows: HistoryItem[] = [{ node_id: "two-prose", kind: "assistant_response", selection: { ordinal: 0 }, items: [
  { kind: "text", item_identity: "first", text: "FIRST FULL", text_complete: true },
  { kind: "text", item_identity: "second", text: "second provisional", text_complete: false }
 ]}];
 const f=await fixtureModel({capabilities:["history.window"],route:"conversation",threadId:"t",settle:false,configureData(data) {
  // No Sidebar is mounted; leave its list watcher out of the owner's read queue.
  data.trackThreadList = () => ({ close() {} });
 },configure(db){
  db.threads={t:summary("t")};db.details.t=details("t");db.history.t=rows;
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.read'
   ? {ok:true,result:{node_id:requestedHistoryNode(call),kind:'assistant_response',text:'FIRST FULL\nSECOND FULL',provenance:{sender:{kind:'assistant'}}}}
   : base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 try {
  const { model, t, db } = f;
  const pending = (id: number) => !db.answered.has(id) && !t.cancels().includes(id);
  const reply = async (call: ReturnType<typeof t.calls>[number]) => {
   const result = db.answer(call);
   if (!result.ok) throw new Error(result.code);
   expect(pending(call.id)).toBe(true);
   db.answered.add(call.id);
   await act(async () => { t.ok(call.id, result.result); });
  };
  const { handle, reader } = await waitForCondition('selected History reader for t', () => {
   const handle = model.handle.value;
   const reader = model.longReader.value;
   return handle?.threadId === 't' && reader?.isCurrentThread(handle) ? { handle, reader } : undefined;
  });
  const detail = await waitForCondition('pending detail for t', () => t.calls('thread.get').find(call =>
   pending(call.id) && (call.args as { thread_id?: string }).thread_id === 't'));
  await reply(detail);
  act(() => render(<OrderedHistory model={model} handle={handle} win={reader} t={model.t.value} />, host));

  const window = await waitForCondition('pending tail History window for t', () => t.calls('history.window').find(call => {
   const args = call.args as { thread_id?: string; ordinal?: number; node_id?: string; include_observation?: boolean };
   return pending(call.id) && args.thread_id === 't' && args.ordinal === undefined && args.node_id === undefined && args.include_observation === true;
  }));
  await reply(window);

  const matchesNode = (call: HistoryReadCall) => requestedHistoryNode(call) === 'two-prose';
  const read = await waitForCondition('held authoritative History read for two-prose', () =>
   t.calls('history.read').find(call => pending(call.id) && matchesNode(call)));
  const prose = () => [...host.querySelectorAll('[data-node="two-prose"] .message-markdown')]
   .map(node => node.textContent).join(' ').replace(/\s+/g, ' ').trim();
  await waitForCondition('target prose row committed while body is held', () => prose().includes('FIRST FULL'));
  expect(prose()).not.toContain('SECOND FULL');
  await reply(read);
  await waitForCondition('authoritative prose committed in order', () => prose() === 'FIRST FULL SECOND FULL');
  expect(t.calls('history.read').filter(matchesNode).map(call => call.id)).toEqual([read.id]);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("shows mixed partial prose as unavailable without a dead body action", async () => {
 const rows: HistoryItem[] = [{ node_id: "mixed-render", kind: "assistant_response", selection: { ordinal: 0 }, items: [
  { kind: "text", item_identity: "prose", text: "provisional prose", text_complete: false },
  { kind: "reasoning_unavailable", item_identity: "reasoning" }
 ]}];
 const f=await fixtureModel({capabilities:["history.window"],route:"conversation",threadId:"t",configure(db){
  db.threads={t:summary("t")};db.details.t=details("t");db.history.t=rows;
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:{thread_id:'t',revision:1,total:1,items:rows}}:base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 try{await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const row=host.querySelector('[data-node="mixed-render"]');expect(row).toBeDefined();expect(row!.textContent).toContain('provisional prose');expect(row!.querySelector('[data-body-unavailable]')).not.toBeNull();expect(row!.querySelector('button')).toBeNull();
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it('publishes typed receipt acceptance while canonical History is still held', async () => {
 const f = await fixtureModel({ route:'conversation', threadId:'lead' });
 try {
  const send = f.model.send('Held until canonical History'), call = f.t.calls('message.send').at(-1)!;
  const key = f.model.pendingOwnMessage.peek()!.operationId, id = receiptId(f.t, call)!;
  f.t.ownerError(call.id, 'lost_reply', 'lost reply', { request_may_have_been_applied: true });
  expect(await send).toBe(false);
  const checking = f.model.checkSendReceipt(), read = f.t.calls('operation.get').at(-1)!;
  f.t.okRaw(read.id, {operation_id:id,instance_id:'i1',created_at:'date',current_instance:true,state:'completed',
   replay_policy:'return_saved_outcome',targets:{},result_uncertain:false,result_expired:false,
   outcome:{result:{thread_id:'lead',message_id:'not-in-history-yet',delivery_status:'held',hint:'Held by the owner'}}});
  expect(await checking).toBe(true);
  await flush();
  expect(f.model.ownMutationRows(f.model.ownMutationScope())).toMatchObject([
   {operationId:key,receiptId:id,text:'Held until canonical History',phase:'accepted',heldAtAcceptance:{hint:'Held by the owner'}}]);
  const owner = f.data.owner.peek();
  if (owner.state !== 'connected') throw new Error('Expected connected owner');
  f.t.push({t:'owner', event:'connected', owner:{...owner, info:{...owner.info, capabilities:[...owner.info.capabilities,'fixture-refresh']}}});
  await settle(f.t,f.db);
  expect(f.model.ownMutationRows(f.model.ownMutationScope())).toMatchObject([{operationId:key,phase:'accepted'}]);
  expect(f.t.calls('message.send')).toHaveLength(1);
 } finally { f.model.dispose(); f.data.stop(); }
});

it('keeps a lost-announcement draft and sends it again only on explicit action', async () => {
 const f = await fixtureModel({ route:'conversation', threadId:'lead', announceMutations:false, capabilities:['history.window'] });
 try {
  const applied: HistoryItem[] = [];
  const answer = f.db.answer.bind(f.db);
  f.db.answer = call => call.command === 'history.window' && (call.args as {thread_id?: string}).thread_id === 'lead'
   ? {ok:true,result:{thread_id:'lead',revision:2,total:applied.length,items:applied}} : answer(call);
  f.t.onCall = call => {
   if (call.command !== 'message.send') return;
   const {text} = call.args as {text:string};
   const node = `applied-${call.id}`;
   applied.push({node_id:node,kind:'user',selection:{ordinal:applied.length},
    provenance:{sender:{kind:'human'},client_operation_id:`unheard:${call.id}`},
    items:[{kind:'text',item_identity:node,text,text_complete:true}]});
   f.db.answered.add(call.id);
  };
  const initial = f.model.send('Draft retained across a lost announcement');
  const first = f.t.calls('message.send').at(-1)!;
  f.db.answered.add(first.id);
  const owner = f.data.owner.peek();
  if (owner.state !== "connected") throw new Error("Expected connected fixture owner");
  f.t.drop();
  expect(await initial).toBe(false);
  f.t.open();
  f.t.push({t:'hello',bridge_version:'0.0.1',data_dir:'/temp/owner-a',owner});
  await settle(f.t,f.db);
  expect(f.model.pendingOwnMessage.peek()).toMatchObject({phase:'unconfirmed',text:'Draft retained across a lost announcement'});
  expect(f.model.pendingOwnMessage.peek()?.receiptId).toBeUndefined();
  const reading = f.model.ops.historyWindow({thread_id:'lead'});
  await settle(f.t,f.db);
  const canonical = await reading;
  expect(canonical).toMatchObject({ok:true,value:{items:[{node_id:`applied-${first.id}`}]}});
  expect(f.t.calls('message.send')).toHaveLength(1);
  const explicit = f.model.resend();
  const next = f.t.calls('message.send').at(-1)!;
  expect(next.id).not.toBe(first.id);
  expect(next).not.toHaveProperty('operation_id');
  f.t.announce(next.id, 'core-new-attempt');
  f.t.ok(next.id,{message_id:'new-accepted',thread_id:'lead'});
  expect(await explicit).toBe(true);
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
 } finally { f.model.dispose(); f.data.stop(); }
});

for(const outcome of ['ack first','late ACK','late error','lost ACK'] as const)it(`saved operation retires the mounted send: ${outcome}`,async()=>{
 let rows:HistoryItem[]=[];
 const f=await fixtureModel({capabilities:['history.window'],configure(db){
  db.threads={t:summary('t')};db.details.t=details('t');db.history.t=[];
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:{thread_id:'t',revision:1,total:rows.length,items:rows}}:base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const composer=host.querySelector<HTMLTextAreaElement>('#composer')!;
  await act(async()=>{composer.value='Own submitted message';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{composer.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush(8);});
  expect(f.model.pendingOwnMessage.peek()).toBeDefined();
  expect(f.model.pendingOwnIsCurrent()).toBe(true);
  expect(host.querySelector('[data-pending-own-message]')?.textContent).toContain('Own submitted message');
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(1);
  const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);
  const savedBeforeAck=outcome!=='ack first';
  if(outcome==='lost ACK'){
   const owner=f.data.owner.peek();
   if(owner.state!=='connected') throw new Error('Lost ACK fixture requires a connected owner');
   await act(async()=>{f.t.drop();await flush();});
   expect(f.model.sendState.peek().kind).toBe('unconfirmed');
   const labels = [...host.querySelectorAll('button')].map(button => button.textContent?.trim());
   expect(labels.filter(label => label === 'Check outcome')).toEqual(['Check outcome']);
   expect(labels).not.toContain('Retry');
   expect(host.textContent).not.toContain('Retry is unavailable for the current route or owner');
   await act(async()=>{f.t.open();f.t.push({t:'hello',bridge_version:'0.0.1',data_dir:'/temp/owner-a',owner});await settle(f.t,f.db);});
  }
  if(savedBeforeAck){
   await act(async()=>{f.t.push({t:'live',thread_id:'t',attempt_id:canonicalAttemptId(81),gap:false,deltas:[{offset:0,reasoning:false,text:'Answer in progress'}]});await flush();});
   rows=[{node_id:'canonical-own',kind:'user',selection:{ordinal:0},items:[{kind:'text',item_identity:JSON.stringify(['canonical-own','/content/0']),text:'Own submitted message',text_complete:true}],provenance:{sender:{kind:'human'},client_operation_id:receiptId(f.t,call)!}}];f.db.history.t=rows;
   await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  }
  if(savedBeforeAck){
   expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
   expect(f.model.sendState.peek().kind).toBe('idle');
   expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  }
  await act(async()=>{
   if(outcome==='late error') f.t.ownerError(call.id,'busy');
   else if(outcome!=='lost ACK') f.t.ok(call.id,{message_id:'canonical-own',thread_id:'t'});
   await flush(8);
  });expect(f.model.sendState.peek().kind).toBe('idle');expect(composer.value).toBe('');
  expect(host.querySelector('[data-pending-phase="sending"]')).toBeNull();
  if(savedBeforeAck){expect(host.querySelector('[data-pending-own-message]')).toBeNull();expect(host.querySelectorAll('[data-node="canonical-own"] .message-markdown')).toHaveLength(1);return;}
  expect(host.querySelector('[data-pending-phase="accepted"]')).not.toBeNull();
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(1);
  const acceptedRow=host.querySelector('[data-pending-phase="accepted"]')!;
  expect(acceptedRow.querySelector('.message-sender > small.mono')?.textContent).toBe(f.model.t.value('composer.pending.waiting'));
  expect(acceptedRow.querySelector('.msg > small')).toBeNull();
  expect(acceptedRow.querySelector('.message-sender > small.mono')?.parentElement?.className).toBe('message-sender');
  await act(async()=>{composer.value='Own submitted message';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(composer.value).toBe('Own submitted message');
  await act(async()=>{composer.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush(4);});
  expect(f.t.calls('message.send')).toHaveLength(2);expect(composer.value).toBe('');
  expect(f.model.pendingOwnMessage.peek()).toMatchObject({text:'Own submitted message',receiptId:receiptId(f.t,f.t.calls('message.send').at(-1)!)});
  await act(async()=>{composer.value='Third draft';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  const next=f.t.calls('message.send').at(-1)!;expect(receiptId(f.t,next)!).not.toBe(receiptId(f.t,call)!);f.db.answered.add(next.id);
  await act(async()=>{f.t.ok(next.id,{message_id:'second-canonical',thread_id:'t'});await flush(8);});
  expect(f.model.acceptedOwnMessages.peek()).toHaveLength(2);
  expect(composer.value).toBe('Third draft');
  const equalText:HistoryItem={node_id:'canonical-own',kind:'user',items:[{item_identity:'wrong',kind:'text',text:'Own submitted message',text_complete:true}],provenance:{sender:{kind:'human'}}};
  rows=[{...equalText,selection:{ordinal:0},provenance:{client_operation_id:receiptId(f.t,next)!+'-unrelated'}}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
  expect(f.model.acceptedOwnMessages.peek().map(row=>row.receiptId)).toEqual([receiptId(f.t,call)!,receiptId(f.t,next)!]);
  rows=[{...equalText,node_id:'canonical-own',selection:{ordinal:0},provenance:{client_operation_id:receiptId(f.t,call)!}}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect([...host.querySelectorAll('[data-pending-own-message]')].map(row=>row.textContent)).toEqual([expect.stringContaining('Own submitted message')]);
  expect(host.querySelectorAll('[data-node="canonical-own"] .message-markdown')).toHaveLength(1);
  rows=[...rows,{...equalText,node_id:'second-canonical',selection:{ordinal:1},provenance:{client_operation_id:receiptId(f.t,next)!},items:[{kind:'text',item_identity:'second',text:'Own submitted message',text_complete:true}]}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  expect(host.querySelectorAll('[data-node="canonical-own"] .message-markdown')).toHaveLength(1);
  expect(host.querySelectorAll('[data-node="second-canonical"] .message-markdown')).toHaveLength(1);
  await act(async()=>{composer.value='Third ready draft';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(host.querySelector<HTMLButtonElement>('.composer-root button:last-child')?.disabled).toBe(false);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it.each(['accepted', 'failed', 'scope ended'] as const)('settles an off-screen send: %s', async outcome => {
 const node = (id: string, kind: HistoryItem['kind'] = 'user', operationId?: string): HistoryItem => ({
  node_id:id, kind, items:[{kind:'text', item_identity:`item-${id}`, text:id, text_complete:true}],
  ...(operationId ? {provenance:{client_operation_id:operationId}} : {}),
 });
 const history = Array.from({length:480}, (_, i) => node(`old-${i}`));
 const f = await fixtureConversation({nodes:history});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 const mark = async () => { await act(async () => {
  f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}); await settle(f.t,f.db);
 }); };
 const save = (...rows: HistoryItem[]) => { f.db.history.lead = [...history,...rows]; f.db.historyRevisions.lead!++; };
 const getRect = HTMLElement.prototype.getBoundingClientRect;
 HTMLElement.prototype.getBoundingClientRect = function(this:HTMLElement) {
  const rect=getRect.call(this);
  return this.matches('.conversation-height-token, [data-viewport-key]') ? new DOMRect(rect.x, rect.y, rect.width, 40) : rect;
 };
 try {
  await act(async () => { render(<App context={context}/>,host); await settle(f.t,f.db); });
  const box=host.querySelector<HTMLElement>('.scroll-frame > .scroll')!;
  const rect=box.getBoundingClientRect();
  box.querySelector<HTMLElement>('.vspace')!.getBoundingClientRect=()=>new DOMRect(rect.x, -box.scrollTop, rect.width, rect.height);
  Object.defineProperties(box,{scrollHeight:{value:10000},clientHeight:{value:120}});
  await act(async () => { box.scrollTop=9880; box.dispatchEvent(new Event('scroll')); await flush(); });
  await act(async () => {
   box.dispatchEvent(new WheelEvent('wheel',{deltaY:-800,bubbles:true}));
   box.scrollTop=1; box.dispatchEvent(new Event('scroll')); await flush();
  });
  const win = f.model.longReader.peek()!;
  expect(win.following.peek()).toBe(false);
  expect(host.querySelector('[data-node="old-479"]')).toBeNull();
  const windowReads = f.t.calls('history.window').length;
  let sent!:Promise<boolean>;
  await act(async () => { sent=f.model.send('sent off-screen'); await flush(); });
  const call=f.t.calls('message.send').at(-1)!; f.db.answered.add(call.id);
  expect(f.model.pendingOwnMessage.peek()?.receiptId).toBe(receiptId(f.t,call)!);
  expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  const earlier = node('earlier-answer','assistant_response');
  save(earlier); await mark();
  expect(f.model.pendingOwnMessage.peek()?.receiptId).toBe(receiptId(f.t,call)!);
  await act(async () => {
   if (outcome==='scope ended') f.model.navigate({view:'conversation',threadId:'stream'});
   if (outcome==='failed') f.t.ownerError(call.id,'busy');
   else f.t.ok(call.id,{message_id:'accepted-node',thread_id:'lead'});
   expect(await sent).toBe(outcome==='accepted'); await settle(f.t,f.db);
  });
  if (outcome==='accepted') {
   save(earlier,node('accepted-node','user',receiptId(f.t,call)!),node('new-answer','assistant_response')); await mark();
   expect(win.following.peek()).toBe(false);
   expect(f.model.acceptedOwnMessages.peek()).toMatchObject([{receiptId:receiptId(f.t,call)!}]);
   expect(host.querySelector('[data-node="accepted-node"]')).toBeNull();
  }
  if (outcome!=='scope ended') {
   expect(win.newer.peek()).toBe(true);
   expect(f.t.calls('history.window')).toHaveLength(windowReads);
  }
  if (outcome==='scope ended') await act(async () => {
   f.model.openThread('lead');
   await settle(f.t,f.db);
   expect(f.model.longReader.peek()?.following.peek()).toBe(false);
   f.model.longReader.peek()?.jumpToEnd();
   await settle(f.t,f.db);
  });
  else {
   const scroll = async (top: number) => act(async () => {
    if (top<box.scrollTop) box.dispatchEvent(new WheelEvent('wheel',{deltaY:-800,bubbles:true}));
    box.scrollTop=top; box.dispatchEvent(new Event('scroll')); await flush();
   });
   await scroll(9880);
   if (outcome==='accepted') {
    const held=f.t.calls('history.window').at(-1)!;
    expect(f.t.calls('history.window')).toHaveLength(windowReads+1);
    f.db.answered.add(held.id);
    await scroll(1);
    expect(win.following.peek()).toBe(false);
    expect(f.model.acceptedOwnMessages.peek()).toMatchObject([{receiptId:receiptId(f.t,call)!}]);
    await scroll(9880);
    expect(f.t.calls('history.window')).toHaveLength(windowReads+2);
    const obsolete=f.db.answer(held);
    if (!obsolete.ok) throw new Error('Expected a saved tail for the cancelled read');
    await act(async () => { f.t.ok(held.id,obsolete.result); await flush(); });
    expect(win.newer.peek()).toBe(true);
    expect(f.model.acceptedOwnMessages.peek()).toMatchObject([{receiptId:receiptId(f.t,call)!}]);
   }
   await act(async () => { await settle(f.t,f.db); });
   expect(win.newer.peek()).toBe(false);
  }
  expect(f.model.acceptedOwnMessages.peek()).toEqual([]);
  const tail = [...host.querySelectorAll<HTMLElement>('[data-node]')].map(row=>row.dataset.node).filter(id=>id==='earlier-answer'||id==='accepted-node'||id==='new-answer');
  expect(tail).toEqual(outcome==='accepted' ? ['earlier-answer','accepted-node','new-answer'] : ['earlier-answer']);
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(outcome==='failed'?1:0);
  if (outcome==='failed') expect(host.querySelector('[data-pending-phase="failed"]')).not.toBeNull();
  else expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.t.calls('message.send')).toHaveLength(1);
 } finally { HTMLElement.prototype.getBoundingClientRect=getRect; render(null,host);host.remove();f.model.dispose();f.data.stop(); }
});

it('an old acknowledgement never clears a newer draft generation',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void;
 try{
  await act(async()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false} onSend={()=>new Promise(resolve=>{finish=resolve;})}/>,host));
  const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Submitted original';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();});
  await act(async()=>{input.value='New draft';input.dispatchEvent(new Event('input',{bubbles:true}));finish(true);await flush(4);});
  expect(input.value).toBe('New draft');
 }finally{render(null,host);host.remove();}
});
it('failed acceptance retries the original operation, while navigation invalidates a late ack',async()=>{
 const f=await fixtureModel();
 try{
  let sent=f.model.send('Original failed message');await flush(8);
  const first=f.t.calls('message.send').at(-1)!;
  f.t.ownerError(first.id,'temporary_failure');expect(await sent).toBe(false);
  const operation=f.model.pendingOwnMessage.peek()!.operationId;
  expect(f.model.pendingOwnMessage.peek()!.phase).toBe('failed');
  sent=f.model.resend();await flush(8);
  const second=f.t.calls('message.send').at(-1)!;
  expect(f.model.pendingOwnMessage.peek()!.operationId).toBe(operation);expect(second.args).toEqual(first.args);
  f.model.navigate({view:'conversation',threadId:'lead'});await flush(8);
  f.t.ok(second.id,{message_id:'canonical-late',thread_id:f.model.pendingOwnMessage.peek()?.threadId??'lead'});
  expect(await sent).toBe(false);expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
 }finally{f.model.dispose();f.data.stop();}
});
it('actual Composer Enter preserves an unconfirmed draft and does not double-submit a held request',async()=>{
 const host=document.createElement('div');document.body.append(host);let calls=0,finish!:(ok:boolean)=>void;
 const feedback = 'Acceptance unconfirmed';
 const show=(canSend:boolean)=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" shortcutHint={feedback} feedback={canSend?undefined:feedback} sendLabel="Send" canSend={canSend} busy={false} onSend={()=>{calls++;return new Promise<boolean>(resolve=>{finish=resolve;});}}/>,host);
 try{
  await act(async()=>show(true));const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Original uncertain message';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  expect(calls).toBe(1);expect(input.value).toBe('Original uncertain message');
  await act(async()=>{show(false);finish(false);await flush(4);});
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  expect(calls).toBe(1);expect(input.value).toBe('Original uncertain message');expect(host.querySelector('[role="status"]')?.textContent).toBe(feedback);
 }finally{render(null,host);host.remove();}
});
it('reserves eight entries and UTF-8 bytes before dispatch without evicting acknowledged text',async()=>{
 const f=await fixtureModel();
 try{
  for(let i=0;i<8;i++){
   const sending=f.model.send(`Accepted ${i}`);await flush(4);const call=f.t.calls('message.send').at(-1)!;
   f.t.ok(call.id,{message_id:`saved-${i}`,thread_id:f.model.handle.peek()!.threadId});expect(await sending).toBe(true);
   expect(f.model.pendingOwnMessage.peek()).toBeUndefined();expect(f.model.acceptedOwnMessages.peek()).toHaveLength(i+1);
  }
  expect(await f.model.send('Ninth draft')).toBe(false);expect(f.t.calls('message.send')).toHaveLength(8);
  expect(f.model.ownSendCapacityReason.peek()).toBe(true);expect(f.model.acceptedOwnMessages.peek()[0]!.text).toBe('Accepted 0');
  f.model.navigate({view:'conversation',threadId:'lead'});await flush(4);expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);
 }finally{f.model.dispose();f.data.stop();}
 const g=await fixtureModel();
 try{
  expect(await g.model.send('界'.repeat(Math.floor(4*1024*1024/3)+1))).toBe(false);
  expect(g.t.calls('message.send')).toHaveLength(0);expect(g.model.ownSendCapacityReason.peek()).toBe(true);
 }finally{g.model.dispose();g.data.stop();}
});
it('rapid native input and Enter capture the current draft before a reactive render, then clear on same-generation ack',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void;const sent:string[]=[];
 const show=()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false} onSend={text=>{sent.push(text);return new Promise(resolve=>{finish=resolve;});}}/>,host);
 try{
  await act(async()=>show());const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Rapid original';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  expect(sent).toEqual(['Rapid original']);
  await act(async()=>{show();finish(true);await flush(4);});expect(input.value).toBe('');
 }finally{render(null,host);host.remove();}
});
it('an unchanged native input notification does not become a new draft generation during acknowledgement',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void;
 try{
  await act(async()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false} onSend={()=>new Promise(resolve=>{finish=resolve;})}/>,host));
  const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Original';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  await act(async()=>{input.dispatchEvent(new Event('input',{bubbles:true}));finish(true);await flush(4);});expect(input.value).toBe('');
 }finally{render(null,host);host.remove();}
});
it('real edits, even restored text, remain a different generation; composing Enter never submits',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void,calls=0;
 try{
  await act(async()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false} onSend={()=>{calls++;return new Promise(resolve=>{finish=resolve;});}}/>,host));
  const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Original';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));});expect(calls).toBe(0);
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  await act(async()=>{input.value='Different';input.dispatchEvent(new Event('input',{bubbles:true}));input.value='Original';input.dispatchEvent(new Event('input',{bubbles:true}));finish(true);await flush(4);});
  expect(input.value).toBe('');expect(calls).toBe(1);
 }finally{render(null,host);host.remove();}
});

it('does not send when Safari confirms an IME conversion, but sends on the next plain Enter', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const sent: string[] = [];
  const converted = '\u65e5\u672c\u8a9e';
  try {
    await act(async () => render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false}
      onSend={async text => { sent.push(text); return true; }} />, host));
    const input = host.querySelector('textarea')!;
    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.value = converted;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: converted }));
      const confirming = new KeyboardEvent('keydown', { key: 'Enter', isComposing: false, bubbles: true, cancelable: true });
      Object.defineProperty(confirming, 'keyCode', { value: 229 });
      input.dispatchEvent(confirming);
      expect(confirming.defaultPrevented).toBe(false);
    });
    expect(sent).toEqual([]);
    expect(input.value).toBe(converted);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(sent).toEqual([converted]);
  } finally { render(null, host); host.remove(); }
});

for (const renderMode of ['app','ordered'] as const) it(`actual own cohort differential: ${renderMode}`,async()=>{
 const f=await fixtureModel({capabilities:['history.window'],configure(db){db.threads={t:summary('t')};db.details.t=details('t');db.history.t=[];const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:{thread_id:'t',revision:2,total:db.history.t?.length??0,items:db.history.t??[]}}:base(call);}});
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 const node=(id:string,text?:string,complete?:boolean):HistoryItem=>({node_id:id,kind:'user',selection:{ordinal:id==='a'?0:1},items:text===undefined?[]:[{kind:'text',item_identity:id,text,text_complete:complete??false}],provenance:{sender:{kind:'human'},client_operation_id:receiptId(f.t,f.t.calls('message.send')[id==='a'?0:1]!)}});
 const sendAndAck=async(text:string,id:string)=>{const area=host.querySelector<HTMLTextAreaElement>('textarea');if(renderMode==='app'){area!.value=text;area!.dispatchEvent(new Event('input',{bubbles:true}));area!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush();}else{const sent=f.model.send(text);await flush();expect(f.model.pendingOwnMessage.peek()?.text).toBe(text);void sent;}const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);await act(async()=>{f.t.ok(call.id,{message_id:id,thread_id:'t'});await flush(8);});};
 const paint=async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);await flush(12);};
 try{
  await act(async()=>{if(renderMode==='app')render(<App context={context}/>,host);else {await settle(f.t,f.db);const handle=f.model.handle.peek()!,win=f.model.longReader.peek()!;render(<OrderedHistory model={f.model} handle={handle} win={win} t={f.model.t.peek()}/>,host);}await settle(f.t,f.db);});
  await sendAndAck('Original A','a');await sendAndAck('Original B','b');
  expect(f.model.acceptedOwnMessages.peek().map(row=>row.messageId)).toEqual(['a','b']);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
  f.db.history.t=[node('a'),node('b','Saved B',true)];await act(paint);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(0);expect(f.model.acceptedOwnMessages.peek()).toEqual([]);expect(host.textContent).toContain('Saved B');
  f.db.history.t=[node('a','Saved A',true),node('b','Saved B',true)];await act(paint);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(0);expect(host.querySelectorAll('.msg')).toHaveLength(2);expect([...host.querySelectorAll('.message-markdown')].map(x=>x.textContent?.trim())).toEqual(['Saved A','Saved B']);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('actual committed local region rejects stale cohort retirement and retires once after the echo',async()=>{
 const f=await fixtureModel({route:'conversation',threadId:'lead',configure(db){db.history.lead=[];db.work.lead=[];}});
 try{
  const accept=async(text:string,id:string)=>{const sent=f.model.send(text);await flush();const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);f.t.ok(call.id,{message_id:id,thread_id:'lead'});expect(await sent).toBe(true);};
  await accept('A','a');
  const win=f.model.longReader.value!,old=win.acceptedView.peek();
  const node=(id:string,ordinal:number):HistoryItem=>({node_id:id,kind:'user',selection:{ordinal},items:[{kind:'text',item_identity:id,text:id,text_complete:true}],provenance:{sender:{kind:'human'},client_operation_id:receiptId(f.t,f.t.calls('message.send')[id==='a'?0:1]!)}});
  f.db.history.lead=[node('a',0)];let newer:Promise<boolean>|undefined,reentered=false;
  const stop=win.acceptedView.subscribe(ref=>{
   expect(win.acceptedView.isCurrent(ref)).toBe(true);
   if(!reentered&&ref.displayPlan!.localRegion.retire.length){
    reentered=true;newer=f.model.send('B');
  }});
  win.changed();await flush();
  const read=f.t.calls('history.window').find(call=>!f.db.answered.has(call.id))!;expect(read).toBeDefined();
  const reply=f.db.answer(read);f.db.answered.add(read.id);if(reply.ok)f.t.ok(read.id,reply.result);else f.t.ownerError(read.id,reply.code);
  await flush(16);stop();expect(reentered).toBe(true);
  expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);expect(f.model.pendingOwnMessage.peek()?.text).toBe('B');
  const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);f.t.ok(call.id,{message_id:'b',thread_id:'lead'});expect(await newer).toBe(true);
  expect(win.refreshConversationInput(old)).toBe(false);expect(f.model.acceptedOwnMessages.peek()).toHaveLength(1);
  const before=win.acceptedView.peek(),cohort=f.model.acceptedOwnMessages.peek();
  win.acceptedView.revoke();expect(win.refreshConversationInput(before)).toBe(false);
  expect(win.acceptedView.peek()).toBe(before);expect(f.model.acceptedOwnMessages.peek()).toBe(cohort);
  f.db.history.lead=[node('a',0),node('b',1)];win.changed();await settle(f.t,f.db);
  expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);
  const final=win.acceptedView.peek();expect(final.displayPlan?.localRegion.localRows).toHaveLength(0);
  expect(win.refreshConversationInput(final)).toBe(true);expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);
 }finally{f.model.dispose();f.data.stop();}
});

for(const withPrefix of [false,true])for(const ids of [['2'],['2','3','4','5']])it(`unrelated assistant stays canonical before own local suffix: prefix=${withPrefix} count=${ids.length}`,async()=>{
 let revision=1;
 const prefixRows=withPrefix?[{node_id:'prefix',kind:'user' as const,selection:{ordinal:0},items:[{kind:'text' as const,item_identity:'prefix-a',text:'Existing prefix A',text_complete:true},{kind:'text' as const,item_identity:'prefix-b',text:'Existing prefix B',text_complete:true}]}]:[];
 const f=await fixtureModel({capabilities:['history.window'],configure(db){db.threads={t:summary('t')};db.details.t=details('t');db.history.t=prefixRows;const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:{thread_id:'t',revision,total:db.history.t?.length??0,items:db.history.t??[]}}:base(call);}});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const area=host.querySelector<HTMLTextAreaElement>('textarea')!;
  for(const id of ids){await act(async()=>{area.value=`Diagnostic own ${id}`;area.dispatchEvent(new Event('input',{bubbles:true}));area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush();});const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);await act(async()=>{f.t.ok(call.id,{message_id:`own-${id}`,thread_id:'t'});await flush();});}
  const assistantRow={node_id:'assistant-arrival',kind:'assistant_response' as const,selection:{ordinal:prefixRows.length},items:[{kind:'text' as const,item_identity:'response',text:'Diagnostic assistant receipt response',text_complete:true}]};
  const prefixTexts=prefixRows.flatMap(row=>row.items?.flatMap(item=>item.kind==='text'?[item.text]:[])??[]);
  const ownTexts=ids.map(id=>`Diagnostic own ${id}`),expectedBefore=[...prefixTexts,'Diagnostic assistant receipt response',...ownTexts];
  f.db.history.t=[...prefixRows,assistantRow];revision++;await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);await flush(12);});
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(ids.length);expect([...host.querySelectorAll('.msg')].map(row=>row.querySelector('.message-markdown')?.textContent?.trim())).toEqual(expectedBefore);const assistant=host.querySelector('[data-node="assistant-arrival"]');
  const savedOwnRows=ids.map((id,index)=>({node_id:`own-${id}`,kind:'user' as const,selection:{ordinal:prefixRows.length+1+index},provenance:{client_operation_id:receiptId(f.t,f.t.calls('message.send')[index]!)},items:[{kind:'text' as const,item_identity:`body-${id}`,text:`Diagnostic own ${id}`,text_complete:true}]}));
  f.db.history.t=[...prefixRows,assistantRow,...savedOwnRows];revision+=5;await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);await flush(12);});
  expect([...host.querySelectorAll('.msg')].map(row=>row.querySelector('.message-markdown')?.textContent?.trim())).toEqual(expectedBefore);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(0);expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);expect(host.querySelector('[data-node="assistant-arrival"]')).toBe(assistant);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('Composer clears the reserved original immediately while ACK is held and preserves the next draft',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void,reserve:(()=>void)|undefined,calls=0;
 try{
 await act(async()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false} onSend={(_text,onReserved)=>{calls++;reserve=onReserved;onReserved?.();return new Promise(resolve=>{finish=resolve;});}}/>,host));
 const area=host.querySelector('textarea')!;
 await act(async()=>{area.value='Original';area.dispatchEvent(new Event('input',{bubbles:true}));area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
 expect(reserve).toBeTypeOf('function');await act(async()=>{reserve!();});expect(area.value).toBe('');
 await act(async()=>{area.value='New draft';area.dispatchEvent(new Event('input',{bubbles:true}));reserve!();area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));finish(true);await flush();});
 expect(area.value).toBe('New draft');expect(calls).toBe(1);
 }finally{render(null,host);host.remove();}
});
for(const outcome of [false,true])it(`Composer old reservation and ACK cannot erase another scope or edited generation accepted=${outcome}`,async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void,reserve:(()=>void)|undefined;
 const props={label:'Message',placeholder:'',hint:'',sendLabel:'Send',canSend:true,busy:false};
 const onSend=(_text:string,onReserved?:()=>void)=>{reserve=onReserved;return new Promise<boolean>(resolve=>{finish=resolve;});};
 try{
 await act(async()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} {...props} draftScope="owner/thread/A" onSend={onSend}/>,host));const area=host.querySelector('textarea')!;
 await act(async()=>{area.value='Original';area.dispatchEvent(new Event('input',{bubbles:true}));area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
 expect(area.value).toBe('Original');
 await act(async()=>{render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} {...props} draftScope="owner/thread/B" onSend={onSend}/>,host);});
 expect(area.value).toBe('');
 await act(async()=>{area.value='Other draft';area.dispatchEvent(new Event('input',{bubbles:true}));reserve!();finish(outcome);await flush();});expect(area.value).toBe('Other draft');
 }finally{render(null,host);host.remove();}
});
it('Composer failed reserved send preserves the next draft without automatic restoration',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void;
 try{
 await act(async()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" canSend busy={false} onSend={(_text,reserve)=>{reserve?.();return new Promise(resolve=>{finish=resolve;});}}/>,host));const area=host.querySelector('textarea')!;
 await act(async()=>{area.value='Owned original';area.dispatchEvent(new Event('input',{bubbles:true}));area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});expect(area.value).toBe('');
 await act(async()=>{area.value='Next';area.dispatchEvent(new Event('input',{bubbles:true}));finish(false);await flush();});expect(area.value).toBe('Next');
 }finally{render(null,host);host.remove();}
});
it('keeps the next draft across held ACK and same-stack submit guard, then accepts it after ACK continuation',async()=>{
 const host=document.createElement('div');document.body.append(host);
 let calls=0,reservations=0,finish!:(ok:boolean)=>void;
 const observed:{stage:string;draft:string;calls:number;reservations:number}[]=[];
 const send=()=>{calls++;return new Promise<boolean>(resolve=>{finish=resolve;});};
 const show=()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Draft" placeholder="" sendLabel="Send" canSend busy={false} onSend={(_text,notify)=>{reservations++;notify?.();return send();}}/>,host);
 try{
  await act(async()=>show());const input=host.querySelector('textarea')!;
  const enter=()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  await act(async()=>{input.value='First';input.dispatchEvent(new Event('input',{bubbles:true}));enter();});
  expect(calls).toBe(1);expect(input.value).toBe('');
  await act(async()=>{input.value='Next draft';input.dispatchEvent(new Event('input',{bubbles:true}));enter();
   observed.push({stage:'held-ack',draft:input.value,calls,reservations});
   finish(true);enter();observed.push({stage:'same-stack-after-resolve',draft:input.value,calls,reservations});await flush(4);
  });
  expect(observed).toEqual([{stage:'held-ack',draft:'Next draft',calls:1,reservations:1},{stage:'same-stack-after-resolve',draft:'Next draft',calls:1,reservations:1}]);
  expect(input.value).toBe('Next draft');
  await act(async()=>{enter();await flush(2);});expect(calls).toBe(2);expect(reservations).toBe(2);expect(input.value).toBe('');
  await act(async()=>{finish(true);await flush(4);});
 }finally{render(null,host);host.remove();}
});
it('recomputes local byte hint from the edited draft without reservation or clearing text',async()=>{
 const f=await fixtureModel(),host=document.createElement('div');document.body.append(host);
 const scope=f.model.ownMutationScope();
 f.model.acceptedOwnMessages.value=[{threadId:'lead',scope,operationId:'retained',text:'x'.repeat(4194301),phase:'accepted',plainMessageSend:true,clientOrdinal:1}];
 const show=()=>render(<Composer stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Draft" placeholder="" sendLabel="Send" canSend={true} busy={false} draftScope={scope} draftStatus={text=>{const reason=f.model.localSendAdmission(text);return {blocked:reason!=='ready',feedback:reason};}} onSend={(text,notify)=>f.model.send(text,notify)}/>,host);
 try{
  await act(async()=>show());const input=host.querySelector('textarea')!;
  for(const [text,reason,blocked] of [['あx','bytesfull',true],['あ','ready',false],['xx','ready',false]] as const){
   await act(async()=>{input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));});
   expect(host.querySelector('[role="status"]')?.textContent).toBe(reason);expect(host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.getAttribute('aria-disabled')).toBe(blocked ? 'true' : null);expect(input.value).toBe(text);
  }
  expect(f.t.calls('message.send')).toHaveLength(0);expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('a locally denied draft fires no reservation notification and preserves original operation retry identity',async()=>{
 const f=await fixtureModel();
 try{
  let notified=0;expect(await f.model.send('あ'.repeat(1398102),()=>{notified++;})).toBe(false);
  expect(notified).toBe(0);expect(f.t.calls('message.send')).toHaveLength(0);expect(f.model.localSendAdmission('small edited draft')).toBe('ready');
  const sent=f.model.send('Original retry text');await flush(8);const first=f.t.calls('message.send').at(-1)!;
  f.t.ownerError(first.id,'temporary_failure');expect(await sent).toBe(false);expect(f.model.canResend()).toBe(true);
  const original=f.model.pendingOwnMessage.peek()!;const before=f.t.calls('message.send').length;
  for(let n=0;n<3;n++)expect(f.model.canResend()).toBe(true);expect(f.t.calls('message.send')).toHaveLength(before);expect(f.model.pendingOwnMessage.peek()).toBe(original);
  const retried=f.model.resend();await flush(8);const second=f.t.calls('message.send').at(-1)!;
  expect(receiptId(f.t,second)).toBe(receiptId(f.t,first));expect(second.args).toEqual(first.args);expect(notified).toBe(0);
  f.t.ownerError(second.id,'temporary_failure');await retried;
  f.model.navigate({view:'conversation',threadId:'lead'});await flush(8);expect(f.model.canResend()).toBe(false);
  expect(await f.model.resend()).toBe(false);expect(f.t.calls('message.send')).toHaveLength(before+1);
 }finally{f.model.dispose();f.data.stop();}
});
it('retry display eligibility rejects owner ABA and route ABA without dispatch side effects',async()=>{
 for(const mode of ['owner','route'] as const){
  const f=await fixtureModel();
  try{
   const sent=f.model.send('Protected original');await flush(8);const call=f.t.calls('message.send').at(-1)!;
   f.t.ownerError(call.id,'temporary_failure');await sent;const original=f.model.pendingOwnMessage.peek()!;
   expect(f.model.canResend(original)).toBe(true);
   const owner=f.data.owner.peek();
   if(mode==='owner'&&owner.state==='connected'){
    f.t.push({t:'owner',event:'connected',owner:{...owner,info:{...owner.info,instance_id:'different-owner'}}});await flush(8);
    f.t.push({t:'owner',event:'connected',owner});await flush(8);
   }else {f.model.navigate({view:'conversation',threadId:'lead'});await flush(8);f.model.navigate({view:'conversation',threadId:'lead'});await flush(8);}
   const count=f.t.calls('message.send').length;
   expect(f.model.canResend(original)).toBe(false);expect(await f.model.resend(original)).toBe(false);expect(f.t.calls('message.send')).toHaveLength(count);
  }finally{f.model.dispose();f.data.stop();}
 }
});

it("deferred response_budget body button reads typed history and renders full visible", async () => {
 await bodyReadControlCase(false);
});

it("partial response_budget body button reads typed history and renders full visible", async () => {
 await bodyReadControlCase(true);
});

it('accepted live preview retires after saved >16KiB body loads through the ordinary button',async()=>{
 const excerpt='E'.repeat(16000),full=`${excerpt}${'X'.repeat(1024)}FULL_BODY`;
 expect(new TextEncoder().encode(full).byteLength).toBeGreaterThan(16 * 1024);
 let rows:HistoryItem[]=[];const attempt=canonicalAttemptId(1);
 const f=await fixtureModel({capabilities:['history.window'],route:'conversation',threadId:'t',configure(db){db.threads={t:summary('t')};db.details.t=details('t');db.history.t=rows;const base=db.answer.bind(db);db.answer=call=>{if(call.command==='history.read')return {ok:true,result:{node_id:'saved-assistant',kind:'assistant_response',text:full,provenance:{sender:{kind:'assistant'},attempt_id:attempt}}};return call.command==='history.window'?{ok:true,result:{thread_id:'t',revision:1,total:rows.length,items:rows}}:base(call)}}});
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 try{await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const handle=f.model.handle.peek()!,accepted=f.model.longReader.peek()!.acceptedView;
  type Tuple={source:'accepted'|'live';generation:number;live:number;canonical:boolean};
  const tuples:Tuple[]=[];let collecting=false;
  const record=(tuple:Tuple)=>{if(collecting)tuples.push(tuple);};
  const stopAccepted=accepted.subscribe(ref=>record({source:'accepted',generation:ref.generation,live:handle.handoff.value.length,canonical:ref.rows.some(row=>row.node_id==='saved-assistant')}));
  const stopLive=handle.handoff.subscribe(records=>record({source:'live',generation:accepted.peek().generation,live:records.length,canonical:accepted.peek().rows.some(row=>row.node_id==='saved-assistant')}));
  f.t.push({t:'live',thread_id:'t',attempt_id:attempt,gap:false,deltas:[{offset:0,reasoning:false,text:'live preview'}]});await flush(8);
  expect(host.textContent).toContain('live preview');expect(handle.handoff.value.some(record=>record.attemptId===attempt)).toBe(true);
  tuples.length=0;collecting=true;
  const before=accepted.peek();
  record({source:'accepted',generation:before.generation,live:handle.handoff.value.length,canonical:before.rows.some(row=>row.node_id==='saved-assistant')});
  rows=[{node_id:'saved-assistant',kind:'assistant_response',selection:{ordinal:0},items:[{kind:'text',item_identity:'answer',text:excerpt,text_complete:false}],provenance:{sender:{kind:'assistant'},attempt_id:attempt}},{node_id:'newer-complete',kind:'assistant_response',selection:{ordinal:1},items:[{kind:'text',item_identity:'newer',text:'newer complete',text_complete:true}],provenance:{sender:{kind:'assistant'}}}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect(handle.handoff.value.some(record=>record.attemptId===attempt)).toBe(false);expect(tuples.length).toBeGreaterThan(1);
  const committedRef=f.model.longReader.peek()!.acceptedView.peek(),planSources=committedRef.displayPlan!.entries.map(entry=>entry.item.source);
  expect(committedRef.rows.some(row=>row.node_id==='saved-assistant'&&row.kind==='assistant_response'&&row.provenance?.attempt_id===attempt)).toBe(true);
  expect(planSources.filter(source=>"domain" in source&&source.domain==='live'&&source.attemptId===attempt)).toHaveLength(0);
  expect(f.model.handle.peek()!.handoff.value).toHaveLength(0);
  const states=tuples.map(({source,canonical,live})=>({source,canonical,live}));
  const invalid=states.filter(tuple=>!(tuple.canonical===false&&tuple.live===1 || tuple.canonical===true&&tuple.live===0));
  if(invalid.length)throw new Error(`Invalid accepted/live transition tuples: ${JSON.stringify(states)}`);
  expect(states.some(tuple=>tuple.canonical===false&&tuple.live===1)).toBe(true);
  expect(states.some(tuple=>tuple.canonical===true&&tuple.live===0)).toBe(true);
  let acceptedSeen=false;for(const tuple of states){if(tuple.canonical)acceptedSeen=true;if(acceptedSeen)expect(tuple.canonical).toBe(true);}
  expect(states.at(-1)).toMatchObject({canonical:true,live:0});
  expect(new Set(states.map(tuple=>tuple.source))).toEqual(new Set(['accepted','live']));
  const automatic=f.t.calls('history.read').map(call=>requestedHistoryNode(call));
  expect(automatic).not.toContain('saved-assistant');
  const olderRow=host.querySelector('[data-node="saved-assistant"]');
  expect(olderRow).toBeDefined();
  const button=[...olderRow!.querySelectorAll<HTMLButtonElement>('button')].find(node=>node.textContent?.includes(f.model.t.value('convo.fullMessage')));expect(button).toBeDefined();
  const beforeClick=f.t.calls('history.read').length;
  await act(async()=>{(button as HTMLButtonElement).click();await settle(f.t,f.db)});
  const fresh=f.t.calls('history.read').slice(beforeClick);
  expect(fresh).toHaveLength(1);expect(requestedHistoryNode(fresh[0]!)).toBe('saved-assistant');
  expect(olderRow!.querySelector('.message-markdown')?.textContent).toContain('FULL_BODY');
  expect(tuples.length).toBeGreaterThan(1);stopAccepted();stopLive();
 }finally{render(null,host);host.remove();f.data.stop()}
});

it("retires an ACKed pending row on a four-message Thread and saves the streamed answer", async () => {
 const history: HistoryItem[] = [
  { node_id: "u1", kind: "user", selection: { ordinal: 0 }, excerpt: "First message" },
  { node_id: "a1", kind: "assistant_response", selection: { ordinal: 1 }, items: [{ kind: "text", item_identity: "a1", text: "First answer", text_complete: true }] },
 ];
 const f = await fixtureModel({ capabilities: ["history.window"], route: "conversation", threadId: "t", configure(db) {
  db.threads = { t: summary("t") }; db.details.t = details("t"); db.history.t = [...history]; db.historyRevisions.t = 1;
  const base = db.answer.bind(db);
  db.answer = call => {
   if (call.command !== "history.window") return base(call);
   const admission = base(call);
   if (!admission.ok) return admission;
   return { ok: true, result: { thread_id: "t", revision: db.historyRevisions.t, total: db.history.t?.length ?? 0, items: db.history.t } };
  };
 }});
 const host = document.createElement("div"); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
 try {
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  await act(async () => { void f.model.send("Third message"); await flush(8); });
  const send = f.t.calls("message.send").at(-1)!; f.db.answered.add(send.id);
  await act(async () => { f.t.ok(send.id, { message_id: "u3", thread_id: "t", delivery_status: "accepted" }); await flush(8); });
  expect(host.querySelector('[data-pending-own-message]')?.textContent).toContain("Third message");
  expect(f.model.acceptedOwnMessages.peek()).toHaveLength(1);
  await act(async () => { f.t.push({ t: "live", thread_id: "t", attempt_id: canonicalAttemptId(82), gap: false, deltas: [{ offset: 0, reasoning: false, text: "Third answer streaming" }] }); await flush(8); });
  expect(host.textContent).toContain("Third answer streaming");
  const receipt = receiptId(f.t, send)!;
  f.db.history.t = [...history,
   { node_id: "u3", kind: "user", selection: { ordinal: 2 }, items: [{ kind: "text", item_identity: JSON.stringify(["u3", "/content/0"]), text: "Third message", text_complete: true }], provenance: { sender: { kind: "human" }, client_operation_id: receipt } },
   { node_id: "a3", kind: "assistant_response", selection: { ordinal: 3 }, items: [{ kind: "text", item_identity: "a3", text: "Third answer saved", text_complete: true }] }];
  f.db.historyRevisions.t = 2;
  await act(async () => { f.t.push({ t: "attempt_end", thread_id: "t", attempt_id: canonicalAttemptId(82), outcome: "adopted", seq: 1 }); f.t.push({ t: "changed", config_changed: false, thread_ids: ["t"], list: false }); await settle(f.t, f.db); });
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);
  expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  expect(host.querySelector('[data-node="u3"]')?.textContent).toContain("Third message");
  expect(host.querySelector('[data-node="a3"]')?.textContent).toContain("Third answer saved");
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("auto-loads only the newest typed prose body once", async () => {
  let rows: HistoryItem[] = [{ node_id: "new", kind: "assistant_response", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "first", text: "Newest first", text_complete: true }, { kind: "text", item_identity: "second", text: "Newest partial", text_complete: false }] }];
  const f = await fixtureModel({ capabilities: ["history.window"], route: "conversation", threadId: "t", configure(db) { db.threads = { t: summary("t") }; db.details.t = details("t"); db.history.t = rows; const base = db.answer.bind(db); db.answer = call => call.command === "history.read" ? { ok: true, result: { node_id: "new", kind: "assistant_response", text: "Newest first\nNewest full", provenance: { sender: { kind: "assistant" } } } } : call.command === "history.window" ? { ok: true, result: { thread_id: "t", revision: 1, total: rows.length, items: rows } } : base(call); } });
  const host = document.createElement("div"); document.body.append(host);
  try { await act(async () => { render(<App context={{ model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])), designs: [], setPrefs() {}, submitToken: async () => false }} />, host); await settle(f.t, f.db); await flush(8); }); expect(f.t.calls("history.read").map(call => requestedHistoryNode(call))).toEqual(["new"]); const autoId=f.t.calls("history.read")[0]!.id; expect(host.textContent).toContain("Newest full"); f.t.push({t:"changed", config_changed: false,thread_ids:["t"],list:false}); await settle(f.t,f.db); expect(f.t.calls("history.read")).toHaveLength(1); expect(f.t.calls("history.read")[0]!.id).toBe(autoId); } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("mounted stale auto body refuses an old cursor after rev2/rev3 windows", async () => {
 const f=await fixtureModel({capabilities:["history.window"],route:"inbox",threadId:"t",configure(db){db.threads={t:summary("t")};db.details.t=details("t");db.history.t=[];db.historyRevisions.t=1;}});
 const readWindowCalls:unknown[]=[];let restoreReadWindow:(()=>void)|undefined;let restoreResponder:(()=>void)|undefined;let capturedHandle:ReturnType<typeof f.model.handle.peek>=undefined,capturedReader:ReturnType<typeof f.model.longReader.peek>=undefined;
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 const old:HistoryItem={node_id:'old-tail',kind:'assistant_response',selection:{ordinal:0},items:[{kind:'text',item_identity:'answer',text:'old prefix',text_complete:false}]};
 const newer:HistoryItem={node_id:'new-tail',kind:'assistant_response',selection:{ordinal:1},items:[{kind:'text',item_identity:'answer',text:'new complete',text_complete:true}]};
 const windowTrace:{phase:string;emitted:number[];pending:number[];answered:number[];canceled:number[];revision:number|undefined;readWindow:number;handleSame:boolean;readerSame:boolean}[]=[];const traceWindows=(phase:string)=>{const emitted=f.t.calls('history.window').map(call=>call.id),canceled=f.t.cancels();return windowTrace.push({phase,emitted,pending:f.t.calls('history.window').filter(call=>!f.db.answered.has(call.id)&&!canceled.includes(call.id)).map(call=>call.id),answered:f.t.calls('history.window').filter(call=>f.db.answered.has(call.id)).map(call=>call.id),canceled:emitted.filter(id=>canceled.includes(id)),revision:f.model.longReader.peek()?.acceptedView.peek().revision,readWindow:readWindowCalls.length,handleSame:capturedHandle!==undefined&&f.model.handle.peek()===capturedHandle,readerSame:capturedReader!==undefined&&f.model.longReader.peek()===capturedReader});};const answerPending=()=>answerMountedAncillary(f);
 try{await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  f.db.history.t=[old];f.db.historyRevisions.t=2;f.model.openThread('t');await flush(4);await answerPending();await flush(6);traceWindows('after-rev2-answer');
  expect(f.model.longReader.peek()!.acceptedView.peek().revision,JSON.stringify(windowTrace)).toBe(2);
  const rev2Handle=f.model.handle.peek(),rev2Reader=f.model.longReader.peek();capturedHandle=rev2Handle;capturedReader=rev2Reader;expect(rev2Handle).not.toBeNull();expect(rev2Reader).not.toBeNull(); const tracedHandle=rev2Handle!;const originalReadWindow=tracedHandle.readWindow;const originalDescriptor=Object.getOwnPropertyDescriptor(tracedHandle,'readWindow');if(!originalDescriptor)throw new Error('missing readWindow descriptor');Object.defineProperty(tracedHandle,'readWindow',{...originalDescriptor,value:(...args:Parameters<typeof originalReadWindow>)=>{readWindowCalls.push(args[0]);return originalReadWindow.apply(tracedHandle,args);}});restoreReadWindow=()=>Object.defineProperty(tracedHandle,'readWindow',originalDescriptor);restoreResponder=installMountedWindowResponder(f);
  const oldCall=f.t.calls('history.read').at(-1);expect(oldCall).not.toBeNull();expect(f.t.calls('history.read').map(call=>requestedHistoryNode(call))).toEqual(['old-tail']);expect(host.querySelector('[data-node="old-tail"]')).not.toBeNull();expect(host.querySelector('[data-node="old-tail"]')!.textContent).toContain('old prefix');
  f.db.history.t=[old,newer];f.db.historyRevisions.t=3;traceWindows('before-rev3-jump');f.model.longReader.peek()!.jumpToEnd();await flush(4);traceWindows('after-rev3-jump');await answerPending();await flush(6);traceWindows('after-rev3-answer');
  expect(f.model.longReader.peek()!.acceptedView.peek().revision,JSON.stringify(windowTrace)).toBe(3);
  expect(f.model.handle.peek()).toBe(rev2Handle);expect(f.model.longReader.peek()).toBe(rev2Reader);expect(f.model.longReader.peek()!.acceptedView.peek().rows.map(row=>row.node_id)).toEqual(['old-tail','new-tail']);expect(host.querySelector('[data-node="new-tail"]')?.textContent).toContain('new complete');
  f.t.ok(oldCall!.id,{node_id:'old-tail',kind:'assistant_response',text:'OLD_FULL_SHOULD_NOT_RENDER',next_cursor:'stale-next'});await flush(8);
  expect(f.t.calls('history.read')).toHaveLength(1);const oldMarkdown=[...host.querySelectorAll('[data-node="old-tail"] .message-markdown')].map(node=>node.textContent??'').join('\n');expect(oldMarkdown).not.toContain('OLD_FULL_SHOULD_NOT_RENDER');expect(oldMarkdown).toContain('old prefix');
 }finally{restoreResponder?.();restoreReadWindow?.();render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("mounted click joins the held old cursor read", async () => {
 const f=await fixtureModel({capabilities:["history.window"],route:"inbox",threadId:"t",configure(db){db.threads={t:summary("t")};db.details.t=details("t");db.history.t=[];db.historyRevisions.t=1;}});
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 const old:HistoryItem={node_id:'old-tail',kind:'assistant_response',selection:{ordinal:0},items:[{kind:'text',item_identity:'answer',text:'old prefix',text_complete:false}]};
 const newer:HistoryItem={node_id:'new-tail',kind:'assistant_response',selection:{ordinal:1},items:[{kind:'text',item_identity:'answer',text:'new complete',text_complete:true}]};
 const answerPending=()=>answerMountedAncillary(f);let restoreResponder:(()=>void)|undefined;
 try{await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  f.db.history.t=[old];f.db.historyRevisions.t=2;f.model.openThread('t');await flush(4);await answerPending();await flush(6);
  expect(f.model.longReader.peek()!.acceptedView.peek().revision).toBe(2);
  const rev2Handle=f.model.handle.peek(),rev2Reader=f.model.longReader.peek();expect(rev2Handle).not.toBeNull();expect(rev2Reader).not.toBeNull();
  const oldCall=f.t.calls('history.read').at(-1);expect(oldCall).not.toBeNull();expect(f.t.calls('history.read').map(call=>requestedHistoryNode(call))).toEqual(['old-tail']);expect(host.querySelector('[data-node="old-tail"]')).not.toBeNull();expect(host.querySelector('[data-node="old-tail"]')!.textContent).toContain('old prefix');
  const oldRow=host.querySelector('[data-node="old-tail"]');expect(oldRow).not.toBeNull();const oldButton=[...oldRow!.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.includes(f.model.t.value('convo.loadingBody')));expect(oldButton).not.toBeNull();expect(oldButton!.disabled).toBe(false);expect(f.t.calls('history.read').map(call=>call.args)).toEqual([{node_id:'old-tail'}]);await act(async()=>{oldButton!.click();await flush(2);});expect(f.t.calls('history.read').map(call=>call.args)).toEqual([{node_id:'old-tail'}]);
  f.db.history.t=[old,newer];f.db.historyRevisions.t=3;restoreResponder=installMountedWindowResponder(f);f.model.longReader.peek()!.jumpToEnd();await flush(4);await answerPending();await flush(6);
  expect(f.model.longReader.peek()!.acceptedView.peek().revision).toBe(3);
  expect(f.model.handle.peek()).toBe(rev2Handle);expect(f.model.longReader.peek()).toBe(rev2Reader);expect(f.model.longReader.peek()!.acceptedView.peek().rows.map(row=>row.node_id)).toEqual(['old-tail','new-tail']);expect(host.querySelector('[data-node="new-tail"]')?.textContent).toContain('new complete');
  f.t.ok(oldCall!.id,{node_id:'old-tail',kind:'assistant_response',text:'OLD_PREFIX\nOLD_FULL',next_cursor:'stale-next'});await flush(6);
  expect(f.t.calls('history.read').map(call=>call.args)).toEqual([{node_id:'old-tail'},{node_id:'old-tail',cursor:'stale-next'}]);const cursorCall=f.t.calls('history.read')[1]!;f.t.ok(cursorCall.id,{node_id:'old-tail',kind:'assistant_response',text:'\nOLD_REST'});await flush(8);
  expect(f.t.calls('history.read').map(call=>call.args)).toEqual([{node_id:'old-tail'},{node_id:'old-tail',cursor:'stale-next'}]);const oldMarkdown=[...host.querySelectorAll('[data-node="old-tail"] .message-markdown')].map(node=>(node.textContent??'').replace(/\s+$/,'')).join('\n');expect(oldMarkdown).toBe('OLD_PREFIX\nOLD_FULL\nOLD_REST');
 }finally{restoreResponder?.();render(null,host);host.remove();f.model.dispose();f.data.stop();}
});



async function witnessOwnSendPublication(scenario: 'streaming' | 'two sends' | 'held' | 'multi-item' | 'partial cut' | 'deferred') {
 const operationIds = new Map<string,string>();
 const saved = (id: string, ordinal: number, attempt?: ReturnType<typeof canonicalAttemptId>): HistoryItem => ({ node_id: id,
  kind: attempt ? 'assistant_response' : 'user', selection: {ordinal},
  items: [{kind:'text', item_identity:JSON.stringify([id, '/content/0']), text:id, text_complete:true}],
  provenance: attempt ? {attempt_id:attempt, sender:{kind:'assistant'}} : {sender:{kind:'human'},...(operationIds.has(id)?{client_operation_id:operationIds.get(id)!}:{})} });
 const scheduled: (() => void)[] = [];
 const history = [saved('H', 0)];
 const f = await fixtureConversation({nodes:history, schedule: fn => scheduled.push(fn), lang:'ja'});
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs() {}, designs: [], submitToken: async () => false };
 const r0 = canonicalAttemptId(71), r1 = canonicalAttemptId(72);
 const live = (attempt_id: string, text: string) => f.t.push({t:'live', thread_id:'lead', attempt_id, input_through_node_id: attempt_id === r0 ? 'H' : 'P', input_operation_id: attempt_id === r1 ? operationIds.get('P') : undefined, gap:false, deltas:[{offset:0, reasoning:false, text}]});
 const rows = () => [...host.querySelectorAll('.conversation-items > .conversation-row')];
 const order = () => rows().map(row => row.querySelector('.message-markdown')?.textContent?.trim());
 const pendingRow = (id: string) => rows().find(row => row.querySelector('[data-pending-own-message]') && row.querySelector('.message-markdown')?.textContent?.trim() === id);
 const send = async (id: string, held = false) => {
  let promise!: Promise<boolean>;
  await act(async () => { promise = f.model.send(id); await flush(6); });
  const provisional = pendingRow(id);
  expect(provisional?.textContent).toContain('送信待ち');
  const call = f.t.calls('message.send').at(-1)!;
  operationIds.set(id,receiptId(f.t,call)!);
  await act(async () => {
   f.db.answered.add(call.id); f.t.ok(call.id,{message_id:id,thread_id:'lead',delivery_status:held?'held':'accepted'});
   expect(await promise).toBe(true); await flush(8);
  });
  const acknowledged = pendingRow(id);
  expect(acknowledged?.textContent).toContain('送信待ち');
  expect(acknowledged).not.toBe(provisional);
  return acknowledged;
 };
 const adopt = async (...savedRows: HistoryItem[]) => {
  history.push(...savedRows); f.db.history.lead = [...history]; f.db.historyRevisions.lead!++;
  await act(async () => { f.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false}); await settle(f.t,f.db); await flush(16); });
  expect(f.model.longReader.peek()!.acceptedView.peek().rows).toEqual(expect.arrayContaining(savedRows.map(row => expect.objectContaining({node_id:row.node_id}))));
 };
 try {
  await act(async () => { render(<App context={context}/>,host); await settle(f.t,f.db); });
  const streaming = scenario === 'streaming' || scenario === 'partial cut';
  if (streaming) await act(async () => { live(r0,'R0'); await flush(); expect(scheduled.length).toBeGreaterThan(0); });
  const pRow = await send('P', scenario === 'held');
  if (streaming) await act(async () => {
   expect(f.model.handle.peek()!.handoff.peek()).toEqual([]);
   live(r1,'R1'); await flush(); scheduled.splice(0).forEach(publish => publish());
  });
  const qRow = scenario === 'two sends' ? await send('Q') : undefined;
  const expected = streaming ? ['H','R0','P','R1'] : scenario === 'two sends' ? ['H','P','Q'] : ['H','P'];
  expect(order()).toEqual(expected);
  const pIndex = expected.indexOf('P');
  expect(rows()[pIndex]).toBe(pRow);
  if (scenario === 'partial cut') {
   await adopt(saved('P',1));
   expect(order()).toEqual(['H','R0','P','R1']);
   expect(rows()[2]).toBe(pRow);
   expect(f.model.handle.peek()!.handoff.peek().map(record => record.attemptId)).toEqual([r0,r1]);
   await act(async () => {
    f.t.push({t:'attempt_end',thread_id:'lead',attempt_id:r0,outcome:'not_adopted',seq:12});
    live(r0,'R0'); await flush(); scheduled.splice(0).forEach(publish => publish());
   });
   expect(order()).toEqual(['H','P','R1']);
   expect(rows()[1]).toBe(pRow);
   return;
  }
  if (streaming) {
   await act(async () => { f.t.push({t:'attempt_end',thread_id:'lead',attempt_id:r0,outcome:'adopted',seq:12}); await flush(); });
   expect(order()).toEqual(expected);
  }
  const p = saved('P', streaming ? 2 : 1);
  if (scenario === 'deferred') {
   await adopt({...p, items:null, items_unavailable_reason:'response_budget', excerpt:'P deferred'});
   expect(pendingRow('P')).toBeUndefined();
   expect(f.model.acceptedOwnMessages.peek()).toEqual([]);
   expect(pRow?.isConnected).toBe(false);
   return;
  }
  if (scenario === 'multi-item') p.items = [...p.items!, {kind:'text', item_identity:JSON.stringify(['P','/content/1']), text:'extra', text_complete:true}];
  await adopt(...(streaming ? [saved('R0',1,r0), p] : [p]));
  expect(order()).toEqual(scenario === 'multi-item' ? [...expected, 'extra'] : expected);
  expect(rows()[pIndex]!.getAttribute('data-node')).toBe('P');
  expect(rows()[pIndex]!.getAttribute('data-item-key')).toBe(JSON.stringify(['P', JSON.stringify(['P','/content/0'])]));
  expect(rows()[pIndex]).toBe(pRow);
  expect(f.model.longReader.peek()!.acceptedView.peek().displayPlan?.localRegion.retire).toEqual([]);
  if (scenario === 'two sends') {
   await adopt(saved('Q',2));
   expect(order()).toEqual(expected);
   expect(rows()[2]!.getAttribute('data-node')).toBe('Q');
   expect(rows()[2]).toBe(qRow);
  } else {
   await adopt(saved('Z', history.length));
  }
  expect(rows()[pIndex]).toBe(pRow);
  expect(f.model.acceptedOwnMessages.peek()).toEqual([]);
 } finally { render(null,host);host.remove();f.model.dispose();f.data.stop(); }
}

it.each(['streaming', 'two sends', 'held', 'multi-item'] as const)('keeps the acknowledged DOM row through mounted publications: %s', witnessOwnSendPublication);
it('retires a deferred saved send without promising DOM continuity', () => witnessOwnSendPublication('deferred'));
it('Studio #61: a delayed exact terminal removes only the fenced attempt after the saved send', () => witnessOwnSendPublication('partial cut'));


it.each([false, true])('applies a dropped attempt end with the resync history cut (adopted=%s)', async adopted => {
 const attempt = canonicalAttemptId(95), successor = canonicalAttemptId(96);
 const saved = (id: string, ordinal: number, text: string, assistant = false): HistoryItem => ({
  node_id:id, kind:assistant?'assistant_response':'user', selection:{ordinal},
  items:[{kind:'text',item_identity:`${id}-text`,text,text_complete:true}],
  ...(assistant ? {provenance:{attempt_id:attempt}} : {}),
 });
 const f = await fixtureConversation({nodes:[saved('base',0,'base text')]});
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = {model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs(){},designs:[],submitToken:async()=>false};
 try {
  await act(async()=>{render(<App context={context}/>,host); await settle(f.t,f.db);});
  await act(async()=>{f.t.push({t:'live',thread_id:'lead',attempt_id:attempt,input_through_node_id:'base',gap:false,deltas:[{offset:0,reasoning:false,text:'old preview'}]});await flush();});
  expect(host.textContent).toContain('old preview');
  await act(async()=>{f.t.push({t:'resync'});
   f.t.push({t:'live',thread_id:'lead',attempt_id:successor,input_through_node_id:'base',gap:false,deltas:[{offset:0,reasoning:false,text:'successor preview'}]});
   await flush();});
  expect(host.textContent).toContain('old preview');
  expect(host.textContent).not.toContain('successor preview');
  const accepted = f.model.longReader.peek()!.acceptedView;
  const handoff = f.model.handle.peek()!.handoff;
  const states: [boolean,boolean][] = [];
  const stop = accepted.subscribe(ref=>states.push([ref.rows.some(row=>row.node_id==='saved-response'),handoff.peek().some(row=>row.attemptId===attempt)]));
  f.db.historyRevisions.lead = 2;
  if(adopted)f.db.history.lead!.push(saved('saved-response',1,'saved answer',true));
  try { await act(async()=>{await settle(f.t,f.db);}); } finally { stop(); }
  expect(states.at(-1)).toEqual([adopted,false]);
  if(adopted) expect(states).not.toContainEqual([false,false]);
  expect(host.textContent).not.toContain('old preview');
  expect(host.textContent).toContain('successor preview');
  expect(handoff.peek().map(record=>record.attemptId)).toEqual([successor]);
  if(adopted)expect(host.textContent).toContain('saved answer');
 } finally {render(null,host);host.remove();f.model.dispose();f.data.stop();}
});


it('places a live row after the preceding emitted item when its input emitted nothing', async () => {
 const f = await fixtureConversation({nodes:[
  {node_id:'before',kind:'user',selection:{ordinal:0},items:[{kind:'text',item_identity:'before-text',text:'preceding message',text_complete:true}]},
  {node_id:'empty-input',kind:'assistant_response',selection:{ordinal:1},items:[{kind:'text',item_identity:'empty-text',text:'',text_complete:true}]},
  {node_id:'later',kind:'assistant_response',selection:{ordinal:2},items:[{kind:'text',item_identity:'later-text',text:'later answer',text_complete:true}]},
 ]});
 const host=document.createElement('div');document.body.append(host);
 const context: DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs(){},designs:[],submitToken:async()=>false};
 try {
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  await act(async()=>{f.t.push({t:'live',thread_id:'lead',attempt_id:canonicalAttemptId(99),input_through_node_id:'empty-input',gap:false,deltas:[{offset:0,reasoning:false,text:'anchored preview'}]});await flush();});
  expect([...host.querySelectorAll('.conversation-items .message-markdown')].map(row=>row.textContent?.trim())).toEqual(['preceding message','anchored preview','later answer']);
 } finally { render(null,host);host.remove();f.model.dispose();f.data.stop(); }
});

it.each(["idle", "run-only", "turn-running", "shell-waiting", "both"] as const)("Studio #158 composer has no routing controls in %s", async state => {
 const turnRunning=state === "turn-running" || state === "both";
 const shellWaiting=state === "shell-waiting" || state === "both";
 const f=await fixtureModel({route:"conversation",threadId:"lead",capabilities:["history.window"],configure(db){
  db.details.lead=details("lead",turnRunning?{run_id:"run-1",turn_id:"turn-1"}:state === "run-only" ? {run_id:"run-1"} : {});
  db.work.lead=shellWaiting?[{kind:"shell",id:"waiting-shell",thread_id:"lead",run_id:"run-shell",execution_id:"waiting-shell",state:"running",started_at:"2026-11-07T10:20:00Z"}]:[];
  db.shells.lead=shellWaiting?[{execution_id:"waiting-shell",thread_id:"lead",run_id:"run-shell",state:"running",started_at:"2026-11-07T10:20:00Z",command_excerpt:"python worker.py"}]:[];
 }});
 const host=document.createElement("div");document.body.append(host);
 try{
  const prefs=signal(loadPrefs({read:()=>null,write:()=>{}},DESIGNS));
  const context:DesignContext={model:f.model,prefs,setPrefs:()=>{},designs:DESIGNS,submitToken:async()=>false};
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const dock=host.querySelector<HTMLElement>(".dock")!;
  expect(dock.querySelector(".composer-above")).toBeNull();
  expect(dock.querySelector('[aria-label="Send input to:"]')).toBeNull();
  expect(dock.querySelector('[aria-label="Send timing"]')).toBeNull();
  expect(dock.querySelector('button[aria-label^="Send EOF"]')).toBeNull();
  expect(dock.querySelector("textarea")?.placeholder).not.toMatch(/shell|stdin|input to/i);
  const stopModel = dock.querySelector<HTMLButtonElement>('button[aria-label="Stop model"]');
  expect(stopModel).not.toBeNull();
  expect(stopModel?.getAttribute('aria-disabled')).toBe(turnRunning ? null : 'true');
  if (!turnRunning) expect(document.getElementById(stopModel!.getAttribute('aria-describedby')!)?.textContent).toBe(f.model.t.value("composer.stopIdle"));
  expect(dock.querySelector('button[aria-label="Interrupt Turn"]')).toBeNull();
  if (turnRunning) {
   await act(async()=>{stopModel!.click();await flush(8);});
   const interrupt=f.t.calls("turn.interrupt").at(-1)!;
   expect(interrupt.args).toEqual({turn_id:"turn-1"});
   expect(f.t.calls("run.stop")).toHaveLength(0);
   expect(f.t.calls("shell.stop")).toHaveLength(0);
   f.t.ownerError(interrupt.id,'turn_not_running','Turn is no longer running');
   await act(async()=>{await flush(8);});
   expect(host.querySelector('.alerts')?.textContent).toContain('Turn is no longer running');
   expect(dock.querySelector('textarea')).not.toBeNull();
  }
  const before=f.t.calls("message.send").length;
  const area=dock.querySelector<HTMLTextAreaElement>("textarea")!;
  area.value=`send-${state}`;area.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText"}));
  await act(async()=>{await flush(4);});
  const sendButton=dock.querySelector<HTMLButtonElement>(".composer-row .right button.btn-primary")!;
  expect(sendButton.disabled).toBe(false);
  await act(async()=>{sendButton.click();await flush(8);});
  const call=f.t.calls("message.send")[before]!;
  expect(call.args).toMatchObject({thread_id:"lead",text:`send-${state}`,deliver:"next"});
  expect(f.t.calls("shell.write")).toHaveLength(0);
  expect(f.t.calls("shell.eof")).toHaveLength(0);
  f.db.answered.add(call.id);
  await act(async()=>{f.t.ok(call.id,{message_id:`msg-${state}`,thread_id:"lead"});await flush(8);});
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("Studio #158: simple composer keeps model delivery while Activity shell controls remain", async () => {
 const f=await fixtureModel({route:"conversation",threadId:"lead",capabilities:["history.window"],configure(db){
  db.details.lead=details("lead",{run_id:"run-1",turn_id:"turn-1"});
  db.details.other=details("other");db.work.other=[];db.shells.other=[];
  db.history.lead=[{node_id:"running-shell",kind:"assistant_response",selection:{ordinal:0},items:[{kind:"tool_call",item_identity:"shell-call",execution_ids:["exec-2"]}]}];
  db.work.lead=[{kind:"shell",id:"work-exec-2",thread_id:"lead",run_id:"run-1",execution_id:"exec-2",state:"running",turn_id:"turn-1",started_at:"2026-11-07T10:20:00Z"}];
  db.shells.lead=[{execution_id:"exec-1",thread_id:"lead",run_id:"run-1",turn_id:"older-turn",state:"running",started_at:"2026-11-07T10:19:00Z",command_excerpt:"sleep 30"},{execution_id:"exec-2",thread_id:"lead",run_id:"run-1",turn_id:"turn-1",state:"running",started_at:"2026-11-07T10:20:00Z",command_excerpt:"python -m http.server"}];
 }});
 const host=document.createElement("div");document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:"console",themes:[{name:"light"}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<Conversation model={f.model}/>,host);await settle(f.t,f.db);});
  const dock=host.querySelector<HTMLElement>(".dock")!;
  expect(dock.querySelector(".composer-above")).toBeNull();
  expect(dock.querySelector('[aria-label="Send input to:"]')).toBeNull();
  expect(dock.querySelector('[aria-label="Send timing"]')).toBeNull();
  expect(dock.querySelector('button[aria-label^="Send EOF"]')).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>("#composer")?.placeholder).not.toMatch(/shell|stdin|input to/i);
  const composer=host.querySelector<HTMLTextAreaElement>("#composer")!;
  const sentBefore=f.t.calls("message.send").length;
  composer.value="model-default";composer.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText"}));
  await act(async()=>{await flush(4);});
  const sendButton=host.querySelector<HTMLButtonElement>('.composer-row .right button.btn-primary')!;
  expect(sendButton.disabled).toBe(false);
  await act(async()=>{sendButton.click();await flush(8);});
  const defaultSend=f.t.calls("message.send")[sentBefore]!;
  expect(defaultSend.args).toMatchObject({thread_id:"lead",text:"model-default",deliver:"next"});
  expect(f.t.calls("shell.write")).toHaveLength(0);
  expect(f.t.calls("shell.eof")).toHaveLength(0);
  f.db.answered.add(defaultSend.id);
  await act(async()=>{f.t.ok(defaultSend.id,{message_id:"msg-default",thread_id:"lead"});await flush(8);});
  const activity=host.querySelector<HTMLButtonElement>('[role="tab"][data-panel-tab="work"]')!;
  expect(activity).toBeDefined();
  const shellRow=host.querySelector('[data-panel-row-id="exec-2"]')!;
  const backgroundBeforeRow=f.t.calls("shell.background").length;
  await act(async()=>{shellRow.querySelector<HTMLButtonElement>(".list-row-action button")!.click();await flush();});
  expect(document.body.querySelector('[role="menuitem"]')?.textContent).toContain("Move to background");
  await act(async()=>{document.body.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();await flush(8);await settle(f.t,f.db);});
  expect(f.t.calls("shell.background")).toHaveLength(backgroundBeforeRow+1);
  expect(f.t.calls("shell.background").at(-1)?.args).toMatchObject({execution_id:"exec-2"});
  const stopBeforeRow=f.t.calls("shell.stop").length;
  await act(async()=>{shellRow.querySelector<HTMLButtonElement>(".list-row-action button")!.click();await flush();});
  const rowStop=[...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button=>button.textContent?.includes("Stop this shell"))!;
  await act(async()=>{rowStop.click();await flush();});
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("Stop python -m http.server?");
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeRow);
  await act(async()=>{host.querySelector<HTMLButtonElement>('[role="alertdialog"] .shell-stop-confirmation button')!.click();await flush(8);await settle(f.t,f.db);});
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeRow+1);
  expect(f.t.calls("shell.stop").at(-1)?.args).toMatchObject({execution_id:"exec-2"});
  await act(async()=>{shellRow.querySelector<HTMLButtonElement>(".panel-list-main")!.click();await flush(8);});
  expect(host.querySelector('[data-panel-detail]')).not.toBeNull();
  const detailMenu=host.querySelector<HTMLButtonElement>('[data-panel-detail] button[aria-label="Shell actions"]')!;
  await act(async()=>{detailMenu.click();await flush();});
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
  expect(document.body.querySelector('[role="menuitem"]')?.textContent).toContain("Move to background");
  const backgroundBeforeDetail=f.t.calls("shell.background").length;
  await act(async()=>{document.body.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();await flush(8);await settle(f.t,f.db);});
  expect(f.t.calls("shell.background")).toHaveLength(backgroundBeforeDetail+1);
  expect(f.t.calls("shell.background").at(-1)?.args).toMatchObject({execution_id:"exec-2"});
  await act(async()=>{host.querySelector<HTMLButtonElement>('[data-panel-detail] button[aria-label="Shell actions"]')!.click();await flush();});
  const stopBeforeDetail=f.t.calls("shell.stop").length;
  const stopEntry=[...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button=>button.textContent?.includes("Stop this shell"))!;
  await act(async()=>{stopEntry.click();await flush();});
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("Stop python -m http.server?");
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeDetail);
  await act(async()=>{host.querySelector<HTMLButtonElement>('[role="alertdialog"] .shell-stop-confirmation button')!.click();await flush(8);await settle(f.t,f.db);});
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeDetail+1);
  expect(f.t.calls("shell.stop").at(-1)?.args).toMatchObject({execution_id:"exec-2"});
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it.each(['accepted', 'unconfirmed'] as const)('keeps Conversation order through live output and save (%s ACK)', async outcome => {
 const first = 'Current instruction', reply = 'Live answer', held = 'Follow-up instruction';
 const node = (id: string, text: string, ordinal: number, provenance?: HistoryItem['provenance']): HistoryItem => ({
  node_id: id, kind: provenance?.attempt_id ? 'assistant_response' : 'user', selection: { ordinal }, provenance,
  items: [{ kind: 'text', item_identity: `${id}-text`, text, text_complete: true }],
 });
 const history = [node('base', 'Earlier instruction', 0)];
 const scheduled: (() => void)[] = [];
 const f = await fixtureConversation({ nodes: history, schedule: fn => scheduled.push(fn) });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs() {}, designs: [], submitToken: async () => false };
 const attempt = canonicalAttemptId(100);
 const order = () => [...host.querySelectorAll('.message-markdown')].map(message => message.textContent?.trim());
 const rowFor = (text: string) => [...host.querySelectorAll('.conversation-row')].find(row => row.querySelector('.message-markdown')?.textContent?.trim() === text);
 const send = async (text: string) => {
  const input = host.querySelector('textarea')!;
  await act(async () => {
   input.value = text;
   input.dispatchEvent(new Event('input', { bubbles: true }));
   input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
   await flush();
  });
  return f.t.calls('message.send').at(-1)!;
 };
 const ack = async (call: Awaited<ReturnType<typeof send>>, id: string, delivery_status: 'accepted' | 'held') => {
  await act(async () => {
   f.db.answered.add(call.id);
   f.t.ok(call.id, { thread_id: 'lead', message_id: id, delivery_status });
   await flush();
  });
 };
 const stream = async (text: string, offset: number, input_operation_id: string) => {
  await act(async () => {
   f.t.push({ t: 'live', thread_id: 'lead', attempt_id: attempt, input_through_node_id: 'input', input_operation_id, gap: false, deltas: [{ offset, reasoning: false, text }] });
   await flush();
   scheduled.splice(0).forEach(publish => publish());
  });
 };
 const save = async (...rows: HistoryItem[]) => {
  history.push(...rows);
  f.db.history.lead = [...history];
  f.db.historyRevisions.lead!++;
  await act(async () => {
   f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
   await settle(f.t, f.db);
  });
 };
 try {
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  const firstCall = await send(first);
  expect(order()).toEqual(['Earlier instruction', first]);
  const inputOperationId = receiptId(f.t, firstCall)!;
  await stream(reply, 0, inputOperationId);
  expect(order()).toEqual(['Earlier instruction', first, reply]);
  const savedInput = node('input', first, 1, { client_operation_id: receiptId(f.t, firstCall)! });
  if (outcome === 'unconfirmed') {
   await act(async () => {
    f.db.answered.add(firstCall.id);
    f.t.ok(firstCall.id, {});
    await flush();
   });
   expect(rowFor(first)?.textContent).toContain(f.model.t.value('composer.pending.unconfirmed'));
   expect(order()).toEqual(['Earlier instruction', first, reply]);
   await save(savedInput);
   expect(rowFor(first)?.textContent).not.toContain(f.model.t.value('composer.pending.unconfirmed'));
  } else {
   await ack(firstCall, 'input', 'accepted');
  }
  expect(order()).toEqual(['Earlier instruction', first, reply]);

  if (outcome === 'unconfirmed') return;

  const heldCall = await send(held);
  await stream(' continues', reply.length, inputOperationId);
  const finalReply = `${reply} continues`;
  const expected = ['Earlier instruction', first, finalReply, held];
  expect(order()).toEqual(expected);
  await ack(heldCall, 'held-input', 'held');
  expect(order()).toEqual(expected);
  expect(rowFor(held)?.textContent).toContain(f.model.t.value('diagnostic.heldAtAcceptance'));

  expect(rowFor(first)?.textContent).toContain(f.model.t.value('composer.pending.waiting'));
  await save(savedInput);
  expect(rowFor(first)?.textContent).not.toContain(f.model.t.value('composer.pending.waiting'));
  expect(rowFor(finalReply)?.textContent).toContain(f.model.t.value('convo.live'));
  expect(order()).toEqual(expected);
  await save(node('answer', finalReply, 2, { attempt_id: attempt }), node('held-input', held, 3, { client_operation_id: receiptId(f.t, heldCall)! }));
  expect(order()).toEqual(expected);
  expect(rowFor(finalReply)?.textContent).not.toContain(f.model.t.value('convo.live'));
  expect(rowFor(held)?.textContent).not.toContain(f.model.t.value('diagnostic.heldAtAcceptance'));
 } finally {
  render(null, host); host.remove(); f.model.dispose(); f.data.stop();
 }
});

it.each(['matching', 'other', 'missing'] as const)('keeps the pending send in order from the first notification through save (%s Turn input)', async identity => {
 const input = 'Idle send', answer = 'Streaming answer';
 const textNode = (id: string, text: string, ordinal: number, provenance?: HistoryItem['provenance']): HistoryItem => ({
  node_id: id, kind: 'user', selection: { ordinal }, provenance,
  items: [{ kind: 'text', item_identity: id, text, text_complete: true }],
 });
 const base = textNode('base', 'Earlier message', 0);
 const notification = (input_operation_id?: string): HistoryItem => ({ node_id: 'notice', kind: 'event', selection: { ordinal: 2 }, provenance: { notification: { kind: 'turn_started', ...(input_operation_id === undefined ? {} : { input_operation_id }) } }, items: [{ kind: 'text', item_identity: 'notice-item', text: 'Turn started', text_complete: true }] });
 const scheduled: (() => void)[] = [];
 const f = await fixtureConversation({ nodes: [base], schedule: fn => scheduled.push(fn) });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write() {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs() {}, designs: [], submitToken: async () => false };
 const order = () => [...host.querySelectorAll('.message-markdown, [data-work-group]')].map(node => node.hasAttribute('data-work-group') ? 'notification' : node.textContent?.trim());
 const save = async (...rows: HistoryItem[]) => {
  f.db.history.lead = [base, ...rows];
  f.db.historyRevisions.lead!++;
  await act(async () => {
   f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
   await settle(f.t, f.db);
  });
 };
 try {
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  const composer = host.querySelector('textarea')!;
  await act(async () => {
   composer.value = input;
   composer.dispatchEvent(new Event('input', { bubbles: true }));
   composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
   await flush();
  });
  const call = f.t.calls('message.send').at(-1)!;
  f.db.answered.add(call.id); // Hold the send ACK while the fixture serves History.
  const pending = order();
  const inputOperationId = receiptId(f.t, call)!;
  const matching = identity === 'matching';
  const turnInputId = matching ? inputOperationId : identity === 'other' ? 'another-send-operation' : undefined;
  const notice = notification(turnInputId);
  await save(notice);
  const notified = order();
  await act(async () => {
   f.t.push({ t: 'live', thread_id: 'lead', attempt_id: canonicalAttemptId(101), input_through_node_id: matching ? 'notice' : 'input', input_operation_id: turnInputId, gap: false, deltas: [{ offset: 0, reasoning: false, text: answer }] });
   await flush();
   scheduled.splice(0).forEach(publish => publish());
  });
  const streaming = order();
  await act(async () => {
   f.t.ok(call.id, { thread_id: 'lead', message_id: 'input', delivery_status: matching ? 'accepted' : 'held' });
   await flush();
  });
  const acknowledged = order();
  if (matching) {
   const inputRow = () => [...host.querySelectorAll('.conversation-row')].find(row => row.querySelector('.message-markdown')?.textContent?.trim() === input);
   const pendingCaption = f.model.t.value('composer.pending.waiting');
   expect(inputRow()?.textContent).toContain(pendingCaption);
   await save(textNode('input', input, 1, { client_operation_id: inputOperationId }), notice);
   expect(inputRow()?.textContent).not.toContain(pendingCaption);
  }
  const afterNotification = matching ? [input, 'notification'] : ['notification', input];
  const afterText = matching ? [input, 'notification', answer] : ['notification', answer, input];
  expect({ pending, notified, streaming, acknowledged, saved: order() }).toEqual({
   pending: ['Earlier message', input],
   notified: ['Earlier message', ...afterNotification],
   streaming: ['Earlier message', ...afterText],
   acknowledged: ['Earlier message', ...afterText],
   saved: ['Earlier message', ...afterText],
  });
 } finally {
  render(null, host); host.remove(); f.model.dispose(); f.data.stop();
 }
});
