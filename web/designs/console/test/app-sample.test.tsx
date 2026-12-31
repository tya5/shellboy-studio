// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { pendingReply } from '../../../data/test/harness';
import { domPublication } from '../../../test-support/dom-publication';
import type { DesignContext, Prefs } from '../../../ui-core/src';
import { DESIGNS } from '../../registry';
import { HeldInbox } from './held-inbox';

const session = (letter: string) => letter.repeat(32);
const page = (letter: string, thread = 'lead') => ({ name: 'release', title: 'Release board', thread, url: `/a/${session(letter)}/index.html`, params: {}, page: false });
const text = 'Switch the screen?\n\n[Release board](shellboy-app:release-24)\n\nSee [the other board](shellboy-app:other) too.';

async function until(host: HTMLElement, published: () => boolean) {
  const shown = domPublication(host, published);
  try { await shown.promise; } finally { shown.dispose(); }
}

/** The Inbox with one question whose saved body has a sample paragraph and a mention in a sentence. */
async function inbox() {
  const question = pendingReply('look', 'lead', { kind: 'name', name: 'human' }, 'Switch the screen?');
  const fixture = await fixtureModel({ route: 'inbox', realPending: true, configure: db => { db.replies = [question]; },
    ownerResponds: call => call.command !== 'history.read' && !call.command.startsWith('apps.') });
  const { model, t } = fixture;
  const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang: 'en', weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const host = document.body.appendChild(document.createElement('div'));
  const read = t.request('history.read', call => (call.args as { node_id?: string }).node_id === 'look');
  act(() => render(<HeldInbox model={model} context={context} />, host));
  const words = (key: Parameters<typeof model.t.value>[0]) => model.t.value(key);
  const button = (key: Parameters<typeof model.t.value>[0]) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === words(key));
  const frame = () => host.querySelector<HTMLIFrameElement>('iframe[title="Release board"]');
  const asked = (command: string, key: string, value: string) => t.request(command, call => (call.args as Record<string, unknown>)[key] === value);
  const back = (instance = 'i1') => act(() => { t.open(); t.push({ t: 'hello', bridge_version: '0.0.1', enrolled_owner: null, data_dir: '/temp/owner-a',
    owner: { state: 'connected', info: { protocol_version: 5, instance_id: instance, operation_epoch: 'epoch-1', capabilities: ['history.window', 'events.named_request_fence'] } } }); });
  const retired = (letter: string) => t.calls('apps.embedded.retire').filter(call => (call.args as { session?: string }).session === session(letter)).length;
  const end = () => { act(() => render(null, host)); host.remove(); model.dispose(); fixture.data.stop(); };
  const call = await read;
  await act(async () => { t.okRaw(call.id, { node_id: 'look', kind: 'user', text }); });
  return { ...fixture, host, words, button, frame, asked, back, retired, end };
}

/** Chooses the question and shows the sample's page of session `letter`. */
async function shown(at: Awaited<ReturnType<typeof inbox>>, letter: string) {
  const { t, asked, frame, host } = at;
  const resolve = asked('apps.link.resolve', 'folder', 'release-24'), open = asked('apps.open', 'embedded_thread', 'lead');
  act(() => at.button('artifact.openApp')!.click());
  const r = await resolve; act(() => t.ok(r.id, { name: "release", folder_key: "k" }));
  const o = await open; act(() => t.ok(o.id, page(letter)));
  await until(host, () => frame()?.getAttribute('src') === page(letter).url);
}

it('runs the sample only after the person chose its question, and a mention in a sentence never', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    expect(at.t.calls().filter(call => call.command.startsWith('apps.'))).toEqual([]);
    await shown(at, 'a');
    expect(at.t.calls('apps.link.resolve').map(call => call.args)).toEqual([{ folder: 'release-24' }]);
    expect(at.t.calls('apps.open').at(-1)!.args).toMatchObject({ name: 'release', embedded_thread: 'lead' });
  } finally { at.end(); }
});

