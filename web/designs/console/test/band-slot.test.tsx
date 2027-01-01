// @vitest-environment happy-dom
// Studio 552: nothing mounts between the header and the view; the bottom band's slot carries one fact at a time.
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { details, summary } from '../../../data/test/harness';
import { MAX_WATCHED_THREADS } from '../../../data/src/store';
import { formatRoute, parseRoute } from '../../../ui-core/src';
import { domPublication } from '../../../test-support/dom-publication';
import { BandFeedback } from '../../../ui-core/src/band-feedback';
import type { DesignContext, Prefs } from '../../../ui-core/src';
import { App } from '../screens/App';
import { bandNotice } from '../screens/app-connection-state';

type Fixture = Awaited<ReturnType<typeof fixtureModel>>;
/** The legacy route's refused-open state; the fixture owner opens every Thread, so it is assigned here. */
const refuseOpen = (f: Fixture) => {
  const model = f.model as unknown as { selection: { value: { error?: string } } };
  model.selection.value = { ...model.selection.value, error: 'Fixture open refusal' };
};
let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); });

function mountApp(f: Fixture) {
  const host = document.createElement('div');
  document.body.append(host);
  const prefs = signal<Prefs>({ ...loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }]), lang: 'en' });
  const context: DesignContext = { model: f.model, prefs, designs: [], updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; }, submitToken: async () => false };
  const step = async (work: () => void) => { await act(async () => { work(); await settle(f.t, f.db); }); };
  cleanup = () => { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); };
  const slot = () => host.querySelectorAll<HTMLElement>('footer.status [data-band-notice]');
  return { host, step, slot, draw: () => render(<App context={context} />, host) };
}

async function mount(f: Fixture) {
  const app = mountApp(f);
  await app.step(app.draw);
  return app;
}

/** The `.main` children between the header and the one holding `.view`: only top-layer dialogs may sit there. */
function betweenHeaderAndView(host: HTMLElement): string[] {
  const main = host.querySelector('.main')!;
  const children = [...main.children];
  const header = children.findIndex(child => child.matches('header') || !!child.querySelector(':scope > header'));
  const view = children.findIndex(child => child.matches('.view') || !!child.querySelector('.view'));
  expect(header).toBeGreaterThanOrEqual(0);
  expect(view).toBeGreaterThan(header);
  return children.slice(header + 1, view).filter(child => !child.matches('dialog')).map(child => child.outerHTML.slice(0, 80));
}

const launcher = (setup_warning?: string) => ({ phase: 'running', instance_id: 'i1', ready_at_ms: 1, automatic_restart_available: false,
  restarted_after: null, failure: null, studio_log: '/fixture/studio.log', ...(setup_warning ? { setup_warning } : {}) }) as const;

