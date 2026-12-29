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
});

it('resolves sender IDs in a freshly opened positional history window',async()=>{
  const r=await fixtureModel({capabilities:['history.window'],configure(db){
    const base=db.answer.bind(db);db.answer=c=>c.command==='history.window'?{ok:true,result:{thread_id:'lead',revision:1,total:1,items:[{...senderNode({kind:'model',thread_id:'window-sender'}),selection:{ordinal:0}}]}}:base(c);
  }});
  await settle(r.t,r.db);expect(r.model.senderTitles.values.value.get('window-sender')).toEqual({state:'unresolved'});
  expect(r.t.calls('thread.get').filter(c=>(c.args as {thread_id:string}).thread_id==='window-sender')).toHaveLength(1);
  r.model.dispose();
});
