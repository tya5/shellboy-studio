// @vitest-environment happy-dom
// Studio #603: a lost connection is the status bar's fact, not a failed read of each right-panel Section. The right
// panel and the composer keep every box over a Core restart; only a refresh that failed while connected is stale.
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { render } from '../../../test/mounted-render';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { settle, summary } from '../../../data/test/harness';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { App } from '../screens/App';
import { CONNECTION_STATUS_ID } from '../screens/AppConnection';
import { acrossRestart, renderedShape } from '../../../test-support/connection-states';

const definition = { enabled: true, cwd: '/fixture', description: null, latest: null };
const capabilities = ['history.window', 'thread.settings', 'config.edit', 'attachment.list.page'];
// The bridge always says core_management; a restart's hello says it again (Studio #603: a closed socket resets no hello fact).
const bridgeFacts = { desktop: true, core_management: true };
const attachment = { attachment_id: 'managed', source_node_id: 'source', thread_id: 'lead', path: '/fixture/photo.png', kind: 'image', delivery_status: 'applied', selected: true, managed: true };

/** The data directory the fixture owner serves: "b" holds other data, so a move shows whether anything of "a" stays (#603). */
const directory = { value: 'a' as 'a' | 'b' };
const usageOf = (input: number) => ({ ok: true as const, result: { thread_id: 'lead', coverage: { scope_complete: true }, model_attempts: { completed: { count: input / 1000,
  input_tokens: { known_sum: input, overflow: false, unknown_count: 0 }, output_tokens: { known_sum: 10, overflow: false, unknown_count: 0 }, cached_tokens: { known_sum: 0, overflow: false, unknown_count: 0 } } } } });

async function mountPanel(failStatus: { value: boolean }, failCommands = { value: false }) {
  directory.value = 'a';
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
    constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
    override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
  });
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities, desktop: true,
    configure(db) {
      // A running Run with a running shell, so the shell's menu and "Stop everything" are holders too.
      db.threads.lead = summary('lead', { ...db.threads.lead, activity: 'tools' });
      db.details.lead = { ...db.details.lead!, run_id: 'run-1', turn_id: 'turn-1' };
      (db.work.lead ??= []).push({ kind: 'turn', id: 'turn-1', thread_id: 'lead', run_id: 'run-1', state: 'running' },
        { kind: 'shell', id: 'inspect', thread_id: 'lead', run_id: 'run-1', execution_id: 'inspect', state: 'running', description: 'Inspect' },
        { kind: 'message', id: 'queued', thread_id: 'lead', message_id: 'queued', state: 'accepted', excerpt: 'Queued' });
      const answer = db.answer.bind(db);
      const work = db.work.lead;
      db.answer = call => call.command === 'status' && failStatus.value ? { ok: false, code: 'internal', message: 'read failed' }
        : directory.value === 'b' && call.command === 'status' ? (db.work.lead = [], answer(call))
        : directory.value === 'b' && (call.command === 'schedule.list' || call.command === 'service.list') ? { ok: true, result: { thread_id: 'lead', items: [] } }
        : directory.value === 'b' && call.command === 'context.list' ? { ok: true, result: { thread_id: 'lead', items: [{ name: 'other-directory', command: 'ls', timeout_ms: 2000 }] } }
        : call.command === 'usage.get' && !(call.args as { group_by?: string }).group_by ? usageOf(directory.value === 'a' ? 160000 : 7000)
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
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 1280 });
  const answered = async () => { for (let i = 0; i < 4; i++) await act(async () => { await settle(f.t, f.db); }); };
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  vi.unstubAllGlobals();
  // The Outputs and Work tabs and then the Thread tab are opened, so all three keep their reads.
  for (const tab of ['outputs', 'work', 'thread']) { act(() => { host.querySelector<HTMLButtonElement>(`[data-panel-tab="${tab}"]`)!.click(); }); await answered(); }
  const panel = host.querySelector<HTMLElement>('[data-panel-root]')!;
  const dispose = () => { vi.unstubAllGlobals(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); };
  return { f, host, panel, answered, dispose, t: f.model.t.value };
}

