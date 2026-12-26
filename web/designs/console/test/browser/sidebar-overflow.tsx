// Fixture for sidebar-overflow.mjs and sidebar-levels.mjs: the real Console mount on a fixture owner plus an enrolled owner that reads trees,
// so every left-sidebar part kind renders (thread-tools, thread-list with many rows and a parent with children, awaiting, remote-thread-list
// with a parent and children, and a synthetic App). Only the bridge HTTP endpoints are stubbed. `witness.down()` makes the enrolled
// Studio unreachable, so its state mark shows over accepted rows.
import { signal } from '@preact/signals-core';
import '@preact/signals';
import { mount } from '../../index';
import { DESIGNS } from '../../../registry';
import { loadPrefs } from '../../../../ui-core/src';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { OwnerSwitch } from '../../../../ui-core/src/owner-switch';
import { summary, details, respondAsOwner } from '../../../../data/test/harness';
import { enrolledTreeHeader } from '../../../../data/src/enrolled-tree-wire';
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
  db.threads = { lead: summary('lead', { title: 'Studio worker', state: 'idle', activity: 'idle', awaiting_named_count: 2 }),
    c1: summary('c1', { title: 'Child review', parent_thread_id: 'lead', state: 'idle', activity: 'idle' }),
    c2: summary('c2', { title: 'Child checks', parent_thread_id: 'lead', state: 'running', activity: 'running' }),
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, summary(`t${i}`, { title: `Archive thread ${i + 1}`, state: 'idle', activity: 'idle' })])) };
  for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  // The fake owner has no awaiting filter; answer Needs you's read like Core does.
  const answer = db.answer.bind(db);
  db.answer = (call: any) => call.command === 'thread.list' && call.args?.awaiting === 'human'
    ? { ok: true, result: { items: Object.values(db.threads).filter((row: any) => (row.awaiting_named_count ?? 0) > 0) } } : answer(call);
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
const remote = (id: string, title: string, extra: object = {}) => ({ thread_id: id, title, state: 'idle', activity: 'idle', updated_at: '2026-11-07T10:00:00+00:00', has_children: false,
  awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true, ...extra });
const roots = [remote('remote-1', 'Enrolled parent', { has_children: true, awaiting_named_count: 1 }), remote('remote-2', 'Enrolled Thread')];
const children = [remote('remote-c1', 'Enrolled child', { parent_thread_id: 'remote-1' }), remote('remote-c2', 'Enrolled child two', { parent_thread_id: 'remote-1', state: 'running', activity: 'running' })];
let goDown = () => {};
const down = new Promise<void>(resolve => { goDown = resolve; });
let isDown = false;
down.then(() => { isDown = true; });
// Like the relay, the long poll answers within its 10 s budget with no change, until the Studio goes down.
const longPoll = () => isDown ? undefined : Promise.race([down.then(() => undefined), sleep(5000).then(() => isDown ? undefined : ready({ cursor: 'baseline', reset: false, reconcile: false, thread_ids: [] }))]);
const owners = new OwnerSwitch(f.data.retainedBudget, async (path: string, args: any) => {
  if (path === 'changes') return args.cursor ? longPoll() : { ...ready({cursor:'baseline',reset:false,reconcile:false,thread_ids:[]}), [enrolledTreeHeader]: true };
  if (path === 'thread-tree') return args.kind === 'roots' ? ready({ ...args, items: roots }) : args.kind === 'children' ? ready({ ...args, items: args.parent_thread_id === 'remote-1' ? children : [] })
    : ready({ ...args, total: args.parent_thread_id === 'remote-1' ? args.count === 'running' ? 1 : 2 : 0 });
  if (path === 'thread-list') return ready({ limit: 50, filters: {}, items: [roots[0]] });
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
  down() { goDown(); },
  async setup() { await layoutFiles.select('witness', REV); await sleep(1500); return `layout=${layoutFiles.selected.peek() ?? 'default'}`; },
};
mount(document.querySelector('#app')!, { model, owners, designs: DESIGNS, prefs, updatePrefs, layoutFiles, submitToken: async () => false } as any);
