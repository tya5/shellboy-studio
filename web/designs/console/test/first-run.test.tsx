// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { signalArrival } from '../../../test-support/signal-arrival';
import { summary, type CallFrame } from '../../../data/test/harness';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { App } from '../screens/App';
import { namedInput, selectProvider } from './setup-controls';
import { StartupTroubleshooting } from "../screens/StartupTroubleshooting";
import { translator } from "../../../ui-core/src/i18n";
import { Setup } from '../screens/Setup';
import { Conversation } from '../screens/Conversation';

async function mounted(f: Awaited<ReturnType<typeof fixtureModel>>, view: 'setup' | 'conversation' | 'app', test: (host: HTMLElement, step: (work: () => void) => Promise<void>) => Promise<void>) {
  const host = document.createElement('div');
  document.body.append(host);
  const context = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), designs: [], updatePrefs: () => {}, submitToken: async () => false };
  const step = async (work: () => void) => { await act(async () => { work(); await settle(f.t, f.db); }); };
  try {
    await step(() => render(view === 'app' ? <App context={context} /> : view === 'setup' ? <Setup context={context} /> : <Conversation model={f.model} />, host));
    await test(host, step);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
}

const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
function input(el: HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

it('opens the shared model setup from the normal Console entry when the owner has no model', async () => {
  const f = await fixtureModel({ route: 'conversation', lang: 'en', settle: false, capabilities: ['connection.setup'], configure(db) {
    const before = db.answer.bind(db);
    db.answer = call => call.command === 'config.get'
      ? { ok: true, result: { file: { present: true, valid: true, content_hash: 'fresh', values: { notify: {} } } } }
      : before(call);
  } });
  await mounted(f, 'app', async host => {
    expect([...host.querySelectorAll('select')].some(select => [...select.labels].some(label => label.textContent === 'Provider'))).toBe(true);
    expect(f.t.calls('config.set')).toHaveLength(0);
    expect(f.t.calls('credentials.set')).toHaveLength(0);
  });
});

it('tests a masked key on the same screen and writes only after Save', async () => {
  const writes: string[] = [];
  const key = 'synthetic-studio-key';
  const f = await fixtureModel({ route: 'setup', capabilities: ['connection.setup'], configure(db) {
    const other = db.answer.bind(db);
    db.answer = call => {
      switch (call.command) {
        case 'config.get': return { ok: true, result: { file: { present: false, valid: true, content_hash: 'fresh', values: {} } } };
        case 'connection.test': return { ok: true, result: { ok: true, http_status: 200, models: ['fixture/model'] } };
        case 'config.set':
          writes.push(call.command);
          expect(JSON.stringify(call.args)).not.toContain(key);
          return { ok: true, result: { written: true, changes: [], restart_required: false } };
        case 'credentials.set':
          writes.push(call.command);
          expect(JSON.stringify(call.args)).toContain(key);
          return { ok: true, result: { connection: 'custom', stored: true, replaced: false, key_source: 'stored', credentials_path: '/fixture/credentials.toml', permissions_tightened: false, changed_by: null } };
        default: return other(call);
      }
    };
  } });
  await mounted(f, 'setup', async (host, step) => {
    const card = host.querySelector<HTMLElement>('[role="region"][aria-label="Model connection"]')!;
    expect(card).not.toBeNull();
    const provider = [...card.querySelectorAll('select')].find(select => [...select.labels].some(label => label.textContent === 'Provider'))!;
    expect([...provider.options].find(option => option.value === '')?.disabled).toBe(true);
    expect(button(card, 'Test connection')?.getAttribute("aria-disabled")).toBe("true");
    expect(namedInput(card, 'Or type a model ID')).toBeNull();
    await step(() => selectProvider(card, 'other'));
    const format = [...card.querySelectorAll('select')].find(el => [...el.labels].some(label => label.textContent === 'Format'));
    expect(format).toBeDefined();
    await step(() => {
      format!.value = 'anthropic_messages';
      format!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const address = namedInput(card, 'Address')!;
    const credential = namedInput(card, 'API key')!;
    expect(credential.type).toBe('password');
    await step(() => {
      input(address, 'https://models.example.test/v1');
      input(credential, key);
    });
    expect(button(card, 'Test connection').disabled).toBe(false);
    await step(() => button(card, 'Test connection').click());
    expect(f.t.calls('connection.test').at(-1)?.args).toMatchObject({ api: 'anthropic_messages' });
    expect(writes).toEqual([]);
    expect(f.t.calls('message.send')).toEqual([]);
    expect(namedInput(card, 'Address')?.value).toBe('https://models.example.test/v1');
    expect(namedInput(card, 'API key')).toBeNull();
    expect(button(card, 'Save and use this connection').getAttribute("aria-disabled")).toBe("true");
    await step(() => input(namedInput(card, 'Or type a model ID')!, 'fixture/model'));
    expect(writes).toEqual([]);
    let writeId: number | undefined;
    f.t.onCall = call => {
      if (call.command !== 'config.set') return;
      writeId = call.id;
      f.db.answered.add(call.id);
    };
    await step(() => button(card, 'Save and use this connection').click());
    expect(writeId).toBeDefined();
    expect(writes).toEqual([]);
    const replaceKey = button(card, 'Enter a different key');
    expect(replaceKey).toBeDefined();
    expect(replaceKey.matches(':disabled') || replaceKey.closest('fieldset[disabled]') !== null).toBe(true);
    // Release the admitted config write, then let the credential write settle normally.
    const call = f.t.calls('config.set').at(-1)!;
    const reply = f.db.answer(call);
    if (!reply.ok) throw new Error('unexpected config write failure');
    await step(() => f.t.ok(call.id, reply.result));
    expect(writes).toEqual(['config.set', 'credentials.set']);
    expect(f.t.calls('message.send')).toEqual([]);
    expect(host.textContent).toContain('Saved');
    expect(host.textContent).toContain('fixture/model');
    expect(button(host, 'Save and use this connection')).toBeUndefined();
  });
});

it.each([404, 405, 200, 401, 204])('catalog HTTP %s only permits manual model save when the route is absent', async status => {
  const keepDefault = status === 204;
  const f = await fixtureModel({ route: 'setup', capabilities: ['connection.setup'], configure(db) {
    const other = db.answer.bind(db);
    db.answer = call => {
      switch (call.command) {
        case 'config.get': return { ok: true, result: { file: { present: keepDefault, valid: true, content_hash: 'fresh', values: keepDefault ? { default_connection: 'other', default_model: 'existing' } : {} } } };
        case 'connection.test': return { ok: true, result: { ok: status === 200 || keepDefault, http_status: status, models: [], ...(status === 200 || keepDefault ? {} : { failure: status === 404 ? 'url' : status === 405 ? 'other' : 'auth' }) } };
        case 'config.set': return { ok: true, result: { written: true, content_hash: 'saved', changes: [], restart_required: true } };
        case 'credentials.set': return { ok: true, result: { connection: 'litellm', stored: true, replaced: false, key_source: 'stored', credentials_path: '/fixture/credentials.toml', permissions_tightened: false, changed_by: null } };
        default: return other(call);
      }
    };
  } });
  await mounted(f, 'setup', async (host, step) => {
    await step(() => selectProvider(host, 'litellm'));
    const address = host.querySelector<HTMLInputElement>('input[placeholder="https://"]')!;
    await step(() => { input(address, 'https://proxy.example.test/v1'); input(host.querySelector('input[type="password"]')!, 'fixture-key'); });
    await step(() => button(host, 'Test connection').click());
    const model = namedInput(host, 'Or type a model ID');
    if (status === 401) {
      expect(model).toBeNull();
      expect(f.t.calls('config.set')).toHaveLength(0);
      return;
    }
    expect(host.textContent).toContain('not verified for conversations');
    if (keepDefault) {
      const toggle = host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
      await step(() => toggle.click());
      await step(() => toggle.click());
      expect(namedInput(host, 'Or type a model ID')).toBeNull();
      const save = button(host, 'Save and use this connection');
      await step(() => save.click());
      expect(f.t.calls('config.set')).toHaveLength(1);
      expect(f.t.calls('config.set')[0]?.args).not.toMatchObject({ changes: expect.arrayContaining([{ field: 'default_model' }]) });
      return;
    }
    expect(button(host, 'Save and use this connection').getAttribute("aria-disabled")).toBe("true");
    await step(() => input(model!, 'company/chat'));
    await step(() => button(host, 'Save and use this connection').click());
    expect(f.t.calls('config.set')[0]?.args).toMatchObject({ changes: expect.arrayContaining([{ field: 'default_model', value: 'company/chat' }]) });
    expect(f.t.calls('credentials.set')).toHaveLength(1);
    expect(button(host, 'Restart Core')).toBeUndefined();
    await step(() => f.t.push({ t: "launcher_state", state: { phase: "running", instance_id: "i1", ready_at_ms: null, automatic_restart_available: true, restarted_after: null, failure: null } }));
    await step(() => button(host, 'Restart Core').click());
    expect(f.model.route.value).toEqual({ view: "settings", section: "core" });
  });
});

it('links to configuration help and re-reads a repaired file without writing it', async () => {
  let valid = false;
  const f = await fixtureModel({ route: 'setup', capabilities: ['connection.setup'], configure(db) {
    const other = db.answer.bind(db);
    db.answer = call => call.command === 'config.get' ? { ok: true, result: { config_path: '/fixture/config.toml', file: { present: true, valid, content_hash: 'fresh', error: 'bad TOML', values: {} } } } : other(call);
  } });
  await mounted(f, 'setup', async (host, step) => {
    expect(host.textContent).toContain('/fixture/config.toml');
    expect(host.textContent).toContain('Nothing was changed');
    expect(host.querySelector('a[href*="first-setup-without-an-owner"]')).not.toBeNull();
    valid = true;
    await step(() => button(host, 'Retry').click());
    expect(host.textContent).toContain('LiteLLM proxy');
    expect(f.t.calls('config.set')).toHaveLength(0);
  });
});

it('offers connection setup from a rejected send without sending again', async () => {
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', configure(db) {
    const other = db.answer.bind(db);
    db.answer = call => call.command === 'message.send' ? { ok: false, code: 'config_invalid', message: 'No model configured' } : other(call);
  } });
  await mounted(f, 'conversation', async (host, step) => {
    await step(() => { void f.model.send('Hello'); });
    expect(host.querySelector('a[href="#/setup"]')?.textContent).toBe('Open connection setup');
    expect(host.querySelector('a[href*="first-setup-without-an-owner"]')).not.toBeNull();
    expect(f.t.calls('message.send')).toHaveLength(1);
  });
});

