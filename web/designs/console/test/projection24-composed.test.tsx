import "@preact/signals";

import { signalArrival } from "../../../test-support/signal-arrival";
import {publicConversationFixture,CurrentSavedView} from './conversation-fixture';
import {settle,flush} from '../../../data/test/harness';
// @vitest-environment happy-dom
import { render } from '../../../test/mounted-render';
import {act} from 'preact/test-utils';
import {describe,expect,it,afterEach,vi} from 'vitest';
import {projectSavedItems,type NormalizedSavedItem,type SavedItemProjection} from '../../../ui-core/src/conversation-items';
import {SnapshotViewFixture as AcceptedView} from '../../../ui-core/test/snapshot-view-fixture';
import {ConversationItems} from '../screens/ConversationItems';
import {SavedConversationItems,SavedWindowContent,OrderedHistory} from '../screens/Conversation';
import {ConversationWindow} from '../../../ui-core/src/window';
import {WindowedScroll} from '../screens/WindowedScroll';
import {rig as windowRig} from '../../../ui-core/test/window-owner';
import {fixtureModel} from '../../../ui-core/test/fixture';
import {summary,details} from '../../../data/test/harness';
import {CurrentScrollSync} from '../screens/scrollTransaction';
import {HistoryWindowInput} from '../../../data/src/history-input';
const input:readonly NormalizedSavedItem[]=[
 {nodeId:'A',itemIdentity:'a0',revision:'r1',kind:'text',text:'SYNTHETIC_FIRST'},
 {nodeId:'A',itemIdentity:'a1',revision:'r1',kind:'tool',executionId:'e1'},
 {nodeId:'B',itemIdentity:'b0',revision:'r1',kind:'tool',executionId:'e2'},
 {nodeId:'B',itemIdentity:'b1',revision:'r1',kind:'text',text:'SYNTHETIC_SECOND'},
];
const host=document.createElement('div');document.body.append(host);
afterEach(()=>render(null,host));
const paint=(p:SavedItemProjection)=>render(<ConversationItems {...p} renderItem={i=><span>{i.source.kind==='text'?i.source.text:i.source.kind==='tool'?i.source.executionId:''}</span>}/>,host);
// Pre-materialized expectation is only for downstream seam tests, never a P substitute.
const downstream:SavedItemProjection=Object.freeze({items:input.map((source,i)=>({key:`test-item-${i}`,source})),toolSummaries:[{anchorKey:'test-heading',memberKeys:['test-item-1','test-item-2'],executionIds:['e1','e2']}],partitionUnknownKeys:[]});
it('actual P -> S -> D -> G can publish mixed item order',()=>{
 const p=projectSavedItems(input); // Current author scaffold throws: retain this real integration red.
 const accepted=new AcceptedView(p);paint(accepted.current);
 const writer=new CurrentScrollSync();let writes=0;
 expect(writer.run({acceptedView:{peek:()=>accepted.current,isCurrent:ref=>accepted.isCurrent(ref)},peekScroll:()=>undefined,consumeScroll:()=>false},{measure(){expect(host.querySelectorAll('[data-item-key]')).toHaveLength(4)},plan(){return{consume(){},write(){writes++},capture(){}}}})).toBe('committed');
 expect(writes).toBe(1);
 expect([...host.querySelectorAll('[data-item-key]')].map(n=>n.textContent)).toEqual(['SYNTHETIC_FIRST','e1','e2','SYNTHETIC_SECOND']);
});
it('S nested notify must not repaint obsolete D rows or recapture obsolete G revision',()=>{
 const v1={revision:'v1',projection:downstream};const v2={...v1,revision:'v2'},v3={...v1,revision:'v3'};
 const accepted=new AcceptedView(v1);const captured:string[]=[];
 accepted.subscribe(v=>{if(v.revision===v2.revision)accepted.commit(accepted.stage(v3))});
 accepted.subscribe(v=>{paint(v.projection);const sync=new CurrentScrollSync();sync.run({acceptedView:{peek:()=>accepted.current,isCurrent:r=>accepted.isCurrent(r)},peekScroll:()=>undefined,consumeScroll:()=>false},{measure(){},plan(){return{consume(){},write(){},capture(){captured.push(v.revision)}}}})});
 accepted.commit(accepted.stage(v2));
 expect(captured).toEqual(['v3']);
});
it('G cancels a measured D transaction when S changes snapshot before write',()=>{
 const accepted=new AcceptedView({revision:'old',projection:downstream});paint(accepted.current.projection);
 const sync=new CurrentScrollSync();let writes=0,captures=0;
 const result=sync.run({acceptedView:{peek:()=>accepted.current,isCurrent:r=>accepted.isCurrent(r)},peekScroll:()=>undefined,consumeScroll:()=>false},{measure(){accepted.commit(accepted.stage({...accepted.current,revision:'new'}))},plan(){return{consume(){},write(){writes++},capture(){captures++}}}});
 expect(result).toBe('obsolete');expect(writes).toBe(0);expect(captures).toBe(0);
});
it('downstream D stable items survive new S wrapper revision without reparenting',()=>{
 const accepted=new AcceptedView({revision:'v1',projection:downstream});paint(accepted.current.projection);
 const original=[...host.querySelectorAll('[data-item-key]')];accepted.subscribe(v=>paint(v.projection));
 accepted.commit(accepted.stage({...accepted.current,revision:'v2'}));
 expect([...host.querySelectorAll('[data-item-key]')]).toEqual(original);
 expect(original.every(n=>n.parentElement===host.querySelector('.conversation-items'))).toBe(true);
});
it('same-revision confirmed P text survives status-only snapshot annotations and revoked stages cannot replace it',()=>{
 const projection=projectSavedItems(input);const view=new AcceptedView({scope:'s1',revision:'r1',projection,status:'ready',links:0});paint(view.current.projection);
 view.subscribe(snapshot=>paint(snapshot.projection));
 for(const status of ['phase-absent','new-links','status-failed'])view.commit(view.stage({...view.current,status,links:status==='new-links'?1:0}));
 expect(host.textContent).toContain('SYNTHETIC_FIRST');
 const held=view.stage({...view.current,revision:'r2',projection:{...projection,items:[]}});view.revoke();
 expect(view.commit(held)).toBe(false);expect(host.textContent).toContain('SYNTHETIC_FIRST');
 // This demonstrates retention for an accepted normalized snapshot, not authorization of new body bytes.
});
it('actual AcceptedView same-ref capability revoke invalidates G before consuming or writing',()=>{
 const accepted=new AcceptedView({revision:'same'}),ref=accepted.current;let writes=0,captures=0,consumes=0;
 const result=new CurrentScrollSync().run({acceptedView:{peek:()=>accepted.current,isCurrent:r=>accepted.isCurrent(r)},peekScroll:()=>({id:Object.freeze({pending:true}),target:10}),consumeScroll:()=>{consumes++;return true}},{measure(){accepted.revoke()},plan(){return{consume(){consumes++},write(){writes++},capture(){captures++}}}});
 expect(accepted.current).toBe(ref);expect(accepted.isCurrent(ref)).toBe(false);
 expect(result).toBe('obsolete');expect(consumes).toBe(0);expect(writes).toBe(0);expect(captures).toBe(0);
});
it('S bounded staging rejects excessive input, superseded handles and getter reentry without changing current',()=>{
 const view=new AcceptedView({revision:'old',data:[] as unknown[]});const original=view.current;
 expect(()=>view.stage({revision:'large',data:Array(65537).fill(null)})).toThrow(/bound/);
 expect(view.current).toBe(original);
 const first=view.stage({revision:'one',data:[]}),second=view.stage({revision:'two',data:[]});
 expect(view.commit(first)).toBe(false);expect(view.commit(second)).toBe(true);
 const current=view.current;const reentrant={get revision(){view.revoke();return 'revoked'},data:[]};
 const staged=view.stage(reentrant);expect(view.commit(staged)).toBe(false);expect(view.current).toBe(current);
});
it.each([390, 1280])('#13 real FakeTransport Output wraps by default only at phone width %ipx and Copy stays raw',async(width)=>{
 const {fixtureModel}=await import('../../../ui-core/test/fixture');
 const {Output}=await import('../screens/Conversation');
 const r=await fixtureModel({ownerResponds: () => true, configure(db){db.outputs['transport-empty']='';db.shells.lead=[{execution_id:'transport-empty',state:'running',command_excerpt:'synthetic'}];}});
 let stop:undefined|(()=>void);
 const detail = signalArrival(() => r.model.details.value?.thread_id === 'lead' ? true : undefined);
 const readNext = () => r.t.request('shell.read', call => (call.args as { execution_id?: string }).execution_id === 'transport-empty');
 const readReply = (id: number, text: string) => r.t.ok(id, { execution_id: 'transport-empty', text, output_complete: false });
 try{
  try { await detail.promise; } finally { detail.dispose(); }
  const emptyRead = readNext();
  const empty = signalArrival(() => {
   const out = r.model.binding.value?.shellActivity.outputs.value.get('transport-empty');
   return out?.text === '' && !out.loading ? out : undefined;
  });
  stop=r.model.binding.peek()!.shellActivity.watchOutput('transport-empty');
  vi.stubGlobal('matchMedia', (query:string) => ({ matches: width <= 899, addEventListener: vi.fn(), removeEventListener: vi.fn(), media: query }));
  const initial = await emptyRead;
  try {
   await act(async () => {
    render(<Output model={r.model} binding={r.model.binding.value} id="transport-empty" command="synthetic" complete={false}/>, host);
    readReply(initial.id, '');
    await empty.promise;
   });
  } finally { empty.dispose(); }
  expect(host.querySelector('.log')?.textContent).toBe(r.model.t.value('details.outputEmpty'));
  const first=r.model.binding.value?.shellActivity.outputs.value.get('transport-empty');const original=host.querySelector('.log');
  const next = readNext();
  act(() => r.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false}));
  const held = await next;
  expect(r.model.binding.value?.shellActivity.outputs.value.get('transport-empty')).toBe(first);expect(host.querySelector('.log')).toBe(original);
  await act(async () => { readReply(held.id, ''); });
  expect(r.model.binding.value?.shellActivity.outputs.value.get('transport-empty')).toBe(first);expect(host.querySelector('.log')).toBe(original);
  const updated = signalArrival(() => r.model.binding.value?.shellActivity.outputs.value.get('transport-empty')?.text === 'SYNTHETIC_CHANGED_OUTPUT' ? true : undefined);
  try {
   await act(async () => {
    r.db.outputs['transport-empty']='SYNTHETIC_CHANGED_OUTPUT';
    r.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false});
    await updated.promise;
   });
  } finally { updated.dispose(); }
  expect(host.textContent).toContain('SYNTHETIC_CHANGED_OUTPUT');
  const initiallyWrapped = width <= 899;
  const wrap = host.querySelector<HTMLButtonElement>(`button[aria-pressed="${initiallyWrapped}"]`)!;
  expect(wrap.getAttribute('aria-label')).toBe('Wrap lines');
  expect(wrap.parentElement?.textContent).toContain(initiallyWrapped ? 'Wrap lines: on' : 'Wrap lines: off');
  expect(host.querySelector('.output-log')?.className.includes('output-wrapped')).toBe(initiallyWrapped);
  expect(host.querySelector('.output-actions .log')).toBeNull();
  expect(host.querySelector('.output-log .log')).toBeTruthy();
  await act(async () => { wrap.click(); });
  expect(wrap.parentElement?.textContent).toContain(initiallyWrapped ? 'Wrap lines: off' : 'Wrap lines: on');
  expect(host.querySelector<HTMLButtonElement>(`button[aria-pressed="${!initiallyWrapped}"]`)).toBeTruthy();
  expect(host.querySelector('.output-log')?.className.includes('output-wrapped')).toBe(!initiallyWrapped);
  const copied = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
  [...host.querySelectorAll<HTMLButtonElement>('.output-actions button')].find(button => button.getAttribute('aria-label') === 'Copy output')!.click();
  expect(copied).toHaveBeenCalledWith('SYNTHETIC_CHANGED_OUTPUT');
 }finally{stop?.();r.model.dispose();r.data.stop();}
});

