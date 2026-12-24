// @ts-ignore -- node built-in, no Node types in the browser build
import { readFileSync } from 'node:fs';
// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { expect,it,vi } from 'vitest';
import { App } from '../screens/App';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { connected, summary, details, settle } from '../../../data/test/harness';
import { signalArrival } from '../../../test-support/signal-arrival';
it('retains the production footer across disconnect, loading, and reconnect parent changes',async()=>{
 const f=await fixtureModel({capabilities:['history.window'], ownerResponds: () => true}),host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:f.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:[],submitToken:async()=>false};
 const published = signalArrival(() => f.model.selectedRow.value?.summary.thread_id === 'lead' ? true : undefined);
 try{
  await act(async () => { render(<App context={context}/>, host); await published.promise; });
  const footer = host.querySelector('.conversation-status')!;
  expect(footer).not.toBeNull();
  for(const state of ['not_started','running','completed','not_started'] as const){
   const updated = signalArrival(() => f.model.selectedRow.value?.summary.state === state ? true : undefined);
   try { await act(async()=>{
    f.db.threads.lead=summary('lead',{state,activity:state==='running'?'tools':state});
    f.db.details.lead=details('lead',{state,activity:state==='running'?'tools':state});
    f.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:true});
    await updated.promise;
   }); } finally { updated.dispose(); }
   expect(host.querySelector('.conversation-status')).toBe(footer);
  }
  const removed:Node[]=[];const observer=new MutationObserver(records=>{for(const record of records)removed.push(...record.removedNodes);});observer.observe(host,{childList:true,subtree:true});
  act(() => f.t.drop());
  expect(host.querySelector('.conversation-status')).toBe(footer);expect(footer.isConnected).toBe(true);
  act(() => f.t.open());
  expect(host.querySelector('.conversation-status')).toBe(footer);
  await act(async () => { f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', owner: connected }); });
  expect(f.model.connection.value).toBe('connected');
  expect(host.querySelector('.conversation-status')).toBe(footer);expect(host.querySelectorAll('.conversation-status')).toHaveLength(1);
  observer.disconnect();expect(removed.some(node=>node===footer||node.contains(footer))).toBe(false);
 }finally{published.dispose();render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it('uses the existing conversation gutter tokens without changing footer height',()=>{
 const css=readFileSync('designs/console/system/layout.css','utf8');
 // Equal specificity: the phone override must be the last matching declaration.
 const gutters=[...css.matchAll(/\.conversation-column-chrome > \.conversation-line\{width:auto;margin-inline:var\(--(space-\d+)\)\}|\.conversation-column-chrome > \.conversation-line\{margin-inline:var\(--(space-\d+)\)\}/g)];
 expect(gutters.map(rule=>rule[1]??rule[2])).toEqual(['space-24','space-12']);
 // #572: one footer rhythm. The band's inline edges are the dock's gutter, and the gap above the composer is the dock's bottom token.
 const dock=[...css.matchAll(/(?:^|\n)\s*\.dock\{[^}]*padding:0 var\(--(space-\d+)\) var\(--(space-\d+)\)\}/g)];
 expect(dock.map(rule=>[rule[1],rule[2]])).toEqual([['space-24','space-16'],['space-12','space-12']]);
 const top=[...css.matchAll(/\.conversation-column-chrome > \.dock\{padding-block-start:var\(--(space-\d+)\)\}/g)];
 expect(top.map(rule=>rule[1])).toEqual(dock.map(rule=>rule[2]));
 expect(gutters.map(rule=>rule[1]??rule[2])).toEqual(dock.map(rule=>rule[1]));
 const rows=readFileSync('designs/console/system/components/ConversationRow/style.css','utf8');
 expect(rows).toContain('height:calc(var(--size-conversation-character) + 2 * var(--space-8))');
 // #547: one leading lane for the plain (whole-row button) and the action variant, so the character and the
 // text start keep one x. The gutter selector names the shared class, never an element or variant.
 expect(rows).toMatch(/\.conversation-line>\.conversation-line-lead\{[^}]*flex:none[^}]*inline-size:var\(--size-conversation-character\)/);
 // #569: one trailing open lane, fixed width, glyph centred, for the whole-row button's bare icon and the action variant's button.
 expect(rows).toMatch(/\.conversation-line>\.conversation-line-open\{[^}]*place-items:center[^}]*inline-size:var\(--size-control\)/);
 const rules=[...rows.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(rule=>({selector:rule[1]!.trim(),body:rule[2]!}));
 const variantSelectors=rules.filter(rule=>/(^|[\s>,])(button|div)\.conversation-line|data-row-variant/.test(rule.selector));
 expect(variantSelectors.filter(rule=>/padding|margin|gap|inline-size|width|left|inset/.test(rule.body)).map(rule=>rule.selector)).toEqual([]);
 expect(rules.filter(rule=>/conversation-line-lead|conversation-line-character/.test(rule.selector)&&/padding|margin/.test(rule.body)).map(rule=>rule.selector)).toEqual([]);
 expect(gutters.every(rule=>rule[0].startsWith('.conversation-column-chrome > .conversation-line{'))).toBe(true);
});