it('waits for launcher facts before offering a Core retry', async () => {
  const f = await fixtureModel({ route: 'conversation', lang: 'en' });
  await mounted(f, 'app', async (host, step) => {
    const phase = { instance_id: null, ready_at_ms: null, automatic_restart_available: true, restarted_after: null };
    await step(() => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', desktop: true, core_management: true, owner: { state: 'unreachable' } });
      f.t.push({ t: 'launcher_state', state: { ...phase, phase: 'starting', failure: null } });
      f.t.push({ t: 'startup_stage', stage: 'owner_lock' });
    });
    expect(host.querySelector('main.startup-troubleshooting')).toBeNull();
    const starting = f.t.sent.length;
    expect(button(host, 'Retry')).toBeUndefined();
    expect(host.querySelector('.startup-progress [role=status]')).not.toBeNull();
    expect(f.t.sent.slice(starting)).not.toContainEqual(expect.objectContaining({ t: 'call', command: 'thread.list' }));
    const message = 'exit status: 7';
    await step(() => f.t.push({ t: 'launcher_state', state: { ...phase, phase: 'failed', failure: { kind: 'exited_before_ready', message } } }));
    const troubleshooting = host.querySelector('main.startup-troubleshooting');
    expect(troubleshooting).not.toBeNull();
    const tr = f.model.t.value;
    const diagnostics = troubleshooting?.querySelector(`section[aria-label="${tr('desktop.failure.details')}"]`);
    expect([...diagnostics!.querySelectorAll('button')].some(button => buttonAccessibleName(button) === tr('desktop.failure.copy'))).toBe(true);
    expect([...troubleshooting!.querySelectorAll('dd')].some(value => value.textContent === message)).toBe(true);
    expect(host.querySelector('.startup-progress [role=status]')).toBeNull();
    await step(() => button(host, 'Retry').click());
    expect(f.t.sent.slice(starting).some(frame => frame.t === 'launcher' && frame.action === 'start')).toBe(true);
  });
});

