// The real Console and App relay on a replaceable, synthetic owner.
import { domPublication } from '../../../../test-support/dom-publication';
import { signal } from '@preact/signals-core';
import { mount, mountStandalone } from '../../index';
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
const compact = new URLSearchParams(location.search).has('compact');
const quiet = { ...app, name: 'no-subscription' };
const record = new ArrangementRecord(() => sessionStorage);
record.write('/temp/owner-a', oneColumn(['lead', 'broken', 'hold'], 'lead'));
const { t, model, db } = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en', arrangementRecord: record,
  ownerResponds: call => !call.command.startsWith('apps.') && call.command !== 'thread.get', configure(db) {
    db.threads.lead = summary('lead', { title: 'Search history', activity: 'idle', awaiting_named_count: 0, awaiting_named_count_exact: true });
    db.threads.broken = summary('broken', { title: 'Review query path', activity: 'running' });
  } });
let page = 0;
let standalone = false;
const answerOwner = t.onOwnerCall!;
t.onOwnerCall = call => {
  const args = call.args as { name?: string; embedded_thread?: string };
  if (call.command === 'apps.availability') return queueMicrotask(() => t.ok(call.id, { installed: true }));

  if (call.command === 'apps.open') {
    const demo = args.name === app.name;
    const key = demo ? (++page).toString(16).padStart(32, '0') : 'b'.repeat(32);
    return queueMicrotask(() => t.ok(call.id, { name: args.name, thread: args.embedded_thread ?? 'lead', title: args.embedded_thread ? (demo ? 'On screen' : 'Quiet app') : 'Own page',
      url: `/a/${key}/index.html`, session: key, params: {}, labels: [], page: !args.embedded_thread }));
  }
  if (standalone && call.command === 'thread.get') return queueMicrotask(() => t.ok(call.id, details('lead')));
  if (call.command === 'apps.call') return queueMicrotask(() => t.ok(call.id, { ok: true, result: {} }));
  if (call.command.startsWith('apps.')) return queueMicrotask(() => t.ok(call.id, {}));
  answerOwner(call);
};
const revision = 'f'.repeat(64);
const fetchReal = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  if (input === '/layout-files') return Promise.resolve(Response.json({ witness: revision }));
  if (input === '/layout-files/witness') return Promise.resolve(Response.json({ version: 1,
    regions: { ...defaultLayout.regions, ...(compact
      ? { rightSidebar: [app, ...defaultLayout.regions.rightSidebar] }
      : { leftSidebar: [app, quiet, ...defaultLayout.regions.leftSidebar] }) } }, { headers: { etag: `"${revision}"` } }));
  return fetchReal(input, init);
};
const prefs = signal<Prefs>({ ...loadPrefs({ read: () => null, write: () => {} }, DESIGNS), lang: 'en' as const });
const updatePrefs: DesignContext['updatePrefs'] = change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; };
const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);

const events: { page: string; document?: string; sample?: boolean; screen?: { state: string; thread_id?: string; awaiting?: { count: number } } }[] = [];
window.addEventListener('message', event => {
  if (event.origin !== 'null') return;
  const packet = event.data?.screenWitness;
  if (!packet) return;
  events.push(packet);
  window.dispatchEvent(new Event('app-screen-witness'));
});
type Packet = (typeof events)[number];
function visible(match: (event: Packet) => boolean, after = 0): Promise<Packet> {
  return new Promise(resolve => {
    const accept = () => {
      const found = events.slice(after).find(match);
      if (!found) return;
      window.removeEventListener('app-screen-witness', accept);
      resolve(found);
    };
    window.addEventListener('app-screen-witness', accept);
    accept();
  });
}
const frame = () => document.querySelector<HTMLIFrameElement>('iframe[title="On screen"]');
const witness = {
  events, visible,
  ownPage() {
    standalone = true;
    unmount();
    mountStandalone(host, context, { name: app.name, query: '' });
  },
  dom(match: () => boolean) {
    const publication = domPublication(document.body, match);
    return publication.promise.finally(publication.dispose);
  },
  sample(throwing = false) {
    const next = visible(event => event.sample === true, events.length);
    const target = frame() ?? document.querySelector<HTMLIFrameElement>('iframe[title="Own page"]');
    target!.contentWindow!.postMessage({ sampleScreen: true, throwing }, '*');
    return next;
  },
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
  reconnect(instance = 'i1', directory = '/temp/owner-a') {
    if (!t.isOpen) t.open();
    t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', data_dir: directory,
      owner: { state: 'connected', info: { instance_id: instance, protocol_version: 5, capabilities: ['history.window'] } } });
  },
  deleteCurrent() { model.onThreadSetDeleted(['broken']); },
  holdRead(thread: string) {
    return t.request('thread.get', call => (call.args as { thread_id?: string }).thread_id === thread).then(call => call.id);
  },
  answer(id: number, thread: string, title: string) { t.ok(id, details(thread, { title })); },
  successor() {
    record.write('/temp/owner-b', oneColumn(['lead', 'hold'], 'hold'));
    db.threads.hold = summary('hold', { title: 'Replacement review', activity: 'idle' });
    witness.reconnect('i2', '/temp/owner-b');
  },
};
Object.assign(window, { witness });
window.dispatchEvent(new Event('screen-witness-ready'));
const host = document.querySelector('#app')! as HTMLElement;
const context: DesignContext = { model, designs: DESIGNS, prefs, updatePrefs, layoutFiles, submitToken: async () => false };
// The fixture mounts Console directly, without the browser entrypoint's router.
if (compact) window.addEventListener('hashchange', () => {
  if (location.hash === '#/conversation/broken') witness.local();
});
const unmount = mount(host, context);
await layoutFiles.select('witness', revision);
