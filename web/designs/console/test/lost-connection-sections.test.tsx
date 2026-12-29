// @vitest-environment happy-dom
// Studio #603 step 1: a lost connection is the status bar's fact, not a failed read of each right-panel Section. A Section's
// place comes from its row; an action blocked only by the lost connection keeps its place and names the status bar.
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { render } from '../../../test/mounted-render';
import { fixtureDb, fixtureModel } from '../../../ui-core/test/fixture';
import { FakeTransport, settle, summary } from '../../../data/test/harness';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { App } from '../screens/App';
import { AppRescueConversation } from '../screens/app-rescue';
import { CONNECTION_STATUS_ID } from '../screens/AppConnection';

const definition = { enabled: true, cwd: '/fixture', description: null, latest: null };
const capabilities = ['history.window', 'thread.settings', 'config.edit', 'attachment.list.page'];
const bridgeFacts = { local_attachments: true, desktop: true, core_management: true };
const attachment = { attachment_id: 'managed', source_node_id: 'source', thread_id: 'lead', path: '/fixture/photo.png', kind: 'image', delivery_status: 'applied', selected: true, managed: true };

const usageOf = (input: number) => ({ ok: true as const, result: { thread_id: 'lead', coverage: { scope_complete: true }, model_attempts: { completed: { count: input / 1000,
  input_tokens: { known_sum: input, overflow: false, unknown_count: 0 }, output_tokens: { known_sum: 10, overflow: false, unknown_count: 0 }, cached_tokens: { known_sum: 0, overflow: false, unknown_count: 0 } } } } });

async function mountPanel({ tabs, failCommands = { value: false }, shellState = 'running', usageInput = { value: 160000 } }: {
  tabs: 'all' | 'work' | 'thread';
  failCommands?: { value: boolean };
  shellState?: string;
  usageInput?: { value: number };
}) {
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
    constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
    override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
  });
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities, desktop: true, localAttachments: true,
    configure(db) {
      db.history.lead = [];
      // A running Run with a running shell, so the shell's menu and "Stop everything" are holders too.
      db.threads.lead = summary('lead', { ...db.threads.lead, activity: 'tools' });
      db.details.lead = { ...db.details.lead!, run_id: 'run-1', turn_id: 'turn-1' };
      (db.work.lead ??= []).push({ kind: 'turn', id: 'turn-1', thread_id: 'lead', run_id: 'run-1', state: 'running' },
        { kind: 'shell', id: 'inspect', thread_id: 'lead', run_id: 'run-1', execution_id: 'inspect', state: shellState, description: 'Inspect' },
        { kind: 'message', id: 'queued', thread_id: 'lead', message_id: 'queued', state: 'accepted', excerpt: 'Queued' });
      const answer = db.answer.bind(db);
      const work = db.work.lead;
      db.answer = call => call.command === 'usage.get' && !(call.args as { group_by?: string }).group_by ? usageOf(usageInput.value)
        : call.command === 'status' ? (db.work.lead = work, answer(call))
        : call.command === 'schedule.list' ? { ok: true, result: { thread_id: 'lead', items: [{ ...definition, schedule_id: 'nightly', command: 'make nightly', cron: '0 2 * * *', at: null, next_at: null }] } }
        : call.command === 'service.list' ? { ok: true, result: { thread_id: 'lead', items: [{ ...definition, service_id: 'docs', name: 'docs-preview', command: 'npm run docs' }] } }
        : call.command === 'attachment.list' ? { ok: true, result: { items: [attachment] } }
        : call.command === 'context.list' && failCommands.value ? { ok: false, code: 'internal', message: 'read failed' }
        : call.command === 'context.list' ? { ok: true, result: { thread_id: 'lead', items: [{ name: 'git-status', command: 'git status --short', timeout_ms: 2000 }] } }
        : call.command === 'layer.list' ? { ok: true, result: { items: [{ id: 'review', owner: 'user', scope: 'thread', thread_id: 'lead', read_only: false, enabled: true, applied: true, source: { kind: 'text', text: 'Review rules' }, registration_id: 'R1' }] } }
        : answer(call);
    } });
  const host = document.body.appendChild(document.createElement('div'));
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 1280 });
  const answered = async () => { for (let i = 0; i < 4; i++) await act(async () => { await settle(f.t, f.db); }); };
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  vi.unstubAllGlobals();
  // Visit every holder only for cases that compare all the actions, including hidden tabs.
  const visit = tabs === 'all' ? ['outputs', 'work', 'thread'] : tabs === 'thread' ? ['thread'] : [];
  for (const tab of visit) { act(() => { host.querySelector<HTMLButtonElement>(`[data-panel-tab="${tab}"]`)!.click(); }); await answered(); }
  const panel = host.querySelector<HTMLElement>('[data-panel-root]')!;
  const dispose = () => { vi.unstubAllGlobals(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); };
  return { f, host, panel, answered, dispose, t: f.model.t.value };
}