describe('header-to-view invariant and the always-present band slot', () => {
  it('mounts nothing between the header and the view and keeps one slot node in every state', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { host, step, slot } = await mount(f);
    expect(slot()).toHaveLength(1);
    const node = slot()[0];
    const states: [string, () => void][] = [
      ['release', () => f.t.push({ t: 'release_notice', state: { enabled: true, version: 'v9.9.9' } })],
      ['diagnostic', () => f.t.push({ t: 'launcher_diagnostic', message: 'Fixture diagnostic' })],
      ['setup', () => f.t.push({ t: 'launcher_state', state: launcher('Fixture setup warning') })],
      ['action error', () => f.model.bandFeedback.value.claim().settle('Fixture action error')],
      ['open error', () => refuseOpen(f)],
      ['owner down', () => f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } })],
    ];
    expect(betweenHeaderAndView(host)).toEqual([]);
    for (const [name, change] of states) {
      await step(change);
      expect(betweenHeaderAndView(host), name).toEqual([]);
      expect(slot(), name).toHaveLength(1);
      expect(slot()[0], name).toBe(node);
    }
    expect(host.querySelector('.alerts')).toBeNull();
  });

  it('shows a refused open where the Thread would be', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { host, step } = await mount(f);
    await step(() => refuseOpen(f));
    const body = host.querySelector('.view .conversation-column-chrome')!;
    expect(body.textContent).toContain(f.model.t.value('convo.openFailed'));
    expect(body.textContent).toContain("Couldn't read this.");
    expect(host.querySelector('.view .dock')).toBeNull();
  });

  it('keeps the current Thread work visible when opening another Thread without tabs is refused', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en', ownerResponds: () => true, configure(db) {
      db.threads = { lead: summary('lead', { title: 'Attendance' }), other: summary('other', { title: 'Lunch order' }) };
      db.work.lead = [{kind: 'shell', id: 'count-seats', thread_id: 'lead', execution_id: 'count-seats', command_excerpt: 'count-seats', state: 'running', started_at: '2026-12-20T12:00:00Z'}];
      db.shells.lead = [{execution_id: 'count-seats', state: 'running', command_excerpt: 'count-seats'}];
      db.details = { lead: details('lead', { title: 'Attendance' }), other: details('other', { title: 'Lunch order' }) };
    } });
    const { host, draw } = mountApp(f);
    const retained: (() => void)[] = [];
    const when = async (predicate: () => boolean, action?: () => void) => {
      const published = domPublication(host, predicate);
      try { if (action) act(action); await published.promise; } finally { published.dispose(); }
    };
    const workTab = () => host.querySelector<HTMLButtonElement>('aside.details button[data-panel-tab="work"]');
    const work = () => host.querySelector('aside.details [role="tabpanel"]:not([hidden]) [data-panel-row-id="count-seats"]');
    const href = formatRoute({ view: 'conversation', threadId: 'other' });
    const other = () => host.querySelector<HTMLAnchorElement>(`a[id^="thread-link-sidebar-"][href="${href}"]`);
    const previousUrl = location.href;
    const applyLocation = () => f.model.applyRoute(parseRoute(location.hash, history.state));
    window.addEventListener('hashchange', applyLocation);
    try {
      await when(() => !!workTab() && !!other(), draw);
      await when(() => !!work(), () => workTab()!.click());
      // Retained watches fill the real admission limit without opening Conversation tabs.
      for (let i = 1; i < MAX_WATCHED_THREADS; i++) {
        const watch = f.data.observeThread(f.data.threadContext(`watch-${i}`));
        if (!watch.ok) throw new Error(`Could not retain watch ${i}`);
        retained.push(() => watch.value.close());
      }
      const body = () => host.querySelector('.view .conversation-column-chrome');
      await when(() => body()?.textContent?.includes(f.model.t.value('convo.openFailed')) === true, () => other()!.click());
      expect(work()).not.toBeNull();
    } finally {
      window.removeEventListener('hashchange', applyLocation);
      history.replaceState(history.state, '', previousUrl);
      retained.forEach(close => close());
    }
  });

  it('makes the token prompt or the sign-in view the view content once Studio says so, never for a long cut', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { host, step } = await mount(f);
    await step(() => { for (let i = 0; i < 5; i++) f.t.drop(); });
    expect(host.querySelector('.auth-view')).toBeNull();
    expect(host.querySelector('.view .convo')).not.toBeNull();
    await step(() => f.t.refuse('token'));
    const view = host.querySelector('.view')!;
    expect(view.querySelector('.auth-view input[type="password"]')).not.toBeNull();
    expect(view.querySelector('.convo')).toBeNull();
    expect(betweenHeaderAndView(host)).toEqual([]);
    await step(() => f.t.refuse('signedOut'));
    expect(view.querySelector('.auth-view input')).toBeNull();
    expect(view.querySelector('.auth-view strong')?.textContent).toBe(f.model.t.value('owners.signIn'));
    const signIn = view.querySelector('.auth-view a')!;
    expect([signIn.textContent, signIn.getAttribute('href')]).toEqual([f.model.t.value('team.signIn'), '/']);
    await step(() => f.t.open());
    expect(view.querySelector('.auth-view')).toBeNull();
  });
});