it('keeps the app usable and lets the person copy setup facts without a retry action', async () => {
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en' });
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  try {
    await mounted(f, 'app', async (host, step) => {
      await step(() => f.t.push({ t: 'launcher_state', state: {
        phase: 'running', instance_id: 'i1', ready_at_ms: 1, automatic_restart_available: true,
        restarted_after: null, failure: null, setup_warning: 'fixture recipe registration failed', studio_log: '/fixture/studio.log',
      } }));
      expect(host.querySelector('nav')).not.toBeNull();
      expect(host.querySelector('[data-band-notice="setup"]')?.textContent).toContain('fixture recipe registration failed');
      expect(button(host, 'Retry setup')).toBeUndefined();
      expect(button(host, 'Copy details')).toBeUndefined();
      await step(() => button(host, 'Startup details').click());
      const sheet = document.querySelector<HTMLDialogElement>('dialog[open]')!;
      expect(sheet.textContent).toContain('fixture recipe registration failed');
      await step(() => button(sheet, 'Copy details').click());
      const copied = writeText.mock.calls[0]?.[0];
      expect(copied).toContain('fixture recipe registration failed');
      expect(copied).toContain('/fixture/studio.log');
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('ends startup Quit in the Studio-quit state once the bridge accepts, without asking or retrying the Core', async () => {
  const f = await fixtureModel({ route: 'conversation', lang: 'en' });
  await mounted(f, 'app', async (host, step) => {
    await step(() => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', desktop: true, core_management: true, owner: { state: 'unreachable' } });
      f.t.push({ t: 'launcher_state', state: { phase: 'starting', instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null } });
    });
    await step(() => button(host, f.model.t.value('launcher.exit')).click());
    expect(host.querySelector('[role=alertdialog]')).toBeNull();
    // The fixture owner answers the bridge call; the page ends only on that answer.
    expect(f.t.calls('bridge.studio_exit')).toHaveLength(1);
    const notice = host.querySelector<HTMLElement>('main [role=status]');
    expect(notice?.checkVisibility({ visibilityProperty: true })).toBe(true);
    expect(notice?.textContent).toBe(f.model.t.value('launcher.quitDone'));
    expect(f.t.isOpen).toBe(false);
    expect(f.t.sent.filter(frame => frame.t === 'launcher')).toEqual([]);
  });
});


it('keeps startup and Quit available when the transport refuses Exit', async () => {
  const f = await fixtureModel({ route: 'conversation', lang: 'en' });
  await mounted(f, 'app', async (host, step) => {
    await step(() => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', desktop: true, core_management: true, owner: { state: 'unreachable' } });
      f.t.push({ t: 'launcher_state', state: { phase: 'starting', instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null } });
    });
    const quit = button(host, f.model.t.value('launcher.exit'));
    const send = f.t.send.bind(f.t);
    const transportSend = vi.spyOn(f.t, 'send').mockImplementation(frame => frame.t === 'call' && frame.command === 'bridge.studio_exit' ? false : send(frame));
    await step(() => quit.click());
    expect(transportSend.mock.calls.map(([frame]) => frame).filter(frame => frame.t === 'call' && frame.command === 'bridge.studio_exit')).toHaveLength(1);
    const page = host.querySelector<HTMLElement>('main.startup-progress');
    expect(page).not.toBeNull();
    const availableQuit = button(page!, f.model.t.value('launcher.exit'));
    expect(availableQuit).toBeDefined();
    expect(availableQuit.disabled).toBe(false);
    const alert = page?.querySelector<HTMLElement>('[role=alert]');
    expect(alert?.checkVisibility({ visibilityProperty: true })).toBe(true);
    expect(alert?.textContent?.trim()).toBeTruthy();
    expect(host.querySelector('main.startup-troubleshooting')).toBeNull();
    expect(f.t.isOpen).toBe(true);
  });
});

it('keeps mounted History, Pinned and Archived rows until a managed restart replaces them', async () => {
  const saved = { node_id: 'restart-input', kind: 'user', selection: { ordinal: 0 }, excerpt: 'Before restart' };
  const replacement = { ...saved, excerpt: 'After restart' };
  const pinned = summary('lead', { title: 'Pinned restart Thread', tags: ['pin'] });
  const archived = summary('archived', { title: 'Archived restart Thread', archived_at: '2026-12-02T00:00:00Z' });
  const replacementArchive = { ...archived, title: 'Archived by the replacement owner' };
  const selectedHistory = (call: CallFrame) => (call.args as { thread_id?: string }).thread_id === pinned.thread_id;
  let hold = false;
  const f = await fixtureModel({ route: 'conversation', threadId: pinned.thread_id, desktop: true, lang: 'en',
    capabilities: ['history.window', 'thread.tags'], ownerResponds: call => !(hold && call.command === 'history.window' && selectedHistory(call)), configure(db) {
      db.threads = { lead: pinned, archived };
      db.history.lead = [saved];
    } });
  const host = document.createElement('div');
  document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, [{ name: 'console', themes: [{ name: 'light' }] }]), sidebarClosedBands: [] as string[] });
  const context = { model: f.model, prefs, designs: [], updatePrefs: () => {}, submitToken: async () => false };
  const node = () => host.querySelector(`.convo [data-node="${saved.node_id}"]`);
  const band = (label: string, id: string) => host.querySelector(`section[aria-label="${label}"] a[href="#/conversation/${id}"]`);
  const shown = () => !!node() && !!band('Pinned', pinned.thread_id) && !!band('Archived', archived.thread_id);
  const visibleAppNoticesBeforeHistory = () => {
    const history = node();
    if (!history) throw new Error('Expected mounted History');
    // Empty live regions are announcement targets, not visible notices.
    return [...host.querySelectorAll('[role="status"]:not(:empty), [role="alert"]:not(:empty)')].filter(notice =>
      !notice.closest('footer, [role="contentinfo"]')
      && !notice.contains(history)
      && !!(notice.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING)
      && notice.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  };
  const launcher = { instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null };
  const accepted = signalArrival(() => f.data.pinnedThreadIds.value.includes(pinned.thread_id)
    && f.data.archivedList.value.acceptedRows?.some(row => row.thread_id === archived.thread_id)
    && f.model.longReader.value?.acceptedView.current.rows.some(row => row.node_id === saved.node_id) ? true : undefined);
  try {
    await act(async () => { render(<App context={context} />, host); await accepted.promise; });
    expect(node()).not.toBeNull();
    expect(band('Pinned', pinned.thread_id)).not.toBeNull();
    expect(band('Archived', archived.thread_id)).not.toBeNull();
    expect(node()?.textContent).toContain(saved.excerpt);
    hold = true;
    const priorRead = f.t.request('history.window', selectedHistory);
    await act(async () => { f.t.push({ t: 'resync' }); });
    await priorRead;
    let missing = false;
    const historyRow = `[data-node="${saved.node_id}"]`;
    const observer = new MutationObserver(records => {
      if (!shown() || records.some(record => [...record.removedNodes].some(removed =>
        removed instanceof Element && (removed.matches(historyRow) || !!removed.querySelector(historyRow))))) missing = true;
    });
    observer.observe(host, { childList: true, subtree: true });
    try {
      await act(async () => {
        f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } });
        f.t.push({ t: 'launcher_state', state: { ...launcher, phase: 'stopped' } });
      });
      expect(shown()).toBe(true);
      expect(host.querySelector('footer')?.textContent).toContain(f.model.t.value('conn.disconnected'));
      expect(visibleAppNoticesBeforeHistory()).toHaveLength(0);
      await act(async () => { f.t.push({ t: 'launcher_state', state: { ...launcher, phase: 'starting' } }); });
      expect(shown()).toBe(true);
      expect(node()?.textContent).toContain(saved.excerpt);
      expect(visibleAppNoticesBeforeHistory()).toHaveLength(0);
      f.db.history.lead = [replacement];
      f.db.threads.archived = replacementArchive;
      const acceptedArchive = signalArrival(() => f.data.archivedList.value.acceptedRows
        ?.some(row => row.thread_id === replacementArchive.thread_id && row.title === replacementArchive.title) ? true : undefined);
      const nextRead = f.t.request('history.window', selectedHistory);
      try {
        await act(async () => {
          f.t.push({ t: 'owner', event: 'restarted', owner: { state: 'connected', info: {
            protocol_version: 5, instance_id: 'replacement', capabilities: ['history.window', 'thread.tags'],
          } } });
          await acceptedArchive.promise;
        });
      } finally { acceptedArchive.dispose(); }
      expect(band('Archived', archived.thread_id)?.textContent).toContain(replacementArchive.title);
      const fresh = await nextRead;
      expect(shown()).toBe(true);
      expect(node()?.textContent).toContain(saved.excerpt);
      const reply = f.db.answer(fresh);
      if (!reply.ok) throw new Error(reply.code);
      const acceptedReplacement = signalArrival(() => f.model.longReader.value?.acceptedView.current.rows
        .some(row => row.node_id === replacement.node_id && row.excerpt === replacement.excerpt) ? true : undefined);
      try {
        await act(async () => { f.t.ok(fresh.id, reply.result); await acceptedReplacement.promise; });
      } finally { acceptedReplacement.dispose(); }
      expect(shown()).toBe(true);
      expect(node()?.textContent).toContain(replacement.excerpt);
      expect(missing).toBe(false);
    } finally { observer.disconnect(); }
  } finally { accepted.dispose(); await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});


