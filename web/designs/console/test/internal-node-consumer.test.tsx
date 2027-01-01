// @vitest-environment happy-dom
import '@preact/signals';
import { domPublication } from '../../../test-support/dom-publication';
import {signal} from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import {act} from 'preact/test-utils';
import {expect,it,vi} from 'vitest';
import {fixtureModel} from '../../../ui-core/test/fixture';
import {summary,details,settle} from '../../../data/test/harness';
import type {HistoryItem} from '../../../data/src/protocol';
import type {DesignContext} from '../../../ui-core/src';
import {loadPrefs} from '../../../ui-core/src/prefs';
import {App} from '../screens/App';

const typedText=(text:string)=>[{kind:'text' as const,item_identity:'text',text,text_complete:true}];
const nodes:HistoryItem[]=[
 {node_id:'internal-event',kind:'event',selection:{ordinal:0},items:typedText('from thread 11f469e1-794b-4f27-9170-7ff2240e04f7')},
 {node_id:'internal-context',kind:'context',selection:{ordinal:1},items:typedText('Synthetic developer context; not conversation prose')},
 {node_id:'human-mentions-event',kind:'user',selection:{ordinal:2},provenance:{sender:{kind:'human'}},items:typedText('Please explain Shellboy event/context. Keep this human text.')},
 {node_id:'received-user',kind:'user',selection:{ordinal:3},provenance:{sender:{kind:'model',thread_id:'synthetic-sender',label:'Synthetic sender'}},items:typedText('Legitimate received user message')},
];
it('actual shared classifier consumer: classifies internal node kinds before text while preserving human and received users',async()=>{
 const f=await fixtureModel({capabilities:['history.window'],configure(db){
  db.threads={t:summary('t')};db.details.t=details('t');db.history.t=nodes;
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:JSON.parse(JSON.stringify({thread_id:'t',revision:9,total:nodes.length,items:nodes}))}:base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<App context={context}/>,host);await settle(f.t,f.db);});
  expect(f.model.binding.peek()?.longReader.peek()!.acceptedView.peek().rows).toEqual(nodes);
  expect(f.t.calls('history.window').every(call=>(call.args as {items?:boolean}).items===true)).toBe(true);
  expect(host.querySelector("[data-work-heading]")).toBeNull();
  for(const node of nodes.slice(0,2)){
   expect(host.querySelector(`.conversation-row[data-node="${node.node_id}"]`)).toBeNull();
   expect(host.textContent).not.toContain(node.items![0]!.kind==='text'?node.items![0]!.text:'');
  }
  const human=host.querySelector('[data-node="human-mentions-event"]')!;
  expect(human.closest('[data-work-group]')).toBeNull();expect(human.querySelector('.message-sender')?.textContent).toContain(f.model.t.value('convo.you'));
  expect(human.querySelector('.message-markdown')?.textContent).toContain('Please explain Shellboy event/context. Keep this human text.');
  const received=host.querySelector('[data-node="received-user"]')!;
  expect(received.closest('[data-work-group]')).toBeNull();expect(received.querySelector('.message-markdown')?.textContent).toContain('Legitimate received user message');
  const sourceLink=received.querySelector('.message-sender a')!;
  expect(sourceLink.textContent).toContain('syntheti');
  expect(sourceLink.getAttribute('href')).toContain('synthetic-sender');
  expect(sourceLink.getAttribute('title')).toBe('synthetic-sender');
  expect(sourceLink.getAttribute('aria-label')).toContain('synthetic-sender');
  expect(received.querySelector('.sender-fact')?.textContent).toContain('Synthetic sender');
  expect(received.textContent).not.toContain(f.model.t.value('convo.unknownSender'));
 }finally{render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it('shows issued notices and shell outcomes in the current language without translating saved messages',async()=>{
 const outcomes = [
  {state:'exited', code:7, mark:'failed', en:'Failed', ja:'異常終了'},
  {state:'exited', code:0, mark:'completed', en:'Completed', ja:'完了'},
  {state:'stopped', code:undefined, mark:'stopped', en:'Stopped', ja:'中断済み'},
  {state:'exited', code:undefined, mark:undefined, en:'exited', ja:'exited'},
 ] as const;
 const descriptors=[
  {kind:'turn_started'},
  {kind:'recovery_resumed'},
  {kind:'instructions_observed',observation:'first_seen'},
  {kind:'instructions_observed',observation:'updated'},
  {kind:'instructions_observed',observation:'removed'},
  {kind:'thread_settings_changed',changed_fields:['cwd','model']},
  ...outcomes.map(({state,code},index)=>({kind:'shell_ended',execution_id:`exact-notification-exec-${index}`,state,...(code === undefined ? {} : {exit_code:code})})),
 ];
 const japanese=['ターンが始まりました','復旧待ちから再開しました','指示を読み込みました','指示が更新されました','指示がなくなりました','スレッドの設定が変わりました',...outcomes.map(()=>'シェルの実行が終わりました')];
 const labels=['Turn started','Recovery resumed','Instructions observed','Instructions updated','Instructions removed','Thread settings changed',...outcomes.map(()=>'Shell execution ended')];
 // Raw text is deliberately unrelated: no notification classification may parse it.
 const input=[
  ...descriptors.map((notification,index)=>({node_id:`notification-${index}`,kind:'notification',selection:{ordinal:index},provenance:{notification},items:typedText(`PRIVATE-NOTIFICATION-BODY-${index}`)})),
  {node_id:'notification-absent',kind:'notification',selection:{ordinal:descriptors.length+0},items:typedText('PRIVATE-ABSENT-BODY')},
  {node_id:'notification-unknown',kind:'notification',selection:{ordinal:descriptors.length+1},provenance:{notification:{kind:'future-notice'}},items:typedText('PRIVATE-UNKNOWN-BODY')},
  {node_id:'notification-invalid',kind:'notification',selection:{ordinal:descriptors.length+2},provenance:{notification:{kind:'shell_ended',execution_id:'invalid-exec',state:'running'}},items:typedText('PRIVATE-INVALID-BODY')},
  {node_id:'human-invalid-notification',kind:'user',selection:{ordinal:descriptors.length+3},provenance:{sender:{kind:'human'},notification:{kind:'future-notice'}},items:typedText('Human body survives invalid optional notification')},
  {node_id:'received-invalid-notification',kind:'user',selection:{ordinal:descriptors.length+4},provenance:{sender:{kind:'model',thread_id:'full-notification-source',label:'Claimed <source>'},notification:{kind:'shell_ended',state:'exited',execution_id:null}},items:typedText('Received body survives invalid optional notification')},
 ];
 const f=await fixtureModel({lang:'en',capabilities:['history.window'],ownerResponds:()=>true,configure(db){
  db.threads={t:summary('t')};db.details.t=details('t');
  // This is an encoded producer-shaped fixture, not a trusted typed DTO cast.
  db.history.t=JSON.parse(JSON.stringify(input));
  const base=db.answer.bind(db);db.answer=call=>call.command==='history.window'?{ok:true,result:JSON.parse(JSON.stringify({thread_id:'t',revision:12,total:input.length,items:input}))}:base(call);
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 const geometry = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({top:0,bottom:40,height:40}) as DOMRect);
 const viewport = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1200);
 const content=(index:number)=>host.querySelector(`[data-node="notification-${index}"] .work-element-row__content`);
 const statusAt=(index:number)=>content(index+6)?.closest('.work-element-row')?.querySelector('.work-element-row__state');
 const notificationSummary=f.model.t.value('work.summary.notification',{n:labels.length});
 const summaryForNotices=()=>[...host.querySelectorAll<HTMLElement>('details[data-work-group] > summary[data-work-heading]')]
  .find(summary=>summary.getAttribute('aria-label')?.includes(notificationSummary));
 const heading=domPublication(host,()=>!!summaryForNotices());
 const painted=domPublication(host,()=>labels.every((label,index)=>content(index)?.textContent===label && content(index)?.closest('details')?.open) && outcomes.every((outcome,index)=>statusAt(index)?.textContent===outcome.en));
 try{
  act(()=>render(<App context={context}/>,host));
  await heading.promise;
  const disclosure=summaryForNotices()!;
  if (!disclosure.closest('details')?.open) act(()=>disclosure.click());
  await painted.promise;
  for(const [index,label] of labels.entries()){
   const node=host.querySelector(`[data-node="notification-${index}"]`)!;
   expect(node).not.toBeNull();expect(node.closest('[data-work-group]')).not.toBeNull();
   const row=node.querySelector('.work-element-row')!;
   expect(row.querySelector('.work-element-row__content')?.textContent).toBe(label);
   expect(row.querySelector('.work-element-row__line')?.getAttribute('aria-label')).toContain(label);
   expect(row.querySelector('.msg, .message-markdown, textarea, button, details')).toBeNull();
   if(index<6)expect(row.getAttribute('data-state-value')).toBeNull();
  }
  for (const [index, outcome] of outcomes.entries()) {
   const status=statusAt(index)!;
   expect(status.querySelector('[data-status]')?.getAttribute('data-status')).toBe(outcome.mark);
   expect(status.closest('.work-element-row__line')?.getAttribute('aria-label')).toContain(outcome.en);
  }
  // No execution output authority or fake execution-detail fetch is added.
  expect(host.querySelector('[data-execution-id^="exact-notification-exec-"]')).toBeNull();
  for(const suffix of ['absent','unknown','invalid']){
   expect(host.querySelector(`.conversation-row[data-node="notification-${suffix}"]`)).toBeNull();
  }
  expect(host.textContent).not.toContain('PRIVATE-');expect(host.textContent).not.toContain('invalid-exec');
  const human=host.querySelector('[data-node="human-invalid-notification"]')!;
  expect(human.querySelector('.message-markdown')?.textContent).toContain('Human body survives invalid optional notification');expect(human.querySelector('.message-sender')?.textContent).toContain(f.model.t.value('convo.you'));
  const received=host.querySelector('[data-node="received-invalid-notification"]')!;
  expect(received.querySelector('.message-markdown')?.textContent).toContain('Received body survives invalid optional notification');
  expect(received.querySelector('.message-sender a')?.getAttribute('href')).toContain('full-notification-source');expect(received.textContent).toContain('Claimed <source>');expect(received.querySelector('source')).toBeNull();
  const translated=domPublication(host,()=>japanese.every((label,index)=>content(index)?.textContent===label && content(index)?.closest('details')?.open) && outcomes.every((outcome,index)=>statusAt(index)?.textContent===outcome.ja));
  try {
   act(()=>{f.model.lang.value='ja';});
   await translated.promise;
   for(const [index,label] of japanese.entries()){
    const line=content(index)?.closest('.work-element-row__line');
    expect(line?.getAttribute('title')).toBe('通知');
    expect(line?.getAttribute('aria-label')).toContain(label);
   }
   for(const [index,outcome] of outcomes.entries()){
    expect(statusAt(index)?.closest('.work-element-row__line')?.getAttribute('aria-label')).toContain(outcome.ja);
   }
   expect(host.querySelector('[data-node="human-invalid-notification"] .message-markdown')?.textContent).toContain('Human body survives invalid optional notification');
   expect(host.querySelector('[data-node="received-invalid-notification"] .message-markdown')?.textContent).toContain('Received body survives invalid optional notification');
  } finally { translated.dispose(); }
 }finally{heading.dispose();painted.dispose();geometry.mockRestore();viewport.mockRestore();render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it('counts only the disclosed notice at an older cut edge', async () => {
  const notices: HistoryItem[] = ['off-cut', 'admitted'].map((node_id, ordinal) => ({
    node_id, kind: 'event', selection: { ordinal }, items: typedText(node_id),
    provenance: { notification: { kind: 'turn_started' } },
  }));
  const f = await fixtureModel({ capabilities: ['history.window'], ownerResponds: () => true, configure(db) {
    db.threads = { t: summary('t') }; db.details.t = details('t');
    db.history.t = notices;
    const answer = db.answer.bind(db);
    db.answer = call => call.command === 'history.window' && (call.args as { ordinal?: number }).ordinal === undefined
      ? { ok: true, result: JSON.parse(JSON.stringify({ thread_id: 't', revision: 12, total: notices.length, items: notices.slice(1) })) }
      : answer(call);
  } });
  const host = document.createElement('div'); document.body.append(host);
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
  const findDisclosure = () => host.querySelector<HTMLDetailsElement>('details[data-work-group]');
  const label = f.model.t.value('work.summary.notification', { n: '1+' });
  const heading = domPublication(host, () => {
    const summary = findDisclosure()?.querySelector('summary');
    return summary?.getAttribute('aria-label')?.includes(label) === true && summary.textContent?.includes(label) === true;
  });
  let admitted: ReturnType<typeof domPublication> | undefined;
  try {
    act(() => render(<App context={context}/>, host));
    await heading.promise;
    const disclosure = findDisclosure()!;
    admitted = domPublication(host, () => findDisclosure()?.querySelector('.conversation-row[data-node="admitted"] .work-element-row__content')?.textContent === 'Turn started');
    act(() => {
      disclosure.open = true;
      disclosure.dispatchEvent(new Event('toggle'));
    });
    await admitted.promise;
    expect([...findDisclosure()!.querySelectorAll('.conversation-row[data-node]')].map(row => row.getAttribute('data-node'))).toEqual(['admitted']);
  } finally { heading.dispose(); admitted?.dispose(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});


it('shows the saved settings effect only on the notification that owns it', async () => {
 const nodes = [true, undefined].map((ended, index) => ({
  node_id: `settings-${index}`, kind: 'notification', selection: { ordinal: index },
  provenance: { notification: { kind: 'thread_settings_changed', changed_fields: ['cwd'],
    ...(ended === true ? { agent_background_ended: true } : {}) } },
  items: typedText('Untrusted notification body'),
 }));
 const f = await fixtureModel({ lang: 'ja', capabilities: ['history.window'], ownerResponds: () => true, configure(db) {
  db.threads = { t: summary('t') }; db.details.t = details('t');
  const base = db.answer.bind(db);
  db.answer = call => call.command === 'history.window'
    ? { ok: true, result: { thread_id: 't', revision: 1, total: nodes.length, items: nodes } } : base(call);
 } });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
 const group = () => host.querySelector<HTMLDetailsElement>('[data-work-group]');
 const content = (i: number) => host.querySelector(`[data-node="settings-${i}"] .work-element-row__content`);
 const heading = domPublication(host, () => !!group());
 try {
  act(() => render(<App context={context} />, host));
  await heading.promise;
  const rows = domPublication(host, () => !!content(0) && !!content(1));
  try {
   act(() => { group()!.open = true; group()!.dispatchEvent(new Event('toggle')); });
   await rows.promise;
   const effect = f.model.t.value('work.settingsChangedBackgroundEnded');
   expect(content(0)?.textContent).toContain(effect);
   expect(content(1)?.textContent).not.toContain(effect);
   expect(group()?.textContent).not.toContain('Untrusted notification body');
  } finally { rows.dispose(); }
 } finally { heading.dispose(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('words each saved agent session start, which Core sends as an event without text', async () => {
 const starts = [
  { fact: { start: 'fresh' }, ja: 'エージェントのセッションが始まりました', en: 'Agent session started' },
  { fact: { start: 'handoff' }, ja: 'エージェントが新しいセッションで始め直しました', en: 'Agent started over in a new session' },
  { fact: {}, ja: 'エージェントの新しいセッションが始まりました', en: 'New agent session started' },
 ];
 const input = starts.map(({ fact }, ordinal) => ({
  node_id: `session-start-${ordinal}`, kind: 'event', selection: { ordinal }, items: [],
  provenance: { created_at: '2027-01-01T00:00:00Z', notification: { kind: 'agent_session_started_fresh', ...fact } },
 }));
 const f = await fixtureModel({ lang: 'ja', capabilities: ['history.window'], ownerResponds: () => true, configure(db) {
  db.threads = { t: summary('t') }; db.details.t = details('t');
  const base = db.answer.bind(db);
  db.answer = call => call.command === 'history.window'
    ? { ok: true, result: { thread_id: 't', revision: 1, total: input.length, items: input } } : base(call);
 } });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({read:()=>null,write:()=>{}}, [{name:'console',themes:[{name:'light'}]}])), updatePrefs:()=>{}, designs:[], submitToken:async()=>false };
 const group = () => host.querySelector<HTMLDetailsElement>('[data-work-group]');
 const words = () => starts.map((_, i) => group()?.querySelector(`[data-node="session-start-${i}"] .work-element-row__content`)?.textContent);
 const worded = (lang: 'ja' | 'en') => domPublication(host, () => group()?.open === true && starts.every((start, i) => words()[i] === start[lang]));
 const summaryOfGroup = () => group()?.querySelector<HTMLElement>('summary[data-work-heading]');
 const heading = domPublication(host, () => !!summaryOfGroup()), japanese = worded('ja'), english = worded('en');
 try {
  act(() => render(<App context={context}/>, host));
  await heading.promise;
  expect(group()!.open).toBe(false);
  act(() => summaryOfGroup()!.click());
  await japanese.promise;
  act(() => { f.model.lang.value = 'en'; });
  await english.promise;
 } finally { heading.dispose(); japanese.dispose(); english.dispose(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('shows the saved reply recovery wait using the existing sender title or the plain fallback', async () => {
 const title = 'お弁当の手配';
 const input = [
  { thread_id: 'asked' }, { thread_id: 'missing-asked' }, { thread_id: 'invalid-asked', run_id: 'extra' },
 ].map((fact, ordinal) => ({
  node_id: `reply-recovery-${ordinal}`, kind: 'event', selection: { ordinal },
  provenance: { created_at: '2026-12-30T00:00:00Z', notification: { kind: 'reply_recovery_wait', ...fact } },
  items: typedText('Untrusted reply recovery body'),
 }));
 const askedTitleRead = (call: { command: string; args?: unknown }) =>
  call.command === 'thread.get' && (call.args as { thread_id: string } | undefined)?.thread_id === 'asked';
 const f = await fixtureModel({ lang: 'ja', capabilities: ['history.window'], ownerResponds: call => !askedTitleRead(call), configure(db) {
  db.threads = { t: summary('t') };
  db.details = { t: details('t') };
  const base = db.answer.bind(db);
  db.answer = call => call.command === 'history.window'
    ? { ok: true, result: { thread_id: 't', revision: 1, total: input.length, items: input } } : base(call);
 } });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({read:()=>null,write:()=>{}}, [{name:'console',themes:[{name:'light'}]}])), updatePrefs:()=>{}, designs:[], submitToken:async()=>false };
 const group = () => host.querySelector<HTMLDetailsElement>('[data-work-group]');
 const row = (i: number) => host.querySelector(`[data-node="reply-recovery-${i}"] .work-element-row`);
 const content = (i: number) => row(i)?.querySelector('.work-element-row__content')?.textContent;
 const t = f.model.t.value;
 const count = t('work.summary.notification', { n: 2 });
 const heading = domPublication(host, () => group()?.querySelector('summary')?.textContent?.includes(count) === true);
 const generic = domPublication(host, () => content(0) === t('work.replyRecoveryWait') && content(1) === t('work.replyRecoveryWait'));
 const named = domPublication(host, () => content(0) === t('work.replyRecoveryWaitNamed', { title }));
 const asked = f.t.request('thread.get', askedTitleRead);
 try {
  act(() => render(<App context={context}/>, host));
  await heading.promise;
  act(() => { group()!.open = true; group()!.dispatchEvent(new Event('toggle')); });
  await generic.promise;
  const call = await asked;
  act(() => f.t.ok(call.id, details('asked', { title })));
  await named.promise;
  expect(content(1)).toBe(t('work.replyRecoveryWait'));
  expect(group()?.querySelectorAll('.work-element-row')).toHaveLength(2);
  expect(row(2)).toBeNull();
  expect(group()?.querySelector('.step-group-list a, .step-group-list button')).toBeNull();
  expect(group()?.textContent).not.toContain('Untrusted reply recovery body');
  const titleReads = f.t.calls('thread.get').map(call => (call.args as { thread_id: string }).thread_id);
  expect(titleReads).not.toContain('invalid-asked');
 } finally { heading.dispose(); generic.dispose(); named.dispose(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});