describe('band slot priority', () => {
  it('orders action error > setup warning > desktop diagnostic > release', () => {
    const all = { actionError: 'action', setupWarning: 'setup', diagnostic: 'diag', release: 'v1' };
    expect(bandNotice(all)).toEqual({ kind: 'error', text: 'action' });
    expect(bandNotice({ ...all, actionError: undefined })).toEqual({ kind: 'setup', text: 'setup' });
    expect(bandNotice({ diagnostic: 'diag', release: 'v1' })).toEqual({ kind: 'diagnostic', text: 'diag' });
    expect(bandNotice({ release: 'v1' })).toEqual({ kind: 'release', version: 'v1' });
    expect(bandNotice({})).toBeUndefined();
  });

  it('changes the one slot in place as facts arrive and are dismissed', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { host, step, slot } = await mount(f);
    const kind = () => slot()[0]!.dataset.bandNotice;
    const button = (label: string) => [...slot()[0]!.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)!;
    expect(kind()).toBe('');
    await step(() => f.t.push({ t: 'release_notice', state: { enabled: true, version: 'v9.9.9' } }));
    expect(kind()).toBe('release');
    await step(() => f.t.push({ t: 'launcher_diagnostic', message: 'Fixture diagnostic' }));
    expect(kind()).toBe('diagnostic');
    await step(() => f.t.push({ t: 'launcher_state', state: launcher('Fixture setup warning') }));
    expect(kind()).toBe('setup');
    await step(() => button(f.model.t.value('desktop.failure.details')).click());
    expect(document.querySelector('dialog[open]')?.textContent).toContain('Fixture setup warning');
    await step(() => f.model.bandFeedback.value.claim().settle('Fixture action error'));
    expect(kind()).toBe('error');
    expect(slot()[0]!.textContent).toContain('Fixture action error');
    await step(() => button(f.model.t.value('conn.noticeDismiss')).click());
    expect(f.model.bandFeedback.value.feedback.value).toBeUndefined();
    expect(kind()).toBe('setup');
    expect(host.querySelectorAll('footer.status')).toHaveLength(1);
  });
});

describe('the details sheet belongs to the person', () => {
  it('stays open with its content while the fact changes, and never reopens after close', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { step, slot } = await mount(f);
    const button = (label: string) => [...slot()[0]!.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)!;
    const sheet = () => document.querySelector<HTMLDialogElement>('dialog[open]');
    await step(() => f.t.push({ t: 'launcher_state', state: launcher('Fixture setup warning') }));
    await step(() => button(f.model.t.value('desktop.failure.details')).click());
    const opened = sheet()!;
    expect(opened.textContent).toContain('Fixture setup warning');
    await step(() => f.model.bandFeedback.value.claim().settle('Fixture action error'));
    expect(slot()[0]!.dataset.bandNotice).toBe('error');
    expect(sheet()).toBe(opened);
    expect(opened.textContent).toContain('Fixture setup warning');
    await step(() => f.t.push({ t: 'launcher_diagnostic', message: 'Fixture diagnostic' }));
    expect(sheet()).toBe(opened);
    await step(() => [...opened.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === f.model.t.value('common.close'))!.click());
    expect(sheet()).toBeNull();
    await step(() => button(f.model.t.value('conn.noticeDismiss')).click());
    expect(slot()[0]!.dataset.bandNotice).toBe('setup');
    expect(sheet()).toBeNull();
  });
});

describe('an error replacing a status is announced', () => {
  it('mounts the alert as a new node, while a status-to-status change updates in place', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { step, slot } = await mount(f);
    const textNode = () => slot()[0]!.querySelector<HTMLElement>('[data-truncatable]');
    await step(() => f.t.push({ t: 'release_notice', state: { enabled: true, version: 'v9.9.9' } }));
    const release = textNode()!;
    expect(release.getAttribute('role')).toBe('status');
    await step(() => f.t.push({ t: 'launcher_diagnostic', message: 'Fixture diagnostic' }));
    expect(textNode()).toBe(release);
    await step(() => f.model.bandFeedback.value.claim().settle('Fixture action error'));
    const alert = textNode()!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert).not.toBe(release);
    expect(release.isConnected).toBe(false);
  });
});