const actionName = (button: HTMLButtonElement) => button.getAttribute('aria-label') ?? button.textContent ?? '';
const actions = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('[data-panel-root] button, .composer-root button')];

type Via = 'owner' | 'socket';
const lose = (f: Awaited<ReturnType<typeof mountPanel>>['f'], via: Via) => {
  if (via === 'socket') f.t.drop(); else f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } });
};
const restore = (f: Awaited<ReturnType<typeof mountPanel>>['f'], via: Via, instance: string, dataDir = '/temp/owner-a') => {
  const owner = { state: 'connected' as const, info: { protocol_version: 5, instance_id: instance, capabilities } };
  if (via === 'owner') { f.t.push({ t: 'owner', event: 'connected', owner }); return; }
  f.t.open();
  f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', ...bridgeFacts, data_dir: dataDir, owner });
};
const usageSection = (panel: HTMLElement, t: (key: 'panel.usage') => string) => panel.querySelector<HTMLElement>(`section[aria-label="${t('panel.usage')}"]`)!;
const usageView = (panel: HTMLElement, t: (key: 'panel.usage') => string) => {
  const section = usageSection(panel, t);
  return [section.dataset.sectionState, section.querySelectorAll('[data-metric-row], dt').length, section.textContent];
};

it.each([['owner', 'i1'], ['owner', 'i2'], ['socket', 'i1'], ['socket', 'i2']] as const)('keeps every action of the right panel and the composer in its place while lost and on the return (%s, instance %s)', async (via, instance) => {
  const { f, host, panel, answered, dispose, t } = await mountPanel({ tabs: 'all' });
  try {
    const before = actions(host).map(actionName);
    const usage = usageView(panel, t);
    expect(usage[0]).toBe('ready');
    // Actions placed by their rows: the composer's, the running shell's menu, "Stop everything", a managed attachment's
    // remove button, the Thread settings, a service's stop and a schedule's menu.
    expect(before).toEqual(expect.arrayContaining([t('composer.images.attach'), 'c / example-model', t('composer.stop'), t('composer.send'), t('activity.runningActions'),
      t('action.shellMenu'), t('attachment.removeNamed', { name: 'photo.png' }), 'Change Title', 'Change Model', 'Stop docs-preview', 'Actions for make nightly']));
    act(() => { lose(f, via); });
    await answered();
    // Nothing a person sees goes: the Instructions rows, the composer's "+" and the attachment's Remove stay, blocked.
    expect(actions(host).map(actionName)).toEqual(before);
    expect(usageView(panel, t)).toEqual(usage);
    act(() => { restore(f, via, instance); });
    expect(usageView(panel, t)).toEqual(usage);
    await answered();
    expect(actions(host).map(actionName)).toEqual(before);
    expect(usageView(panel, t)).toEqual(usage);
    // The Thread reads follow the owner back, also to another instance.
    const commands = panel.querySelector<HTMLElement>(`section[aria-label="${t('contextCommands.heading')}"]`)!;
    expect([commands.dataset.sectionState, commands.textContent?.includes('git-status')]).toEqual(['ready', true]);
  } finally { dispose(); }
});