describe('direct local insertion plan', () => {
  it('keeps canonical rows when the exclusive unqualified local branch is empty', () => {
    const host = document.createElement('div'); document.body.append(host);
    const items = [{ key: 'saved-a', source: input[0]! }, { key: 'saved-b', source: input[0]! }];
    render(<ConversationItems items={items} sequence={[{kind:'conversation', itemKey:'saved-a'}, {kind:'conversation', itemKey:'saved-b'}]}
      localRegion={{kind:'unqualified', tailRows:[], renderRow:()=>null}}
      renderItem={item => <div class="canonical-row">{item.key}</div>} />, host);
    expect(host.querySelectorAll('.conversation-row')).toHaveLength(2);
    expect(host.querySelectorAll('[data-own-presentation]')).toHaveLength(0);
    expect([...host.querySelectorAll('.canonical-row')].map(node => node.textContent)).toEqual(['saved-a', 'saved-b']);
    render(null, host); host.remove();
  });
});

async function beginningCohort(){
 const f=await publicConversationFixture({nodes:[],idleAtPress:true});
 for(const [text,id] of [['A','a'],['B','b']]){
  const sent=f.model.send(f.model.binding.peek(), text!);await flush();const call=f.t.calls('message.send').at(-1)!;
  f.db.answered.add(call.id);f.t.ok(call.id,{message_id:id,thread_id:'lead'});if(!await sent)throw new Error('Actual local cohort send failed');
 }
 await settle(f.t,f.db);return f;
}
it('SavedConversationItems preserves the same beginning cohort with empty accepted rows',async()=>{
 const f=await beginningCohort();
 try{await act(async()=>render(<CurrentSavedView fixture={f}/>,host));
  expect(host.querySelectorAll('.msg')).toHaveLength(2);expect([...host.querySelectorAll('[data-pending-own-message] .message-markdown')].map(node=>node.textContent?.trim())).toEqual(['A','B']);
  expect([...host.querySelectorAll('.msg')].every(node=>node.isConnected&&node.ownerDocument===document&&host.contains(node))).toBe(true);
 }finally{render(null,host);f.model.dispose();f.data.stop();}
});
it('SavedWindowContent preserves accepted beginning cohort through empty saved projection',async()=>{
 const f=await beginningCohort();
 try{await act(async()=>render(<CurrentSavedView fixture={f}/>,host));expect(host.querySelectorAll('.msg')).toHaveLength(2);
  expect(f.model.binding.peek()?.longReader.peek()!.acceptedView.peek().displayPlan?.localRegion.localRows.map(row=>row.text)).toEqual(['A','B']);
  expect([...host.querySelectorAll('.msg')].every(node=>node.isConnected&&host.contains(node))).toBe(true);
 }finally{render(null,host);f.model.dispose();f.data.stop();}
});
it('WindowedScroll preserves accepted cohort across real revision publication',async()=>{
 const f=await beginningCohort(),reader=f.model.binding.peek()?.longReader.peek()!;const generations:number[]=[];
 const view=(snapshot:import('../../../ui-core/src/window').WindowAcceptedSnapshot)=>{generations.push(snapshot.generation);return <SavedWindowContent model={f.model} binding={f.model.binding.value} snapshot={snapshot}/>;};
 try{await act(async()=>render(<WindowedScroll model={f.model} win={reader} renderAcceptedView={view}/>,host));
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
  await act(async()=>{await f.publish({nodes:[{node_id:'note-1',kind:'event'},{node_id:'note-2',kind:'event'}]});});
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);expect(generations.length).toBeGreaterThan(1);
 }finally{render(null,host);f.model.dispose();f.data.stop();}
});
it('OrderedHistory real owner path preserves A/B without parent rerender',async()=>{
 const f=await beginningCohort(),reader=f.model.binding.peek()?.longReader.peek()!,handle=f.model.binding.peek()?.handle!;
 try{await act(async()=>render(<OrderedHistory model={f.model} binding={f.model.binding.value!} win={reader} t={key=>key}/>,host));expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
  await act(async()=>{await f.publish({nodes:[{node_id:'note-1',kind:'event'},{node_id:'note-2',kind:'event'}]});});
  expect(host.querySelectorAll('[data-pending-own-message]')).toHaveLength(2);
 }finally{render(null,host);f.model.dispose();f.data.stop();}
});

