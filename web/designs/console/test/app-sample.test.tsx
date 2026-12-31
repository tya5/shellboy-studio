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

/** The Inbox with one answerable question whose saved body has a sample paragraph and a mention in a sentence. */
async function inbox(pathBrowse?: 'remote_owner') {
  const question = pendingReply('look', 'lead', { kind: 'name', name: 'human' }, 'Switch the screen?');
  question.answer_schema = { type: 'object', required: ['look'], properties: { look: { type: 'string', title: 'Look', oneOf: [{ const: 'a', title: 'Keep' }, { const: 'b', title: 'Switch' }] } } };
  const fixture = await fixtureModel({ route: 'inbox', realPending: true, pathBrowse, configure: db => { db.replies = [question]; },
    ownerResponds: call => call.command !== 'history.read' && !call.command.startsWith('apps.') });
  const { model, t } = fixture;
  const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang: 'en', weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const host = document.body.appendChild(document.createElement('div'));
  const read = t.request('history.read', call => (call.args as { node_id?: string }).node_id === 'look');
  act(() => render(<HeldInbox model={model} context={context} />, host));
  const words = (key: Parameters<typeof model.t.value>[0]) => model.t.value(key);
  const button = (key: Parameters<typeof model.t.value>[0]) => [...host.querySelectorAll('button')].find(item => (item.querySelector('[data-icon-label]') ?? item.childNodes[0])?.textContent?.trim() === words(key));
  const frame = () => host.querySelector<HTMLIFrameElement>('iframe[title="Release board"]');
  const box = () => host.querySelector('.question-sample-box')!.textContent!;
  const asked = (command: string, key: string, value: string) => t.request(command, call => (call.args as Record<string, unknown>)[key] === value);
  /** Whether `folder` is looked up from now on. */
  const lookups = (folder = 'release-24') => {
    const from = t.calls('apps.link.resolve').length;
    return { get sent() { return t.calls('apps.link.resolve').slice(from).some(call => (call.args as { folder?: string }).folder === folder); } };
  };
  const back = (instance = 'i1') => act(() => { t.open(); t.push({ t: 'hello', bridge_version: '0.0.1', enrolled_owner: null, data_dir: '/temp/owner-a',
    owner: { state: 'connected', info: { protocol_version: 5, instance_id: instance, operation_epoch: 'epoch-1', capabilities: ['history.window', 'events.named_request_fence'] } } }); });
  const end = () => { act(() => render(null, host)); host.remove(); model.dispose(); fixture.data.stop(); };
  const call = await read;
  await act(async () => { t.okRaw(call.id, { node_id: 'look', kind: 'user', text }); });
  return { ...fixture, host, words, button, frame, box, asked, lookups, back, end };
}

/** Presses `action` and shows the sample's page of session `letter`. */
async function shown(at: Awaited<ReturnType<typeof inbox>>, action: () => HTMLElement | undefined, letter: string) {
  const { t, asked, frame, host } = at;
  const resolve = asked('apps.link.resolve', 'folder', 'release-24'), open = asked('apps.open', 'embedded_thread', 'lead');
  act(() => action()!.click());
  const r = await resolve; act(() => t.ok(r.id, { name: 'release', folder_key: 'k' }));
  const o = await open; act(() => t.ok(o.id, page(letter)));
  await until(host, () => frame()?.getAttribute('src') === page(letter).url);
  return o;
}

it('runs the sample only after the person chose its question, and a mention in a sentence never', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    const mention = at.lookups('other');
    const before = at.lookups();
    await act(async () => {});
    expect(before.sent).toBe(false);
    const open = await shown(at, () => at.button('artifact.openApp'), 'a');
    // The bridge admits the folder the link resolved to, not just its name.
    expect(open.args).toMatchObject({ name: 'release', embedded_thread: 'lead', folder_key: 'k' });
    expect(mention.sent).toBe(false);
  } finally { at.end(); }
});

it('keeps an ended page and launches again only on Reopen, also when the connection drops while reopening', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    await shown(at, () => at.button('artifact.openApp'), 'a');
    act(() => at.t.drop());
    const after = at.lookups();
    at.back();
    await until(at.host, () => !!at.button('apps.reopenTab'));
    expect(at.frame()?.getAttribute('src')).toBe(page('a').url);
    expect(after.sent).toBe(false);
    act(() => at.button('apps.reopenTab')!.click());
    await until(at.host, () => at.button('apps.reopenTab')?.getAttribute('aria-busy') === 'true');
    act(() => at.t.drop());
    const later = at.lookups();
    at.back('i1');
    await until(at.host, () => !!at.button('apps.reopenTab') && at.button('apps.reopenTab')!.getAttribute('aria-busy') !== 'true');
    expect(at.frame()?.getAttribute('src')).toBe(page('a').url);
    await act(async () => {});
    expect(later.sent).toBe(false);
    await shown(at, () => at.button('apps.reopenTab'), 'b');
    expect(at.button('apps.reopenTab')).toBeUndefined();
  } finally { at.end(); }
});

