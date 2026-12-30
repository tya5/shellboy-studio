// The real Console and App relay on a replaceable, synthetic owner.
import { signal } from '@preact/signals-core';
import { mount } from '../../index';
import { DESIGNS } from '../../../registry';
import { loadPrefs, type DesignContext, type Prefs } from '../../../../ui-core/src';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { details, summary } from '../../../../data/test/harness';
import { ArrangementRecord } from '../../../../ui-core/src/arrangement-record';
import { oneColumn } from '../../../../ui-core/src/arrangement';
import { createLayoutFiles } from '../../../../app/layout-files';
import { admitConsoleLayout } from '../../layout';
import defaultLayout from '../../layout/default.json';

const app = { part: 'app', name: 'screen-demo', threadId: 'lead', height: 'regular', params: {} };
const quiet = { ...app, name: 'no-subscription' };
const record = new ArrangementRecord(() => sessionStorage);
record.write('/temp/owner-a', oneColumn(['lead', 'broken'], 'lead'));
const { t, model, db } = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en', arrangementRecord: record,
  ownerResponds: call => !call.command.startsWith('apps.') && call.command !== 'thread.get', configure(db) {
    db.threads.lead = summary('lead', { title: 'Search history', activity: 'idle', awaiting_named_count: 0, awaiting_named_count_exact: true });
    db.threads.broken = summary('broken', { title: 'Review query path', activity: 'running' });
  } });
const answerOwner = t.onOwnerCall!;
t.onOwnerCall = call => {
  const args = call.args as { name?: string; embedded_thread?: string };
  if (call.command === 'apps.availability') return queueMicrotask(() => t.ok(call.id, { installed: true }));

  if (call.command === 'apps.open') {
    const demo = args.name === app.name;
    const key = demo ? 'a' : 'b';
    return queueMicrotask(() => t.ok(call.id, { name: args.name, thread: args.embedded_thread, title: demo ? 'On screen' : 'Quiet app',
      url: `/a/${key.repeat(32)}/index.html`, params: {}, page: false }));
  }
  if (call.command === 'apps.call') return queueMicrotask(() => t.ok(call.id, { ok: true, result: {} }));
  if (call.command.startsWith('apps.')) return queueMicrotask(() => t.ok(call.id, {}));
  answerOwner(call);
};
const revision = 'f'.repeat(64);
const fetchReal = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  if (input === '/layout-files') return Promise.resolve(Response.json({ witness: revision }));
  if (input === '/layout-files/witness') return Promise.resolve(Response.json({ version: 1,
    regions: { ...defaultLayout.regions, leftSidebar: [app, quiet, ...defaultLayout.regions.leftSidebar] } }, { headers: { etag: `"${revision}"` } }));
  return fetchReal(input, init);
};
const prefs = signal<Prefs>({ ...loadPrefs({ read: () => null, write: () => {} }, DESIGNS), lang: 'en' as const });
const updatePrefs: DesignContext['updatePrefs'] = change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; };
const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);

const events: { page: string; screen?: { state: string; thread_id?: string } }[] = [];
window.addEventListener('message', event => {
  if (event.origin !== 'null' || !event.data?.screenWitness) return;
  events.push(event.data.screenWitness);
  window.dispatchEvent(new Event('app-screen-witness'));
});
function visible(state: string, id?: string) {
  return new Promise<void>(resolve => {
    const since = events.length;
    const accept = () => {
      if (!events.slice(since).some(event => event.screen?.state === state && event.screen.thread_id === id)) return;
      window.removeEventListener('app-screen-witness', accept);
      resolve();
    };
    window.addEventListener('app-screen-witness', accept);
  });
}
const witness = {
  events, visible,
  async admit(id: string) {
    const match = (call: { args?: unknown }) => (call.args as { thread_id?: string }).thread_id === id;
    const read = t.calls('thread.get').filter(match).at(-1) ?? await t.request('thread.get', match);
    t.ok(read.id, { ...details(id), title: `Detail for ${id}` });
  },
  change() {
    db.threads.broken = { ...db.threads.broken!, awaiting_named_count: 2, awaiting_named_count_exact: false };
    t.push({ t: 'changed', thread_ids: ['broken'], list: true, config_changed: false });
  },
  enroll() { model.applyRoute({ view: 'enrolled', threadId: 'lead' }); },
  local() { model.applyRoute({ view: 'conversation', threadId: 'broken' }); },
  drop() { t.drop(); },
  reconnect(instance = 'i1') {
    if (!t.isOpen) t.open();
    t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', data_dir: '/temp/owner-a',
      owner: { state: 'connected', info: { instance_id: instance, protocol_version: 5, capabilities: ['history.window'] } } });
  },
  deleteCurrent() { model.onThreadSetDeleted(['broken']); },
  async holdRefresh() {
    const read = t.request('thread.get', call => (call.args as { thread_id?: string }).thread_id === 'broken');
    t.push({ t: 'changed', thread_ids: ['broken'], list: false, config_changed: false });
    return (await read).id;
  },
  oldReply(id: number) { t.ok(id, details('broken', { title: 'Old owner must not appear' })); },
  successor() {
    db.threads.broken = summary('broken', { title: 'Replacement review', activity: 'idle' });
    witness.reconnect('i2');
  },
};
Object.assign(window, { witness });
mount(document.querySelector('#app')!, { model, designs: DESIGNS, prefs, updatePrefs, layoutFiles, submitToken: async () => false });
await layoutFiles.select('witness', revision);
