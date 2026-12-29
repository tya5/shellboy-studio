import { describe, expect, it } from 'vitest';
import { fixtureModel, settle } from './fixture';
import { materializeHistoryPresentation } from '../src/conversation';
const senderNode=(sender:unknown)=>({node_id:'sender-node',kind:'user',excerpt:'synthetic message',provenance:{sender:sender as {kind:string}}});
describe('product model sender provenance',()=>{
  it('projects model identity without treating the current Thread, labels or absent facts as human',()=>{
    for(const sender of [{kind:'model',thread_id:'sender-a',label:'claim'}, {kind:'model'}, null,[],{kind:'future',label:'You'}]){
      const row=materializeHistoryPresentation([senderNode(sender)]).rows[0]!;expect(row.type==='message'&&row.speaker.kind).not.toBe('you');
    }
    expect(materializeHistoryPresentation([senderNode({kind:'model',thread_id:'opaque-not-a-uuid',label:'claim'})]).rows[0]).toMatchObject({speaker:{kind:'model',threadId:'opaque-not-a-uuid',label:'claim'}});
  });
  it('resolves visible sender IDs and has no repeated lookup on history hint churn',async()=>{
    const r=await fixtureModel({configure(db){db.history.lead=[senderNode({kind:'model',thread_id:'sender-a'})];db.threads['sender-a']={...db.threads.lead!,thread_id:'sender-a',title:'Current sender title'};}});
    await settle(r.t,r.db);expect(r.model.senderTitles.values.value.get('sender-a')).toEqual({state:'ready',title:'Current sender title'});
    const before=r.t.calls('thread.get').filter(c=>(c.args as {thread_id:string}).thread_id==='sender-a').length;
    for(let n=0;n<20;n++){r.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});await settle(r.t,r.db);}
    expect(r.t.calls('thread.get').filter(c=>(c.args as {thread_id:string}).thread_id==='sender-a')).toHaveLength(before);
    r.model.applyRoute({view:'settings'});await settle(r.t,r.db);expect(r.model.senderTitles.values.value.size).toBe(0);r.model.dispose();
  });
  it('resolves Thread parties in both reply directions', async () => {
    const r = await fixtureModel({ configure(db) {
      db.history.lead = [];
      db.details.reviewer = { ...db.details.lead!, thread_id: "reviewer", title: "Review Thread" };
      db.details.peer = { ...db.details.lead!, thread_id: "peer", title: "Peer Thread" };
      db.details.lead!.pending_replies = { owed_by: { count: 1, exact: true }, asked_by: { count: 1, exact: true } };
      db.replies = [
        { message_id: "owed", created_at: "2026-01-01T00:00:00Z", asked_by: "reviewer", sender: { kind: "model", thread_id: "reviewer" }, recipient: { kind: "thread", thread_id: "lead" }, excerpt: "Review" },
        { message_id: "asked", created_at: "2026-01-01T00:00:00Z", asked_by: "lead", sender: { kind: "model", thread_id: "lead" }, recipient: { kind: "thread", thread_id: "peer" }, excerpt: "Waiting" },
      ];
    } });
    await settle(r.t, r.db);
    expect(r.model.replyPages.asked_by.value.items.map(row => row.message_id)).toEqual(["asked"]);
    r.model.openInPanel({ kind: "reply", id: "owed", replySide: "owed_by" }, undefined, true);
    await settle(r.t, r.db);
    expect(r.model.senderTitles.values.value.get("reviewer")).toEqual({ state: "ready", title: "Review Thread" });
    r.model.openInPanel({ kind: "reply", id: "asked", replySide: "asked_by" }, undefined, true);
    await settle(r.t, r.db);
    expect(r.model.senderTitles.values.value.get("peer")).toEqual({ state: "ready", title: "Peer Thread" });
    r.model.dispose();
  });
  it('refills the asking place only on an explicit page act', async () => {
    const r = await fixtureModel({ ownerResponds: call => call.command !== 'thread.get' || !['not-listed', 'second'].includes((call.args as { thread_id: string }).thread_id),
      configure(db) { db.history.lead = [senderNode({ kind: 'model', thread_id: 'not-listed' }), { ...senderNode({ kind: 'model', thread_id: 'second' }), node_id: 'second-node' }]; } });
    const sender = (id: string) => (call: { args?: unknown }) => (call.args as { thread_id: string }).thread_id === id;
    const first = await r.t.request('thread.get', sender('not-listed'));
    const second = r.t.request('thread.get', sender('second'));
    r.t.ownerError(first.id, 'not_found', 'First sender unavailable');
    const next = await second;
    r.model.now.value += 1;
    expect(r.t.calls('thread.get').filter(sender('not-listed'))).toHaveLength(1);
    const retry = r.t.request('thread.get', sender('not-listed'));
    r.model.senderPageSelected(r.model.binding.peek()!);
    r.t.ownerError(next.id, 'not_found', 'Second sender unavailable');
    expect((await retry).id).not.toBe(first.id);
    r.model.dispose();
  });
});

it('does not resolve sender IDs from old-owner history while new-owner reads are pending',async()=>{
  const r=await fixtureModel({configure(db){db.history.lead=[senderNode({kind:'model',thread_id:'old-sender'})];}});
  await settle(r.t,r.db);
  const before=r.t.calls('thread.get').filter(c=>(c.args as {thread_id:string}).thread_id==='old-sender').length;
  r.t.push({t:'owner',event:'restarted',owner:{state:'connected',info:{protocol_version:5,instance_id:'new-owner',capabilities:[]}}});
  for(let n=0;n<12;n++)await Promise.resolve();
  expect(r.model.senderTitles.values.value.size).toBe(0);
  expect(r.t.calls('thread.get').filter(c=>(c.args as {thread_id:string}).thread_id==='old-sender')).toHaveLength(before);
  r.model.dispose();
});

it('an old explicit-page completion cannot refill a newly selected route', async () => {
  const r = await fixtureModel({ ownerResponds: () => true,
    configure(db) { db.history.lead = [senderNode({ kind: 'model', thread_id: 'missing' })]; } });
  const matches = (call: { args?: unknown }) => (call.args as { thread_id: string }).thread_id === 'missing';
  const read = await r.t.request('thread.get', matches);
  r.t.ownerError(read.id, 'not_found', 'Sender unavailable');
  let complete!: () => void;
  const earlier = new Promise<void>(resolve => { complete = resolve; });
  r.model.senderPageAfter(r.model.binding.peek()!, () => earlier);
  r.model.applyRoute({ view: 'settings' });
  complete();
  await earlier;
  expect(r.model.senderTitles.values.peek().size).toBe(0);
  expect(r.t.calls('thread.get').filter(matches)).toHaveLength(1);
  r.model.dispose();
});

it('resolves sender IDs in a freshly opened positional history window',async()=>{
  const r=await fixtureModel({capabilities:['history.window'],configure(db){
    const base=db.answer.bind(db);db.answer=c=>c.command==='history.window'?{ok:true,result:{thread_id:'lead',revision:1,total:1,items:[{...senderNode({kind:'model',thread_id:'window-sender'}),selection:{ordinal:0}}]}}:base(c);
  }});
  await settle(r.t,r.db);expect(r.model.senderTitles.values.value.get('window-sender')).toEqual({state:'unresolved'});
  expect(r.t.calls('thread.get').filter(c=>(c.args as {thread_id:string}).thread_id==='window-sender')).toHaveLength(1);
  r.model.dispose();
});
