// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { expect, it, vi } from 'vitest';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { App } from '../screens/App';

const previous = '/workspace/OLD.md';
const chosen = '/workspace/AGENTS.md';
const listing = (file: string | null) => ({ directory: '/workspace', home: '/home/demo', ancestors: [{ name: '/', path: '/' }], file, truncated: false,
  entries: [{ path: chosen, name: 'AGENTS.md', folder: false, bytes: 100, modified: null }] });

async function mountSettings() {
  const f = await fixtureModel({ capabilities: ['thread.settings'], configure(db) {
    db.details.lead = { ...db.details.lead!, agents_path: previous, cwd: '/workspace' };
  } });
  const host = document.createElement('div'); document.body.append(host);
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  await act(async () => {
    f.t.push({ t: 'hello', bridge_version: 'test', path_browse: true, owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: ['thread.settings'] } } });
    render(<App context={context} />, host);
    f.model.setPanelTab('settings');
    await settle(f.t, f.db);
  });
  const t = f.model.t.value;
  const row = (id: 'agents' | 'cwd') => host.querySelector<HTMLElement>(`[data-setting-id="thread.${id}"]`)!;
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog[open][data-picker-sheet]')!;
  const button = (within: HTMLElement, label: string) => [...within.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
  const click = async (within: HTMLElement, label: string) => { await act(async () => button(within, label).click()); };
  let reads = 0;
  const respond = async (value: ReturnType<typeof listing>) => {
    const call = await vi.waitFor(() => { const call = f.t.calls('bridge.path_browse')[reads]; expect(call).toBeDefined(); return call!; });
    reads++;
    await act(async () => f.t.ok(call.id, value));
    return call;
  };
  return { ...f, tLabel: t, row, dialog, button, click, respond, close: () => { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('chooses or cancels an instruction-file path without writing until the existing Save', async () => {
  const f = await mountSettings();
  const t = f.tLabel, row = f.row('agents');
  try {
    await f.click(row, t('threadSettings.change'));
    const input = () => row.querySelector<HTMLInputElement>('input')!;
    expect(input().value).toBe(previous);
    await f.click(row, t('picker.browse'));
    await f.respond(listing(previous));
    await f.click(f.dialog(), 'AGENTS.md');
    await f.click(f.dialog(), t('threadSettings.cancel'));
    expect(input().value).toBe(previous);
    expect(f.t.calls('thread.set')).toHaveLength(0);

    await f.click(row, t('picker.browse'));
    expect((await f.respond(listing(previous))).args).toMatchObject({ path: previous });
    await f.click(f.dialog(), 'AGENTS.md');
    await f.click(f.dialog(), t('picker.use'));
    expect(input().value).toBe(chosen);
    expect(f.t.calls('thread.set')).toHaveLength(0);
    await f.click(row, t('threadSettings.save'));
    expect(f.t.calls('thread.set').map(call => call.args)).toEqual([{ thread_id: 'lead', agents: chosen }]);
    const save = f.t.calls('thread.set')[0]!;
    f.db.answered.add(save.id);
    const confirmed = { ...f.db.details.lead!, agents_path: chosen };
    await act(async () => f.t.ok(save.id, confirmed));
    f.db.details.lead = confirmed;
    await act(async () => { f.t.push({ t: 'changed', list: false, thread_ids: ['lead'], config_changed: false }); await settle(f.t, f.db); });
    expect(row.textContent).toContain(chosen);
  } finally { f.close(); }
});

it('navigates to the directory of a typed file without staging the folder', async () => {
  const f = await mountSettings();
  const t = f.tLabel, row = f.row('cwd');
  try {
    await f.click(row, t('threadSettings.change'));
    await f.click(row, t('picker.browse'));
    await f.respond(listing(null));
    const input = f.dialog().querySelector('input')!;
    await act(async () => {
      input.value = chosen;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect((await f.respond(listing(chosen))).args).toMatchObject({ path: chosen });
    expect(f.dialog().querySelector('[aria-current="location"]')?.textContent).toBe('/workspace');
    expect(f.dialog().querySelector('[role="status"]')?.textContent).toBe(t('picker.emptyChoice'));
    expect(f.button(f.dialog(), t('picker.use')).disabled).toBe(true);
    await f.click(f.dialog(), '/workspace');
    expect(f.dialog().querySelector('[role="status"]')?.textContent).toBe('/workspace');
    expect(f.button(f.dialog(), t('picker.use')).disabled).toBe(false);
    expect(f.t.calls('thread.set')).toHaveLength(0);
  } finally { f.close(); }
});
