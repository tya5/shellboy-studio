import { FixtureConversation } from "./mounted-conversation-fixture";
import type { CallReply } from "../../../data/src/link";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
// @vitest-environment happy-dom
import '@preact/signals';
import {signal} from '@preact/signals-core';
import { type ComponentChildren, type ComponentProps } from "preact";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import {useRef,useState} from 'preact/hooks';
import {act} from 'preact/test-utils';
import {describe,expect,it,vi} from 'vitest';
import {fixtureConversation,fixtureModel} from '../../../ui-core/test/fixture';
import {summary,details,settle,flush, type FakeTransport} from '../../../data/test/harness';
import {OWN_SEND_CAPACITY, type HistoryItem, type HistoryWindowArgs} from '../../../data/src/protocol';
import type {AppModel, DesignContext} from '../../../ui-core/src';
import type {OwnSend} from '../../../ui-core/src/model';
import {loadPrefs} from '../../../ui-core/src/prefs';
import {DESIGNS} from '../../registry';
import {App} from '../screens/App';
import {Conversation,OrderedHistory} from '../screens/Conversation';
import {Composer} from '../system/components/Composer';
import { READY, UNAVAILABLE } from '../system/connection-status';
import {canonicalAttemptId} from '../../../data/test/work-fixture';

/** The page's one draft store for a bare Composer: `read` returns what was typed last, before any render (#618). */
function Drafted(props: Omit<ComponentProps<typeof Composer>, 'controlledDraft'>) {
  const [text, setText] = useState('');
  const latest = useRef('');
  return <Composer {...props} controlledDraft={{ text, read: () => latest.current, update: value => { latest.current = value; setText(value); } }} />;
}