it('retires the shown session when the question is answered and leaves the open Inbox', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    await shown(at, () => at.button('artifact.openApp'), 'a');
    const retire = at.asked('apps.embedded.retire', 'session', session('a'));
    await act(async () => { at.host.querySelectorAll<HTMLElement>('.choice-list-option')[1]!.click(); });
    await act(async () => { at.host.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); });
    // Core no longer lists the answered question.
    at.db.replies = [];
    act(() => at.t.push({ t: 'changed', thread_ids: ['lead'], list: true, config_changed: false }));
    await until(at.host, () => !at.host.querySelector('.question-sample'));
    expect((await retire).args).toEqual({ name: 'release', thread: 'lead', session: session('a') });
  } finally { at.end(); }
});

it('offers Retry for a registration that moved between lookup and open, keeps it over a lost connection, and none for an App of another Thread', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    const resolve = at.asked('apps.link.resolve', 'folder', 'release-24'), moved = at.asked('apps.open', 'folder_key', 'k');
    act(() => at.button('artifact.openApp')!.click());
    const found = await resolve;
    act(() => at.t.ok(found.id, { name: 'release', folder_key: 'k' }));
    const refused = await moved;
    act(() => at.t.ownerError(refused.id, 'app_link_expired'));
    await until(at.host, () => !!at.button('action.retry'));
    expect(at.box()).toContain(at.words('apps.linkMissing'));
    // A refusal stays over a lost connection; only the press asks again.
    act(() => at.t.drop());
    const after = at.lookups();
    at.back();
    await act(async () => {});
    expect(at.button('action.retry')).toBeDefined();
    expect(after.sent).toBe(false);
    const again = at.asked('apps.link.resolve', 'folder', 'release-24'), open = at.asked('apps.open', 'embedded_thread', 'lead');
    act(() => at.button('action.retry')!.click());
    const second = await again;
    act(() => at.t.ok(second.id, { name: 'release', folder_key: 'k' }));
    const launch = await open;
    act(() => at.t.ownerError(launch.id, 'app_scope'));
    await until(at.host, () => !at.box().includes(at.words('apps.standaloneLoading')));
    expect(at.box()).toContain(at.words('apps.linkMissing'));
    expect(at.button('action.retry')).toBeUndefined();
    expect(at.frame()).toBeNull();
  } finally { at.end(); }
});

it('launches again with the next connection while no page was shown, and retires a launch that answers after its card', async () => {
  const at = await inbox();
  try {
    await until(at.host, () => !!at.button('artifact.openApp'));
    const resolve = at.asked('apps.link.resolve', 'folder', 'release-24'), open = at.asked('apps.open', 'embedded_thread', 'lead');
    act(() => at.button('artifact.openApp')!.click());
    const found = await resolve;
    act(() => at.t.ok(found.id, { name: 'release', folder_key: 'k' }));
    await open;
    act(() => at.t.drop());
    expect(at.box()).toContain(at.words('apps.standaloneLoading'));
    const again = at.asked('apps.link.resolve', 'folder', 'release-24'), relaunch = at.asked('apps.open', 'embedded_thread', 'lead');
    at.back();
    const second = await again;
    act(() => at.t.ok(second.id, { name: 'release', folder_key: 'k' }));
    const late = await relaunch;
    const retire = at.asked('apps.embedded.retire', 'session', session('c'));
    act(() => render(null, at.host));
    act(() => at.t.ok(late.id, page('c')));
    expect((await retire).args).toEqual({ name: 'release', thread: 'lead', session: session('c') });
  } finally { at.end(); }
});

it("shows another Studio's question's App name as text that opens nothing", async () => {
  const at = await inbox('remote_owner');
  try {
    await until(at.host, () => !!at.host.querySelector('.question-sample'));
    const name = at.host.querySelector<HTMLElement>('.question-sample-name')!;
    expect(name.textContent).toContain('Release board');
    expect(name.querySelector('button')).toBeNull();
    expect(at.box()).toContain(at.words('artifact.noPreview'));
    const press = at.lookups();
    await act(async () => { name.click(); });
    expect(press.sent).toBe(false);
  } finally { at.end(); }
});
