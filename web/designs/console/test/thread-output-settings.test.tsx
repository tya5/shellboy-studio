// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { render } from '../../../test/mounted-render';
import { domPublication } from '../../../test-support/dom-publication';
import { signalArrival } from '../../../test-support/signal-arrival';
import { expect,it } from 'vitest';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { App } from '../screens/App';
import { ThreadSettingsPanel } from '../screens/ThreadSettingsPanel';
import { details } from '../../../data/test/harness';
it.each([true,false])('shows inherited output in Thread Settings with capability=%s',async capable=>{
 const r=await fixtureModel({capabilities:capable?['thread.settings']:[],configure(db){db.details.lead!.max_tokens=null;db.details.lead!.effective_max_tokens=8192;}});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:r.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 try{
  await act(async()=>{render(<App context={context}/>,host);r.model.setPanelTab('thread');await settle(r.t,r.db);});
  const row=host.querySelector('[data-setting-id="thread.max_tokens"]')!;
  expect(row.textContent).not.toContain('Default');
  expect(row.querySelector('[title="8,192"]')?.textContent).toBe('8.19k');
  expect(row.querySelector('button')?.getAttribute('aria-disabled')).toBe(capable ? null : 'true');
  if(capable){
   act(()=>row.querySelector('button')!.click());
   const input=row.querySelector('input')!;
   expect(input.value).toBe('8192');
   act(()=>{input.value='4096';input.dispatchEvent(new Event('input',{bubbles:true}));});
   await act(async()=>{[...row.querySelectorAll('button')].find(b=>b.textContent==='Save')!.click();await settle(r.t,r.db);});
  }
  expect(r.t.calls('thread.set').map(call=>call.args)).toEqual(capable?[{thread_id:'lead',max_tokens:'4096'}]:[]);
 }finally{render(null,host);host.remove();r.model.dispose();r.data.stop();}
});

it.each([["not_sent", "未送信"], [undefined, "Unsent"]] as const)("shows a detail-only Thread title (%s)", async (title_fallback, label) => {
 const r = await fixtureModel({ lang: "ja", ownerResponds: () => true });
 const host = document.body.appendChild(document.createElement("div"));
 const detail = details("detail-only", { title: "Unsent", title_fallback });
 try {
  act(() => render(<ThreadSettingsPanel model={r.model} details={detail} saved={{ ...detail, detail_revision: 0 }} readOnly />, host));
  await domPublication(host, () => !!host.querySelector('[data-setting-id="thread.title"]')).promise;
  expect(host.querySelector('[data-setting-id="thread.title"]')?.textContent).toContain(label);
 } finally { render(null, host); host.remove(); r.model.dispose(); r.data.stop(); }
});

