import { fixtureSource } from "../../data/test/read-session";
const owner = { endpoint: "test" };
import { describe, expect, it, vi } from 'vitest';
import { RetainedBudget } from '../../data/src/retained-budget';
import { SenderTitles, SENDER_TITLE_LIMIT } from '../src/sender-titles';
import type { Operations, ThreadReadOutcome, ThreadDetails, ThreadSummary } from '../../data/src';
const flush=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};
function rig(){
  const calls:{id:string;resolve:(out:ThreadReadOutcome<ThreadDetails>)=>void;cancel?:{cancelled:boolean}}[]=[];
  const ops:Pick<Operations,'threadGet'>={threadGet:(id,options)=>new Promise(resolve=>calls.push({id: id.threadId,resolve,cancel:options?.cancel}))};
  const budget=new RetainedBudget();
  const resolver=new SenderTitles(ops, owner, budget);
  const ok=(index:number,id=calls[index]!.id,title='Current title')=>calls[index]!.resolve({ok:true,source:{...fixtureSource, owner, thread:{owner,threadId:id}},value:{thread_id:id,title} as ThreadDetails});
  return {resolver,calls,ok,budget};
}
describe('bounded current sender title resolution',()=>{
  it('deduplicates opaque IDs and never uses title as identity',async()=>{
    const r=rig();r.resolver.update('owner/view',['one','one','two']);await flush();expect(r.calls.map(c=>c.id)).toEqual(['one']);
    r.ok(0,'one','Same name');await flush();r.ok(1,'two','Same name');await flush();
    expect([...r.resolver.values.value.keys()]).toEqual(['one','two']);expect(r.resolver.attemptCount).toBe(2);
  });
  it('uses current owner list cache without RPC and adopts renamed titles without a refill',async()=>{
    const r=rig();const row=(title:string)=>({thread_id:'one',title} as ThreadSummary);
    r.resolver.update('owner/view',['one'],[row('Old')]);await flush();expect(r.calls).toHaveLength(0);
    r.resolver.update('owner/view',['one'],[row('<Renamed>')]);expect(r.resolver.values.value.get('one')).toEqual({state:'ready',title:'<Renamed>'});
    expect(r.resolver.attemptCount).toBe(0);
  });
  it('caps lifetime candidates/cache/attempts at sixteen despite hints and new IDs',async()=>{
    const r=rig();r.resolver.update('owner/view',Array.from({length:100},(_,i)=>`id${i}`));
    for(let n=0;n<16;n++){await flush();expect(r.resolver.inFlight).toBe(1);r.ok(n);}
    await flush();for(let n=0;n<30;n++)r.resolver.update('owner/view',[`new${n}`]);await flush();
    expect(r.calls).toHaveLength(16);expect(r.resolver.candidateCount).toBe(16);expect(r.resolver.attemptCount).toBe(16);expect(r.resolver.values.value.size).toBe(0);
  });
  it('admits an opened party after History fills its budget and retains it across close/reopen',async()=>{
    const r=rig(), ids=Array.from({length:SENDER_TITLE_LIMIT},(_,i)=>`history-${i}`);
    r.resolver.update('view',ids,ids.map(thread_id=>({thread_id,title:'History'} as ThreadSummary)));
    r.resolver.update('view',[...ids,'party'],[],['party']); await flush();
    expect(r.calls.map(call=>call.id)).toEqual(['party']);
    const pinned=r.budget.usage.value.pinned;
    r.ok(0); await flush();
    r.resolver.update('view',ids);
    expect(r.budget.usage.value.pinned).toBeLessThan(pinned);
    r.resolver.update('view',ids,[],['party']); await flush();
    expect(r.resolver.values.value.get('party')).toEqual({state:'ready',title:'Current title'});
    expect(r.calls).toHaveLength(1);
  });
  it.each(['before', 'after'])('reopens the card %s the original reply settles without a second read', async when => {
    const r = rig();
    r.resolver.update('view', [], [], ['party']); await flush();
    r.resolver.update('view', []);
    expect(r.calls[0]!.cancel?.cancelled).toBe(false);
    const observed = vi.fn();
    const stop = r.resolver.values.subscribe(observed);
    observed.mockClear();
    if (when === 'before') r.resolver.update('view', [], [], ['party']);
    r.ok(0); await flush();
    if (when === 'after') {
      expect(observed).not.toHaveBeenCalled();
      r.resolver.update('view', [], [], ['party']);
    }
    stop();
    expect(r.resolver.values.value.get('party')).toEqual({state:'ready', title:'Current title'});
    expect(r.calls).toHaveLength(1);
  });
  it('settles as unavailable when the closed card cannot retain the reply title', async () => {
    const r = rig();
    r.resolver.update('view', [], [], ['party']); await flush();
    expect(r.resolver.values.value.get('party')).toEqual({state:'loading'});
    r.resolver.update('view', []);
    const retained = r.budget.usage.value.used;
    r.budget.setLimit(retained);
    r.ok(0, 'party', 'A title larger than the remaining budget'); await flush();
    expect(r.budget.usage.value.used).toBe(retained);
    expect(r.resolver.values.value.has('party')).toBe(false);
    r.resolver.update('view', [], [], ['party']); await flush();
    expect(r.resolver.values.value.get('party')).toEqual({state:'unresolved'});
    expect(r.calls).toHaveLength(1);
  });
  it.each(['in flight','resolved'])('preserves the %s title when History admits a detail party',async state=>{
    const r=rig();r.resolver.update('view',[],[],['party']); await flush();
    if(state==='resolved'){r.ok(0);await flush();}
    r.resolver.update('view',['party'],[],['party']);
    expect(r.calls[0]!.cancel?.cancelled).toBe(false);
    if(state==='in flight')r.ok(0);
    await flush();
    r.resolver.update('view',['party']);
    expect(r.resolver.values.value.get('party')).toEqual({state:'ready',title:'Current title'});
    expect(r.calls).toHaveLength(1);
  });
  it.each(['error','mismatch'])('retains ID fallback for %s and does not retry automatically',async mode=>{
    const r=rig();r.resolver.update('owner/view',['one']);await flush();
    if(mode==='error')r.calls[0]!.resolve({ok:false,error:{kind:'owner',code:'unsupported',message:'synthetic'}});else r.ok(0,'wrong','Not this sender');
    await flush();for(let n=0;n<20;n++)r.resolver.update('owner/view',['one']);await flush();
    expect(r.calls).toHaveLength(1);expect(r.resolver.values.value.get('one')).toEqual({state:'unresolved'});
  });
  it.each(['owner','page','leave','close'])('drops late results on %s, retaining the aggregate in-flight slot until settlement',async mode=>{
    const r=rig();r.resolver.update('owner/view/page1',['one']);await flush();
    if(mode==='close')r.resolver.close();else r.resolver.update(mode==='leave'?undefined:`${mode}/page2`,['two']);
    await flush();expect(r.calls).toHaveLength(1);expect(r.calls[0]!.cancel?.cancelled).toBe(true);r.ok(0);await flush();
    expect(r.resolver.values.value.get('one')).toBeUndefined();if(mode!=='close'&&mode!=='leave'){expect(r.calls).toHaveLength(2);r.ok(1);await flush();}
  });
  it('candidate removal keeps late data hidden without refilling consumed attempts',async()=>{
    const r=rig();r.resolver.update('owner/view',['one']);await flush();r.resolver.update('owner/view',['two']);r.ok(0);await flush();
    expect(r.resolver.values.value.get('one')).toBeUndefined();expect(r.resolver.attemptCount).toBe(2);r.ok(1);await flush();
    r.resolver.update('owner/view',['one']);await flush();expect(r.calls).toHaveLength(2);
    expect(r.resolver.values.value.get('one')).toEqual({state:'ready',title:'Current title'});
  });
  it('a fresh cached rename wins over an older in-flight response',async()=>{
    const r=rig();r.resolver.update('owner/view',['one']);await flush();r.resolver.update('owner/view',['one'],[{thread_id:'one',title:'Fresh'} as ThreadSummary]);
    r.ok(0,'one','Older');await flush();expect(r.resolver.values.value.get('one')).toEqual({state:'ready',title:'Fresh'});
  });
  it('reserves cancellation and attempt ownership before reentrant transport code',async()=>{
    let resolver:SenderTitles;let calls=0;
    resolver=new SenderTitles({threadGet:()=>{calls++;resolver.close();return Promise.resolve({ok:true,source:{...fixtureSource, owner, thread:{owner,threadId:'one'}},value:{thread_id:'one',title:'late'} as ThreadDetails});}}, owner);
    resolver.update('owner/view',['one']);await flush();expect(calls).toBe(1);expect(resolver.values.value.size).toBe(0);
  });
});

