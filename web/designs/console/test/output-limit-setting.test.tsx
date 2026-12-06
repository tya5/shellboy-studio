import { backToConnections, openConnection } from "./connection-navigation";
// @vitest-environment happy-dom
import "@preact/signals";
import { afterEach, expect, it } from 'vitest';
import { act } from 'preact/test-utils';
import { render } from '../../../test/mounted-render';
import { signal } from '@preact/signals-core';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { fieldOf } from "../../../ui-core/src/config";

import { mount as mountDesign } from '..';
import { idleScheduler } from '../../../test-support/manual-scheduler';

const mount: typeof mountDesign = (target, context) => mountDesign(target, { ...context, scheduler: idleScheduler });
import { App } from '../screens/App';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { DESIGNS } from '../../registry';
import type { Prefs } from '../../../ui-core/src';

let dispose: (() => void) | undefined;
afterEach(()=>{dispose?.();document.body.replaceChildren();});

it.each(['responses','chat_completions','anthropic_messages'])('shows unset and configured existing maximum output tokens for %s',async api=>{
 const values={connections:{blank:{api,base_url:'https://example.invalid/v1'},configured:{api,max_tokens:4096,base_url:'https://example.invalid/v1'}}};
 const m=await fixtureModel({route:'settings',section:'connections',capabilities:['config.edit'],configure(db){const before=db.answer.bind(db);db.answer=c=>c.command==='config.get'?{ok:true,result:{loaded:{values},file:{present:true,valid:true,content_hash:'synthetic',values},differs:false}}:before(c);}});
 const root=document.createElement('div');document.body.append(root);const prefs=signal<Prefs>({design:'console',theme:'console',lang:'en',weights:{cached:0.1,output:5}});
 // Mount the same presentation as the application, with a controlled transport only.
 const unmount=mount(root,{model:m.model,designs:DESIGNS,prefs,setPrefs:()=>{},submitToken:async()=>true});dispose=()=>{unmount();m.model.dispose();};
 await act(async()=>settle(m.t,m.db));
 const input = () => root.querySelector<HTMLInputElement>('[data-setting-id="connections.blank.max_tokens"] input, [data-setting-id="connections.configured.max_tokens"] input');
 expect(input()).toBeNull();
 openConnection(root, 'blank');
 expect(input()?.value).toBe('');
 backToConnections(root, m.model.t.value);
 openConnection(root, 'configured');
 expect(input()?.value).toBe('4096');
 expect(root.textContent).toContain('Anthropic Messages');
 expect(m.t.calls('config.set')).toHaveLength(0);expect(m.t.calls('connection.test')).toHaveLength(0);
});

it('focuses a pending connection setting request after SettingsView mounts its target',async()=>{
 const values={connections:{proxy:{api:'responses',base_url:'https://example.invalid/v1',max_tokens:4096}}};
 const m=await fixtureModel({route:'settings',section:'general',capabilities:['config.edit'],configure(db){const before=db.answer.bind(db);db.answer=c=>c.command==='config.get'?{ok:true,result:{loaded:{values},file:{present:true,valid:true,content_hash:'synthetic',values}}}:before(c);}});
 const root=document.createElement('div');document.body.append(root);const prefs=signal<Prefs>({design:'console',theme:'console',lang:'en',weights:{cached:0.1,output:5}});
 const unmount=mount(root,{model:m.model,designs:DESIGNS,prefs,setPrefs:()=>{},submitToken:async()=>true});dispose=()=>{unmount();m.model.dispose();};
 await act(async()=>settle(m.t,m.db));
 await act(async()=>m.model.navigateToSettingFocus({view:'settings',section:'connections'},'connections.proxy.max_tokens'));
 const target=root.querySelector<HTMLInputElement>('[data-setting-id="connections.proxy.max_tokens"] input');
 expect(target).not.toBeNull();expect(document.activeElement).toBe(target);
});

