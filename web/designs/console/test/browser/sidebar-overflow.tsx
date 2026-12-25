// Fixture for sidebar-overflow.mjs: the real Console mount on a fixture owner plus an enrolled owner, so every left-sidebar part kind renders
// (thread-tools, thread-list with many rows, awaiting, remote-thread-list, and a synthetic App). Only the bridge HTTP endpoints are stubbed.
import { signal } from '@preact/signals-core';
import '@preact/signals';
import { mount } from '../../index';
import { DESIGNS } from '../../../registry';
import { loadPrefs } from '../../../../ui-core/src';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { OwnerSwitch } from '../../../../ui-core/src/owner-switch';
import { summary, details, respondAsOwner } from '../../../../data/test/harness';
import { createLayoutFiles } from '../../../../app/layout-files';
import { admitConsoleLayout } from '../../layout';
import defaultLayout from '../../layout/default.json';

const q = new URLSearchParams(location.search);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const app = { part: 'app', name: 'usage-monitor-artifact', threadId: 'lead', params: {}, height: 'regular' };
const parts = [{ part: 'awaiting' }, { part: 'thread-tools' }, { part: 'thread-list' }, { part: 'remote-thread-list' }];
const layouts: Record<string, unknown[]> = { first: [app, ...parts], trailing: [...parts, app] };
const name = q.get('layout') ?? 'first';
const f: any = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['history.window'], lang: 'en', configure(db: any) {
  db.history.lead = [{ node_id: 'u1', kind: 'user', selection: { ordinal: 0 }, items: [{ kind: 'text', item_identity: 'u1', text: 'Hello', text_complete: true }] }];
  db.work.lead = []; db.historyRevisions.lead = 1;
  db.threads = { lead: summary('lead', { title: 'Studio worker', state: 'idle', activity: 'idle' }),
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, summary(`t${i}`, { title: `Archive thread ${i + 1}`, state: 'idle', activity: 'idle' })])) };
  for (const id of Object.keys(db.threads)) db.details[id] = details(id);
} });
const { model, t } = f;
respondAsOwner(t, f.db, (call: any) => call.command !== 'message.send' && !call.command.startsWith('apps.'));
const ownerAnswer = t.onOwnerCall;
t.onOwnerCall = (call: any) => {
  if (call.command === 'apps.availability') return queueMicrotask(() => t.ok(call.id, { installed: call.args.name === app.name }));
  if (call.command === 'apps.open' && call.args.embedded_thread) return queueMicrotask(() => t.ok(call.id, { name: call.args.name, title: 'Usage monitor', thread: call.args.embedded_thread, url: `/a/${'c'.repeat(32)}/index.html`, params: {}, page: false }));
  if (call.command.startsWith('apps.')) return queueMicrotask(() => t.ok(call.id, {}));
  ownerAnswer(call);
};
const endpoint = 'https://enrolled.example';
const ready = (page: object) => ({ owner: endpoint, state: 'ready', page });
const owners = new OwnerSwitch(f.data.retainedBudget, async (path: string, args: any) => {
  if (path === 'changes') return args.cursor ? new Promise(() => {}) : ready({cursor:'baseline',reset:false,reconcile:false,thread_ids:[]});
  if (path === 'thread-list') return ready({ limit: 50, filters: {}, items: [{ thread_id: 'remote-1', title: 'Enrolled Thread', state: 'active', has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true }] });
  if (path === 'history') return ready({ thread_id: args.thread_id, revision: 1, total: 0, items: [] });
});
owners.follow(endpoint);
owners.enableAwaiting(owners.remote.peek()!);
owners.session.peek()!.data.trackThreadList();
const REV = 'f'.repeat(64);
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url === '/layout-files') return new Response(JSON.stringify({ witness: REV }));
  if (url === '/layout-files/witness') return new Response(JSON.stringify({ version: 1, regions: { ...defaultLayout.regions, leftSidebar: layouts[name] } }), { headers: { etag: `"${REV}"` } });
  return realFetch(input, init);
}) as any;
const prefs = signal({ ...loadPrefs({ read: () => null, write: () => {} }, DESIGNS), lang: 'en', ...(q.get('mode') ? { theme: q.get('mode') } : {}) });
const updatePrefs = (change: import("../../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...change(prefs.value as import("../../../../ui-core/src/prefs").Prefs) }; };
const layoutFiles = createLayoutFiles(undefined, (layoutFile: any) => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);
(window as any).witness = {
  ready() { return !!document.querySelector('.status'); },
  async setup() { await layoutFiles.select('witness', REV); await sleep(1500); return `layout=${layoutFiles.selected.peek() ?? 'default'}`; },
};
mount(document.querySelector('#app')!, { model, owners, designs: DESIGNS, prefs, updatePrefs, layoutFiles, submitToken: async () => false } as any);