it('keeps startup Retry refusal independent of the latest clipboard outcome', async () => {
  const t = translator('en');
  const host = document.createElement('div');
  const writes: { resolve: () => void; reject: () => void }[] = [];
  const diagnostic = "Could not read the fixture settings file";
  const writeText = vi.fn((_text: string) => new Promise<void>((resolve, reject) => writes.push({ resolve, reject })));
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const onRetry = vi.fn(() => false);
  try {
    act(() => render(<StartupTroubleshooting t={t} onRetry={onRetry} state={{ phase: 'failed', instance_id: null, ready_at_ms: null, restarted_after: null, automatic_restart_available: false, failure: { kind: 'configuration', message: 'Unreadable settings' }, startup_diagnostic: diagnostic }} />, host));
    const details = host.querySelector(`section[aria-label="${t('desktop.failure.details')}"]`)!;
    const copy = [...details.querySelectorAll('button')].find(node => buttonAccessibleName(node) === t('desktop.failure.copy'))!;
    const status = () => [...host.querySelectorAll('[role="status"]')].map(node => node.textContent);
    act(() => copy.click());
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining(diagnostic));
    act(() => button(host, t('desktop.failure.retry')).click());
    await act(async () => writes[0]!.resolve());
    expect(status()).toContain(t('core.notSent'));
    expect(status()).toContain(t('desktop.failure.copied'));
    act(() => copy.click());
    expect(status()).not.toContain(t('desktop.failure.copied'));
    act(() => copy.click());
    await act(async () => writes[2]!.reject());
    await act(async () => writes[1]!.resolve());
    expect(status()).toContain(t('desktop.failure.copyUnavailable'));
    expect(status()).not.toContain(t('desktop.failure.copied'));
    expect(status()).toContain(t('core.notSent'));
    expect(writeText).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledOnce();
  } finally {
    render(null, host);
    if (old) Object.defineProperty(navigator, 'clipboard', old);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