it.each(['read-only', 'temporarily disabled'] as const)('consumes the reveal when its %s destination is mounted', async state => {
 const name = 'alpha.prod';
 const id = fieldOf(["connections", name, "request_timeout_ms"]);
 const values = { connections: { alpha: { api: 'responses' }, [name]: { api: 'responses', request_timeout_ms: 4096 } } };
 let valid = state !== 'read-only';
 let saved = false;
 const m = await fixtureModel({ route: 'settings', section: 'general', capabilities: ['config.edit'], configure(db) {
  const before = db.answer.bind(db);
  db.answer = call => call.command === 'config.get' ? { ok: true, result: { loaded: { values }, file: { present: true, valid, content_hash: saved ? 'saved' : String(valid), values } } } : before(call);
 } });
 const root = document.createElement('div'); document.body.append(root);
 const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang: 'en', weights: { cached: 0.1, output: 5 } });
 const unmount = mount(root, { model: m.model, designs: DESIGNS, prefs, setPrefs: () => {}, submitToken: async () => true });
 dispose = () => { unmount(); m.model.dispose(); };
 await act(async () => settle(m.t, m.db));
 let save: Promise<void> | undefined;
 let held: ReturnType<typeof m.t.calls>[number] | undefined;
 if (valid) {
  const saving = m.t.request('config.set', call => (call.args as { changes: { field: string; value: unknown }[] }).changes.some(change => change.field === fieldOf(['connections', name, 'max_tokens']) && change.value === 8192));
  const path = ['connections', name, 'max_tokens'];
  save = m.model.config.saveField(path, '8192', 'int', m.model.config.connectionAdmission('edit', name, path).intent);
  held = await saving;
  m.db.answered.add(held.id);
 }
 await act(async () => m.model.navigateToSettingFocus({ view: 'settings', section: 'connections' }, id));
 const target = () => [...root.querySelectorAll<HTMLElement>('details[open] [data-setting-id]')].find(el => el.dataset.settingId === id);
 expect(target()).toBeDefined();
 expect(target()?.querySelector('input:not(:disabled)')).toBeNull();
 const tr = m.model.t.value;
 const back = [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === tr('panel.backToTab', { tab: tr('set.section.connections') }))!;
 back.focus();
 if (held) {
  await act(async () => { m.t.ok(held.id, { written: true, content_hash: 'saved', restart_required: false, changes: [] }); await save; saved = true; m.t.push({ t: 'changed', thread_ids: [], list: false, config_changed: true }); await settle(m.t, m.db); });
 } else {
  valid = true;
  await act(async () => { m.t.push({ t: 'changed', thread_ids: [], list: false, config_changed: true }); await settle(m.t, m.db); });
 }
 expect(target()?.querySelector('input:not(:disabled)')).toBeTruthy();
 expect(document.activeElement).toBe(back);
});

it.each(['responses','chat_completions','anthropic_messages'])('saves only max_tokens and reopens configured then unset for %s',async api=>{
 let value:number|undefined;
 const extra={provider_flag:true};
 const values=()=>({connections:{proxy:{api,base_url:'https://example.invalid/v1',extra_body:extra,...(value===undefined?{}:{max_tokens:value})}}});
 const m=await fixtureModel({route:'settings',section:'connections',capabilities:['config.edit'],configure(db){const before=db.answer.bind(db);db.answer=c=>{
  if(c.command==='config.get')return {ok:true,result:{loaded:{values:values()},file:{present:true,valid:true,content_hash:String(value),values:values()},differs:false}};
  if(c.command==='config.set'){const changes=(c.args as {changes:{field:string,value?:number}[]}).changes;expect(changes).toHaveLength(1);expect(changes[0]!.field).toBe('connections.proxy.max_tokens');value=changes[0]!.value;return {ok:true,result:{written:true,content_hash:String(value),restart_required:true,changes:[]}};}
  return before(c);
 }} });
 dispose=()=>m.model.dispose();await settle(m.t,m.db);
 const c=m.model.config;
 void c.saveField(['connections','proxy','max_tokens'],'4096','int',c.connectionAdmission('edit','proxy',['connections','proxy','max_tokens']).intent);await settle(m.t,m.db);
 void c.configChanged();await settle(m.t,m.db);
 expect(m.t.calls('config.set')).toHaveLength(1);expect(c.read.value.value?.file.values).toEqual(values());
 m.model.navigate({view:'inbox'});m.model.navigate({view:'settings',section:'connections'});await settle(m.t,m.db);
 expect((c.read.value.value?.file.values?.connections as ReturnType<typeof values>['connections']).proxy.max_tokens).toBe(4096);
 void c.saveField(['connections','proxy','max_tokens'],'','int',c.connectionAdmission('edit','proxy',['connections','proxy','max_tokens']).intent);await settle(m.t,m.db);
 void c.configChanged();await settle(m.t,m.db);
 expect(m.t.calls('config.set')).toHaveLength(2);expect(value).toBeUndefined();expect(values().connections.proxy.extra_body).toEqual(extra);
 expect(m.t.calls('connection.test')).toHaveLength(0);
});