it('routes readback to the existing editor and sends an explicit title reset only from Rename', async () => {
 const r = await fixtureModel({capabilities:['thread.settings'], configure(db) {
  db.threads.lead = { ...db.threads.lead!, title: 'Saved title' };
  Object.assign(db.details.lead!, { title:'Saved title', connection:'proxy', model:'fixture-model', effort:'high' });
 }});
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = {model:r.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),updatePrefs:()=>{},designs:[],submitToken:async()=>false};
 const row = (field: string) => host.querySelector(`[data-setting-id="thread.${field}"]`)!;
 const copy = r.model.t.value;
 const titleWrites = () => r.t.calls('thread.set').filter(({args}) => {
  const target = args as { thread_id?: string; title?: string };
  return target.thread_id === 'lead' && 'title' in target;
 });
 const rename = () => host.querySelector<HTMLInputElement>(`dialog[open] input[aria-label="${copy('sheet.rename.field')}"]`);
 try {
  await act(async () => { render(<App context={context}/>,host); r.model.setPanelTab('thread'); await settle(r.t,r.db); });
  for (const [field, fact] of [['title','Saved title'],['connection','proxy'],['model','fixture-model'],['effort','high']] as const) {
   expect(row(field).textContent).toContain(fact);
   expect(row(field).querySelector('input,select')).toBeNull();
  }
  await act(async () => row('model').querySelector('button')!.click());
  expect(host.querySelector(`[role="dialog"][aria-label="${copy('model.change')}"] input`)).not.toBeNull();
  expect(titleWrites()).toHaveLength(0);
  act(() => r.model.closeModelPicker());
  await act(async () => row('title').querySelector('button')!.click());
  const reset = [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(b => b.textContent === copy('header.resetTitle'))!;
  expect(rename()?.value).toBe('Saved title');
  // The Thread first; Cancel, Reset and Apply stand in the footer in that order (Studio 660).
  expect(host.querySelector('dialog[open] [data-sheet-body] [data-sheet-part="facts"]')?.textContent).toContain('Saved title');
  expect([...host.querySelectorAll<HTMLButtonElement>('dialog[open] [data-sheet-actions] button')].filter(b => !b.hidden).map(b => b.textContent)).toEqual([copy('core.cancel'), copy('header.resetTitle'), copy('sheet.apply')]);
  expect(titleWrites()).toHaveLength(0);
  act(() => reset.click());
  expect(titleWrites().map(call => call.args)).toEqual([{thread_id:'lead', title:''}]);
  const pending = titleWrites()[0]!;
  r.db.answered.add(pending.id);
  expect(rename()?.value).toBe('Saved title');
  expect(reset.getAttribute("aria-disabled")).toBe("true");
  expect(row('title').textContent).toContain('Saved title');
  const accepted = { ...r.db.details.lead!, detail_revision: 2, title:'Automatic title derived from the first message' };
  await act(async () => { r.t.ok(pending.id,accepted); });
  await act(async () => {
   r.db.details.lead = accepted;
   r.db.threads.lead = { ...r.db.threads.lead!, title: accepted.title, detail_revision: accepted.detail_revision };
   r.t.push({ t:'changed',thread_ids:['lead'],list:false,config_changed:false });
   await settle(r.t,r.db);
  });
  expect(rename()).toBeNull();
  expect(row('title').textContent).toContain(accepted.title);
  expect(row('title').textContent).not.toContain('Saved title');
 } finally { render(null,host); host.remove(); r.model.dispose(); r.data.stop(); }
});

it.each([
 ['composer', 'click', false], ['panel', 'Enter', false], ['panel', 'effort', true],
] as const)('opens from %s and admits %s during refresh (conflict: %s)', async (entry, activation, conflict) => {
 let holdDetails = false;
 const r = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['config.edit', 'thread.settings'],
  ownerResponds: call => call.command !== 'thread.set' && (!holdDetails || call.command !== 'thread.get'),
  configure(db) {
   Object.assign(db.details.lead!, { connection: 'proxy', model: 'mock-large' });
   const answer = db.answer.bind(db);
   db.answer = call => {
    return call.command === 'config.get' ? { ok: true, result: {
    loaded: { values: { connections: { proxy: { kind: 'http', definition_id: 'proxy-definition' } } } },
   } } : answer(call);
   };
  },
 });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model:r.model, prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])), updatePrefs:()=>{}, designs:[], submitToken:async()=>false };
 const chip = () => host.querySelector<HTMLButtonElement>('.composer-root .model-picker-anchor > button')!;
 const choice = () => [...host.querySelectorAll<HTMLButtonElement>('.model-picker-list button')].find(button => button.getAttribute('aria-label') === 'proxy / mock-small');
 const trigger = () => entry === 'composer' ? chip() : host.querySelector<HTMLButtonElement>('[data-setting-id="thread.model"] button')!;
 try {
  const initial = domPublication(host, () => chip()?.textContent.includes('mock-large') === true && !!trigger());
  await act(async () => { render(<App context={context}/>,host); r.model.setPanelTab('thread'); });
  await initial.promise;
  expect(trigger()).not.toBeNull();
  holdDetails = true;
  const refresh = r.t.request('thread.get', () => true);
  await act(async () => { r.t.push({ t:'changed', thread_ids:['lead'], list:false, config_changed:false }); });
  const pending = await refresh;
  const listed = domPublication(host, () => choice() !== undefined);
  await act(async () => { trigger().click(); });
  await listed.promise;
  const row = choice()!;
  expect(row.getAttribute('aria-disabled')).toBeNull();
  const submit = conflict ? undefined : r.t.request('thread.set', () => true);
  await act(async () => {
   if (activation === 'click') {
    row.click();
    row.click(); // A second activation must not queue another write.
   } else if (activation === 'effort') {
    [...host.querySelectorAll<HTMLButtonElement>('.model-picker button')].find(button => button.textContent === 'high')!.click();
   } else {
    const search = host.querySelector<HTMLInputElement>('.model-picker input')!;
    search.value = 'mock-small';
    search.dispatchEvent(new Event('input', { bubbles:true }));
    search.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', bubbles:true }));
   }
  });
  expect(r.t.calls('thread.set')).toHaveLength(0);
  expect(chip().textContent).toContain('mock-large');
  holdDetails = false;
  if (conflict) r.db.details.lead = { ...r.db.details.lead!, connection:'other' };
  else if (activation === 'click') r.db.details.lead = { ...r.db.details.lead!, model:'mock-refreshed' };
  expect(row.getAttribute('aria-disabled')).toBe('true');
  const refused = conflict ? domPublication(host, () => host.textContent?.includes(r.model.t.value('config.targetExpired')) === true) : undefined;
  await act(async () => { r.t.ok(pending.id, r.db.details.lead!); });
  if (refused) {
   await refused.promise;
   expect(r.t.calls('thread.set')).toHaveLength(0);
   return;
  }
  const saving = (await submit)!;
  const changed = domPublication(host, () => chip()?.textContent.includes('mock-small') === true);
  expect(saving.args).toMatchObject({ thread_id: 'lead', model: 'mock-small' });
  r.db.details.lead = { ...r.db.details.lead!, model: 'mock-small' };
  await act(async () => {
   r.t.ok(saving.id, r.db.details.lead!);
   r.t.push({ t:'changed', thread_ids:['lead'], list:false, config_changed:false });
  });
  await changed.promise;
  expect(r.t.calls('thread.set')).toHaveLength(1);
 } finally { render(null,host); host.remove(); r.model.dispose(); r.data.stop(); }
});