type HistoryReadCall = { args?: unknown };
/** The send's one operation ID, made by the page before the first dispatch (#618). */
const sentId = (call: { operation_id?: string }) => call.operation_id;
/** The send the conversation shows that is not accepted yet (sending, unconfirmed, or refused with its text). */
const pendingOf = (model: AppModel) => model.ownSends.peek().find((row): row is OwnSend => row.state !== 'accepted' && row.state !== 'returned');
function requestedHistoryNode(call: HistoryReadCall): string {
 const args=call.args;
 if (args===null || typeof args!=="object" || !("node_id" in args) || typeof args.node_id!=="string") throw new Error("history.read missing string node_id");
 return args.node_id;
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
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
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
 const f=await fixtureModel({capabilities:["history.window"],route:"inbox",ownerResponds: () => true, configure(db){
  db.threads={t:summary("t")};db.details.t=details("t");db.history.t=rows;
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.read'
   ? {ok:true,result:{node_id:requestedHistoryNode(call),kind:'assistant_response',text:'FIRST FULL\nSECOND FULL',provenance:{sender:{kind:'assistant'}}}}
   : base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 try {
  const { model, t, db } = f;
  const pending = (id: number) => !db.answered.has(id) && !t.cancels().includes(id);
  const selectedDetail = t.request('thread.get', call => (call.args as { thread_id: string }).thread_id === 't');
  act(() => model.openThread('t'));
  const detail = await selectedDetail;
  const answer = db.answer(detail);
  if (!answer.ok) throw new Error(answer.code);
  await act(async () => { t.ok(detail.id, answer.result); });
  const handle = model.binding.peek()?.handle!;
  const reader = model.binding.peek()?.longReader.peek()!;
  expect(handle.threadId).toBe('t');
  expect(reader.isCurrentThread(handle)).toBe(true);
  const loadBody = vi.spyOn(model.binding.peek()!, 'loadBody');
  const matchesNode = (call: HistoryReadCall) => requestedHistoryNode(call) === 'two-prose';
  const requestedBody = t.request('history.read', matchesNode);
  await act(async () => { render(<OrderedHistory model={model} binding={model.binding.value!} win={reader} t={model.t.value} />, host); });
  const read = await requestedBody;
  act(() => {});
  const prose = () => [...host.querySelectorAll('[data-node="two-prose"] .message-markdown')]
   .map(node => node.textContent).join(' ').replace(/\s+/g, ' ').trim();
  expect(prose()).toContain('FIRST FULL');
  expect(prose()).not.toContain('SECOND FULL');
  const result = db.answer(read);
  if (!result.ok) throw new Error(result.code);
  expect(pending(read.id)).toBe(true);
  db.answered.add(read.id);
  expect(loadBody.mock.calls[0]?.[0]).toBe('two-prose');
  await act(async () => { t.ok(read.id, result.result); await loadBody.mock.results[0]?.value; });
  expect(prose()).toBe('FIRST FULL SECOND FULL');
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
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const row=host.querySelector('[data-node="mixed-render"]');expect(row).toBeDefined();expect(row!.textContent).toContain('provisional prose');expect(row!.querySelector('[data-body-unavailable]')).not.toBeNull();expect(row!.querySelector('button')).toBeNull();
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it('asks one receipt question per send and connection; an inconclusive answer keeps it Unconfirmed and Check outcome asks again (#618)', async () => {
 // The owner answers every call but the send and its receipt reads, which the test answers.
 const f = await fixtureModel({ route:'conversation', threadId:'lead', ownerResponds: call => call.command !== 'message.send' && call.command !== 'operation.get' });
 try {
  const sending = f.t.request('message.send', frame => (frame.args as { text?: string }).text === 'Lost reply');
  const send = f.model.send(f.model.binding.peek(), 'Lost reply'), call = await sending;
  const id = sentId(call)!;
  f.t.ownerError(call.id, 'lost_reply', 'lost reply', { request_may_have_been_applied: true });
  expect(await send).toBe(false);
  const reads = () => f.t.calls('operation.get').filter(frame => (frame.args as { operation_id?: string }).operation_id === id);
  const owner = f.data.owner.peek();
  if (owner.state !== 'connected') throw new Error('Expected connected fixture owner');
  // The connection offers the send to the receipt path; Check outcome meanwhile asks nothing more.
  f.t.drop(); f.t.open();
  const asked = f.t.request('operation.get', frame => (frame.args as { operation_id?: string }).operation_id === id);
  f.t.push({ t:'hello', enrolled_owner:null, bridge_version:'0.0.1', data_dir:'/temp/owner-a', owner });
  const read = await asked;
  const checking = f.model.checkSendReceipt();
  expect(reads()).toHaveLength(1);
  f.t.ownerError(read.id, 'temporary_failure', 'no answer');
  expect(await checking).toBe(false);
  expect(pendingOf(f.model)).toMatchObject({ operationId:id, state:'unconfirmed' });
  // After an inconclusive answer, Check outcome asks again.
  const again = f.t.request('operation.get', frame => frame.id !== read.id && (frame.args as { operation_id?: string }).operation_id === id);
  const second = f.model.checkSendReceipt();
  f.t.okRaw((await again).id, { operation_id:id, instance_id:'i1', created_at:'date', current_instance:true, state:'completed',
   replay_policy:'return_saved_outcome', targets:{}, result_uncertain:false, result_expired:false,
   outcome:{ result:{ thread_id:'lead', message_id:'saved', delivery_status:'accepted' } } });
  expect(await second).toBe(true);
  expect(reads()).toHaveLength(2);expect(f.t.calls('message.send')).toHaveLength(1);
 } finally { f.model.dispose(); f.data.stop(); }
});

it('publishes typed receipt acceptance while canonical History is still held', async () => {
 const f = await fixtureModel({ route:'conversation', threadId:'lead', configure(db) {
  const answer = db.answer.bind(db);
  db.answer = call => call.command === 'message.get' ? { ok: true, result: { thread_id: 'lead', message_id: 'not-in-history-yet', delivery_status: 'held' } } : answer(call);
 } });
 try {
  const send = f.model.send(f.model.binding.peek(), 'Held until canonical History'), call = f.t.calls('message.send').at(-1)!;
  const id = sentId(call)!;
  expect(pendingOf(f.model)!.operationId).toBe(id);
  f.t.ownerError(call.id, 'lost_reply', 'lost reply', { request_may_have_been_applied: true });
  expect(await send).toBe(false);
  const checking = f.model.checkSendReceipt(), read = f.t.calls('operation.get').at(-1)!;
  f.t.okRaw(read.id, {operation_id:id,instance_id:'i1',created_at:'date',current_instance:true,state:'completed',
   replay_policy:'return_saved_outcome',targets:{},result_uncertain:false,result_expired:false,
   outcome:{result:{thread_id:'lead',message_id:'not-in-history-yet',delivery_status:'held',hint:'Held by the owner'}}});
  expect(await checking).toBe(true);
  await flush();
  expect(f.model.ownSends.peek()).toMatchObject([
   {operationId:id,text:'Held until canonical History',state:'accepted',heldAtAcceptance:{hint:'Held by the owner'}}]);
  const owner = f.data.owner.peek();
  if (owner.state !== 'connected') throw new Error('Expected connected owner');
  f.t.push({t:'owner', event:'connected', owner:{...owner, info:{...owner.info, capabilities:[...owner.info.capabilities,'fixture-refresh']}}});
  await settle(f.t,f.db);
  expect(f.model.ownSends.peek()).toMatchObject([{operationId:id,state:'accepted'}]);
  expect(f.t.calls('message.send')).toHaveLength(1);
 } finally { f.model.dispose(); f.data.stop(); }
});

it('keeps a send whose reply was lost Unconfirmed over a reconnect, and sends it again only on explicit action with its own ID', async () => {
 const f = await fixtureModel({ route:'conversation', threadId:'lead', capabilities:['history.window'] });
 try {
  const initial = f.model.send(f.model.binding.peek(), 'Draft retained across a lost reply');
  const first = f.t.calls('message.send').at(-1)!;
  f.db.answered.add(first.id);
  const owner = f.data.owner.peek();
  if (owner.state !== "connected") throw new Error("Expected connected fixture owner");
  f.t.drop();
  expect(await initial).toBe(false);
  f.t.open();
  f.t.push({t:'hello',enrolled_owner:null,bridge_version:'0.0.1',data_dir:'/temp/owner-a',owner});
  await settle(f.t,f.db);
  expect(pendingOf(f.model)).toMatchObject({state:'unconfirmed',text:'Draft retained across a lost reply',operationId:first.operation_id});
  expect(f.t.calls('message.send')).toHaveLength(1);
  const explicit = f.model.resend(pendingOf(f.model), f.model.binding.peek());
  const next = f.t.calls('message.send').at(-1)!;
  expect(next.id).not.toBe(first.id);
  expect(next.operation_id).toBe(first.operation_id);
  expect(next.args).toEqual(first.args);
  f.t.ok(next.id,{message_id:'new-accepted',thread_id:'lead'});
  expect(await explicit).toBe(true);
  expect(pendingOf(f.model)).toBeUndefined();
 } finally { f.model.dispose(); f.data.stop(); }
});


it.each(["unsent", "Core admission"] as const)("a %s replay failure leaves Check outcome on the original send", async failure => {
 const { model, t, data } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
 const host = document.body.appendChild(document.createElement("div"));
 const text = "Process once";
 const action = (row: Element, key: "composer.checkReceipt" | "composer.replayUnconfirmed") =>
  [...row.querySelectorAll("button")].find(button => button.textContent?.trim() === model.t.value(key));
 const callLink = data.link.call.bind(data.link);
 const spy = vi.spyOn(data.link, "call");
 try {
  act(() => render(<FixtureConversation model={model} panelCollapsed />, host));
  const original = t.request("message.send", call => (call.args as { text: string }).text === text);
  const sent = model.send(model.binding.peek(), text);
  const first = await original;
  const row = () => host.querySelector(`[data-pending-own-message="${first.operation_id}"]`);
  const replayReady = () => { const current = row(); return !!current && current.textContent?.includes(text) && !!action(current, "composer.replayUnconfirmed"); };
  const ready = domPublication(host, replayReady);
  try {
   await act(async () => { t.push({ t: "result", id: first.id, error: { code: "call_lost", message: "Reply lost after dispatch" } }); await sent; });
   await ready.promise;
  } finally { ready.dispose(); }
  const checkingAction = () => { const current = row(); return current && action(current, "composer.checkReceipt"); };
  if (failure === "unsent") {
   let capture!: (args: unknown) => void;
   const replayCall = new Promise<unknown>(resolve => { capture = resolve; });
   let respond!: (reply: CallReply) => void;
   const promise = new Promise<CallReply>(resolve => { respond = resolve; });
   spy.mockImplementation((command, args, options) => {
    if (command !== "message.send" || options?.operationId !== first.operation_id) return callLink(command, args, options);
    capture(args);
    return { promise, cancel() {} };
   });
   act(() => action(row()!, "composer.replayUnconfirmed")!.click());
   expect(await replayCall).toEqual(first.args);
   expect(checkingAction()).toBeUndefined();
   await act(async () => respond({ ok: false, error: { kind: "not_connected", diagnosticText: "connection closed before sending" } }));
  } else {
   const repeat = t.request("message.send", call => call.operation_id === first.operation_id);
   act(() => action(row()!, "composer.replayUnconfirmed")!.click());
   const retry = await repeat;
   expect(checkingAction()).toBeUndefined();
   await act(async () => t.ownerError(retry.id, "invalid_state", "IPC work capacity is busy", { phase: "admission", request_may_have_been_applied: false, retry_after_ms: 250 }));
  }
  const check = domPublication(host, () => { const current = row(); return !!current && current.textContent?.includes(text) && !!action(current, "composer.checkReceipt"); });
  try { await check.promise; } finally { check.dispose(); }
  const receipt = t.request("operation.get", call => (call.args as { operation_id: string }).operation_id === first.operation_id);
  act(() => action(row()!, "composer.checkReceipt")!.click());
  const question = await receipt;
  const accepted = domPublication(host, () => row()?.querySelector(".message-sender small")?.textContent === model.t.value("composer.pending.waiting") && !checkingAction());
  try {
   await act(async () => t.okRaw(question.id, { operation_id: first.operation_id, instance_id: "i1", created_at: "date", current_instance: true, state: "completed", replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false, outcome: { result: { thread_id: "lead", message_id: "accepted-on-check" } } }));
   await accepted.promise;
  } finally { accepted.dispose(); }
 } finally { spy.mockRestore(); act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

for(const outcome of ['ack first','late ACK','late error','lost ACK'] as const)it(`saved operation retires the mounted send: ${outcome}`,async()=>{
 let rows:HistoryItem[]=[];
 const f=await fixtureModel({capabilities:['history.window'],configure(db){
  db.threads={t:summary('t')};db.details.t=details('t');db.history.t=[];
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:{thread_id:'t',revision:1,total:rows.length,items:rows}}:base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const composer=host.querySelector<HTMLTextAreaElement>('[data-conversation-composer]')!;
  await act(async()=>{composer.value='Own submitted message';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{composer.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush(8);});
  expect(pendingOf(f.model)).toBeDefined();
  expect(host.querySelector('[data-pending-own-message]')?.textContent).toContain('Own submitted message');
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(1);
  const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);
  const savedBeforeAck=outcome!=='ack first';
  if(outcome==='lost ACK'){
   const owner=f.data.owner.peek();
   if(owner.state!=='connected') throw new Error('Lost ACK fixture requires a connected owner');
   await act(async()=>{f.t.drop();await flush();});
   expect(pendingOf(f.model)?.state).toBe('unconfirmed');
   const labels = [...host.querySelectorAll('button')].map(button => button.textContent?.trim());
   expect(labels.filter(label => label === 'Check outcome')).toEqual(['Check outcome']);
   expect(labels).not.toContain('Retry');
   expect(host.textContent).not.toContain('Retry is unavailable for the current route or owner');
   await act(async()=>{f.t.open();f.t.push({t:'hello',enrolled_owner:null,bridge_version:'0.0.1',data_dir:'/temp/owner-a',owner});await settle(f.t,f.db);});
  }
  if(savedBeforeAck){
   await act(async()=>{f.t.push({t:'live',thread_id:'t',attempt_id:canonicalAttemptId(81),gap:false,deltas:[{offset:0,reasoning:false,text:'Answer in progress'}]});await flush();});
   rows=[{node_id:'canonical-own',kind:'user',selection:{ordinal:0},items:[{kind:'text',item_identity:JSON.stringify(['canonical-own','/content/0']),text:'Own submitted message',text_complete:true}],provenance:{sender:{kind:'human'},client_operation_id:sentId(call)!}}];f.db.history.t=rows;
   await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  }
  if(savedBeforeAck){
   expect(pendingOf(f.model)).toBeUndefined();
   expect(pendingOf(f.model)).toBeUndefined();
   expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  }
  await act(async()=>{
   if(outcome==='late error') f.t.ownerError(call.id,'busy');
   else if(outcome!=='lost ACK') f.t.ok(call.id,{message_id:'canonical-own',thread_id:'t'});
   await flush(8);
  });expect(pendingOf(f.model)).toBeUndefined();expect(composer.value).toBe('');
  expect(host.querySelector('[data-send-state="sending"]')).toBeNull();
  if(savedBeforeAck){expect(host.querySelector('[data-pending-own-message]')).toBeNull();expect(host.querySelectorAll('[data-node="canonical-own"] .message-markdown')).toHaveLength(1);return;}
  expect(host.querySelector('[data-send-state="accepted"]')).not.toBeNull();
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(1);
  const acceptedRow=host.querySelector('[data-send-state="accepted"]')!;
  expect(acceptedRow.querySelector('.message-sender > small.mono')?.textContent).toBe(f.model.t.value('composer.pending.waiting'));
  expect(acceptedRow.querySelector('.msg > small')).toBeNull();
  expect(acceptedRow.querySelector('.message-sender > small.mono')?.parentElement?.className).toBe('message-sender');
  await act(async()=>{composer.value='Own submitted message';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(composer.value).toBe('Own submitted message');
  await act(async()=>{composer.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush(4);});
  expect(f.t.calls('message.send')).toHaveLength(2);expect(composer.value).toBe('');
  expect(pendingOf(f.model)).toMatchObject({text:'Own submitted message',operationId:sentId(f.t.calls('message.send').at(-1)!)});
  await act(async()=>{composer.value='Third draft';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  const next=f.t.calls('message.send').at(-1)!;expect(sentId(next)!).not.toBe(sentId(call)!);f.db.answered.add(next.id);
  await act(async()=>{f.t.ok(next.id,{message_id:'second-canonical',thread_id:'t'});await flush(8);});
  expect(f.model.acceptedSends.peek()).toHaveLength(2);
  expect(composer.value).toBe('Third draft');
  const equalText:HistoryItem={node_id:'canonical-own',kind:'user',items:[{item_identity:'wrong',kind:'text',text:'Own submitted message',text_complete:true}],provenance:{sender:{kind:'human'}}};
  rows=[{...equalText,node_id:'unrelated-node',selection:{ordinal:0},provenance:{client_operation_id:sentId(next)!+'-unrelated'}}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
  expect(f.model.acceptedSends.peek().map(row=>row.operationId)).toEqual([sentId(call)!,sentId(next)!]);
  rows=[{...equalText,node_id:'canonical-own',selection:{ordinal:0},provenance:{client_operation_id:sentId(call)!}}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect([...host.querySelectorAll('[data-pending-own-message]')].map(row=>row.textContent)).toEqual([expect.stringContaining('Own submitted message')]);
  expect(host.querySelectorAll('[data-node="canonical-own"] .message-markdown')).toHaveLength(1);
  rows=[...rows,{...equalText,node_id:'second-canonical',selection:{ordinal:1},provenance:{client_operation_id:sentId(next)!},items:[{kind:'text',item_identity:'second',text:'Own submitted message',text_complete:true}]}];f.db.history.t=rows;
  await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);});
  expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  expect(host.querySelectorAll('[data-node="canonical-own"] .message-markdown')).toHaveLength(1);
  expect(host.querySelectorAll('[data-node="second-canonical"] .message-markdown')).toHaveLength(1);
  await act(async()=>{composer.value='Third ready draft';composer.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(host.querySelector<HTMLButtonElement>('.composer-row .right button.btn-primary')?.disabled).toBe(false);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it.each(['accepted', 'failed', 'scope ended'] as const)('settles an off-screen send: %s', async outcome => {
 const node = (id: string, kind: HistoryItem['kind'] = 'user', operationId?: string): HistoryItem => ({
  node_id:id, kind, items:[{kind:'text', item_identity:`item-${id}`, text:id, text_complete:true}],
  ...(operationId ? {provenance:{client_operation_id:operationId}} : {}),
 });
 // Just over two windows: the newest window stays unread at the top while the reader is scrolled up (Studio #596).
 const history = Array.from({length:201}, (_, i) => node(`old-${i}`));
 const f = await fixtureConversation({nodes:history, ownerResponds: () => true});
 const host=document.createElement('div');document.body.append(host);
 const witnesses: { dispose(): void }[] = [];
 const watch = <T,>(select: () => T | undefined) => {
  const witness = signalArrival(select); witnesses.push(witness); return witness.promise;
 };
 const painted = (check: () => boolean) => {
  const witness = domPublication(host, check); witnesses.push(witness); return witness.promise;
 };
 const row = (id: string) => host.querySelector(`[data-node="${id}"]`);
 const reader = () => f.model.binding.value?.longReader.value;
 const mark = () => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
 const save = (...rows: HistoryItem[]) => { f.db.history.lead = [...history,...rows]; f.db.historyRevisions.lead!++; };
 const getRect = HTMLElement.prototype.getBoundingClientRect;
 HTMLElement.prototype.getBoundingClientRect = function(this:HTMLElement) {
  const rect=getRect.call(this);
  return this.matches('.conversation-height-token, [data-viewport-key]') ? new DOMRect(rect.x, rect.y, rect.width, 40) : rect;
 };
 try {
  const initialTail = painted(() => row('old-200') !== null);
  await act(async () => { render(<FixtureConversation model={f.model} panelCollapsed/>,host); });
  await initialTail;
  const box=host.querySelector<HTMLElement>('.scroll-frame > .scroll')!;
  const rect=box.getBoundingClientRect();
  box.querySelector<HTMLElement>('.vspace')!.getBoundingClientRect=()=>new DOMRect(rect.x, -box.scrollTop, rect.width, rect.height);
  Object.defineProperties(box,{scrollHeight:{value:10000},clientHeight:{value:120}});
  const scroll = (top: number) => {
   if (top<box.scrollTop) box.dispatchEvent(new WheelEvent('wheel',{deltaY:-800,bubbles:true}));
   box.scrollTop=top; box.dispatchEvent(new Event('scroll'));
  };
  await act(async () => { scroll(9880); });
  await act(async () => { scroll(1); });
  const win = reader()!;
  expect(win.following.peek()).toBe(false);
  expect(host.querySelector('[data-node="old-200"]')).toBeNull();
  const windowReads = f.t.calls('history.window').length;
  const sending = f.t.request('message.send', frame => (frame.args as { text?: string }).text === 'sent off-screen');
  const pendingPaint = painted(() => host.querySelector('.conversation-pending-region [data-pending-own-message]')?.textContent?.includes('sent off-screen') === true);
  let sent!:Promise<boolean>;
  await act(async () => { sent=f.model.send(f.model.binding.peek(), 'sent off-screen'); await sending; });
  await pendingPaint;
  const call = await sending;
  expect(pendingOf(f.model)?.operationId).toBe(sentId(call)!);
  expect(host.querySelector('.conversation-pending-region [data-pending-own-message]')?.textContent).toContain('sent off-screen');
  const earlier = node('earlier-answer','assistant_response');
  const newer = watch(() => win.newer.value ? true : undefined);
  save(earlier);
  await act(async () => { mark(); await newer; });
  expect(pendingOf(f.model)?.operationId).toBe(sentId(call)!);
  if (outcome==='scope ended') {
   const leftLead = watch(() => f.model.binding.value?.threadId === 'stream' ? true : undefined);
   await act(async () => { f.model.navigate({view:'conversation',threadId:'stream'}); await leftLead; });
  }
  await act(async () => {
   if (outcome==='failed') f.t.ownerError(call.id,'busy');
   else f.t.ok(call.id,{message_id:'accepted-node',thread_id:'lead'});
   expect(await sent).toBe(outcome!=='failed');
  });
  if (outcome==='accepted') {
   save(earlier,node('accepted-node','user',sentId(call)!),node('new-answer','assistant_response'));
   await act(async () => { mark(); });
   expect(win.following.peek()).toBe(false);
   expect(f.model.acceptedSends.peek()).toMatchObject([{operationId:sentId(call)!}]);
   expect(host.querySelector('[data-node="accepted-node"]')).toBeNull();
  }
  if (outcome!=='scope ended') {
   expect(win.newer.peek()).toBe(true);
   expect(f.t.calls('history.window')).toHaveLength(windowReads);
  }
  const tailPaint = painted(() => row(outcome==='accepted' ? 'new-answer' : 'earlier-answer') !== null);
  if (outcome==='scope ended') {
   // Reopening the route is not the restored reading cut; wait for that reader's History before jumping.
   const restored = watch(() => {
    const current = reader();
    return f.model.binding.value?.threadId === 'lead' && current && current !== win
     && current.acceptedView.current.rows.length > 0 ? current : undefined;
   });
   await act(async () => { f.model.openThread('lead'); await restored; });
   const reopened = await restored;
   expect(f.model.binding.peek()?.longReader.peek()?.following.peek()).toBe(false);
   await act(async () => { reopened.jumpToEnd(); });
  } else {
   const followRead = () => f.t.request('history.window', call => (call.args as HistoryWindowArgs).thread_id === 'lead');
   if (outcome==='accepted') {
    const first = followRead();
    await act(async () => { scroll(9880); await first; });
    const held = await first;
    expect(f.t.calls('history.window')).toHaveLength(windowReads+1);
    await act(async () => { scroll(1); });
    expect(win.following.peek()).toBe(false);
    expect(f.t.wasCanceled(held.id)).toBe(true);
    expect(f.model.acceptedSends.peek()).toMatchObject([{operationId:sentId(call)!}]);
    const next = followRead();
    await act(async () => { scroll(9880); await next; });
    expect(f.t.calls('history.window')).toHaveLength(windowReads+2);
    const obsolete=f.db.answer(held);
    if (!obsolete.ok) throw new Error('Expected a saved tail for the cancelled read');
    await act(async () => { f.t.ok(held.id,obsolete.result); });
    expect(win.newer.peek()).toBe(true);
    expect(f.model.acceptedSends.peek()).toMatchObject([{operationId:sentId(call)!}]);
    const current = await next;
    const answer = f.db.answer(current);
    if (!answer.ok) throw new Error('Expected a saved tail for the current read');
    await act(async () => { f.t.ok(current.id, answer.result); });
   } else {
    await act(async () => { scroll(9880); });
   }
  }
  await tailPaint;
  if (outcome!=='scope ended') expect(win.newer.peek()).toBe(false);
  expect(f.model.acceptedSends.peek()).toEqual([]);
  const tail = [...host.querySelectorAll<HTMLElement>('[data-node]')].map(row=>row.dataset.node).filter(id=>id==='earlier-answer'||id==='accepted-node'||id==='new-answer');
  expect(tail).toEqual(outcome==='accepted' ? ['earlier-answer','accepted-node','new-answer'] : ['earlier-answer']);
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(outcome==='failed' ? 1 : 0);
  if (outcome==='failed') expect(pendingOf(f.model)).toMatchObject({state:'refused',text:'sent off-screen'});
  else expect(pendingOf(f.model)).toBeUndefined();
  expect(f.t.calls('message.send')).toHaveLength(1);
 } finally { for (const witness of witnesses) witness.dispose(); HTMLElement.prototype.getBoundingClientRect=getRect; render(null,host);host.remove();f.model.dispose();f.data.stop(); }
});

it('a refused send keeps its own row while the next send uses the composer',async()=>{
 const f=await fixtureModel();
 try{
  const sent=f.model.send(f.model.binding.peek(), 'Original failed message');await flush(8);
  const first=f.t.calls('message.send').at(-1)!;
  f.t.ownerError(first.id,'temporary_failure');expect(await sent).toBe(false);
  expect(f.model.pageDrafts.get({thread:'lead'}).text).toBe('');
  const refused = pendingOf(f.model)!;
  expect(refused).toMatchObject({state:'refused',failure:{diagnostic:{code:'temporary_failure'}}});
  expect(f.model.ownSendBlocked()).toBe(false);
  const next=f.model.send(f.model.binding.peek(), 'Next message');await flush(8);
  expect(f.model.ownSends.peek().map(row=>row.state==='returned'?row.state:row.text)).toEqual(['Original failed message','Next message']);
  expect(await f.model.resend(refused, f.model.binding.peek())).toBe(false);
  expect(f.t.calls('message.send')).toHaveLength(2);
  f.t.ok(f.t.calls('message.send').at(-1)!.id,{message_id:'next',thread_id:'lead'});expect(await next).toBe(true);
  expect(f.model.editSend(refused)).toBe(true);
  expect(f.model.pageDrafts.get({thread:'lead'}).text).toBe('Original failed message');
 }finally{f.model.dispose();f.data.stop();}
});
it('counts retained refusals against capacity but retries by replacing its reservation', async () => {
 const f = await fixtureModel();
 try {
  for (let i = 0; i < OWN_SEND_CAPACITY; ++i) {
   const request = f.t.request('message.send', frame => (frame.args as { text?: string }).text === `Retained ${i}`);
   const sent = f.model.send(f.model.binding.peek(), `Retained ${i}`);
   f.t.ownerError((await request).id, 'temporary_failure');
   expect(await sent).toBe(false);
  }
  const before = f.model.ownSends.peek();
  expect(before).toHaveLength(OWN_SEND_CAPACITY);
  expect(f.model.localSendAdmission('Extra')).toBe('slotsfull');
  expect(await f.model.send(f.model.binding.peek(), 'Extra')).toBe(false);
  const first = before[0]!;
  if (first.state !== 'refused') throw new Error('Expected a retained refusal');
  const request = f.t.request('message.send', frame => frame.operation_id !== first.operationId);
  const retry = f.model.resend(first, f.model.binding.peek());
  const call = await request;
  expect(f.model.ownSends.peek().slice(1)).toEqual(before.slice(1));
  expect(f.model.ownSends.peek()[0]).toMatchObject({ slotKey: first.slotKey, state: 'sending', operationId: call.operation_id });
  f.t.ownerError(call.id, 'temporary_failure');
  expect(await retry).toBe(false);
  expect(f.model.ownSends.peek()).toHaveLength(OWN_SEND_CAPACITY);
 } finally { f.model.dispose(); f.data.stop(); }
});

it('the mounted composer sends once in a Thread whose send is held and sends in another Thread meanwhile (#618)',async()=>{
 const f=await fixtureModel({route:'conversation',threadId:'lead'});
 const host=document.createElement('div');document.body.append(host);
 const type=(text:string)=>{const box=host.querySelector('textarea')!;box.value=text;box.dispatchEvent(new Event('input',{bubbles:true}));};
 const enter=()=>host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 const sendButton=()=>host.querySelector<HTMLButtonElement>(`button[aria-label="${f.model.t.peek()('composer.send')}"]`)!;
 try{
  await act(async()=>{render(<FixtureConversation model={f.model} panelCollapsed/>,host);await settle(f.t,f.db);});
  await act(async()=>{type('In lead');enter();enter();await flush(8);});
  const held=f.t.calls('message.send');expect(held.map(call=>call.args)).toMatchObject([{thread_id:'lead',text:'In lead'}]);
  f.db.answered.add(held[0]!.id);
  await act(async()=>{f.model.navigate({view:'conversation',threadId:'child'});await settle(f.t,f.db);});
  await act(async()=>{type('In child');await flush(4);});
  expect(sendButton().disabled).toBe(false);
  await act(async()=>{sendButton().click();await flush(8);});
  expect(f.t.calls('message.send').map(call=>call.args)).toMatchObject([{thread_id:'lead'},{thread_id:'child',text:'In child'}]);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('reserves eight entries and UTF-8 bytes before dispatch without evicting acknowledged text',async()=>{
 const f=await fixtureModel();
 try{
  for(let i=0;i<8;i++){
   const sending=f.model.send(f.model.binding.peek(), `Accepted ${i}`);await flush(4);const call=f.t.calls('message.send').at(-1)!;
   f.t.ok(call.id,{message_id:`saved-${i}`,thread_id:f.model.binding.peek()?.handle!.threadId});expect(await sending).toBe(true);
   expect(pendingOf(f.model)).toBeUndefined();expect(f.model.acceptedSends.peek()).toHaveLength(i+1);
  }
  expect(await f.model.send(f.model.binding.peek(), 'Ninth draft')).toBe(false);expect(f.t.calls('message.send')).toHaveLength(8);
  expect(f.model.ownSendBlocked()).toBe(true);expect(f.model.acceptedSends.peek()[0]!.text).toBe('Accepted 0');
  f.model.navigate({view:'conversation',threadId:'child'});await flush(4);expect(f.model.acceptedSends.peek()).toHaveLength(0);
 }finally{f.model.dispose();f.data.stop();}
 const g=await fixtureModel();
 try{
  const large='界'.repeat(Math.floor(4*1024*1024/3)+1);
  expect(await g.model.send(g.model.binding.peek(), large)).toBe(false);
  expect(g.t.calls('message.send')).toHaveLength(0);expect(g.model.localSendAdmission(large)).toBe('bytesfull');
 }finally{g.model.dispose();g.data.stop();}
});
it('rapid native input and Enter capture the current draft before a reactive render',async()=>{
 const host=document.createElement('div');document.body.append(host);let finish!:(ok:boolean)=>void;const sent:string[]=[];
 const show=()=>render(<Drafted stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" send={{ state: READY }} onSend={text=>{sent.push(text);return new Promise(resolve=>{finish=resolve;});}}/>,host);
 try{
  await act(async()=>show());const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Rapid original';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  expect(sent).toEqual(['Rapid original']);
  await act(async()=>{finish(true);await flush(4);});
 }finally{render(null,host);host.remove();}
});
it('composing Enter never submits; the next plain Enter submits once',async()=>{
 const host=document.createElement('div');document.body.append(host);let calls=0;
 try{
  await act(async()=>render(<Drafted stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" send={{ state: READY }} onSend={()=>{calls++;return new Promise(()=>{});}}/>,host));
  const input=host.querySelector('textarea')!;
  await act(async()=>{input.value='Original';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));});expect(calls).toBe(0);
  await act(async()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});expect(calls).toBe(1);
 }finally{render(null,host);host.remove();}
});

it('does not send when Safari confirms an IME conversion, but sends on the next plain Enter', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const sent: string[] = [];
  const converted = '\u65e5\u672c\u8a9e';
  try {
    await act(async () => render(<Drafted stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Message" placeholder="" sendLabel="Send" send={{ state: READY }}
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
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 const node=(id:string,text?:string,complete?:boolean):HistoryItem=>({node_id:id,kind:'user',selection:{ordinal:id==='a'?0:1},items:text===undefined?[]:[{kind:'text',item_identity:id,text,text_complete:complete??false}],provenance:{sender:{kind:'human'},client_operation_id:sentId(f.t.calls('message.send')[id==='a'?0:1]!)}});
 const sendAndAck=async(text:string,id:string)=>{const area=host.querySelector<HTMLTextAreaElement>('textarea');if(renderMode==='app'){area!.value=text;area!.dispatchEvent(new Event('input',{bubbles:true}));area!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush();}else{const sent=f.model.send(f.model.binding.peek(), text);await flush();expect(pendingOf(f.model)?.text).toBe(text);void sent;}const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);await act(async()=>{f.t.ok(call.id,{message_id:id,thread_id:'t'});await flush(8);});};
 const paint=async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);await flush(12);};
 try{
  await act(async()=>{if(renderMode==='app')render(<App context={context}/>,host);else {await settle(f.t,f.db);const handle=f.model.binding.peek()?.handle!,win=f.model.binding.peek()?.longReader.peek()!;render(<OrderedHistory model={f.model} binding={f.model.binding.value!} win={win} t={f.model.t.peek()}/>,host);}await settle(f.t,f.db);});
  await sendAndAck('Original A','a');await sendAndAck('Original B','b');
  expect(f.model.acceptedSends.peek().map(row=>row.messageId)).toEqual(['a','b']);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
  f.db.history.t=[node('a'),node('b','Saved B',true)];await act(paint);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(1);expect(f.model.acceptedSends.peek().map(send=>send.messageId)).toEqual(['a']);expect(host.textContent).toContain('Saved B');
  f.db.history.t=[node('a','Saved A',true),node('b','Saved B',true)];await act(paint);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(0);expect(host.querySelectorAll('.msg')).toHaveLength(2);expect([...host.querySelectorAll('.message-markdown')].map(x=>x.textContent?.trim())).toEqual(['Saved A','Saved B']);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('actual committed local region rejects stale cohort retirement and retires once after the echo',async()=>{
 const f=await fixtureModel({route:'conversation',threadId:'lead',configure(db){db.history.lead=[];db.work.lead=[];}});
 try{
  const accept=async(text:string,id:string)=>{const sent=f.model.send(f.model.binding.peek(), text);await flush();const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);f.t.ok(call.id,{message_id:id,thread_id:'lead'});expect(await sent).toBe(true);};
  await accept('A','a');
  const win=f.model.binding.value?.longReader.value!,old=win.acceptedView.peek();
  const node=(id:string,ordinal:number):HistoryItem=>({node_id:id,kind:'user',selection:{ordinal},items:[{kind:'text',item_identity:id,text:id,text_complete:true}],provenance:{sender:{kind:'human'},client_operation_id:sentId(f.t.calls('message.send')[id==='a'?0:1]!)}});
  f.db.history.lead=[node('a',0)];let newer:Promise<boolean>|undefined,reentered=false;
  const stop=win.acceptedView.subscribe(ref=>{
   expect(win.acceptedView.isCurrent(ref)).toBe(true);
   if(!reentered&&ref.displayPlan!.localRegion.retire.length){
    reentered=true;newer=f.model.send(f.model.binding.peek(), 'B');
  }});
  win.changed();await flush();
  const read=f.t.calls('history.window').find(call=>!f.db.answered.has(call.id))!;expect(read).toBeDefined();
  const reply=f.db.answer(read);f.db.answered.add(read.id);if(reply.ok)f.t.ok(read.id,reply.result);else f.t.ownerError(read.id,reply.code);
  await flush(16);stop();expect(reentered).toBe(true);
  expect(f.model.acceptedSends.peek()).toHaveLength(0);expect(pendingOf(f.model)?.text).toBe('B');
  const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);f.t.ok(call.id,{message_id:'b',thread_id:'lead'});expect(await newer).toBe(true);
  expect(win.refreshConversationInput(old)).toBe(false);expect(f.model.acceptedSends.peek()).toHaveLength(1);
  const before=win.acceptedView.peek(),cohort=f.model.acceptedSends.peek();
  win.acceptedView.revoke();expect(win.refreshConversationInput(before)).toBe(false);
  expect(win.acceptedView.peek()).toBe(before);expect(f.model.acceptedSends.peek()).toBe(cohort);
  f.db.history.lead=[node('a',0),node('b',1)];win.changed();await settle(f.t,f.db);
  expect(f.model.acceptedSends.peek()).toHaveLength(0);
  const final=win.acceptedView.peek();expect(final.displayPlan?.localRegion.localRows).toHaveLength(0);
  expect(win.refreshConversationInput(final)).toBe(true);expect(f.model.acceptedSends.peek()).toHaveLength(0);
 }finally{f.model.dispose();f.data.stop();}
});

for(const withPrefix of [false,true])for(const ids of [['2'],['2','3','4','5']])it(`unrelated assistant stays canonical before own local suffix: prefix=${withPrefix} count=${ids.length}`,async()=>{
 let revision=1;
 const prefixRows=withPrefix?[{node_id:'prefix',kind:'user' as const,selection:{ordinal:0},items:[{kind:'text' as const,item_identity:'prefix-a',text:'Existing prefix A',text_complete:true},{kind:'text' as const,item_identity:'prefix-b',text:'Existing prefix B',text_complete:true}]}]:[];
 const f=await fixtureModel({capabilities:['history.window'],configure(db){db.threads={t:summary('t')};db.details.t=details('t');db.history.t=prefixRows;const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:{thread_id:'t',revision,total:db.history.t?.length??0,items:db.history.t??[]}}:base(call);}});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const area=host.querySelector<HTMLTextAreaElement>('textarea')!;
  for(const id of ids){await act(async()=>{area.value=`Diagnostic own ${id}`;area.dispatchEvent(new Event('input',{bubbles:true}));area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await flush();});const call=f.t.calls('message.send').at(-1)!;f.db.answered.add(call.id);await act(async()=>{f.t.ok(call.id,{message_id:`own-${id}`,thread_id:'t'});await flush();});}
  const assistantRow={node_id:'assistant-arrival',kind:'assistant_response' as const,selection:{ordinal:prefixRows.length},items:[{kind:'text' as const,item_identity:'response',text:'Diagnostic assistant receipt response',text_complete:true}]};
  const prefixTexts=prefixRows.flatMap(row=>row.items?.flatMap(item=>item.kind==='text'?[item.text]:[])??[]);
  const ownTexts=ids.map(id=>`Diagnostic own ${id}`),expectedBefore=[...prefixTexts,'Diagnostic assistant receipt response',...ownTexts];
  f.db.history.t=[...prefixRows,assistantRow];revision++;await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);await flush(12);});
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(ids.length);expect([...host.querySelectorAll('.msg')].map(row=>row.querySelector('.message-markdown')?.textContent?.trim())).toEqual(expectedBefore);const assistant=host.querySelector('[data-node="assistant-arrival"]');
  const savedOwnRows=ids.map((id,index)=>({node_id:`own-${id}`,kind:'user' as const,selection:{ordinal:prefixRows.length+1+index},provenance:{client_operation_id:sentId(f.t.calls('message.send')[index]!)},items:[{kind:'text' as const,item_identity:`body-${id}`,text:`Diagnostic own ${id}`,text_complete:true}]}));
  f.db.history.t=[...prefixRows,assistantRow,...savedOwnRows];revision+=5;await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['t'],list:false});await settle(f.t,f.db);await flush(12);});
  expect([...host.querySelectorAll('.msg')].map(row=>row.querySelector('.message-markdown')?.textContent?.trim())).toEqual(expectedBefore);expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(0);expect(f.model.acceptedSends.peek()).toHaveLength(0);expect(host.querySelector('[data-node="assistant-arrival"]')).toBe(assistant);
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('recomputes local byte hint from the edited draft without reservation or clearing text',async()=>{
 const f=await fixtureModel(),host=document.createElement('div');document.body.append(host);
 f.model.ownSends.value=[{thread:'lead',instance:'i1',operationId:'epoch-1:retained',place: "tail", text:'x'.repeat(4194301),kind:'plain',state:'accepted'}];
 const show=()=>render(<Drafted stop={{ label: "Stop", disabledReason: "Nothing is running." }} label="Draft" placeholder="" sendLabel="Send" send={{ state: READY }} draftStatus={text=>{const reason=f.model.localSendAdmission(text);return {blocked:reason!=='ready',feedback:reason};}} onSend={text=>f.model.send(f.model.binding.peek(), text)}/>,host);
 try{
  await act(async()=>show());const input=host.querySelector('textarea')!;
  for(const [text,reason,blocked] of [['あx','bytesfull',true],['あ','ready',false],['xx','ready',false]] as const){
   await act(async()=>{input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));});
   expect(host.querySelector('[role="status"]')?.textContent).toBe(reason);expect(host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.getAttribute('aria-disabled')).toBe(blocked ? 'true' : null);expect(input.value).toBe(text);
  }
  expect(f.t.calls('message.send')).toHaveLength(0);expect(pendingOf(f.model)).toBeUndefined();
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});
it('a locally denied draft sends nothing; a refused send kept in its record goes again only by Send again, with a new ID and its arguments',async()=>{
 const f=await fixtureModel();
 try{
  expect(await f.model.send(f.model.binding.peek(), 'あ'.repeat(1398102))).toBe(false);
  expect(f.t.calls('message.send')).toHaveLength(0);expect(f.model.localSendAdmission('small edited draft')).toBe('ready');
  f.model.pageDrafts.text({thread:'lead'},'Words typed meanwhile');
  const sent=f.model.send(f.model.binding.peek(), 'Original retry text');await flush(8);const first=f.t.calls('message.send').at(-1)!;
  f.t.ownerError(first.id,'temporary_failure');expect(await sent).toBe(false);
  // Its Thread's composer holds other words: the record keeps the text and blocks Send (#618).
  const original=pendingOf(f.model)!;expect(original).toMatchObject({state:'refused',text:'Original retry text'});
  expect(f.model.pageDrafts.get({thread:'lead'}).text).toBe('Words typed meanwhile');expect(f.model.ownSendBlocked()).toBe(false);
  const before=f.t.calls('message.send').length;
  for(let n=0;n<3;n++)expect(f.model.canResend(original, f.model.binding.peek())).toBe(true);expect(f.t.calls('message.send')).toHaveLength(before);expect(pendingOf(f.model)).toBe(original);
  // Core replays the saved refusal of a refused ID, so Send again takes a new one.
  const retried=f.model.resend(original, f.model.binding.peek());await flush(8);const second=f.t.calls('message.send').at(-1)!;
  expect(second.operation_id).not.toBe(first.operation_id);expect(second.args).toEqual(first.args);
  f.t.ownerError(second.id,'temporary_failure');await retried;
  expect(pendingOf(f.model)).toMatchObject({state:'refused',operationId:second.operation_id});
  f.model.navigate({view:'conversation',threadId:'child'});await flush(8);expect(f.model.canResend(pendingOf(f.model), f.model.binding.peek())).toBe(false);
  expect(await f.model.resend(pendingOf(f.model), f.model.binding.peek())).toBe(false);expect(f.t.calls('message.send')).toHaveLength(before+1);
  f.model.navigate({view:'conversation',threadId:'lead'});await flush(8);
  // Discard is the person's word: the record ends, its text is dropped, the composer keeps its words.
  expect(f.model.discardSend(pendingOf(f.model))).toBe(true);
  expect(f.model.ownSendIn('lead')).toBeUndefined();expect(f.model.pageDrafts.get({thread:'lead'}).text).toBe('Words typed meanwhile');
 }finally{f.model.dispose();f.data.stop();}
});

it('a blocked Send says the state of its Thread\'s open send; the bound has its words only with no open send (#618)',async()=>{
 const f=await fixtureModel({route:'conversation',threadId:'lead'});
 const host=document.createElement('div');document.body.append(host);const t=f.model.t.peek();
 const reason=()=>{const send=host.querySelector<HTMLButtonElement>(`button[aria-label="${t('composer.send')}"]`);
  return send?.getAttribute('aria-disabled')==='true'?send.getAttribute('aria-describedby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' '):undefined;};
 // Each step waits on what it observes: the request leaving, then the words of the blocked Send.
 const says=async(words:string)=>{const shown=domPublication(host,()=>reason()===words);try{await act(async()=>{await shown.promise;});}finally{shown.dispose();}};
 const dispatch=async(text:string)=>{const call=f.t.request('message.send',frame=>(frame.args as {text?:string}).text===text);const sent=f.model.send(f.model.binding.peek(), text);return {call:await call,sent};};
 const discard=async()=>{await act(async()=>{f.model.discardSend(pendingOf(f.model));});};
 try{
  await act(async()=>{render(<FixtureConversation model={f.model} panelCollapsed/>,host);await settle(f.t,f.db);});
  await act(async()=>{const box=host.querySelector('textarea')!;box.value='Words typed meanwhile';box.dispatchEvent(new Event('input',{bubbles:true}));});
  let open=await dispatch('Continue');
  await says(t('composer.pending.sending'));
  f.db.answered.add(open.call.id);f.t.ok(open.call.id,{});expect(await open.sent).toBe(false);
  await says(t('composer.pending.unconfirmed'));
  await discard();
  open=await dispatch('Continue');
  f.t.ownerError(open.call.id,'temporary_failure','Core refused it');expect(await open.sent).toBe(false);
  expect(reason()).toBeUndefined();
  expect(host.querySelector('[data-send-state="refused"] .notice-text span[aria-describedby]')?.textContent).toBe("Send didn't go through.");
  expect(host.querySelector(`[data-send-state="refused"]`)?.textContent).toContain(t('composer.pending.failed'));
  await discard();
  for(let i=0;i<OWN_SEND_CAPACITY;i++){
   const accepted=await dispatch(`Accepted ${i}`);
   f.t.ok(accepted.call.id,{message_id:`saved-${i}`,thread_id:'lead'});expect(await accepted.sent).toBe(true);
  }
  expect(f.model.ownSendIn('lead')).toBeUndefined();
  await says(t('composer.pending.capacity'));
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it('keeps the held summary and its count after a running refusal; B is drawn there once', async () => {
 const f = await fixtureModel({ route: 'conversation', threadId: 'lead' });
 const host = document.createElement('div'); document.body.append(host);
 const summary = () => host.querySelector('[data-pending-summary]');
 const start = async (text: string) => {
  const request = f.t.request('message.send', frame => (frame.args as { text?: string }).text === text);
  let sent!: Promise<boolean>;
  await act(async () => { sent = f.model.send(f.model.binding.peek(), text); });
  return { call: await request, sent };
 };
 try {
  await act(async () => { render(<FixtureConversation model={f.model} panelCollapsed/>, host); await settle(f.t, f.db); });
  const held = summary();
  const a = await start('Refusal A');
  await act(async () => { f.t.ownerError(a.call.id, 'temporary_failure'); expect(await a.sent).toBe(false); });
  const region = host.querySelector('[data-pending-region]')!;
  expect(region.querySelector('[data-send-state="refused"] [data-status-description]')?.textContent).toBe('Refusal A');
  expect(region.lastElementChild).toBe(held);
  expect(held?.querySelector('.conversation-status-facts')?.textContent).toBe('0');
  const b = await start('Waiting B');
  expect(region.querySelectorAll('[data-status-description]').length).toBe(2);
  expect(held?.querySelector('[data-status-description]')?.textContent).toBe('Waiting B');
  expect(host.textContent?.match(/Waiting B/g)).toHaveLength(1);
  await act(async () => { f.t.ok(b.call.id, { thread_id: 'lead', message_id: 'b', delivery_status: 'held' }); expect(await b.sent).toBe(true); });
  expect(region.lastElementChild).toBe(held);
  expect(held?.querySelector('[data-status-description]')?.textContent).toBe('Waiting B');
  expect(host.textContent?.match(/Waiting B/g)).toHaveLength(1);
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('keeps Unconfirmed in its pending row across reconnect without replaying', async () => {
 const f = await fixtureModel({ route: 'conversation', threadId: 'lead' });
 const host = document.createElement('div'); document.body.append(host);
 const row = () => host.querySelector('.conversation-pending-region [data-pending-own-message]');
 const labels = () => [...row()!.querySelectorAll('.notice button')].map(button => button.textContent);
 const t = f.model.t.peek();
 try {
  await act(async () => { render(<FixtureConversation model={f.model} panelCollapsed/>, host); await settle(f.t, f.db); });
  const requested = f.t.request('message.send', () => true);
  let sent!: Promise<boolean>;
  await act(async () => { sent = f.model.send(f.model.binding.peek(), 'Continue'); });
  const call = await requested;
  const region = row()?.closest("[data-pending-region]"); expect(region).toBeTruthy();
  await act(async () => { f.db.answered.add(call.id); f.t.ok(call.id, {}); expect(await sent).toBe(false); });
  expect(row()?.closest("[data-pending-region]")).toBe(region);
  const original = row();
  expect(labels()).toEqual([t('composer.checkReceipt'), t('composer.retry'), t('composer.discard')]);
  await act(async () => {
   const owner = f.data.owner.peek(); if (owner.state !== 'connected') throw new Error('Expected connected fixture owner');
   f.t.drop(); f.t.open();
   f.t.push({t:'hello',enrolled_owner:null,bridge_version:'0.0.1',data_dir:'/temp/owner-a',owner:{...owner,info:{...owner.info,instance_id:'i2'}}});
   await settle(f.t,f.db);
  });
  expect(row()).toBe(original);
  expect(labels()).toEqual([t('composer.checkReceipt'), t('composer.discard')]);
  expect(f.t.calls('message.send')).toHaveLength(1);
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('an open send blocks Send only in its own Thread; what it retains bounds the page until its charge is released (#618)',async()=>{
 const f=await fixtureModel({route:'conversation',threadId:'lead'});
 try{
  // More than half of what the page retains of text: two of them do not fit, one does.
  const large='x'.repeat(3*1024*1024);
  const refuse=async(text:string)=>{const call=f.t.request('message.send',frame=>(frame.args as {text?:string}).text===text);const sent=f.model.send(f.model.binding.peek(), text);f.t.ownerError((await call).id,'temporary_failure');expect(await sent).toBe(false);};
  const visit=async(threadId:string)=>{f.model.navigate({view:'conversation',threadId});await settle(f.t,f.db);};
  f.model.pageDrafts.text({thread:'lead'},'Words typed meanwhile');
  await refuse(large);
  expect(pendingOf(f.model)).toMatchObject({state:'refused',text:large});expect(f.model.ownSendBlocked()).toBe(false);
  await visit('child');
  expect(f.model.ownSendBlocked()).toBe(false);expect(f.model.localSendAdmission('In child')).toBe('ready');
  // The refused text of lead stays in its record: a child send that does not fit beside it is refused locally.
  expect(f.model.localSendAdmission(large)).toBe('bytesfull');
  expect(await f.model.send(f.model.binding.peek(), large)).toBe(false);expect(f.t.calls('message.send').filter(call=>(call.args as {thread_id?:string}).thread_id==='child')).toHaveLength(0);
  await visit('lead');
  expect(f.model.ownSendBlocked()).toBe(false);expect(pendingOf(f.model)?.text).toBe(large);
  // Discard releases its charge: the same child send fits again.
  expect(f.model.discardSend(pendingOf(f.model))).toBe(true);
  await visit('child');expect(f.model.localSendAdmission(large)).toBe('ready');
  await visit('lead');
  // A refusal whose text goes back to an empty composer keeps only its diagnosis, which holds none of the text.
  f.model.pageDrafts.text({thread:'lead'},'');
  await refuse(large);
  expect(f.model.editSend(pendingOf(f.model)!)).toBe(true);expect(f.model.pageDrafts.get({thread:'lead'}).text).toBe(large);
  await visit('child');
  expect(f.model.localSendAdmission(large)).toBe('ready');
 }finally{f.model.dispose();f.data.stop();}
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
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const handle=f.model.binding.peek()?.handle!,accepted=f.model.binding.peek()!.longReader.peek()!.acceptedView;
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
  const committedRef=f.model.binding.peek()!.longReader.peek()!.acceptedView.peek(),planSources=committedRef.displayPlan!.entries.map(entry=>entry.item.source);
  expect(committedRef.rows.some(row=>row.node_id==='saved-assistant'&&row.kind==='assistant_response'&&row.provenance?.attempt_id===attempt)).toBe(true);
  expect(planSources.filter(source=>"domain" in source&&source.domain==='live'&&source.attemptId===attempt)).toHaveLength(0);
  expect(f.model.binding.peek()?.handle!.handoff.value).toHaveLength(0);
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
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
 try {
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  await act(async () => { void f.model.send(f.model.binding.peek(), "Third message"); await flush(8); });
  const send = f.t.calls("message.send").at(-1)!; f.db.answered.add(send.id);
  await act(async () => { f.t.ok(send.id, { message_id: "u3", thread_id: "t", delivery_status: "accepted" }); await flush(8); });
  expect(host.querySelector('[data-pending-own-message]')?.textContent).toContain("Third message");
  expect(f.model.acceptedSends.peek()).toHaveLength(1);
  await act(async () => { f.t.push({ t: "live", thread_id: "t", attempt_id: canonicalAttemptId(82), gap: false, deltas: [{ offset: 0, reasoning: false, text: "Third answer streaming" }] }); await flush(8); });
  expect(host.textContent).toContain("Third answer streaming");
  const receipt = sentId(send)!;
  f.db.history.t = [...history,
   { node_id: "u3", kind: "user", selection: { ordinal: 2 }, items: [{ kind: "text", item_identity: JSON.stringify(["u3", "/content/0"]), text: "Third message", text_complete: true }], provenance: { sender: { kind: "human" }, client_operation_id: receipt } },
   { node_id: "a3", kind: "assistant_response", selection: { ordinal: 3 }, items: [{ kind: "text", item_identity: "a3", text: "Third answer saved", text_complete: true }] }];
  f.db.historyRevisions.t = 2;
  await act(async () => { f.t.push({ t: "attempt_end", thread_id: "t", attempt_id: canonicalAttemptId(82), outcome: "adopted", seq: 1 }); f.t.push({ t: "changed", config_changed: false, thread_ids: ["t"], list: false }); await settle(f.t, f.db); });
  expect(pendingOf(f.model)).toBeUndefined();
  expect(f.model.acceptedSends.peek()).toHaveLength(0);
  expect(host.querySelector('[data-pending-own-message]')).toBeNull();
  expect(host.querySelector('[data-node="u3"]')?.textContent).toContain("Third message");
  expect(host.querySelector('[data-node="a3"]')?.textContent).toContain("Third answer saved");
 } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("auto-loads only the newest typed prose body once", async () => {
  let rows: HistoryItem[] = [{ node_id: "new", kind: "assistant_response", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "first", text: "Newest first", text_complete: true }, { kind: "text", item_identity: "second", text: "Newest partial", text_complete: false }] }];
  const f = await fixtureModel({ capabilities: ["history.window"], route: "conversation", threadId: "t", configure(db) { db.threads = { t: summary("t") }; db.details.t = details("t"); db.history.t = rows; const base = db.answer.bind(db); db.answer = call => call.command === "history.read" ? { ok: true, result: { node_id: "new", kind: "assistant_response", text: "Newest first\nNewest full", provenance: { sender: { kind: "assistant" } } } } : call.command === "history.window" ? { ok: true, result: { thread_id: "t", revision: 1, total: rows.length, items: rows } } : base(call); } });
  const host = document.createElement("div"); document.body.append(host);
  try { await act(async () => { render(<App context={{ model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])), designs: [], updatePrefs() {}, submitToken: async () => false }} />, host); await settle(f.t, f.db); await flush(8); }); expect(f.t.calls("history.read").map(call => requestedHistoryNode(call))).toEqual(["new"]); const autoId=f.t.calls("history.read")[0]!.id; expect(host.textContent).toContain("Newest full"); f.t.push({t:"changed", config_changed: false,thread_ids:["t"],list:false}); await settle(f.t,f.db); expect(f.t.calls("history.read")).toHaveLength(1); expect(f.t.calls("history.read")[0]!.id).toBe(autoId); } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("mounted stale auto body refuses an old cursor after rev2/rev3 windows", async () => {
 const f=await fixtureModel({capabilities:["history.window"],route:"inbox",threadId:"t",ownerResponds: () => true,configure(db){db.threads={t:summary("t")};db.details.t=details("t");db.history.t=[];db.historyRevisions.t=1;}});
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 const old:HistoryItem={node_id:'old-tail',kind:'assistant_response',selection:{ordinal:0},items:[{kind:'text',item_identity:'answer',text:'old prefix',text_complete:false}]};
 const newer:HistoryItem={node_id:'new-tail',kind:'assistant_response',selection:{ordinal:1},items:[{kind:'text',item_identity:'answer',text:'new complete',text_complete:true}]};
 try{act(()=>render(<App context={context}/>,host));
  const body = f.t.request('history.read', call => requestedHistoryNode(call) === 'old-tail' && (call.args as { cursor?: string }).cursor === undefined && call.selected_instance === undefined);
  f.db.history.t=[old];f.db.historyRevisions.t=2;
  act(() => f.model.openThread('t'));
  const oldCall = await body;
  act(() => {});
  expect(host.querySelector('[data-node="old-tail"]')?.textContent).toContain('old prefix');
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().revision).toBe(2);
  const reader = f.model.binding.peek()?.longReader.peek()!;
  const revisionThree = new Promise<void>(resolve => {
   const dispose = reader.acceptedView.subscribe(view => {
    if (view.revision === 3) { dispose(); resolve(); }
   });
  });
  f.db.history.t=[old,newer];f.db.historyRevisions.t=3;
  await act(async () => { reader.jumpToEnd(); await revisionThree; });
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().revision).toBe(3);
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().rows.map(row=>row.node_id)).toEqual(['old-tail','new-tail']);expect(host.querySelector('[data-node="new-tail"]')?.textContent).toContain('new complete');
  expect(f.model.binding.value?.bodyState('old-tail')?.loading).toBe(true);
  const settled = signalArrival(() => !f.model.binding.value?.bodyState('old-tail')?.loading ? true : undefined);
  try {
    await act(async () => {
      f.t.ok(oldCall.id, { node_id: 'old-tail', kind: 'assistant_response', text: 'OLD_FULL_SHOULD_NOT_RENDER', next_cursor: 'stale-next' });
      await settled.promise;
    });
  } finally { settled.dispose(); }
  expect(f.t.calls('history.read').filter(call => requestedHistoryNode(call) === 'old-tail').map(call => call.id)).toEqual([oldCall.id]);
  const oldMarkdown = host.querySelector('[data-node="old-tail"] .message-markdown')?.textContent;
  expect(oldMarkdown).toContain('old prefix');
  expect(oldMarkdown).not.toContain('OLD_FULL_SHOULD_NOT_RENDER');
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("retries the same newest body on the next accepted tail after abandonment", async () => {
  const f = await fixtureModel({ route: "inbox", capabilities: ["history.window", "history.window.placement"], ownerResponds: () => true,
    configure(db) {
      const answer = db.answer.bind(db);
      let readSequence = 0;
      db.answer = call => {
        const out = answer(call);
        if (call.command !== "history.window" || !out.ok || !(call.args as HistoryWindowArgs).include_placement) return out;
        return { ok: true, result: { ...out.result as object, placement: { instance_id: "i1", read_sequence: ++readSequence } } };
      };
    },
  });
  const node = { node_id: "partial", kind: "assistant_response", items: [{ kind: "text", item_identity: "prose", text: "Partial excerpt", text_complete: false }] };
  const newer = { node_id: "newer", kind: "assistant_response", items: [{ kind: "text", item_identity: "prose", text: "New complete answer", text_complete: true }] };
  const host = document.createElement("div"); document.body.append(host);
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const body = () => f.t.request("history.read", call => requestedHistoryNode(call) === node.node_id && (call.args as { cursor?: string }).cursor === undefined);
  const initial = body();
  try {
    await act(async () => {
      render(<App context={context} />, host);
      f.db.history.lead = [node];
      f.model.openThread("lead");
      await initial;
    });
    const reader = f.model.binding.peek()?.longReader.peek()!;
    const accepted = signalArrival(() => {
      const view = reader.acceptedView.current;
      return view.ownerPlacement && view.rows.some(row => row.node_id === newer.node_id) ? true : undefined;
    });
    try {
      await act(async () => {
        f.db.history.lead = [node, newer];
        f.db.historyRevisions.lead = 2;
        reader.jumpToEnd();
        await accepted.promise;
      });
    } finally { accepted.dispose(); }
    const abandoned = signalArrival(() => f.model.binding.value?.bodyState(node.node_id) === undefined ? true : undefined);
    try {
      const call = await initial;
      await act(async () => {
        f.t.ok(call.id, { node_id: node.node_id, kind: "assistant_response", text: "Abandoned body" });
        await abandoned.promise;
      });
    } finally { abandoned.dispose(); }
    expect(host.textContent).not.toContain("Abandoned body");

    const again = body();
    await act(async () => {
      f.db.history.lead = [node];
      f.db.historyRevisions.lead = 3;
      reader.jumpToEnd();
      await again;
    });
    const full = "Partial excerpt\nRecovered full answer";
    const shown = signalArrival(() => f.model.binding.value?.bodyState(node.node_id)?.text === full ? true : undefined);
    try {
      const call = await again;
      await act(async () => {
        f.t.ok(call.id, { node_id: node.node_id, kind: "assistant_response", text: full });
        await shown.promise;
      });
    } finally { shown.dispose(); }
    expect(host.textContent).toContain("Recovered full answer");
  } finally {
    await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); });
    host.remove();
  }
});

it("mounted click joins the held old cursor read", async () => {
 const f=await fixtureModel({capabilities:["history.window"],route:"inbox",threadId:"t",ownerResponds: () => true,configure(db){db.threads={t:summary("t")};db.details.t=details("t");db.history.t=[];db.historyRevisions.t=1;}});
 const host=document.createElement('div');document.body.append(host);const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 const old:HistoryItem={node_id:'old-tail',kind:'assistant_response',selection:{ordinal:0},items:[{kind:'text',item_identity:'answer',text:'old prefix',text_complete:false}]};
 const newer:HistoryItem={node_id:'new-tail',kind:'assistant_response',selection:{ordinal:1},items:[{kind:'text',item_identity:'answer',text:'new complete',text_complete:true}]};

 try{act(()=>render(<App context={context}/>,host));
  const body = f.t.request('history.read', call => requestedHistoryNode(call) === 'old-tail' && (call.args as { cursor?: string }).cursor === undefined && call.selected_instance === undefined);
  f.db.history.t=[old];f.db.historyRevisions.t=2;
  act(() => f.model.openThread('t'));
  const oldCall = await body;
  act(() => {});
  expect(host.querySelector('[data-node="old-tail"]')?.textContent).toContain('old prefix');
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().revision).toBe(2);
  const reader = f.model.binding.peek()?.longReader.peek()!;
  const oldRow=host.querySelector('[data-node="old-tail"]');expect(oldRow).not.toBeNull();const oldButton=[...oldRow!.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.includes(f.model.t.value('convo.fullMessage')));expect(oldButton).not.toBeNull();expect(oldButton!.disabled).toBe(false);expect(oldButton!.getAttribute('aria-disabled')).toBeNull();expect(f.t.calls('history.read').filter(call => requestedHistoryNode(call) === 'old-tail').map(call=>call.args)).toEqual([{node_id:'old-tail'}]);await act(async()=>{oldButton!.click();});expect(oldButton!.getAttribute('aria-busy')).toBe('true');expect(f.t.calls('history.read').filter(call => requestedHistoryNode(call) === 'old-tail').map(call=>call.args)).toEqual([{node_id:'old-tail'}]);
  const revisionThree = new Promise<void>(resolve => {
   const dispose = reader.acceptedView.subscribe(view => {
    if (view.revision === 3) { dispose(); resolve(); }
   });
  });
  f.db.history.t=[old,newer];f.db.historyRevisions.t=3;
  await act(async () => { reader.jumpToEnd(); await revisionThree; });
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().revision).toBe(3);
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().rows.map(row=>row.node_id)).toEqual(['old-tail','new-tail']);expect(host.querySelector('[data-node="new-tail"]')?.textContent).toContain('new complete');
  const cursor = f.t.request('history.read', call => requestedHistoryNode(call) === 'old-tail' && (call.args as { cursor?: string }).cursor === 'stale-next' && call.selected_instance === undefined);
  act(() => f.t.ok(oldCall.id,{node_id:'old-tail',kind:'assistant_response',text:'OLD_PREFIX\nOLD_FULL',next_cursor:'stale-next'}));
  const cursorCall = await cursor;
  const settled = signalArrival(() => {
    const body = f.model.binding.value?.bodyState('old-tail');
    return body?.text === 'OLD_PREFIX\nOLD_FULL\nOLD_REST' && !body.loading ? true : undefined;
  });
  try {
    await act(async () => {
      f.t.ok(cursorCall.id, { node_id: 'old-tail', kind: 'assistant_response', text: '\nOLD_REST' });
      await settled.promise;
    });
  } finally { settled.dispose(); }
  expect(f.t.calls('history.read').filter(call => requestedHistoryNode(call) === 'old-tail').map(call=>call.args)).toEqual([{node_id:'old-tail'},{node_id:'old-tail',cursor:'stale-next'}]);const oldMarkdown=[...host.querySelectorAll('[data-node="old-tail"] .message-markdown')].map(node=>(node.textContent??'').replace(/\s+$/,'')).join('\n');expect(oldMarkdown).toBe('OLD_PREFIX\nOLD_FULL\nOLD_REST');
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});



async function witnessOwnSendPublication(scenario: 'streaming' | 'two sends' | 'held' | 'multi-item' | 'partial cut' | 'deferred') {
 const operationIds = new Map<string,string>();
 const saved = (id: string, ordinal: number, attempt?: ReturnType<typeof canonicalAttemptId>): HistoryItem => ({ node_id: id,
  kind: attempt ? 'assistant_response' : 'user', selection: {ordinal},
  items: [{kind:'text', item_identity:JSON.stringify([id, '/content/0']), text:id, text_complete:true}],
  provenance: attempt ? {attempt_id:attempt, sender:{kind:'assistant'}} : {sender:{kind:'human'},...(operationIds.has(id)?{client_operation_id:operationIds.get(id)!}:{})} });
 const scheduled: (() => void)[] = [];
 const history = [saved('H', 0)];
 const f = await fixtureConversation({nodes:history, idleAtPress:true, schedule: fn => scheduled.push(fn), lang:'ja'});
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs() {}, designs: [], submitToken: async () => false };
 const r0 = canonicalAttemptId(71), r1 = canonicalAttemptId(72);
 const live = (attempt_id: string, text: string) => f.t.push({t:'live', thread_id:'lead', attempt_id, input_through_node_id: attempt_id === r0 ? 'H' : 'P', input_operation_id: attempt_id === r1 ? operationIds.get('P') : undefined, gap:false, deltas:[{offset:0, reasoning:false, text}]});
 const rows = () => [...host.querySelectorAll('.conversation-items > .conversation-row')];
 const order = () => rows().map(row => row.querySelector('.message-markdown')?.textContent?.trim());
 const pendingRow = (id: string) => rows().find(row => row.querySelector('[data-pending-own-message]') && row.querySelector('.message-markdown')?.textContent?.trim() === id);
 const send = async (id: string, held = false) => {
  let promise!: Promise<boolean>;
  await act(async () => { promise = f.model.send(f.model.binding.peek(), id); await flush(6); });
  const provisional = pendingRow(id);
  expect(provisional?.textContent).toContain(f.model.t.peek()('composer.pending.sending'));
  const call = f.t.calls('message.send').at(-1)!;
  operationIds.set(id,sentId(call)!);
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
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().rows).toEqual(expect.arrayContaining(savedRows.map(row => expect.objectContaining({node_id:row.node_id}))));
 };
 try {
  await act(async () => { render(<App context={context}/>,host); await settle(f.t,f.db); });
  const streaming = scenario === 'streaming' || scenario === 'partial cut';
  if (streaming) await act(async () => { live(r0,'R0'); await flush(); expect(scheduled.length).toBeGreaterThan(0); });
  const pRow = await send('P', scenario === 'held');
  if (streaming) await act(async () => {
   expect(f.model.binding.peek()?.handle!.handoff.peek()).toEqual([]);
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
   expect(f.model.binding.peek()?.handle!.handoff.peek().map(record => record.attemptId)).toEqual([r0,r1]);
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
   expect(pendingRow('P')?.getAttribute('data-node')).toBe('P');
   expect(host.querySelectorAll('[data-node="P"]')).toHaveLength(1);
   expect(f.model.acceptedSends.peek().map(send=>send.messageId)).toEqual(['P']);
   return;
  }
  if (scenario === 'multi-item') p.items = [...p.items!, {kind:'text', item_identity:JSON.stringify(['P','/content/1']), text:'extra', text_complete:true}];
  await adopt(...(streaming ? [saved('R0',1,r0), p] : [p]));
  expect(order()).toEqual(scenario === 'multi-item' ? [...expected, 'extra'] : expected);
  expect(rows()[pIndex]!.getAttribute('data-node')).toBe('P');
  expect(rows()[pIndex]!.getAttribute('data-item-key')).toBe(JSON.stringify(['P', JSON.stringify(['P','/content/0'])]));
  expect(rows()[pIndex]).toBe(pRow);
  expect(f.model.binding.peek()!.longReader.peek()!.acceptedView.peek().displayPlan?.localRegion.retire).toEqual([]);
  if (scenario === 'two sends') {
   await adopt(saved('Q',2));
   expect(order()).toEqual(expected);
   expect(rows()[2]!.getAttribute('data-node')).toBe('Q');
   expect(rows()[2]).toBe(qRow);
  } else {
   await adopt(saved('Z', history.length));
  }
  expect(rows()[pIndex]).toBe(pRow);
  expect(f.model.acceptedSends.peek()).toEqual([]);
 } finally { render(null,host);host.remove();f.model.dispose();f.data.stop(); }
}

it.each(['streaming', 'two sends', 'held', 'multi-item'] as const)('keeps the acknowledged DOM row through mounted publications: %s', witnessOwnSendPublication);
it('keeps the own-send text when the matching saved body is deferred', () => witnessOwnSendPublication('deferred'));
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
 const context: DesignContext = {model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs(){},designs:[],submitToken:async()=>false};
 try {
  await act(async()=>{render(<App context={context}/>,host); await settle(f.t,f.db);});
  await act(async()=>{f.t.push({t:'live',thread_id:'lead',attempt_id:attempt,input_through_node_id:'base',gap:false,deltas:[{offset:0,reasoning:false,text:'old preview'}]});await flush();});
  expect(host.textContent).toContain('old preview');
  await act(async()=>{f.t.push({t:'resync'});
   f.t.push({t:'live',thread_id:'lead',attempt_id:successor,input_through_node_id:'base',gap:false,deltas:[{offset:0,reasoning:false,text:'successor preview'}]});
   await flush();});
  expect(host.textContent).toContain('old preview');
  expect(host.textContent).not.toContain('successor preview');
  const accepted = f.model.binding.peek()!.longReader.peek()!.acceptedView;
  const handoff = f.model.binding.peek()!.handle.handoff;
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
 const context: DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs(){},designs:[],submitToken:async()=>false};
 try {
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  await act(async()=>{f.t.push({t:'live',thread_id:'lead',attempt_id:canonicalAttemptId(99),input_through_node_id:'empty-input',gap:false,deltas:[{offset:0,reasoning:false,text:'anchored preview'}]});await flush();});
  expect([...host.querySelectorAll('.conversation-items .message-markdown')].map(row=>row.textContent?.trim())).toEqual(['preceding message','anchored preview','later answer']);
 } finally { render(null,host);host.remove();f.model.dispose();f.data.stop(); }
});

it.each(["idle", "run-only", "turn-running", "shell-waiting", "both"] as const)("Studio #158 sends to the model and interrupts only the admitted Turn in %s", async state => {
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
  const context:DesignContext={model:f.model,prefs,updatePrefs:()=>{},designs:DESIGNS,submitToken:async()=>false};
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  const dock=host.querySelector<HTMLElement>(".dock")!;
  const stopModel = dock.querySelector<HTMLButtonElement>('button[aria-label="Stop model"]')!;
  if (turnRunning) {
   await act(async()=>{stopModel!.click();await flush(8);});
   const interrupt=f.t.calls("turn.interrupt").at(-1)!;
   expect(interrupt.args).toEqual({turn_id:"turn-1"});
   expect(f.t.calls("run.stop")).toHaveLength(0);
   expect(f.t.calls("shell.stop")).toHaveLength(0);
   f.t.ownerError(interrupt.id,'invalid_state','Turn is no longer running', { reason: 'already_finished' });
   await act(async()=>{await flush(8);});
   expect(host.querySelector('footer.status [data-band-notice]')?.textContent).toContain('This has already finished.');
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
  db.work.lead=[{kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"},{kind:"shell",id:"work-exec-2",command_excerpt:"python -m http.server",thread_id:"lead",run_id:"run-1",execution_id:"exec-2",state:"running",turn_id:"turn-1",started_at:"2026-11-07T10:20:00Z"}];
  db.shells.lead=[{execution_id:"exec-1",thread_id:"lead",run_id:"run-1",turn_id:"older-turn",state:"running",started_at:"2026-11-07T10:19:00Z",command_excerpt:"sleep 30"},{execution_id:"exec-2",thread_id:"lead",run_id:"run-1",turn_id:"turn-1",state:"running",started_at:"2026-11-07T10:20:00Z",command_excerpt:"python -m http.server"}];
 }});
 const host=document.createElement("div");document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:"console",themes:[{name:"light"}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<FixtureConversation model={f.model}/>,host);await settle(f.t,f.db);});
  const composer=host.querySelector<HTMLTextAreaElement>("[data-conversation-composer]")!;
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
  await act(async()=>{shellRow.querySelector<HTMLButtonElement>('[data-row-action] button')!.click();await flush();});
  expect(document.body.querySelector('[role="menuitem"]')?.textContent).toContain("Move to background");
  await act(async()=>{document.body.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();await flush(8);await settle(f.t,f.db);});
  expect(f.t.calls("shell.background")).toHaveLength(backgroundBeforeRow+1);
  expect(f.t.calls("shell.background").at(-1)?.args).toMatchObject({execution_id:"exec-2"});
  const stopBeforeRow=f.t.calls("shell.stop").length;
  await act(async()=>{shellRow.querySelector<HTMLButtonElement>('[data-row-action] button')!.click();await flush();});
  const rowStop=[...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button=>button.textContent?.includes("Stop this shell"))!;
  await act(async()=>{rowStop.click();await flush();});
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("python -m http.server");
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeRow);
  await act(async()=>{host.querySelector<HTMLButtonElement>('[role="alertdialog"] .work-sheet-confirmation')!.click();await flush(8);await settle(f.t,f.db);});
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeRow+1);
  expect(f.t.calls("shell.stop").at(-1)?.args).toMatchObject({execution_id:"exec-2"});
  await act(async()=>{shellRow.querySelector<HTMLButtonElement>("[data-panel-row-trigger]")!.click();await flush(8);});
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
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("python -m http.server");
  expect(f.t.calls("shell.stop")).toHaveLength(stopBeforeDetail);
  await act(async()=>{host.querySelector<HTMLButtonElement>('[role="alertdialog"] .work-sheet-confirmation')!.click();await flush(8);await settle(f.t,f.db);});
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
 const f = await fixtureConversation({ nodes: history, idleAtPress:true, schedule: fn => scheduled.push(fn) });
 f.db.messages['held-input'] = { thread_id: 'lead', message_id: 'held-input', delivery_status: 'held' };
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs() {}, designs: [], submitToken: async () => false };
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
  const inputOperationId = sentId(firstCall)!;
  await stream(reply, 0, inputOperationId);
  expect(order()).toEqual(['Earlier instruction', first, reply]);
  const savedInput = node('input', first, 1, { client_operation_id: sentId(firstCall)! });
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
  await save(node('answer', finalReply, 2, { attempt_id: attempt }), node('held-input', held, 3, { client_operation_id: sentId(heldCall)! }));
  expect(order()).toEqual(expected);
  expect(rowFor(finalReply)?.textContent).not.toContain(f.model.t.value('convo.live'));
  expect(rowFor(held)?.textContent).not.toContain(f.model.t.value('diagnostic.heldAtAcceptance'));
 } finally {
  render(null, host); host.remove(); f.model.dispose(); f.data.stop();
 }
});


it.each(['cancelled', 'target_unavailable', 'cancel here'] as const)('#642 requires exact proof of a held cancellation: %s', async terminal => {
 const f = await fixtureModel({ route:'conversation', threadId:'lead', ownerResponds: () => true });
 const ready = signalArrival(() => f.model.selectedRow.value?.status === "running" && f.model.binding.value?.handle?.work.value.value ? true : undefined);
 const id = 'exact-held-send';
 const readWork = () => f.t.request('status', call => (call.args as {thread_id?:string}).thread_id === 'lead');
 const readExact = () => f.t.request('message.get', call => (call.args as {message_id?:string}).message_id === id);
 const hint = () => f.t.push({t:'changed', thread_ids:['lead'], list:false, config_changed:false});
 const message = {message_id:id, thread_id:'lead', delivery_status:'held'};
 const rows = [{kind:'message', id, message_id:id, thread_id:'lead', state:'held', excerpt:'short preview'}];
 let terminalWitness: ReturnType<typeof signalArrival<true>> | undefined;
 try {
  await ready.promise;
  const send = f.t.request('message.send', () => true);
  const sending = f.model.send(f.model.binding.peek(), 'The complete own text while held');
  const beforeAck = readWork(); hint(); f.t.ok((await beforeAck).id, {items:rows});
  expect(f.model.ownSendPendingRows('lead').at(-1)?.text).toBe('The complete own text while held');
  f.t.ok((await send).id, message);
  expect(await sending).toBe(true);
  terminalWitness = signalArrival(() => f.model.acceptedSends.value.some(row => row.messageId === id) ? undefined : true);
  if (terminal === 'cancel here') {
   const operation = f.t.request('message.cancel', () => true);
   const cancelled = f.model.runPanelOperation(id, {kind:'cancel', target:'pending'});
   f.t.ok((await operation).id, {items:[{message_id:id, outcome:'cancelled'}]});
   await cancelled;
  } else {
   for (const status of ['applied', 'temporarily_unavailable', terminal]) {
    const work = readWork(), exact = readExact(); hint(); f.t.ok((await work).id, {items:[]});
    const call = await exact;
    expect(f.model.ownSendPendingRows('lead').at(-1)?.text).toBe('The complete own text while held');
    if (status === 'applied' || status === 'cancelled') f.t.ok(call.id, {...message, delivery_status:status});
    else f.t.ownerError(call.id, status, status);

   }
  }
  await terminalWitness.promise;
  expect(f.model.ownSendPendingRows('lead').at(-1)).toBeUndefined();
 } finally { terminalWitness?.dispose(); ready.dispose(); f.model.dispose(); f.data.stop(); }
});

it.each(['ack during Work read', 'ack after Work', 'ack after recovery Work', 'older Work while still held', 'another own send while checking'] as const)(
 '#642 reconciles held acceptance against the current Work: %s', async order => {
  const thread = 'lead', id = 'own-held-after-work', text = 'Keep the complete own text';
  const f = await fixtureModel({route:'conversation',threadId:thread,ownerResponds:() => true});
  const readWork = () => f.t.request('status', call => (call.args as {thread_id?:string}).thread_id === thread);
  const matches = (call: {args?:unknown}) => (call.args as {message_id?:string}).message_id === id;
  const publish = (event: 'changed' | 'resync') => event === 'resync' ? f.t.push({t:'resync'})
   : f.t.push({t:'changed',thread_ids:[thread],list:false,config_changed:false});
  const pending = () => f.model.ownSendPendingRows(thread).at(-1)?.text;
  const probes = vi.spyOn(f.data.operations,'messageReceipt');
  const witnesses: {dispose():void}[] = [];
  const watch = <T,>(select:()=>T|undefined) => { const witness=signalArrival(select); witnesses.push(witness); return witness.promise; };
  try {
   await watch(() => f.model.selectedRow.value?.status === 'running' && f.model.binding.value?.handle?.work.value.value ? true : undefined);
   const requested = f.t.request('message.send', () => true);
   const sending = f.model.send(f.model.binding.peek(), text), original = await requested;
   const message = {message_id:id,thread_id:thread,delivery_status:'held'};
   const ack = async () => { f.t.ok(original.id,message); expect(await sending).toBe(true); expect(pending()).toBe(text); };
   const previous = f.model.binding.peek()?.handle!.work.peek().value;
   const accepted = watch(() => {
    const work = f.model.binding.value?.handle?.work.value;
    return work?.value && work.value !== previous && !work.stale && !work.error ? true : undefined;
   });
   const work = readWork();
   publish(order === 'ack after recovery Work' ? 'resync' : 'changed');
   const status = await work;
   const exact = f.t.request('message.get', matches);
   if (order === 'ack during Work read') await ack();
   f.t.ok(status.id,{items:[]});
   await accepted;
   if (order !== 'ack during Work read') await ack();
   const receipt = await exact;
   expect(pending()).toBe(text);
   const result = () => probes.mock.results[probes.mock.calls.findIndex(call => call[1] === id)]!.value;
   if (order === 'another own send while checking') {
    const next = f.t.request('message.send', () => true);
    const nextSending = f.model.send(f.model.binding.peek(), 'Another own send');
    const secondId = 'other-held-send';
    const secondExact = f.t.request('message.get', call => (call.args as {message_id?:string}).message_id === secondId);
    f.t.ok((await next).id,{...message,message_id:secondId});
    expect(await nextSending).toBe(true);
    await secondExact;
    expect(f.t.calls('message.get').filter(matches)).toHaveLength(1);
   }
   if (order === 'older Work while still held') {
    f.t.ok(receipt.id,message);
    expect((await result()).ok).toBe(true);
    expect(pending()).toBe(text);
    expect(f.t.calls('message.get').filter(matches)).toHaveLength(1);
    const nextWork = readWork(), nextExact = f.t.request('message.get',matches);
    publish('changed'); f.t.ok((await nextWork).id,{items:[]});
    const failed = await nextExact;
    f.t.ownerError(failed.id,'temporarily_unavailable','try later');
    const second = probes.mock.calls.map(call => call[1]).lastIndexOf(id);
    expect((await probes.mock.results[second]!.value).ok).toBe(false);
    expect(f.t.calls('message.get').filter(matches)).toHaveLength(2);
    expect(pending()).toBe(text);
   } else {
    const removed = watch(() => f.model.acceptedSends.value.some(row => row.messageId === id) ? undefined : true);
    f.t.ok(receipt.id,{...message,delivery_status:'cancelled'});
    await removed;
    expect(pending()).toBe(order === 'another own send while checking' ? 'Another own send' : undefined);
   }
  } finally { for (const witness of witnesses) witness.dispose(); f.model.dispose(); f.data.stop(); }
 });

describe.each(['accepted cut', 'before first cut', 'after leaving and returning'] as const)('#642 placement refusal with a newer draft: %s', order => {
 it.each(['discard', 'retry'] as const)('%s acts on A without changing draft B', async action => {
  const thread = 'lead', first = 'Refused original A', newer = 'Newer draft B';
  let holdHistory = order === 'before first cut', sequence = 0;
  const { model, t, data } = await fixtureModel({route:'conversation',threadId:thread,announceMutations:false,
   capabilities:['history.window','history.window.placement'],
   ownerResponds: call => call.command !== 'message.send' && !(holdHistory && call.command === 'history.window'),
   configure(db) {
    db.threads[thread] = summary(thread);
    db.history[thread] = [{node_id:'saved-before',kind:'user',items:[{kind:'text',item_identity:'text',text:'Earlier saved message',text_complete:true}]}];
    const answer = db.answer.bind(db);
    db.answer = call => {
     const result = answer(call);
     return call.command === 'history.window' && result.ok ? {...result,result:{...(result.result as object),placement:{instance_id:'i1',read_sequence:++sequence,outstanding_inputs:(call.args as HistoryWindowArgs).outstanding_operation_ids?.map(client_operation_id=>({client_operation_id,position:null})) ?? []}}} : result;
    };
   }});
  const host = document.body.appendChild(document.createElement('div'));
  const ui = model.t.peek();
  const cut = () => model.binding.value?.longReader.value?.acceptedView.current.placement?.instance_id === 'i1' ? true : undefined;
  const ready = signalArrival(() => model.selectedRow.value?.status === 'idle' && model.binding.value?.handle?.work.value.value && (!holdHistory ? cut() : true) ? true : undefined);
  const composer = () => host.querySelector<HTMLTextAreaElement>('textarea')!;
  const type = (text:string) => { const box = composer(); box.value = text; box.dispatchEvent(new Event('input',{bubbles:true})); };
  const sendButton = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${ui('composer.send')}"]`)!;
  const nextSend = (text:string) => t.request('message.send', call => (call.args as {text?:string}).text === text);
  const rows = () => [...host.querySelectorAll<HTMLElement>('[data-pending-own-message][data-send-state="refused"]')];
  const has = (row:HTMLElement, label:'composer.discard'|'composer.retry'|'composer.editSend') => [...row.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === ui(label))!;
  try {
   await act(async () => {render(<FixtureConversation model={model} panelCollapsed/>,host); await ready.promise;});
   expect(!!cut()).toBe(!holdHistory);
   const requested = nextSend(first);
   await act(async () => {type(first);});
   await act(async () => {sendButton().click();});
   const original = await requested;
   await act(async () => {type(newer);});
   expect(model.pageDrafts.get({thread}).text).toBe(newer);
   if (order === 'after leaving and returning') {
    await act(async () => {model.applyRoute({view:'conversation',threadId:'child'});});
    expect(model.selectedId.peek()).toBe('child');
   }
   await act(async () => {t.ownerError(original.id,'invalid_argument','Definite refusal of A');});
   if (order === 'after leaving and returning') {
    const back = signalArrival(() => model.selectedId.value === thread && model.binding.value?.handle?.work.value.value ? true : undefined);
    try {await act(async () => {model.applyRoute({view:'conversation',threadId:thread});}); await back.promise;}
    finally {back.dispose();}
   }
   if (holdHistory) expect(cut()).toBeUndefined();
   expect(model.ownSends.peek()).toMatchObject([{text:first,state:'refused',place:'tail'}]);
   const painted = domPublication(host, () => rows().length === 1);
   try {await painted.promise;} finally {painted.dispose();}
   expect(rows()).toHaveLength(1);
   const [row] = rows();
   expect(row!.textContent).toContain(first);
   const saved = host.querySelector('[data-node="saved-before"]');
   if (order === 'accepted cut' || saved) {
    expect(saved).not.toBeNull();
    expect(saved!.compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
   }
   expect(has(row!,'composer.discard')).toBeDefined();
   expect(has(row!,'composer.retry')).toBeDefined();
   expect(composer().value).toBe(newer);
   expect(t.calls('message.send')).toHaveLength(1);
   expect(sendButton().getAttribute('aria-disabled')).toBeNull();
   expect(has(row!, 'composer.editSend').disabled).toBe(true);
   if (action === 'discard') {
    await act(async () => {has(row!,'composer.discard').click();});
    expect(rows()).toHaveLength(0);
    expect(composer().value).toBe(newer);
    expect(t.calls('message.send')).toHaveLength(1);
    const sent = nextSend(newer);
    await act(async () => {sendButton().click();});
    expect((await sent).args).toMatchObject({thread_id:thread,text:newer});
   } else {
    const sent = nextSend(first);
    await act(async () => {has(row!,'composer.retry').click();});
    const retried = await sent;
    expect(retried.operation_id).toBeTruthy();
    expect(retried.operation_id).not.toBe(original.operation_id);
    expect(retried.args).toEqual(original.args);
    expect(composer().value).toBe(newer);
   }
   expect(t.calls('message.send')).toHaveLength(2);
  } finally { holdHistory = false; ready.dispose(); render(null,host);host.remove();model.dispose();data.stop(); }
 });
});

it.each(['Turn ended', 'held restart', 'two running sends', 'applied before History', 'refusal', 'hydrate tail after append', 'hydrate Pending', 'retry on publication', 'late after leaving'] as const)(
 '#642 retains the press-time place: %s', async scenario => {
  const thread = 'lead', first = 'First own message', second = 'Second own message', newer = 'A newer draft';
  const capabilities = ['history.window', 'history.window.placement'];
  const idleAtPress = scenario === 'refusal' || scenario === 'hydrate tail after append';
  const hydrate = scenario === 'hydrate tail after append' || scenario === 'hydrate Pending' || scenario === 'retry on publication' || scenario === 'late after leaving';
  const exact = (args: HistoryWindowArgs) => args.expect_node_id === 'first' && args.before === 0 && args.after === 0 && args.items === true && args.excerpt_chars === undefined;
  let manualHistory = false, instance = 'i1', sequence = 0;
  const f = await fixtureModel({route:'conversation', threadId:thread, capabilities, announceMutations:false,
   ownerResponds: call => call.command !== 'message.send' && !(scenario === 'applied before History' && call.command === 'message.get') && !(call.command === 'history.window' && (manualHistory || hydrate && exact(call.args as HistoryWindowArgs))),
   configure(db) {
    db.threads[thread] = summary(thread, idleAtPress ? {} : {state:'running',activity:'preparing'});
    db.history[thread] = [];
    db.messages.first = {thread_id:thread,message_id:'first',delivery_status:scenario === 'applied before History' ? 'applied' : 'held'};
    const answer = db.answer.bind(db);
    db.answer = call => {
     const result = answer(call);
     return call.command === 'history.window' && result.ok ? {...result,result:{...(result.result as object),placement:{instance_id:instance,read_sequence:++sequence,outstanding_inputs:(call.args as HistoryWindowArgs).outstanding_operation_ids?.map(client_operation_id=>({client_operation_id,position:null})) ?? []}}} : result;
    };
   }});
  const {model,t,data,db} = f;
  const watches: {dispose():void}[] = [];
  const watch = <T,>(select:()=>T|undefined) => {const result=signalArrival(select);watches.push(result);return result.promise;};
  const work = () => t.request('status', call => (call.args as {thread_id?:string}).thread_id === thread);
  const history = (operation: string) => t.request('history.window', call => {
   const args = call.args as HistoryWindowArgs;
   return args.thread_id === thread && args.items === true && args.outstanding_operation_ids?.includes(operation) === true;
  });
  const hint = (list = false) => t.push({t:'changed',thread_ids:[thread],config_changed:false,list});
  const press = (text:string, composer=false) => {
   const call = t.request('message.send', next => (next.args as {text?:string}).text === text);
   const outcome = composer ? model.sendComposer(model.binding.peek(), {thread},text) : model.send(model.binding.peek(), text);
   return {call,outcome};
  };
  try {
   await watch(() => model.selectedRow.value?.status === (idleAtPress ? 'idle' : 'running') && model.binding.value?.handle?.work.value.value && model.binding.value?.longReader.value?.acceptedView.current.displayPlan ? true : undefined);
   if (scenario === 'refusal') {
    model.pageDrafts.text({thread},first);
    const send = press(first,true);
    const call = await send.call;
    model.pageDrafts.text({thread},newer);
    t.ownerError(call.id,'invalid_argument','Refused first send');
    expect(await send.outcome).toBe(false);
    expect(model.ownSendTail(thread)).toMatchObject([{text:first,state:'refused'}]);
    expect(model.pageDrafts.get({thread}).text).toBe(newer);
    expect(model.ownSendPendingRows(thread).at(-1)).toBeUndefined();
    return;
   }
   const send = press(first);
   const call = await send.call;
   expect((idleAtPress ? model.ownSendTail(thread)[0] : model.ownSendPendingRows(thread).at(-1))?.text).toBe(first);
   if (scenario === 'Turn ended') {
    db.threads[thread] = summary(thread);
    const idle = watch(() => model.selectedRow.value?.status === 'idle' ? true : undefined);
    hint(true); await idle;
    expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(first);
   }
   t.ok(call.id,{thread_id:thread,message_id:'first',...(scenario !== 'Turn ended' && !hydrate && {delivery_status:'held'})});
   expect(await send.outcome).toBe(true);
   if (hydrate) {
    const typed = t.request('history.window', next => exact(next.args as HistoryWindowArgs));
    const node = {node_id:'first',kind:'user',selection:{ordinal:0},provenance:{client_operation_id:call.operation_id,sender:{kind:'human'}}} as const;
    db.historyRevisions[thread] = 2;
    db.history[thread] = [{...node,items:null,items_unavailable_reason:'response_budget'}];
    hint(); const request = await typed;
    const plan = () => model.binding.value?.longReader.value?.acceptedView.current.displayPlan;
    expect(plan()?.localRegion.deferredInputs?.size).toBe(1);
    expect(plan()?.entries.some(entry => entry.own?.text === first)).toBe(idleAtPress);
    expect(plan()?.entries.some(entry => entry.item.source.nodeId === 'first')).toBe(idleAtPress);
    const exactCalls = () => t.calls('history.window').filter(next=>exact(next.args as HistoryWindowArgs));
    const reply = (id:number) => t.ok(id,{thread_id:thread,revision:2,total:1,placement:{instance_id:instance,read_sequence:++sequence,outstanding_inputs:[{client_operation_id:call.operation_id,position:{node_id:'first',ordinal:0}}]},items:[{...node,items:[{kind:'text',item_identity:'text',text:first,text_complete:true}]}]});
    if (scenario === 'late after leaving') {
     const reader = model.binding.peek()?.longReader.peek()!;
     const successor = watch(() => model.binding.value?.handle?.threadId === 'child' && model.binding.value?.longReader.value?.acceptedView.current.displayPlan ? true : undefined);
     model.applyRoute({view:'conversation',threadId:'child'});
     await successor;
     expect(t.cancels()).toContain(request.id);
     const cut = model.binding.peek()!.longReader.peek()!.acceptedView.peek();
     const sends = model.ownSends.peek();
     await act(async () => {reply(request.id);});
     expect(reader.acceptedView.peek().disposed).toBe(true);
     expect(model.binding.peek()!.longReader.peek()!.acceptedView.peek()).toBe(cut);
     expect(model.ownSends.peek()).toBe(sends);
     return;
    }
    let bodyRead = request;
    if (scenario === 'retry on publication') {
     await act(async () => {t.ownerError(request.id,'io_failed','Exact body unavailable');});
     expect(exactCalls()).toHaveLength(1);
     expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(first);
     const secondRead = t.request('history.window', next => exact(next.args as HistoryWindowArgs));
     model.binding.peek()?.longReader.peek()!.jumpToEnd();
     bodyRead = await secondRead;
     expect(exactCalls()).toHaveLength(2);
    }
    if (scenario === 'hydrate tail after append') {
     const appended = watch(() => {
      const current = model.binding.value?.longReader.value?.acceptedView.current;
      return current?.revision === 3 && current.total === 2 ? true : undefined;
     });
     db.historyRevisions[thread] = 3;
     db.history[thread].push({node_id:'appended',kind:'user',items:null,items_unavailable_reason:'response_budget',provenance:{sender:{kind:'human'}}});
     model.binding.peek()?.longReader.peek()!.jumpToEnd();
     await appended;
     expect(exactCalls()).toHaveLength(1);
    }
    const retired = watch(() => !model.acceptedSends.value.length ? true : undefined);
    reply(bodyRead.id);
    await retired;
    expect(plan()?.entries.filter(entry=>entry.item.source.nodeId === 'first')).toMatchObject([{item:{source:{kind:'user',text:first}}}]);
    expect(model.ownSendPendingRows(thread).at(-1)).toBeUndefined();
    if (scenario === 'hydrate tail after append') {
     expect(model.binding.peek()!.longReader.peek()!.acceptedView.peek()).toMatchObject({revision:3,total:2});
     expect(plan()?.entries.some(entry=>entry.item.source.nodeId === 'appended')).toBe(true);
    }
    expect(exactCalls()).toHaveLength(scenario === 'retry on publication' ? 2 : 1);
    expect(model.ownSendTail(thread)).toEqual([]);
    return;
   }
   expect(model.ownSendPendingRows(thread).at(-1)).toMatchObject({text:first,state:'accepted',place:'pending'});
   if (scenario === 'two running sends') {
    const next = press(second);
    const nextCall = await next.call;
    expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(second);
    t.ok(nextCall.id,{thread_id:thread,message_id:'second',delivery_status:'held'});
    expect(await next.outcome).toBe(true);
    expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(second);
    expect(model.ownSendTail(thread)).toEqual([]);
    expect(model.acceptedSends.value.map(row=>row.text)).toEqual([first,second]);
    return;
   }
   if (scenario === 'held restart') {
    const replacementWork = work();
    const qualified = watch(() => model.binding.value?.longReader.value?.acceptedView.current.placement?.instance_id === 'i2' ? true : undefined);
    instance = 'i2';
    t.push({t:'owner',event:'restarted',owner:{state:'connected',info:{protocol_version:5,instance_id:'i2',operation_epoch:'epoch-2',capabilities}}});
    expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(first);
    await replacementWork;
    await qualified;
    expect(model.ownSendPendingRows(thread).at(-1)).toMatchObject({text:first,place:'pending'});
    expect(model.ownSendTail(thread)).toEqual([]);
    return;
   }
   if (scenario === 'applied before History') {
    manualHistory = true;
    const checking = t.request('message.get', next => (next.args as {message_id?:string}).message_id === 'first');
    const late = history(call.operation_id!); hint(); const request = await late;
    const receipt = await checking;
    t.ok(receipt.id,{thread_id:thread,message_id:'first',delivery_status:'applied'});
    expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(first);
    const failed = watch(() => model.binding.value?.longReader.value?.error.value);
    t.ownerError(request.id,'io_failed','History read failed'); await failed;
    expect(model.ownSendPendingRows(thread).at(-1)?.text).toBe(first);
   }
   manualHistory = false;
   const retired = watch(() => !model.acceptedSends.value.length ? true : undefined);
   db.historyRevisions[thread] = 3;
   db.history[thread] = [{node_id:'first',kind:'user',items:[{kind:'text',item_identity:'input',text:first,text_complete:true}],provenance:{client_operation_id:call.operation_id,sender:{kind:'human'}}}];
   hint();
   await retired;
   expect(model.ownSendPendingRows(thread).at(-1)).toBeUndefined();
  } finally {for (const witness of watches) witness.dispose();model.dispose();data.stop();}
 });

it.each(['idle', 'during a Run'] as const)('owner placement keeps send text once from %s press through canonical History', async state => {
 let operation = '';
 const thread = 't', text = 'Write this once', node = 'owner-placement-node', reply = '00000000-0000-4000-8000-000000000001';
 const host = document.createElement('div'); document.body.append(host);
 const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics', announceMutations: false, ownerResponds: call => call.command !== 'history.window', configure(db) {
   db.threads = { [thread]: summary(thread, state === 'during a Run' ? { state:'running', activity:'preparing' } : {}) }; db.details[thread] = details(thread, state === 'during a Run' ? { run_id: 'active-run', turn_id: 'active-turn' } : {});
 } });
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
 const window = (ids: string[], terminal?: string) => f.t.request('history.window', call => {
   const args = call.args as import('../../../data/src/protocol').HistoryWindowArgs;
   return args.thread_id === thread && args.items === true && args.include_placement === true
     && args.terminal_reply_id === terminal && args.outstanding_operation_ids?.length === ids.length
     && ids.every((id, i) => args.outstanding_operation_ids?.[i] === id);
 });
 const hint = () => f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false });
 const send = f.t.request('message.send', call => {
   const args = call.args as { thread_id?: string; text?: string };
   return args.thread_id === thread && args.text === text;
 });
 try {
   const initial = window([]);
   await act(async () => {
     f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context}/>, host);
     f.t.ok((await initial).id, { thread_id: thread, total: 0, revision: 1, items: [], placement: { instance_id: 'i1', read_sequence: 1 } });
   });
   if (state === 'during a Run') expect(host.querySelector<HTMLButtonElement>('button[aria-label="Stop model"]')?.disabled).toBe(false);
   const composer = host.querySelector<HTMLTextAreaElement>('[data-conversation-composer]')!;
   await act(async () => { composer.value = text; composer.dispatchEvent(new Event('input', { bubbles: true })); });
   await act(async () => {
     composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
     const call = await send;
     operation = call.operation_id!; f.t.ok(call.id, { thread_id: thread, message_id: node });
   });
   // Before canonical text, the press-time place owns the text, not the position.
   const chrome = () => [...host.querySelector('.conversation-column-chrome')!.children];
   const footer = chrome();
   const places = () => [host.querySelector('.scroll')?.textContent?.includes(text), !!host.querySelector('.conversation-pending-region')?.textContent?.includes(text)];
   expect(places()).toEqual(state === 'idle' ? [true, false] : [false, true]);
   expect(host.querySelector(`[data-node="${node}"]`)).toBeNull();
   const row = (id: string) => host.querySelector(`[data-node="${id}"]`);
   const writing = (id: string) => row(id)?.querySelector('[data-live-overlay]');
   const mounted = (ready: () => boolean) => {
     let observer: MutationObserver;
     return { promise: new Promise<void>(resolve => {
       observer = new MutationObserver(() => { if (ready()) { observer.disconnect(); resolve(); } });
       observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
     }), stop: () => observer.disconnect() };
   };
   const queued = window([operation]);
   await act(async () => {
     hint();
     f.t.ok((await queued).id, { thread_id: thread, total: 0, revision: 1, items: [], placement: {
       instance_id: 'i1', read_sequence: 2, live: { reply_id: reply, position: { revision: 1, ordinal: 0 } },
       outstanding_inputs: [{ client_operation_id: operation, position: null }],
     } });
   });
   expect(row(reply)).toBeNull();
   const draft = 'First answer in an empty window';
   const textVisible = mounted(() => !!writing(reply) && !!row(reply)?.textContent?.includes(draft));
   await act(async () => {
     f.t.push({ t: 'live', thread_id: thread, attempt_id: canonicalAttemptId(104), reply_id: reply,
       gap: false, deltas: [{ offset: 0, reasoning: false, text: draft }] });
   });
   try { await textVisible.promise; } finally { textVisible.stop(); }
   expect(chrome()).toEqual(footer);
   const placed = window([operation], reply);
   const placedVisible = signalArrival(() => f.model.binding.value?.longReader.value?.acceptedView.current.rows.some(row => row.node_id === node) ? true : undefined);
   const user = { node_id: node, kind: 'user', selection: { ordinal: 0 }, provenance: { sender: { kind: 'human' } } } as const;
   await act(async () => {
     hint();
     f.t.ok((await placed).id, { thread_id: thread, total: 1, revision: 1, items: [
       { ...user, items: null, items_unavailable_reason: 'response_budget' },
     ], placement: { instance_id: 'i1', read_sequence: 3, live: { reply_id: reply, position: { revision: 1, ordinal: 1 } }, outstanding_inputs: [{ client_operation_id: operation, position: { node_id: node, ordinal: 0 } }] } });
   });
   try { await placedVisible.promise; } finally { placedVisible.dispose(); }
   expect(chrome()).toEqual(footer);
   const userShell = row(node);
   const liveShell = row(reply);
   expect(host.querySelectorAll(`[data-node="${node}"]`)).toHaveLength(state === 'idle' ? 1 : 0);
   expect(liveShell?.textContent).toContain(draft);
   if (userShell) {
     expect(userShell.textContent).toContain(text);
     expect(userShell.compareDocumentPosition(liveShell!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
   }
   const replyRow = { node_id: reply, kind: 'assistant_response', selection: { ordinal: 1 }, provenance: { sender: { kind: 'assistant' } } } as const;
   const successor = '00000000-0000-4000-8000-000000000002';
   expect(places()).toEqual(state === 'idle' ? [true, false] : [false, true]);
   const saved = window([operation], reply);
   const successorVisible = mounted(() => !!row(node)?.textContent?.includes(text));
   await act(async () => {
     hint();
     f.t.ok((await saved).id, { thread_id: thread, total: 2, revision: 1, items: [
       { ...user, items: [{ kind: 'text', item_identity: 'input', text, text_complete: true }] },
       { ...replyRow, items: null, items_unavailable_reason: 'response_budget' },
     ], placement: { instance_id: 'i1', read_sequence: 4,
       terminal: { reply_id: reply, state: 'saved', position: { revision: 1, ordinal: 1 } },
       live: { reply_id: successor, position: { revision: 1, ordinal: 2 } },
       outstanding_inputs: [{ client_operation_id: operation, position: { node_id: node, ordinal: 0 } }],
     } });
   });
   try { await successorVisible.promise; } finally { successorVisible.stop(); }
   if (userShell) expect(row(node)).toBe(userShell);
   expect(row(node)?.textContent).toContain(text);
   expect(places()).toEqual([true, false]);
   expect(row(reply)).toBe(liveShell);
   expect(liveShell?.textContent).toContain(draft);
   expect(writing(reply)).toBeTruthy();
   expect(row(successor)).toBeNull();
   const afterAbort = window([], successor);
   const body = 'The canonical reply body';
   const bodyVisible = mounted(() => !!row(reply)?.textContent?.includes(body) && !writing(reply));
   await act(async () => {
     hint();
     f.t.ok((await afterAbort).id, { thread_id: thread, total: 2, revision: 1, items: [
       { ...user, items: [{ kind: 'text', item_identity: 'input', text, text_complete: true }] },
       { ...replyRow, items: [{ kind: 'text', item_identity: 'canonical', text: body, text_complete: true }] },
     ], placement: { instance_id: 'i1', read_sequence: 5, terminal: { reply_id: successor, state: 'not_kept' } } });
   });
   try { await bodyVisible.promise; } finally { bodyVisible.stop(); }
   expect(row(reply)).toBe(liveShell);
   expect(row(reply)?.textContent).toContain(body);
   expect(row(successor)).toBeNull();
 } finally { await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('keeps a detached reading anchor through compaction and ignores the obsolete Writing cut', async () => {
 const thread = 'compact-reader', reply = '00000000-0000-4000-8000-000000000003', anchor = 'kept-anchor';
 const host = document.createElement('div'); document.body.append(host);
 const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics',
   ownerResponds: call => call.command !== 'history.window', configure(db) {
     db.threads = { [thread]: summary(thread) }; db.details[thread] = details(thread);
   } });
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
 type WindowArgs = import('../../../data/src/protocol').HistoryWindowArgs;
 const read = (terminal: string | undefined, match: (args: WindowArgs) => boolean) => f.t.request('history.window', call => {
   const args = call.args as WindowArgs;
   return args.thread_id === thread && args.items === true && args.include_placement === true && args.terminal_reply_id === terminal && match(args);
 });
 const row = (id: string) => host.querySelector(`[data-node="${id}"]`);
 const writing = () => row(reply)?.querySelector('[data-live-overlay]');
 const hint = (attempt: number) => f.t.push({ t: 'attempt_end', thread_id: thread, attempt_id: canonicalAttemptId(attempt), reply_id: reply, outcome: 'not_adopted', seq: attempt });
 const saved = (id: string, ordinal: number): HistoryItem => ({ node_id: id, kind: 'user', selection: { ordinal },
   items: [{ kind: 'text', item_identity: `text-${id}`, text: id, text_complete: true }], provenance: { sender: { kind: 'human' } } });
 const oldRows = [saved(anchor, 0), saved('old-a', 1), saved('old-b', 2), saved('kept-end', 3)];
 const newRows = [saved(anchor, 0), saved('compacted-body', 1), saved('kept-end', 2)];
 const oldCut = { thread_id: thread, revision: 1, total: oldRows.length, items: oldRows,
   placement: { instance_id: 'i1', read_sequence: 1, live: { reply_id: reply, position: { revision: 1, ordinal: oldRows.length } } } };
 const mounted = (ready: () => boolean) => {
   let observer: MutationObserver;
   return { promise: new Promise<void>(resolve => {
     observer = new MutationObserver(() => { if (ready()) { observer.disconnect(); resolve(); } });
     observer.observe(host, { subtree: true, childList: true, attributes: true });
   }), stop: () => observer.disconnect() };
 };
 const getRect = HTMLElement.prototype.getBoundingClientRect;
 HTMLElement.prototype.getBoundingClientRect = function(this: HTMLElement) {
   const rect = getRect.call(this);
   return this.matches('.conversation-height-token, [data-viewport-key]') ? new DOMRect(rect.x, rect.y, rect.width, 40) : rect;
 };
 try {
   const initial = read(undefined, args => args.node_id === undefined && args.ordinal === undefined);
   const live = mounted(() => !!row('kept-end'));
   try {
     await act(async () => {
       f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context}/>, host);
       f.t.ok((await initial).id, oldCut);
     });
     await live.promise;
   } finally { live.stop(); }
   expect(writing()).toBeFalsy();
   const box = host.querySelector<HTMLElement>('.scroll-frame > .scroll')!;
   const rect = box.getBoundingClientRect();
   box.querySelector<HTMLElement>('.vspace')!.getBoundingClientRect = () => new DOMRect(rect.x, -box.scrollTop, rect.width, rect.height);
   Object.defineProperties(box, { scrollHeight: { value: 200 }, clientHeight: { value: 80 } });
   await act(async () => { box.scrollTop = 120; box.dispatchEvent(new Event('scroll')); });
   const detach = () => {
     box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
     box.scrollTop = 5; box.dispatchEvent(new Event('scroll'));
   };
   await act(async () => { detach(); });
   const jump = host.querySelector<HTMLButtonElement>('.jump-newest button');
   expect(jump).not.toBeNull();
   const olderCut = read(reply, args => args.expect_node_id === 'kept-end' && args.ordinal === 3);
   let obsolete!: Awaited<typeof olderCut>;
   await act(async () => { jump!.click(); obsolete = await olderCut; });
   await act(async () => { box.scrollTop = 45; box.dispatchEvent(new Event('scroll')); detach(); });
   const anchorRow = row(anchor);
   expect(anchorRow).not.toBeNull();
   expect(host.querySelector('.jump-newest')).not.toBeNull();
   const replacement = read(reply, args => args.node_id === anchor);
   const compacted = mounted(() => !!row('compacted-body'));
   try {
     await act(async () => {
       hint(121);
       f.t.ok((await replacement).id, { thread_id: thread, revision: 2, total: newRows.length, items: newRows,
         placement: { instance_id: 'i1', read_sequence: 3 } });
     });
     await compacted.promise;
   } finally { compacted.stop(); }
   const anchoredTop = box.scrollTop;
   expect(row(anchor)).toBe(anchorRow);
   expect(writing()).toBeFalsy();
   await act(async () => {
     f.t.ok(obsolete.id, { ...oldCut, items: oldRows.slice(3), placement: { ...oldCut.placement, read_sequence: 2 } });
   });
   expect(row(anchor)).toBe(anchorRow);
   expect(box.scrollTop).toBe(anchoredTop);
   expect(row('old-b')).toBeNull();
   expect(writing()).toBeFalsy();
   const settleReply = read(reply, args => args.node_id === anchor);
   await act(async () => {
     hint(122);
     f.t.ok((await settleReply).id, { thread_id: thread, revision: 2, total: newRows.length, items: newRows,
       placement: { instance_id: 'i1', read_sequence: 4, terminal: { reply_id: reply, state: 'not_kept' } } });
   });
   expect(row(anchor)).toBe(anchorRow);
   expect(box.scrollTop).toBe(anchoredTop);
   expect(row('old-b')).toBeNull();
   expect(writing()).toBeFalsy();
 } finally { HTMLElement.prototype.getBoundingClientRect = getRect; await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each([0, 1])('keeps the followed Writing row after notices with %i reserved predecessor', async reserved => {
 const thread = 't', reply = '00000000-0000-4000-8000-000000000428';
 const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics',
   ownerResponds: call => call.command !== 'history.window', configure(db) {
     db.threads = { [thread]: summary(thread) }; db.details[thread] = details(thread);
     db.work[thread] = [{ kind: 'run', id: 'live-run', thread_id: thread, state: 'live' },
       { kind: 'turn', id: 'live-turn', turn_id: 'live-turn', thread_id: thread, state: 'running' }];
   } });
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
 type WindowArgs = import('../../../data/src/protocol').HistoryWindowArgs;
 const read = (terminal?: string, anchor?: string) => f.t.request('history.window', call => {
   const args = call.args as WindowArgs;
   return args.thread_id === thread && args.items === true && args.include_placement === true
     && args.terminal_reply_id === terminal && args.expect_node_id === anchor && args.node_id === undefined;
 });
 const text = (id: string) => [{ kind: 'text' as const, item_identity: id, text: id, text_complete: true }];
 const input: HistoryItem = { node_id: 'sent', kind: 'user', selection: { ordinal: 0 }, items: text('input'), provenance: { sender: { kind: 'human' } } };
 const notice = (id: string, ordinal: number, notification: NonNullable<NonNullable<HistoryItem['provenance']>['notification']>): HistoryItem => ({
   node_id: id, kind: 'event', selection: { ordinal }, items: text(id), provenance: { notification },
 });
 const first = notice('start-notice', 1, { kind: 'turn_started' });
 const untyped: HistoryItem = { node_id: 'untyped-notice', kind: 'event', items: text('private event'), selection: { ordinal: 2 } };
 const during = notice('shell-notice', 3, { kind: 'shell_ended', execution_id: 'execution', state: 'exited' });
 const row = (id: string) => host.querySelector(`[data-node="${id}"]`);
 const groups = () => [...host.querySelectorAll('details[data-work-group]')];
 const placed = (revision: number, saved: boolean) => signalArrival(() => {
   const view = f.model.binding.value?.longReader.value?.acceptedView.current;
   if (view?.revision !== revision) return undefined;
   return view.rows.some(node => node.node_id === reply) === saved ? view : undefined;
 });
 const publish = async (items: HistoryItem[], revision: number, saved = false) => {
   const request = read(revision === 1 ? undefined : reply);
   const anchor = revision === 1 ? undefined : read(reply, revision === 2 ? untyped.node_id : during.node_id);
   const accepted = placed(revision, saved);
   const position = { revision, ordinal: items.length + (saved ? -1 : reserved) };
   try {
     await act(async () => {
       if (revision === 1) {
         f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context}/>, host);
       } else {
         f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false });
       }
       if (anchor) {
         const call = await anchor;
         const ordinal = (call.args as WindowArgs).ordinal!;
         f.t.ok(call.id, { thread_id: thread, total: items.length, revision, items: items.slice(ordinal), placement: { instance_id: 'i1', read_sequence: revision } });
       }
       f.t.ok((await request).id, { thread_id: thread, total: items.length, revision, items, placement: { instance_id: 'i1', read_sequence: revision,
         live: { reply_id: reply, position },
       } });
       if (revision === 1) {
         f.t.push({ t: 'live', thread_id: thread, attempt_id: canonicalAttemptId(428), reply_id: reply, gap: false, deltas: [{ offset: 0, reasoning: false, text: 'answer' }] });
       }
       await accepted.promise;
     });
   } finally { accepted.dispose(); }
 };
 const predecessorText = 'Shellboy attachment exclusion v1: {'; // Incomplete wire text, not a typed attachment notice.
 const observeOrder = (writing: boolean, notices: number) => {
   const replyRows = host.querySelectorAll(`.conversation-row[data-node="${reply}"]`);
   expect(replyRows).toHaveLength(1);
   const replyRow = replyRows[0]!;
   expect(!!replyRow.querySelector('[data-live-overlay]')).toBe(writing);
   expect(groups()).toHaveLength(1);
   const [group] = groups();
   expect(group!.querySelector('summary')?.getAttribute('aria-label')).toContain(f.model.t.value(notices === 1 ? 'work.summary.notificationOne' : 'work.summary.notification', { n: notices }));
   expect(row('sent')!.compareDocumentPosition(group!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
   expect(group!.compareDocumentPosition(replyRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 };
 const observeMembers = async (expected: HistoryItem[]) => {
   await act(async () => {
     const disclosure = groups()[0] as HTMLDetailsElement;
     disclosure.open = true;
     disclosure.dispatchEvent(new Event('toggle'));
   });
   const details = [...groups()[0]!.querySelectorAll('.conversation-row[data-node]')];
   expect(details.map(detail => detail.getAttribute('data-node'))).toEqual(expected.map(node => node.node_id));
   for (const detail of details) {
     expect(detail.compareDocumentPosition(row(reply)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
   }
 };
 try {
   await publish([input, first, untyped], 1);
   observeOrder(true, 1);
   await observeMembers([first]);
   await publish([input, first, untyped, during], 2);
   observeOrder(true, 2);
   await observeMembers([first, during]);
   expect(row('attachment-notice')).toBeNull();
   await publish([input, first, untyped, during,
     ...(reserved ? [{ node_id: 'attachment-notice', kind: 'event', items: [{ ...text(predecessorText)[0]!, text_complete: false }], selection: { ordinal: 4 } }] : []),
     { node_id: reply, kind: 'assistant_response', items: text('answer'), selection: { ordinal: 4 + reserved } },
   ], 3, true);
   observeOrder(false, 2);
   await observeMembers([first, during]);
   expect(host.textContent).not.toContain(predecessorText);
 } finally { await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('keeps each attempt row in place across commentary, tool work and the reply, keeps the reply text across owner loss, with Turn progress only in the status bar', async () => {
 const thread = 't', turn = 'turn', firstReply = 'first-reply', nextReply = 'next-reply';
 type WindowArgs = import('../../../data/src/protocol').HistoryWindowArgs;
 const isWork = (call: { command: string; args?: unknown }) => call.command === 'status'
   && (call.args as { thread_id?: string }).thread_id === thread;
 const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics',
   ownerResponds: call => call.command !== 'history.window' && !isWork(call), configure(db) {
     db.threads = { [thread]: summary(thread, { state: 'running', activity: 'tools' }) }; db.details[thread] = details(thread);
   } });
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
 const active = { kind: 'turn', id: turn, turn_id: turn, thread_id: thread, state: 'running' };
 const input: HistoryItem = { node_id: 'input', kind: 'user', selection: { ordinal: 0 }, items: [{ kind: 'text', item_identity: 'input', text: 'input', text_complete: true }] };
 const savedToolCall: HistoryItem = { node_id: firstReply, kind: 'assistant_response', selection: { ordinal: 1 },
   items: [{ kind: 'text', item_identity: 'commentary', text: 'commentary', text_complete: true }, { kind: 'tool_call', item_identity: 'call', execution_ids: [] }] };
 const streamed: Record<string, string> = { [firstReply]: 'commentary', [nextReply]: 'answer' };
 const answer: HistoryItem = { node_id: nextReply, kind: 'assistant_response', selection: { ordinal: 2 },
   items: [{ kind: 'text', item_identity: 'answer', text: 'answer', text_complete: true }] };
 // Progress has one place outside the scroll content; the tail rows never include it.
 // The status row's visible state word (desktop) repeats the character's name; the cue is the name itself.
 const statusText = () => { const row = host.querySelector('.conversation-status')?.cloneNode(true) as Element | undefined; row?.querySelectorAll('[data-state-word]').forEach(word => word.remove()); return row?.textContent ?? ''; };
 const cue = () => host.querySelector('.scroll')?.textContent?.includes("Running tools") ? -1
   : statusText().split("Running tools").length - 1;
 const writing = (id: string) => [...host.querySelectorAll(`[data-node="${id}"] .message-sender small`)]
   .find(node => node.textContent?.trim() === "Writing");
 const savedAnswer = () => host.querySelector(`[data-node="${nextReply}"] .message-markdown`);
 const savedNotice = () => [...host.querySelectorAll('[role="status"] span')]
   .filter(node => node.textContent?.trim() === "Reply saved.");
 const read = (terminal: string | undefined, ranged: boolean) => f.t.request('history.window', call => {
   const args = call.args as WindowArgs;
   return args.thread_id === thread && args.items === true && args.include_placement === true
     && args.terminal_reply_id === terminal && (args.expect_node_id !== undefined) === ranged && args.node_id === undefined;
 });
 // Answer every read from the current owner state; the read sequence is the reader's choice.
 let state: { revision: number; items: HistoryItem[]; live?: string } = { revision: 0, items: [] };
 let sequence = 0, serving = true;
 const queried: (string | undefined)[] = [];
 const serve = (terminal: string | undefined, ranged: boolean) => void read(terminal, ranged).then(call => {
   if (!serving) return;
   const args = call.args as WindowArgs;
   if (!ranged) queried.push(args.terminal_reply_id);
   const page = { thread_id: thread, total: state.items.length, revision: state.revision };
   f.t.ok(call.id, ranged
     ? { ...page, items: state.items.slice(args.ordinal!), placement: { instance_id: 'i1', read_sequence: ++sequence } }
     : { ...page, items: state.items, placement: { instance_id: 'i1', read_sequence: ++sequence,
       ...(state.live ? { live: { reply_id: state.live, position: { ordinal: state.items.length, revision: state.revision } } } : {}) } });
   serve(terminal, ranged);
 });
 for (const terminal of [undefined, firstReply, nextReply]) for (const ranged of [false, true]) serve(terminal, ranged);
 const publish = async (revision: number, items: HistoryItem[], live?: string) => {
   const work = f.t.request('status', isWork);
   const settled = domPublication(host, () => {
     if (live) return !!writing(live) && cue() === 1 && savedNotice().length === 0;
     if (revision === 2) return !writing(firstReply) && cue() === 1 && !!host.querySelector(`[data-node="${firstReply}"]`) && savedNotice().length === 1;
     return savedAnswer()?.textContent?.trim() === "answer" && !writing(nextReply) && cue() === 0 && savedNotice().length === 1;
   });
   try {
     await act(async () => {
       state = { revision, items, live };
       if (revision === 4) f.db.threads[thread] = summary(thread, { activity: 'completed' });
       if (revision === 1) {
         f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context}/>, host);
       } else {
         f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: revision === 4 });
       }
       f.t.ok((await work).id, { items: revision === 4 ? [] : [active], next_cursor: null });
     });
     if (live) {
       await act(async () => { f.t.push({ t: 'live', thread_id: thread, attempt_id: canonicalAttemptId(revision), reply_id: live, gap: false, deltas: [{ offset: 0, reasoning: false, text: streamed[live]! }] }); });
     }
     await settled.promise;
   } finally { settled.dispose(); }
 };
 try {
   await publish(1, [input], firstReply);
   expect(cue()).toBe(1);
   expect(writing(firstReply)).toBeDefined();
   const commentaryRow = host.querySelector(`[data-node="${firstReply}"]`);
   await publish(2, [input, savedToolCall]);
   expect(writing(firstReply)).toBeUndefined();
   expect(host.querySelector(`[data-node="${firstReply}"]`)).toBe(commentaryRow);
   expect(commentaryRow?.textContent).toContain('commentary');
   expect(cue()).toBe(1);
   expect(savedNotice()).toHaveLength(1);
   await publish(3, [input, savedToolCall], nextReply);
   // A is still the queried receipt even while B is the presented attempt.
   expect(queried.at(-1)).toBe(firstReply);
   expect(writing(nextReply)).toBeDefined();
   expect(host.querySelector(`[data-node="${nextReply}"]`)?.textContent).toContain(streamed[nextReply]);
   expect(cue()).toBe(1);
   // Owner loss: the reader ends with the connection, but the published reply text does not.
   // The new owner places the same reply; its row shows that text with no new live frame
   // and leaves only when the same node commits.
   const owner = f.data.owner.peek();
   if (owner.state !== 'connected') throw new Error('expected a connected owner');
   await act(async () => { f.t.drop(); });
   const work = f.t.request('status', isWork);
   const restored = domPublication(host, () => writing(nextReply) !== undefined && cue() === 1);
   try {
     await act(async () => {
       f.t.open(); f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', data_dir: '/temp/owner-a', owner });
       f.t.ok((await work).id, { items: [active], next_cursor: null });
     });
     await restored.promise;
   } finally { restored.dispose(); }
   const restoredRow = host.querySelector(`[data-node="${nextReply}"]`);
   expect(restoredRow?.textContent).toContain(streamed[nextReply]);
   await publish(4, [input, savedToolCall, answer]);
   expect(writing(nextReply)).toBeUndefined();
   expect(host.querySelector(`[data-node="${nextReply}"]`)).toBe(restoredRow);
   expect(savedAnswer()?.textContent?.trim()).toBe("answer");
   expect(host.querySelector(`[data-node="${firstReply}"]`)!.compareDocumentPosition(savedAnswer()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
   expect(savedNotice()).toHaveLength(1);
   expect(cue()).toBe(0);
 } finally { serving = false; await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});


it('shows the first delta after an accepted placement with no further History read', async () => {
 const thread = 't', reply = 'reply';
 type WindowArgs = import('../../../data/src/protocol').HistoryWindowArgs;
 const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics',
   ownerResponds: call => call.command !== 'history.window', configure(db) {
     db.threads = { [thread]: summary(thread) }; db.details[thread] = details(thread);
   } });
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
 const input: HistoryItem = { node_id: 'input', kind: 'user', selection: { ordinal: 0 }, items: [{ kind: 'text', item_identity: 'input', text: 'input', text_complete: true }] };
 const read = f.t.request('history.window', call => {
   const args = call.args as WindowArgs;
   return args.thread_id === thread && args.items === true && args.include_placement === true && args.expect_node_id === undefined;
 });
 const placed = signalArrival(() => f.model.binding.value?.longReader.value?.acceptedView.current.observedReply?.reply_id === reply ? true : undefined);
 const writingRow = () => host.querySelector(`.conversation-row[data-node="${reply}"]`);
 try {
   await act(async () => {
     f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context}/>, host);
     f.t.ok((await read).id, { thread_id: thread, total: 1, revision: 1, items: [input],
       placement: { instance_id: 'i1', read_sequence: 1, live: { reply_id: reply, position: { ordinal: 1, revision: 1 } } } });
     await placed.promise;
   });
   expect(writingRow()).toBeNull();
   // No later History read is answered: the delta alone must admit the placed reply.
   const shown = domPublication(host, () => !!writingRow()?.textContent?.includes('first words'));
   try {
     await act(async () => {
       f.t.push({ t: 'live', thread_id: thread, attempt_id: canonicalAttemptId(1), reply_id: reply, gap: false, deltas: [{ offset: 0, reasoning: false, text: 'first words' }] });
     });
     await shown.promise;
   } finally { shown.dispose(); }
   expect(host.querySelectorAll(`.conversation-row[data-node="${reply}"]`)).toHaveLength(1);
 } finally { placed.dispose(); await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(['newest', 'older'] as const)('keeps a painted reply longer than its saved prefix until the same-ID body hydration completes (%s)', async position => {
 const thread = 't', reply = 'reply';
 type WindowArgs = import('../../../data/src/protocol').HistoryWindowArgs;
 const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics',
   ownerResponds: call => call.command !== 'history.window' && call.command !== 'history.read', configure(db) {
     db.threads = { [thread]: summary(thread) }; db.details[thread] = details(thread);
   } });
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
 const input: HistoryItem = { node_id: 'input', kind: 'user', selection: { ordinal: 0 }, items: [{ kind: 'text', item_identity: 'input', text: 'input', text_complete: true }] };
 const prefix = 'P'.repeat(64), full = `${prefix} LIVE_TAIL`;
 // Answer every History read from the current owner state; the read sequence is the reader's choice.
 let state: { revision: number; items: HistoryItem[]; live: boolean } = { revision: 1, items: [input], live: true };
 let serving = true;
 const serve = (ranged: boolean) => void f.t.request('history.window', call => {
   const args = call.args as WindowArgs;
   return args.thread_id === thread && args.items === true && (args.expect_node_id !== undefined) === ranged;
 }).then(call => {
   if (!serving) return;
   const args = call.args as WindowArgs;
   f.t.ok(call.id, { thread_id: thread, total: state.items.length, revision: state.revision,
     items: ranged ? state.items.slice(args.ordinal!) : state.items,
     placement: { instance_id: 'i1', read_sequence: state.revision, ...(state.live && !ranged ? { live: { reply_id: reply, position: { ordinal: 1, revision: state.revision } } } : {}) } });
   serve(ranged);
 });
 serve(false); serve(true);
 const row = () => host.querySelector(`.conversation-row[data-node="${reply}"]`);
 const writing = () => [...(row()?.querySelectorAll('.message-sender small') ?? [])].some(node => node.textContent?.trim() === 'Writing');
 const text = () => row()?.querySelector('.message-markdown')?.textContent ?? '';
 try {
   const placed = domPublication(host, () => writing() && text().includes('LIVE_TAIL'));
   try {
     await act(async () => {
       f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context}/>, host);
       f.t.push({ t: 'live', thread_id: thread, attempt_id: canonicalAttemptId(1), reply_id: reply, gap: false, deltas: [{ offset: 0, reasoning: false, text: full }] });
     });
     await placed.promise;
   } finally { placed.dispose(); }
   const painted = row();
   // The saved node arrives as a prefix; its body read is held.
   const body = f.t.request('history.read', call => requestedHistoryNode(call) === reply);
   await act(async () => {
     state = { revision: 2, live: false, items: [input, { node_id: reply, kind: 'assistant_response', selection: { ordinal: 1 },
       items: [{ kind: 'text', item_identity: 'answer', text: prefix, text_complete: false }] }] };
     f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false });
   });
   const call = await body;
   expect(row()).toBe(painted);
   expect(writing()).toBe(true);
   expect(text()).toContain('LIVE_TAIL');
   if (position === 'older') {
     // A newer assistant row is accepted while the older reply's body read is in flight.
     const newer = domPublication(host, () => !!host.querySelector('[data-node="newer"]'));
     try {
       await act(async () => {
         state = { ...state, revision: 3, items: [...state.items, { node_id: 'newer', kind: 'assistant_response', selection: { ordinal: 2 },
           items: [{ kind: 'text', item_identity: 'newer', text: 'newer answer', text_complete: true }] }] };
         f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false });
       });
       await newer.promise;
     } finally { newer.dispose(); }
     expect(row()).toBe(painted);
     expect(writing()).toBe(true);
     expect(text()).toContain('LIVE_TAIL');
   }
   const replaced = domPublication(host, () => !writing() && text().includes('LIVE_TAIL'));
   try {
     await act(async () => { f.t.ok(call.id, { node_id: reply, kind: 'assistant_response', text: full }); });
     await replaced.promise;
   } finally { replaced.dispose(); }
   expect(row()).toBe(painted);
 } finally { serving = false; await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});