it.each([['owner', 'thread'], ['socket', 'thread'], ['owner', 'outputs'], ['socket', 'outputs'], ['owner', 'work'], ['socket', 'work']] as const)('keeps the right panel and the composer in place over a Core restart: connected, lost, reads outstanding, settled (%s, %s tab)', async (via, tab) => {
  const { f, host, panel, dispose, t } = await mountPanel({ value: false });
  try {
    const sections = () => [...panel.querySelectorAll<HTMLElement>('section[data-section]')].map(section => `${section.getAttribute('aria-label')}:${section.dataset.sectionState}`);
    if (tab === 'work') {
      act(() => { host.querySelector<HTMLButtonElement>('[data-panel-tab="work"]')!.click(); });
      // The running shell's menu and "Stop everything" are part of the panel the restart must not move.
      expect(panel.querySelector(`button[aria-label="${t('action.shellMenu')}"]`)).not.toBeNull();
      expect(panel.querySelector(`button[aria-label="${t('activity.runningActions')}"]`)).not.toBeNull();
    } else if (tab === 'outputs') {
      act(() => { host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click(); });
      // A managed attachment's remove button is part of the panel the restart must not move.
      expect(panel.querySelector(`button[aria-label="${t('attachment.removeNamed', { name: 'photo.png' })}"]`)).not.toBeNull();
    } else {
      expect(sections()).toEqual(expect.arrayContaining([`${t('panel.directChildren')}:ready`, `${t('panel.usage')}:ready`, `${t('instructions.title')}:ready`, `${t('contextCommands.heading')}:ready`]));
    }
    expect(sections().every(entry => entry.endsWith(':ready') || entry.endsWith(':empty'))).toBe(true);
    const states = await acrossRestart(f, () => renderedShape(panel, host.querySelector('.composer-root')), via, { instance_id: 'i2', capabilities }, '/temp/owner-a', bridgeFacts);
    expect(states.lost).toEqual(states.connected);
    expect(states['reads outstanding']).toEqual(states.connected);
    expect(states.settled).toEqual(states.connected);
  } finally { dispose(); }
});

it.each(['owner', 'socket'] as const)('names the status bar, not a caption, on every action blocked only by the lost connection (%s)', async via => {
  const { f, host, panel, dispose, t } = await mountPanel({ value: false });
  try {
    const actions = '[data-panel-root] button, .composer-root button';
    const enabled = new Set([...host.querySelectorAll<HTMLButtonElement>(actions)].filter(button => !button.disabled && button.getAttribute('aria-disabled') !== 'true'));
    act(() => { if (via === 'socket') f.t.drop(); else f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } }); });
    expect(host.querySelector(`#${CONNECTION_STATUS_ID}`)).not.toBeNull();
    expect(host.textContent).not.toContain(t('activity.actionDisconnected'));
    expect(panel.querySelector('[data-section-slot=status]')).toBeNull();
    // Every action that ran before and is blocked now keeps its button and names the status bar's connection status.
    const blocked = [...host.querySelectorAll<HTMLButtonElement>(actions)].filter(button => enabled.has(button) && (button.disabled || button.getAttribute('aria-disabled') === 'true'));
    expect(blocked.length).toBeGreaterThan(0);
    for (const button of blocked) expect([button.getAttribute('aria-label') ?? button.textContent, button.disabled, button.getAttribute('aria-describedby')?.split(' ')])
      .toEqual([button.getAttribute('aria-label') ?? button.textContent, false, expect.arrayContaining([CONNECTION_STATUS_ID])]);
  } finally { dispose(); }
});

it('marks a refresh that failed while connected as stale, in its own words', async () => {
  const failStatus = { value: false };
  const { f, panel, answered, dispose, t } = await mountPanel(failStatus);
  try {
    failStatus.value = true;
    act(() => { f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false }); });
    await answered();
    const work = panel.querySelector<HTMLElement>(`section[aria-label="${t('panel.liveWork')}"]`)!;
    expect(work.dataset.sectionState).toBe('stale');
    expect(work.querySelector('[data-section-slot=status]')?.textContent).toBe(t('activity.refreshFailed'));
  } finally { dispose(); }
});

it('keeps the rows under the failure and offers Retry when the restarted Core fails their first page', async () => {
  const failCommands = { value: false };
  const { f, panel, answered, dispose, t } = await mountPanel({ value: false }, failCommands);
  try {
    const commands = () => panel.querySelector<HTMLElement>(`section[aria-label="${t('contextCommands.heading')}"]`)!;
    failCommands.value = true;
    await act(async () => { f.t.push({ t: 'owner', event: 'restarted', owner: { state: 'connected', info: { protocol_version: 5, instance_id: 'i2', capabilities } } }); });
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
  const { f, panel, answered, dispose, t } = await mountPanel({ value: false }, { value: true });
  try {
    const commands = () => panel.querySelector<HTMLElement>(`section[aria-label="${t('contextCommands.heading')}"]`)!;
    const retry = () => commands().querySelector<HTMLButtonElement>('[data-section-slot=retry]');
    expect(commands().dataset.sectionState).toBe('failed');
    expect(retry()?.getAttribute('aria-disabled')).toBeNull();
    act(() => { if (via === 'socket') f.t.drop(); else f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } }); });
    await answered();
    expect(commands().dataset.sectionState).toBe('failed');
    expect([retry()?.getAttribute('aria-disabled'), retry()?.getAttribute('aria-describedby')?.split(' ')]).toEqual(['true', expect.arrayContaining([CONNECTION_STATUS_ID])]);
    const reads = f.t.calls('context.list').length;
    act(() => { retry()!.click(); });
    expect(f.t.calls('context.list')).toHaveLength(reads);
  } finally { dispose(); }
});