it.each(['connection back first', 'question closed first'])('ends a shown page with one session or none: %s', async order => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    await shown(at, 'a');
    if (order === 'question closed first') {
      act(() => render(null, at.host));
      expect(at.retired('a')).toBe(1);
      act(() => at.t.drop());
      at.back();
      expect(at.t.calls('apps.open')).toHaveLength(1);
      return;
    }
    act(() => at.t.drop());
    at.back();
    // The page stays, ended; the person asks for another launch on its name line.
    await until(at.host, () => !!at.button('apps.reopenTab'));
    expect(at.frame()?.getAttribute('src')).toBe(page('a').url);
    // Its session ended with the connection that launched it (#740); nothing launches by itself.
    expect([at.t.calls('apps.link.resolve').length, at.t.calls('apps.open').length]).toEqual([1, 1]);
    const resolve = at.asked('apps.link.resolve', 'folder', 'release-24'), open = at.asked('apps.open', 'embedded_thread', 'lead');
    await act(async () => { at.button('apps.reopenTab')!.click(); });
    const found = await resolve;
    act(() => at.t.ok(found.id, { name: 'release', folder_key: 'k' }));
    const launch = await open;
    act(() => at.t.ok(launch.id, page('b')));
    await until(at.host, () => at.frame()?.getAttribute('src') === page('b').url && !at.button('apps.reopenTab'));
    act(() => render(null, at.host));
    expect([at.t.calls('apps.open').length, at.retired('b')]).toEqual([2, 1]);
  } finally { at.end(); }
});

it('says an App of another Thread is not found without Retry; a failed launch offers Retry', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    const missing = at.asked('apps.link.resolve', 'folder', 'release-24');
    act(() => at.button('artifact.openApp')!.click());
    const gone = await missing;
    act(() => at.t.ownerError(gone.id, 'unknown_app'));
    await until(at.host, () => !!at.button('action.retry'));
    expect(at.host.querySelector('.question-sample')!.textContent).toContain(at.words('apps.linkMissing'));
    const resolve = at.asked('apps.link.resolve', 'folder', 'release-24'), open = at.asked('apps.open', 'embedded_thread', 'lead');
    act(() => at.button('action.retry')!.click());
    const found = await resolve;
    act(() => at.t.ok(found.id, { name: 'release', folder_key: 'k' }));
    const launch = await open;
    act(() => at.t.ownerError(launch.id, 'app_scope'));
    await until(at.host, () => at.host.querySelector('.question-sample')!.textContent!.includes(at.words('apps.linkMissing')));
    expect(at.button('action.retry')).toBeUndefined();
    expect(at.frame()).toBeNull();
  } finally { at.end(); }
});

it('launches once per connection while no page was shown, and retires a launch that answers after its card', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    const resolve = at.asked('apps.link.resolve', 'folder', 'release-24'), open = at.asked('apps.open', 'embedded_thread', 'lead');
    act(() => at.button('artifact.openApp')!.click());
    const found = await resolve;
    act(() => at.t.ok(found.id, { name: 'release', folder_key: 'k' }));
    await open;
    act(() => at.t.drop());
    expect(at.host.querySelector('.question-sample')!.textContent).toContain(at.words('apps.standaloneLoading'));
    const again = at.asked('apps.link.resolve', 'folder', 'release-24'), relaunch = at.asked('apps.open', 'embedded_thread', 'lead');
    at.back();
    const second = await again;
    act(() => at.t.ok(second.id, { name: 'release', folder_key: 'k' }));
    const late = await relaunch;
    expect(at.t.calls('apps.open')).toHaveLength(2);
    const retire = at.asked('apps.embedded.retire', 'session', session('c'));
    act(() => render(null, at.host));
    act(() => at.t.ok(late.id, page('c')));
    expect((await retire).args).toEqual({ name: 'release', thread: 'lead', session: session('c') });
  } finally { at.end(); }
});