// Studio 558 test 7: the held row, the Work tab's Pending rows and the pending part of its badge are one count
// from the Thread's one Work projection, connected or not, on a partial cut and after a failed re-read.
it.each(['connected', 'disconnected-retained', 'partial', 'failed'] as const)('shows one held count everywhere: %s', async scenario => {
 const original = ResizeObserver;
 vi.stubGlobal('ResizeObserver', class extends original {
  constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
  override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
 });
 const held = [0, 1].map(n => ({ kind: 'message', id: `held-${n}`, message_id: `held-${n}`, thread_id: 'lead', state: 'held', excerpt: `Held ${n}` }));
 const turns = Array.from({ length: scenario === 'partial' ? 199 : 0 }, (_, n) => ({ kind: 'turn', id: `turn-${n}`, thread_id: 'lead', run_id: 'run-1', state: 'done' }));
 const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['history.window'], ownerResponds: () => true, configure(db) {
  db.threads.lead = summary('lead', { ...db.threads.lead, state: 'waiting', activity: 'waiting' });
  db.work.lead = [...held, ...turns];
 } });
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
 const t = f.model.t.value;
 try {
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 1280 });
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  vi.unstubAllGlobals();
  if (scenario === 'disconnected-retained') act(() => f.t.drop());
  if (scenario === 'failed') {
   const answer = f.db.answer.bind(f.db);
   f.db.answer = call => call.command === 'status' ? { ok: false, code: 'internal', message: 'read failed' } : answer(call);
   await act(async () => { f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false }); await settle(f.t, f.db); });
  }
  const section = host.querySelector<HTMLElement>(`#panel-page-work section[aria-label="${t('panel.liveWork')}"]`)!;
  const heldCount = host.querySelector('[data-conversation-row="held"] [data-stable-value=count]')?.textContent;
  const workCount = section.querySelector('.sect-count')?.textContent;
  const badge = host.querySelector('[data-panel-tab="work"] .panel-tab-count-slot .panel-tab-count')?.textContent;
  const expected = scenario === 'partial' ? '2+' : '2';
  expect([heldCount, workCount, badge]).toEqual([expected, expected, expected]);
  // A retained cut is stale after a disconnect or a failed re-read, never unavailable (Section README:17).
  expect(section.dataset.sectionState).toBe(scenario === 'connected' || scenario === 'partial' ? 'ready' : 'stale');
 } finally { vi.unstubAllGlobals(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

// Studio 585: the Work tab lists held messages in send order (oldest on top, the next to be delivered),
// and the held row shows the newest, from the one projection, though Core's page is newest activity first.
it('lists held messages oldest first in Work and shows the newest in the held row', async () => {
 const original = ResizeObserver;
 vi.stubGlobal('ResizeObserver', class extends original {
  constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
  override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
 });
 const message = (n: number, created_at: string) => ({ kind: 'message', id: `held-${n}`, message_id: `held-${n}`, thread_id: 'lead', state: 'held', excerpt: `Held message ${n}`, created_at });
 const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['history.window'], ownerResponds: () => true, configure(db) {
  db.threads.lead = summary('lead', { ...db.threads.lead, state: 'waiting', activity: 'waiting' });
  // Core's Work page order: latest activity first.
  db.work.lead = [message(3, '2026-12-19T09:00:03+00:00'), message(1, '2026-12-19T09:00:01+00:00'), message(2, '2026-12-19T09:00:02+00:00')];
  for (const n of [1, 2, 3]) db.bodies[`held-${n}`] = `Held message ${n}`;
 } });
 const host = document.createElement('div'); document.body.append(host);
 const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
 try {
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 1280 });
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  vi.unstubAllGlobals();
  const section = host.querySelector<HTMLElement>(`#panel-page-work section[aria-label="${f.model.t.value('panel.liveWork')}"]`)!;
  const text = section.textContent ?? '';
  const at = [1, 2, 3].map(n => text.indexOf(`Held message ${n}`));
  expect(at.every(position => position >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(host.querySelector('[data-conversation-row="held"] [data-status-description]')?.textContent).toBe('Held message 3');
 } finally { vi.unstubAllGlobals(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