it('keeps the Usage rows until the answer of a new instance replaces them, and drops them on a move (Studio issue 603)', async () => {
  const usageInput = { value: 160000 };
  const { f, panel, answered, dispose, t } = await mountPanel({ tabs: 'all', usageInput });
  try {
    const shown = usageView(panel, t);
    act(() => { lose(f, 'socket'); });
    await answered();
    usageInput.value = 320000;
    act(() => { restore(f, 'socket', 'i2'); });
    expect(usageView(panel, t)).toEqual(shown);
    await answered();
    const replaced = usageView(panel, t);
    expect([replaced[0], replaced[1], replaced[2] === shown[2]]).toEqual(['ready', shown[1], false]);
    act(() => { lose(f, 'socket'); });
    await answered();
    act(() => { restore(f, 'socket', 'i3', '/temp/owner-b'); });
    expect(usageSection(panel, t)?.textContent ?? '').not.toContain(replaced[2]);
  } finally { dispose(); }
});

it.each(['owner', 'socket'] as const)('opens the kept menus with their entries, each blocked with its words, while lost (%s)', async via => {
  const { f, host, answered, dispose, t } = await mountPanel({ tabs: 'work' });
  try {
    const opened = (label: string) => {
      const opener = actions(host).find(button => actionName(button) === label)!;
      act(() => { opener.click(); });
      const menu = document.getElementById(opener.getAttribute('aria-controls') ?? '') ?? document.querySelector<HTMLElement>('[role=menu]')!;
      const entries = [...menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].map(entry => [actionName(entry), entry.getAttribute('aria-disabled'),
        entry.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')]);
      act(() => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      return entries;
    };
    const connected = { shell: opened(t('action.shellMenu')), run: opened(t('activity.runningActions')) };
    act(() => { lose(f, via); });
    await answered();
    for (const [label, entries] of [[t('action.shellMenu'), connected.shell], [t('activity.runningActions'), connected.run]] as const) {
      expect(entries.length, label).toBeGreaterThan(0);
      expect(opened(label), label).toEqual(entries.map(([name]) => [name, 'true', t('activity.actionDisconnected')]));
    }
  } finally { dispose(); }
});

// The shell row's menu is placed by the shell running, as on its detail page; the connection only blocks its entries.
it.each(['starting', 'stopping'])('places no shell menu on a %s shell', async state => {
  const { host, dispose, t } = await mountPanel({ tabs: 'work', shellState: state });
  try {
    expect(actions(host).map(actionName)).toEqual(expect.arrayContaining([t('activity.runningActions'), 'Inspect']));
    expect(actions(host).map(actionName)).not.toContain(t('action.shellMenu'));
  } finally { dispose(); }
});

it.each(['owner', 'socket'] as const)('blocks the open Stop everything confirmation while lost, naming the status bar (%s)', async via => {
  const { f, host, answered, dispose, t } = await mountPanel({ tabs: 'work' });
  try {
    act(() => { actions(host).find(button => actionName(button) === t('activity.runningActions'))!.click(); });
    act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find(entry => actionName(entry) === t('action.stopEverythingConfirm'))!.click(); });
    await answered();
    const confirm = () => [...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find(button => actionName(button) === t('action.stopEverything'))!;
    expect(confirm().getAttribute('aria-disabled')).toBeNull();
    act(() => { lose(f, via); });
    await answered();
    expect([confirm().disabled, confirm().getAttribute('aria-disabled'), confirm().getAttribute('aria-describedby')?.split(' ')]).toEqual([false, 'true', expect.arrayContaining([CONNECTION_STATUS_ID])]);
    const stops = f.t.calls('run.stop').length;
    act(() => { confirm().click(); });
    await answered();
    expect([f.t.calls('run.stop').length, !!confirm()]).toEqual([stops, true]);
  } finally { dispose(); }
});

it.each(['owner', 'socket'] as const)('names the status bar, not a caption, on every action blocked only by the lost connection (%s)', async via => {
  const { f, host, panel, dispose, t } = await mountPanel({ tabs: 'all' });
  try {
    const enabled = new Set(actions(host).filter(button => !button.disabled && button.getAttribute('aria-disabled') !== 'true').map(actionName));
    act(() => { lose(f, via); });
    expect(host.querySelector(`#${CONNECTION_STATUS_ID}`)).not.toBeNull();
    expect(host.textContent).not.toContain(t('activity.actionDisconnected'));
    // A lost connection is no Section state: nothing turns stale or says that a refresh failed.
    expect(panel.querySelector('section[data-section-state=stale]')).toBeNull();
    expect(host.textContent).not.toContain(t('activity.refreshFailed'));
    // Every action that ran before and is blocked now stays focusable and names the status bar's connection status.
    const blocked = actions(host).filter(button => enabled.has(actionName(button)) && (button.disabled || button.getAttribute('aria-disabled') === 'true'));
    expect(blocked.length).toBeGreaterThan(0);
    for (const button of blocked) expect([actionName(button), button.disabled, button.getAttribute('aria-describedby')?.split(' ')])
      .toEqual([actionName(button), false, expect.arrayContaining([CONNECTION_STATUS_ID])]);
  } finally { dispose(); }
});

it('keeps the rows under a refresh that failed while connected and offers Retry beside its status', async () => {
  const failCommands = { value: false };
  const { f, panel, answered, dispose, t } = await mountPanel({ tabs: 'thread', failCommands });
  try {
    const commands = () => panel.querySelector<HTMLElement>(`section[aria-label="${t('contextCommands.heading')}"]`)!;
    failCommands.value = true;
    act(() => { void f.model.contextCommands.refresh(); });
    await answered();
    expect(commands().dataset.sectionState).toBe('stale');
    expect(commands().querySelector('[data-section-slot=status]')?.textContent).toBe(t('activity.refreshFailed'));
    expect(commands().textContent).toContain('git-status');
    failCommands.value = false;
    act(() => { commands().querySelector<HTMLButtonElement>('[data-section-slot=retry]')!.click(); });
    await answered();
    expect(commands().dataset.sectionState).toBe('ready');
    expect(commands().querySelector('[data-section-slot=retry]')).toBeNull();
  } finally { dispose(); }
});

it.each(['owner', 'socket'] as const)('keeps a first read that failed while connected failed, with its Retry blocked by the status bar, when the connection is lost (%s)', async via => {
  const { f, panel, answered, dispose, t } = await mountPanel({ tabs: 'thread', failCommands: { value: true } });
  try {
    const commands = () => panel.querySelector<HTMLElement>(`section[aria-label="${t('contextCommands.heading')}"]`)!;
    const retry = () => commands().querySelector<HTMLButtonElement>('[data-section-slot=retry]');
    expect(commands().dataset.sectionState).toBe('failed');
    expect(retry()?.getAttribute('aria-disabled')).toBeNull();
    act(() => { lose(f, via); });
    await answered();
    expect(commands().dataset.sectionState).toBe('failed');
    expect([retry()?.getAttribute('aria-disabled'), retry()?.getAttribute('aria-describedby')?.split(' ')]).toEqual(['true', expect.arrayContaining([CONNECTION_STATUS_ID])]);
    const reads = f.t.calls('context.list').length;
    act(() => { retry()!.click(); });
    expect(f.t.calls('context.list')).toHaveLength(reads);
  } finally { dispose(); }
});

// Rescue has its own connection and no status bar that names it, so its blocked Send keeps its words and its focus.
it('keeps the words on a control blocked by the lost connection where no connection status is shown (Rescue)', async () => {
  const { model, data } = await fixtureModel({ lang: 'en' });
  const transport = new FakeTransport();
  const host = document.body.appendChild(document.createElement('div'));
  try {
    act(() => render(<AppRescueConversation main={model} session="rescue" thread="lead" transport={transport} />, host));
    await act(async () => {
      transport.open();
      transport.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.9.1', owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: ['history.window'] } } });
      await settle(transport, fixtureDb());
    });
    const box = host.querySelector('textarea')!;
    act(() => { box.value = 'My own question'; box.dispatchEvent(new Event('input', { bubbles: true })); });
    act(() => { transport.drop(); });
    const send = host.querySelector<HTMLButtonElement>(`button[aria-label="${model.t.value('composer.send')}"]`)!;
    expect([send.disabled, send.getAttribute('aria-disabled'), send.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')])
      .toEqual([false, 'true', model.t.value('activity.actionDisconnected')]);
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});