it('does not free candidate slots merely because background membership churned',async()=>{
  const r=rig();r.resolver.update('view',Array.from({length:16},(_,i)=>`cached${i}`),Array.from({length:16},(_,i)=>({thread_id:`cached${i}`,title:'same'} as ThreadSummary)));
  r.resolver.update('view',['seventeenth']);await flush();expect(r.calls).toHaveLength(0);expect(r.resolver.candidateCount).toBe(16);expect(r.resolver.values.value.get('seventeenth')).toBeUndefined();
  r.resolver.update('view-page2',['seventeenth']);await flush();expect(r.calls).toHaveLength(1);r.ok(0);await flush();
});

it.each(['scope','eviction'])('cancel reentrancy gives the newest %s update ownership of candidates and cache',async mode=>{
  let cancelAction:(()=>void)|undefined;
  let finish!: (out:ThreadReadOutcome<ThreadDetails>)=>void;
  const budget = new RetainedBudget();
  const resolver=new SenderTitles({threadGet:(_id,options)=>{
    options!.cancel!.add(()=>cancelAction?.());
    return new Promise(resolve=>{finish=resolve;});
  }}, owner, budget);
  resolver.update('A',['pending']);await flush();
  cancelAction=()=>resolver.update('C',['winner'],[{thread_id:'winner',title:'Winner title'} as ThreadSummary]);
  resolver.update(mode==='scope'?'B':'A',['stale'],[{thread_id:'stale',title:'Stale title'} as ThreadSummary]);
  if (mode === 'eviction') { budget.setLimit(0); await flush(); }
  expect([...resolver.values.value.keys()]).toEqual(['winner']);
  expect(resolver.values.value.get('winner')).toEqual({state:'ready',title:'Winner title'});
  expect(resolver.inFlight).toBe(1);
  finish({ok:true,source:{...fixtureSource, owner, thread:{owner,threadId:'pending'}},value:{thread_id:'pending',title:'Late'} as ThreadDetails});await flush();
  expect([...resolver.values.value.keys()]).toEqual(['winner']);expect(resolver.inFlight).toBe(0);
});