it('does not retain a not-adopted output-limit attempt as a handoff notice', async () => {
 const f=await publicConversationFixture({nodes:[]});
 const attempt='attempt-output-limit';
 try {
  await act(async()=>{
   f.t.push({t:'live',thread_id:'lead',attempt_id:attempt,gap:false,deltas:[{offset:0,reasoning:false,text:'partial reply'}]});
   await flush();
   f.t.push({t:'attempt_end',thread_id:'lead',attempt_id:attempt,outcome:'not_adopted',seq:1,output_limit:{stop:true,sent_max_tokens:4096,source:'connection',connection:'c'}});
   await flush();
   render(<CurrentSavedView fixture={f}/>,host);
  });
  expect(host.textContent).not.toContain('4096');
  expect(host.querySelectorAll('[role="status"].output-limit-notice')).toHaveLength(0);
 } finally {render(null,host);f.model.dispose();f.data.stop();}
});


it('keeps one output-limit notice across adoption into saved history and on reload', async () => {
 const f=await publicConversationFixture({nodes:[]});
 const attempt='00000000-0000-4000-8000-000000000741' as import('../../../data/src/protocol').AttemptId;
 const wireLimit={stop:true,sent_max_tokens:4096,source:'connection' as const,connection:'synthetic'};
 const decoded=HistoryWindowInput.decode({thread_id:'lead',revision:1,total:1,items:[{node_id:'assistant-limit',kind:'assistant_response',selection:{ordinal:0},provenance:{attempt_id:attempt,kind:'assistant_response',created_at:'2026-11-23T00:00:00Z',source_revision:1,output_limit:wireLimit},items:[]}]});
 expect(decoded.ok).toBe(true);
 if(!decoded.ok)throw new Error('Core-shaped saved output-limit history did not decode');
 const saved=decoded.value.items[0]!;
 try {
  await act(async()=>{
   f.t.push({t:'live',thread_id:'lead',attempt_id:attempt,gap:false,deltas:[{offset:0,reasoning:false,text:'partial reply'}]});
   await flush();
   f.t.push({t:'attempt_end',thread_id:'lead',attempt_id:attempt,outcome:'adopted',seq:1,output_limit:wireLimit});
   await flush();render(<CurrentSavedView fixture={f}/>,host);
  });
  expect(host.querySelectorAll('[role="status"].output-limit-notice')).toHaveLength(1);
  expect(host.textContent).toContain('4.1k');
  await act(async()=>{await f.publish({nodes:[saved]});});
  expect(host.querySelectorAll('[role="status"].output-limit-notice')).toHaveLength(1);
  expect(host.textContent).toContain('4.1k');
 } finally {render(null,host);f.model.dispose();f.data.stop();}
 const reloaded=await publicConversationFixture({nodes:[saved]});
 try {
  await act(async()=>render(<CurrentSavedView fixture={reloaded}/>,host));
  expect(host.querySelectorAll('[role="status"].output-limit-notice')).toHaveLength(1);
  expect(host.textContent).toContain('4.1k');
  expect(host.textContent).not.toContain('Text unavailable');
 } finally {render(null,host);reloaded.model.dispose();reloaded.data.stop();}
});
