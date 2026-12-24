// Fixture for app-heading.mjs (Studio #577): the real Console mount on a fixture owner, with a synthetic App placed last in the left
// sidebar through the real layout-file client. Only the bridge HTTP endpoints are stubbed.
import { signal } from '@preact/signals-core';
import '@preact/signals';
import { mount } from '../../index';
import { DESIGNS } from '../../../registry';
import { loadPrefs } from '../../../../ui-core/src';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { summary, details, respondAsOwner } from '../../../../data/test/harness';
import { createLayoutFiles } from '../../../../app/layout-files';
import { customThemes } from '../../../../app/custom-themes';
import { admitConsoleLayout } from '../../layout';
import defaultLayout from '../../layout/default.json';

const q = new URLSearchParams(location.search);
const lang = (q.get('lang') ?? 'en') as 'en' | 'ja';
document.documentElement.lang = lang; // the real shell sets this (web/app/main.ts)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const app = { part: 'app', name: 'usage-monitor-artifact', threadId: 'lead', params: {}, height: 'regular' };
const f: any = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['history.window'], lang, configure(db: any) {
  db.history.lead = [{ node_id: 'u1', kind: 'user', selection: { ordinal: 0 }, items: [{ kind: 'text', item_identity: 'u1', text: 'Hello', text_complete: true }] }];
  db.work.lead = []; db.historyRevisions.lead = 1;
  db.threads = { lead: summary('lead', { title: 'Studio worker', state: 'idle', activity: 'idle' }),
    docs: summary('docs', { title: 'Release notes draft', state: 'idle', activity: 'idle' }),
    mail: summary('mail', { title: 'Mail triage', state: 'idle', activity: 'idle' }) };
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
const REV = 'e'.repeat(64);
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url === '/themes') return new Response(JSON.stringify({}));
  if (url === '/layout-files') return new Response(JSON.stringify({ witness: REV }));
  if (url === '/layout-files/witness') return new Response(JSON.stringify({ version: 1, regions: { ...defaultLayout.regions, leftSidebar: [{ part: 'awaiting' }, { part: 'thread-tools' }, { part: 'thread-list' }, { part: 'remote-thread-list' }, app] } }), { headers: { etag: `"${REV}"` } });
  return realFetch(input, init);
}) as any;
const prefs = signal({ ...loadPrefs({ read: () => null, write: () => {} }, DESIGNS), lang, ...(q.get('mode') ? { theme: q.get('mode') } : {}) });
const updatePrefs = (change: import("../../../../ui-core/src/prefs").PrefChange) => { prefs.value = { ...prefs.value, ...change(prefs.value as import("../../../../ui-core/src/prefs").Prefs) }; };
const themes = customThemes(document.documentElement, prefs as any, updatePrefs);
const layoutFiles = createLayoutFiles(undefined, (layoutFile: any) => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);
(window as any).witness = {
  ready() { return !!document.querySelector('.status'); },
  async setup() { await layoutFiles.select('witness', REV); await sleep(1500); return `frames=${document.querySelectorAll('iframe').length}`; },
};
mount(document.querySelector('#app')!, { model, designs: DESIGNS, prefs, updatePrefs, customThemes: themes, layoutFiles, submitToken: async () => false } as any);