it('sends nothing for a running shell, its Run, a queued message, a service or a schedule that only the earlier instance answered', async () => {
  const { f, host, panel, dispose, t } = await mountPanel({ value: false });
  try {
    const mutations = () => f.t.calls().filter(call => call.command === 'message.cancel' || call.command.startsWith('service.') && call.command !== 'service.list'
      || call.command.startsWith('schedule.') && call.command !== 'schedule.list' || ['shell.background', 'shell.stop', 'run.stop'].includes(call.command)).length;
    act(() => { host.querySelector<HTMLButtonElement>('[data-panel-tab="work"]')!.click(); });
    // The new instance connects; its Work and definition reads are not answered yet.
    await act(async () => { f.t.push({ t: 'owner', event: 'restarted', owner: { state: 'connected', info: { protocol_version: 5, instance_id: 'i2', capabilities } } }); });
    const handle = f.model.handle.value!;
    expect([handle.work.value.unconfirmed, handle.definitions.service.value.unconfirmed, handle.definitions.schedule.value.unconfirmed]).toEqual([true, true, true]);
    // The shell's menu and "Stop everything" keep their place, blocked (#603).
    expect(f.model.shellRunning('inspect')).toBe(true);
    expect(f.model.workBlock()).toBe('unconfirmed');
    expect(panel.querySelector(`button[aria-label="${t('action.shellMenu')}"]`)).not.toBeNull();
    expect(panel.querySelector(`button[aria-label="${t('activity.runningActions')}"]`)).not.toBeNull();
    await act(async () => {
      await f.model.backgroundShell('inspect');
      await f.model.stopShell('inspect');
      await f.model.stopRun('run-1');
      await f.model.runPanelOperation('queued', { kind: 'cancel', target: 'pending' });
      await f.model.runDefinitionAction('service', 'lead', 'docs', 'stop');
      await f.model.runDefinitionAction('schedule', 'lead', 'nightly', 'disable');
      await f.model.runDefinitionAction('schedule', 'lead', 'nightly', 'remove');
    });
    expect(mutations()).toBe(0);
    // A hint is not a new instance: once this instance answers, a hint leaves the rows confirmed.
    for (let i = 0; i < 4; i++) await act(async () => { await settle(f.t, f.db); });
    act(() => { f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false }); });
    expect([handle.work.value.unconfirmed, handle.definitions.service.value.unconfirmed, handle.definitions.schedule.value.unconfirmed]).toEqual([undefined, undefined, undefined]);
    expect(f.model.workBlock()).toBeUndefined();
    expect(f.model.shellRunning('inspect')).toBe(true);
    await act(async () => { void f.model.backgroundShell('inspect'); await settle(f.t, f.db); });
    expect(f.t.calls('shell.background')).toHaveLength(1);
  } finally { dispose(); }
});

it('shows nothing of the old data directory in any holder after a move, and reads each one there, never staying in loading', async () => {
  const { f, host, panel, answered, dispose, t } = await mountPanel({ value: false });
  try {
    const section = (label: string) => panel.querySelector<HTMLElement>(`section[aria-label="${label}"]`);
    const handle = f.model.handle.value!;
    const usage = () => section(t('panel.usage'))?.textContent ?? '';
    const usageA = usage();
    // Every holder of directory a's facts, from one list (#603).
    const holders = () => ({
      work: handle.work.value.value?.items.map(item => item.id) ?? [],
      service: [...handle.definitions.service.value.value?.keys() ?? []],
      schedule: [...handle.definitions.schedule.value.value?.keys() ?? []],
      commands: section(t('contextCommands.heading'))?.textContent?.includes('git-status') ?? false,
      usage: usage() === usageA,
    });
    expect(holders().work).toEqual(['turn-1', 'inspect', 'queued']);
    expect(holders().service).toEqual(['docs']);
    expect(holders().schedule).toEqual(['nightly']);
    expect(holders().commands).toBe(true);
    expect(holders()).toEqual({ work: ['turn-1', 'inspect', 'queued'], service: ['docs'], schedule: ['nightly'], commands: true, usage: true });
    const nothingOfA = { work: [], service: [], schedule: [], commands: false, usage: false };
    directory.value = 'b';
    await act(async () => {
      f.t.drop(); f.t.open();
      f.t.push({ t: 'hello', bridge_version: '0.0.1', ...bridgeFacts, data_dir: '/temp/owner-b', enrolled_owner: null, owner: { state: 'connected', info: { protocol_version: 5, instance_id: 'i3', capabilities } } });
    });
    // Before directory b answers, nothing of a is shown or acted on.
    expect(holders()).toEqual(nothingOfA);
    await answered();
    expect(holders()).toEqual(nothingOfA);
    expect(section(t('contextCommands.heading'))?.dataset.sectionState).toBe('ready');
    expect(section(t('contextCommands.heading'))?.textContent).toContain('other-directory');
    act(() => { host.querySelector<HTMLButtonElement>('[data-panel-tab="work"]')!.click(); });
    expect(panel.querySelector(`button[aria-label="${t('action.shellMenu')}"]`)).toBeNull();
  } finally { dispose(); }
});