it('retains the accepted Settings values without a support notice while the refresh is held', async () => {
 const r = await fixtureModel({ route:'conversation', threadId:'lead', capabilities:['history.window','thread.settings'], ownerResponds:()=>true,
  configure(db) {
   db.threads.lead = { ...db.threads.lead!, detail_revision:1, title:'Accepted title' };
   db.details.lead = { ...db.details.lead!, detail_revision:1, title:'Accepted title', max_tokens:8192 };
  },
 });
 const host = document.body.appendChild(document.createElement('div'));
 const context: DesignContext = { model:r.model, prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])), updatePrefs:()=>{}, designs:[], submitToken:async()=>false };
 const row = (field: string) => host.querySelector(`[data-setting-id="thread.${field}"]`);
 const title = () => row('title')?.textContent;
 const t = r.model.t.value;
 const named = (root: ParentNode | null, label: string) => [...root?.querySelectorAll<HTMLButtonElement>('button') ?? []]
  .find(button => (button.getAttribute('aria-label') ?? button.textContent) === label);
 const change = () => named(row('max_tokens'), t('threadSettings.changeNamed', {field:t('config.conn.max_tokens')}));
 const enabled = (button: HTMLButtonElement | undefined) => !!button && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
 try {
  const ready = domPublication(host, () => title()?.includes('Accepted title') === true && enabled(change()));
  await act(async () => { render(<App context={context}/>,host); r.model.setPanelTab('thread'); });
  await ready.promise;
  const matchesLead = (call: {args?: unknown}) => (call.args as {thread_id?:string})?.thread_id === 'lead';
  const maxTokens = (call: {args?: unknown}, value: string) => matchesLead(call) && (call.args as {max_tokens?:string}).max_tokens === value;
  const resetTitle = (call: {args?: unknown}) => matchesLead(call) && (call.args as {title?:string}).title === '';
  const writes = (match: (call: {args?: unknown}) => boolean) => r.t.calls('thread.set').filter(match);
  const undoTokens = (call: {args?: unknown}) => maxTokens(call, '8192');
  const saveDraft = (call: {args?: unknown}) => maxTokens(call, '4096');
  const undo = () => named(row('max_tokens'), t('config.undo'));
  const publishTokens = async (id: number, max_tokens: number, detail_revision: number) => {
   r.db.threads.lead = { ...r.db.threads.lead!, detail_revision };
   r.db.details.lead = { ...r.db.details.lead!, max_tokens, detail_revision };
   await act(async () => { r.t.ok(id,r.db.details.lead!); r.t.push({ t:'changed',thread_ids:['lead'],list:false,config_changed:false }); });
  };
  const initialSave = r.t.request('thread.set', call => maxTokens(call, '6144'));
  const undoOffered = domPublication(host, () => enabled(undo()));
  act(() => change()!.click());
  await act(async () => {
   const input = row('max_tokens')!.querySelector('input')!;
   input.value = '6144';
   input.dispatchEvent(new Event('input', { bubbles:true }));
  });
  act(() => named(row('max_tokens'), t('threadSettings.save'))!.click());
  await publishTokens((await initialSave).id,6144,2);
  await undoOffered.promise;

  const request = r.t.request('thread.get', call => (call.args as {thread_id?:string}).thread_id === 'lead');
  await act(async () => { r.t.push({ t:'changed', thread_ids:['lead'], list:false, config_changed:false }); await request; });
  const held = await request;
  expect(title()).toContain('Accepted title');
  expect(enabled(change())).toBe(true);
  const reason = change()!.getAttribute('aria-describedby');
  expect((reason && document.getElementById(reason)?.textContent) ?? '').not.toContain(r.model.t.value('threadSettings.unavailable'));
  expect(row('max_tokens')?.textContent).not.toContain(r.model.t.value('threadSettings.unavailable'));
  act(() => undo()!.click());
  expect(row('max_tokens')?.querySelector('[role=alert]')?.textContent).toContain(t('threadSettings.saveNotReady'));
  expect(enabled(undo())).toBe(true);
  expect(writes(undoTokens)).toHaveLength(0);
  act(() => change()!.click());
  const input = row('max_tokens')!.querySelector('input')!;
  expect(input.value).toBe('6144');
  await act(async () => {
   input.value = '4096';
   input.dispatchEvent(new Event('input', { bubbles:true }));
   named(row('max_tokens'), t('threadSettings.save'))!.click();
  });
  expect(writes(saveDraft)).toHaveLength(0);
  expect(row('max_tokens')!.querySelector('input')?.value).toBe('4096');
  expect(row('max_tokens')?.querySelector('[role=alert]')?.textContent).toContain(t('threadSettings.saveNotReady'));
  act(() => named(row('max_tokens'), t('threadSettings.cancel'))!.click());
  act(() => named(row('title'), t('threadSettings.changeNamed', {field:t('threadSettings.title')}))!.click());
  const rename = host.querySelector('dialog[open]');
  expect(rename?.querySelector('input')?.value).toBe('Accepted title');
  await act(async () => { named(rename,t('header.resetTitle'))!.click(); });
  expect(rename?.querySelector('[role=alert]')?.textContent).toContain(t('threadSettings.saveNotReady'));
  expect(rename?.querySelector('input')?.value).toBe('Accepted title');
  expect(writes(resetTitle)).toHaveLength(0);
  // The held detail read settles; the title row keeps the summary's title, which this detail cannot change.
  const replaced = signalArrival(() => r.model.binding.value?.handle?.captureSavedSettings()?.isCurrent() ? true : undefined);
  r.db.details.lead = { ...r.db.details.lead!, title:'Replacement title' };
  await act(async () => { r.t.ok(held.id,r.db.details.lead!); await replaced.promise; });
  expect(title()).toContain('Accepted title');
  expect(enabled(change())).toBe(true);
  expect(writes(undoTokens)).toHaveLength(0);
  expect(writes(saveDraft)).toHaveLength(0);
  expect(writes(resetTitle)).toHaveLength(0);
  expect(enabled(undo())).toBe(true);
  const freshReset = r.t.request('thread.set', resetTitle);
  const renameClosed = domPublication(host, () => !host.querySelector('dialog[open]'));
  act(() => named(rename,t('header.resetTitle'))!.click());
  await act(async () => { r.t.ok((await freshReset).id,r.db.details.lead!); });
  await renameClosed.promise;
  expect(writes(resetTitle)).toHaveLength(1);
  const retry = r.t.request('thread.set', undoTokens);
  act(() => undo()!.click());
  const issued = await retry;
  const restored = domPublication(host, () => enabled(change()));
  await publishTokens(issued.id,8192,3);
  await restored.promise;
  expect(writes(undoTokens)).toHaveLength(1);
  act(() => change()!.click());
  expect(row('max_tokens')!.querySelector('input')?.value).toBe('8192');
 } finally { render(null,host); host.remove(); r.model.dispose(); r.data.stop(); }
});
