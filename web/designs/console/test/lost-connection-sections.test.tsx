// @vitest-environment happy-dom
// Studio #603: a lost connection is the status bar's fact, not a failed read of each right-panel Section. The right
// panel and the composer keep every box over a Core restart; only a refresh that failed while connected is stale.
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { render } from '../../../test/mounted-render';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { settle } from '../../../data/test/harness';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { App } from '../screens/App';
import { CONNECTION_STATUS_ID } from '../screens/AppConnection';
import { acrossRestart, renderedShape } from '../../../test-support/connection-states';

const definition = { enabled: true, cwd: '/fixture', description: null, latest: null };
const capabilities = ['history.window', 'thread.settings', 'config.edit'];

async function mountPanel(failStatus: { value: boolean }, failCommands = { value: false }) {
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
    constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
    override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
  });
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities,
    configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === 'schedule.list' ? { ok: true, result: { thread_id: 'lead', items: [{ ...definition, schedule_id: 'nightly', command: 'make nightly', cron: '0 2 * * *', at: null, next_at: null }] } }
        : call.command === 'service.list' ? { ok: true, result: { thread_id: 'lead', items: [{ ...definition, service_id: 'docs', name: 'docs-preview', command: 'npm run docs' }] } }
        : call.command === 'context.list' && failCommands.value ? { ok: false, code: 'internal', message: 'read failed' }
        : call.command === 'context.list' ? { ok: true, result: { thread_id: 'lead', items: [{ name: 'git-status', command: 'git status --short', timeout_ms: 2000 }] } }
        : call.command === 'layer.list' ? { ok: true, result: { items: [{ id: 'review', owner: 'user', scope: 'thread', thread_id: 'lead', read_only: false, enabled: true, applied: true, source: { kind: 'text', text: 'Review rules' }, registration_id: 'R1' }] } }
        : call.command === 'status' && failStatus.value ? { ok: false, code: 'internal', message: 'read failed' }
        : answer(call);
    } });
  const host = document.body.appendChild(document.createElement('div'));
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 1280 });
  const answered = async () => { for (let i = 0; i < 4; i++) await act(async () => { await settle(f.t, f.db); }); };
  await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
  vi.unstubAllGlobals();
  // The Work tab and then the Thread tab are opened, so both keep their reads.
  for (const tab of ['work', 'thread']) { act(() => { host.querySelector<HTMLButtonElement>(`[data-panel-tab="${tab}"]`)!.click(); }); await answered(); }
  const panel = host.querySelector<HTMLElement>('[data-panel-root]')!;
  const dispose = () => { vi.unstubAllGlobals(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); };
  return { f, host, panel, answered, dispose, t: f.model.t.value };
}

it.each(['owner', 'socket'] as const)('keeps the right panel and the composer in place over a Core restart: connected, lost, reads outstanding, settled (%s)', async via => {
  const { f, host, panel, dispose, t } = await mountPanel({ value: false });
  try {
    const sections = () => [...panel.querySelectorAll<HTMLElement>('section[data-section]')].map(section => `${section.getAttribute('aria-label')}:${section.dataset.sectionState}`);
    expect(sections()).toEqual(expect.arrayContaining([`${t('panel.directChildren')}:ready`, `${t('panel.usage')}:ready`, `${t('instructions.title')}:ready`, `${t('contextCommands.heading')}:ready`]));
    expect(sections().every(entry => entry.endsWith(':ready') || entry.endsWith(':empty'))).toBe(true);
    const states = await acrossRestart(f, () => renderedShape(panel, host.querySelector('.composer-root')), via, { instance_id: 'i2', capabilities });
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