it('retains owner validation and refuses malformed integers without automatic writes',async()=>{
 const m=await fixtureModel({route:'settings',section:'connections',capabilities:['config.edit'],configure(db){const before=db.answer.bind(db);db.answer=c=>{
  if(c.command==='config.get')return {ok:true,result:{loaded:{values:{connections:{proxy:{api:'responses',max_tokens:16}}}},file:{present:true,valid:true,content_hash:'synthetic',values:{connections:{proxy:{api:'responses',max_tokens:16}}}}}};
  if(c.command==='config.set')return {ok:false,code:'invalid_request',message:'Owner rejected maximum output tokens'};
  return before(c);
 }} });dispose=()=>m.model.dispose();await settle(m.t,m.db);
 const c=m.model.config;await c.saveField(['connections','proxy','max_tokens'],'1.5','int',c.connectionAdmission('edit','proxy',['connections','proxy','max_tokens']).intent);expect(m.t.calls('config.set')).toHaveLength(0);
 void c.saveField(['connections','proxy','max_tokens'],'32','int',c.connectionAdmission('edit','proxy',['connections','proxy','max_tokens']).intent);await settle(m.t,m.db);
 expect(c.fieldError.value?.reason).toBe('Owner rejected maximum output tokens');expect(m.t.calls('config.set')).toHaveLength(1);
 expect(m.t.calls('message.reply')).toHaveLength(0);expect(m.t.calls('thread.send')).toHaveLength(0);
});


it.each([null, 'thread_override'] as const)('uses only the saved source (%s) for the output limit setting',async source=>{
 const r=await fixtureModel({route:'conversation',threadId:'lead',capabilities:['history.window','thread.settings'],configure(db){
  db.details.lead!.max_tokens=4096;
  db.history.lead=[{node_id:'saved-output-limit',kind:'assistant_response',selection:{ordinal:0},provenance:{attempt_id:'00000000-0000-4000-8000-000000000741',kind:'assistant_response',created_at:'2026-11-23T00:00:00Z',source_revision:1,output_limit:{stop:true,sent_max_tokens:4096,source,connection:'mock'}},items:[]}];
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:r.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:DESIGNS,submitToken:async()=>true};
 const unmount=mount(host,{model:r.model,designs:DESIGNS,prefs:context.prefs,setPrefs:()=>{},submitToken:async()=>true});
 dispose=()=>{unmount();r.model.dispose();r.data.stop();};
 await act(async()=>settle(r.t,r.db));
 const action=[...host.querySelectorAll('button')].find(button=>button.textContent==='Open output limit setting');
 expect(host.textContent).toContain('The output reached the maximum token limit (4.1k).');
 expect(host.querySelector('[title="The output reached the maximum token limit (4,096)."]')).not.toBeNull();
 if (source === null) expect(action).toBeUndefined();
 else {
  expect(action).toBeDefined();
  await act(async()=>{action!.click();await settle(r.t,r.db);});
  const row=host.querySelector<HTMLElement>('[data-setting-id="thread.max_tokens"]');
  expect(r.model.panelTab.value).toBe('settings');
  expect(row?.dataset.highlighted).toBe('true');
  expect(row?.contains(document.activeElement)).toBe(true);
 }
 expect(r.t.calls('thread.set')).toHaveLength(0);
});