it.each(['ABA','leave','close'])('cancel callback %s cannot be overwritten by outer update or start a second RPC',async mode=>{
  let resolver:SenderTitles,finish!:(out:ThreadReadOutcome<ThreadDetails>)=>void,calls=0;
  resolver=new SenderTitles({threadGet:(_id,options)=>{
    calls++;options!.cancel!.add(()=>{
      if(mode==='close')resolver.close();else resolver.update(mode==='leave'?undefined:'B',['winner'],[{thread_id:'winner',title:'Winner'} as ThreadSummary]);
    });return new Promise(resolve=>{finish=resolve;});
  }}, owner);
  const observed:string[]=[];const stop=resolver.values.subscribe(map=>{for(const value of map.values())if(value.title)observed.push(value.title);});
  resolver.update('A',['pending']);await flush();resolver.update('B',['stale'],[{thread_id:'stale',title:'Stale'} as ThreadSummary]);
  expect(observed).not.toContain('Stale');expect(calls).toBe(1);expect(resolver.inFlight).toBe(1);
  if(mode==='ABA')expect(resolver.values.value.get('winner')).toEqual({state:'ready',title:'Winner'});else expect(resolver.values.value.size).toBe(0);
  finish({ok:true,source:{...fixtureSource, owner, thread:{owner,threadId:'pending'}},value:{thread_id:'pending',title:'Late'} as ThreadDetails});await flush();expect(calls).toBe(1);expect(resolver.inFlight).toBe(0);stop();
});

it('publish callbacks can close or replace the scope before any queued RPC enters transport',async()=>{
  for(const action of ['close','replace']){
    const r=rig();let fired=false;
    const stop=r.resolver.values.subscribe(map=>{
      if(fired||map.get('old')?.state!=='loading')return;fired=true;
      if(action==='close')r.resolver.close();else r.resolver.update('new',['winner'],[{thread_id:'winner',title:'Winner'} as ThreadSummary]);
    });
    r.resolver.update('old',['old']);await flush();expect(r.calls).toHaveLength(0);
    if(action==='replace')expect(r.resolver.values.value.get('winner')).toEqual({state:'ready',title:'Winner'});else expect(r.resolver.values.value.size).toBe(0);
    stop();
  }
});