describe('errors persist without a timer', () => {
  it('keeps a claimed error until dismissal or the next claim', () => {
    vi.useFakeTimers();
    const band = new BandFeedback();
    band.claim().settle('Fixture error');
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(vi.getTimerCount()).toBe(0);
    expect(band.feedback.value).toBe('Fixture error');
    band.claim();
    expect(band.feedback.value).toBeUndefined();
    band.claim().settle('Second error');
    band.dismiss();
    expect(band.feedback.value).toBeUndefined();
  });

  it('shows the newest arriving failure even across attempts of the same action', () => {
    const band = new BandFeedback();
    const older = band.claim(), newer = band.claim(), success = band.claim();
    newer.settle('Newer attempt failed first');
    success.settle(undefined);
    expect(band.feedback.peek()).toBe('Newer attempt failed first');
    older.settle('Older attempt failed last');
    expect(band.feedback.peek()).toBe('Older attempt failed last');
  });

  it('clears and rejects old failures on a directory move, not replacement', async () => {
    const f = await fixtureModel();
    const { step, slot } = await mount(f);
    const band = f.model.bandFeedback.peek(), late = band.claim();
    await step(() => band.claim().settle('Current failure'));
    const replacement = { state: 'connected', info: { protocol_version: 5, instance_id: 'replacement', capabilities: [] } } as const;
    await step(() => f.t.push({ t: 'owner', event: 'restarted', owner: { ...replacement, info: { ...replacement.info, capabilities: [] } } }));
    expect(f.data.ownerConnection.peek()?.identity).toBe('replaced');
    expect(slot()[0]!.textContent).toContain('Current failure');
    await step(() => f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', data_dir: '/temp/owner-b', owner: { ...replacement, info: { ...replacement.info, capabilities: [] } } }));
    expect(f.data.ownerConnection.peek()?.identity).toBe('moved');
    await step(() => late.settle('Must not arrive in the new directory'));
    expect(slot()[0]!.dataset.bandNotice).not.toBe("error");
  });

  it('leaves Large Threads Archive failures to its review', async () => {
    const { model, data } = await fixtureModel({ desktop: true });
    try {
      const band = model.bandFeedback.peek();
      band.claim().settle('Existing band failure');
      model.ops.threadArchive = vi.fn(async () => ({ ok: false, error: { kind: 'owner', code: 'invalid_state', message: 'Local refusal' } })) as never;
      expect(await model.archive('lead', { instance: 'i1', epoch: 'epoch-1' })).toMatchObject({ ok: false, error: { message: 'Local refusal' } });
      expect(band.feedback.peek()).toBe('Existing band failure');
    } finally { model.dispose(); data.stop(); }
  });

  it('keeps an App action error in the band until dismissed, and a success shows no text', async () => {
    const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
    const { step, slot } = await mount(f);
    let outcome: { ok: boolean; error?: { kind: string; code: string; message: string } } = { ok: false, error: { kind: 'owner', code: 'not_found', message: 'no such thread' } };
    f.model.ops.threadArchive = vi.fn(async () => outcome) as never;
    await step(() => void f.model.archive('lead'));
    expect(slot()[0]!.textContent).toContain("This couldn't be found.");
    vi.useFakeTimers();
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    vi.useRealTimers();
    await step(() => {});
    expect(slot()[0]!.textContent).toContain("This couldn't be found.");
    outcome = { ok: true };
    await step(() => void f.model.archive('lead'));
    expect(f.model.bandFeedback.value.feedback.value).toBeUndefined();
    expect(slot()[0]!.textContent).toBe('');
  });
});
