// @vitest-environment happy-dom
import '@preact/signals';
import { waitForCondition } from '../../../test-support/wait-for-condition.mjs';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { expect, it } from 'vitest';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { App } from '../screens/App';

const previous = '/workspace/OLD.md';
const chosen = '/workspace/AGENTS.md';
const listing = (file: string | null, listing_status: "complete" | "truncated" | "unavailable" = "complete"): import("../../../data/src").PathListing => ({ directory: '/workspace', home: '/home/demo', ancestors: [{ name: '/', path: '/' }], file: file ? { path: file, name: file.slice(file.lastIndexOf("/") + 1), folder: false, kind: "file", bytes: 100, modified: null } : null, listing_status,
  entries: [{ path: chosen, name: 'AGENTS.md', folder: false, kind: "file", bytes: 100, modified: null }] });

async function mountSettings() {
  const f = await fixtureModel({ capabilities: ['thread.settings'], configure(db) {
    db.details.lead = { ...db.details.lead!, agents_path: previous, cwd: '/initial' };
  } });
  const host = document.createElement('div'); document.body.append(host);
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  await act(async () => {
    f.t.push({ t: 'hello', bridge_version: 'test', path_browse: true, owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: ['thread.settings'] } } });
    render(<App context={context} />, host);
    f.model.setPanelTab('settings');
    await settle(f.t, f.db);
  });
  const writes = (field: 'agents' | 'cwd') => f.t.calls('thread.set').filter(call => {
    const args = call.args as Record<string, unknown>;
    return args.thread_id === 'lead' && Object.hasOwn(args, field);
  });
  const t = f.model.t.value;
  const row = (id: 'agents' | 'cwd') => host.querySelector<HTMLElement>(`[data-setting-id="thread.${id}"]`)!;
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog[open][data-picker-sheet]')!;
  const button = (within: HTMLElement, label: string) => [...within.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
  const click = async (within: HTMLElement, label: string) => {
    await act(async () => {
      const target = button(within, label);
      expect(target.disabled).toBe(false);
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      target.focus();
      target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
      target.dispatchEvent(new PointerEvent('click', { bubbles: true, button: 0 }));
    });
  };
  const focusOnBrowse = async (within: HTMLElement) => {
    await waitForCondition('Browse receives return focus', () => document.activeElement === button(within, t('picker.browse')));
  };
  const confirm = async (field: 'agents' | 'cwd', value: string) => {
    const save = writes(field).find(call => (call.args as Record<string, unknown>)[field] === value)!;
    expect(writes(field).map(call => call.args)).toEqual([{ thread_id: 'lead', [field]: value }]);
    dbUpdate(field, value);
    f.db.answered.add(save.id);
    await act(async () => f.t.ok(save.id, f.db.details.lead));
    await act(async () => { f.t.push({ t: 'changed', list: false, thread_ids: ['lead'], config_changed: false }); await settle(f.t, f.db); });
    expect(row(field).textContent).toContain(value);
  };
  const dbUpdate = (field: 'agents' | 'cwd', value: string) => {
    f.db.details.lead = { ...f.db.details.lead!, [field === 'agents' ? 'agents_path' : 'cwd']: value };
  };
  const responded = new Set<number>();
  const respond = async (path: string, value: ReturnType<typeof listing>) => {
    const call = await waitForCondition(`new Picker request for ${path}`, () => f.t.calls('bridge.path_browse').find(call => {
      const args = call.args as { instance_id?: string; path?: string };
      return !responded.has(call.id) && args.instance_id === 'i1' && args.path === path;
    }));
    responded.add(call.id);
    await act(async () => f.t.ok(call.id, value));
    return call;
  };
  return { ...f, writes, confirm, focusOnBrowse, tLabel: t, row, dialog, button, click, respond, close: () => { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('chooses or cancels an instruction-file path without writing until the existing Save', async () => {
  const f = await mountSettings();
  const t = f.tLabel, row = f.row('agents');
  try {
    await f.click(row, t('threadSettings.change'));
    const input = () => row.querySelector<HTMLInputElement>('input')!;
    expect(input().value).toBe(previous);
    await f.click(row, t('picker.browse'));
    await f.respond(previous, listing(previous));
    await f.click(f.dialog(), 'AGENTS.md');
    await f.click(f.dialog(), t('threadSettings.cancel'));
    expect(input().value).toBe(previous);
    await f.focusOnBrowse(row);
    expect(f.writes('agents')).toHaveLength(0);

    await f.click(row, t('picker.browse'));
    expect((await f.respond(previous, listing(previous))).args).toMatchObject({ path: previous });
    const pathField = f.dialog().querySelector('input')!;
    await act(async () => {
      pathField.value = '/workspace';
      pathField.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { pathField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect((await f.respond('/workspace', listing(null))).args).toMatchObject({ path: '/workspace' });
    expect(f.button(f.dialog(), t('picker.use')).disabled).toBe(true);
    expect(f.dialog().querySelector('[role="status"]')?.textContent).toBe(t('picker.emptyChoice'));
    expect(input().value).toBe(previous);
    await f.click(f.dialog(), 'AGENTS.md');
    await f.click(f.dialog(), t('picker.use'));
    expect(input().value).toBe(chosen);
    await f.focusOnBrowse(row);
    expect(f.writes('agents')).toHaveLength(0);
    const edited = '/workspace/edited.md';
    await act(async () => {
      input().value = edited;
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await f.click(row, t('threadSettings.save'));
    await f.confirm('agents', edited);
  } finally { f.close(); }
});

it('navigates to the directory of a typed file without staging the folder', async () => {
  const f = await mountSettings();
  const t = f.tLabel, row = f.row('cwd');
  try {
    await f.click(row, t('threadSettings.change'));
    await f.click(row, t('picker.browse'));
    await f.respond('/initial', { ...listing(null), directory: '/initial' });
    await f.click(f.dialog(), t('picker.home'));
    await f.respond('/home/demo', { ...listing(null), directory: '/home/demo' });
    await f.click(f.dialog(), t('threadSettings.cancel'));
    expect(row.querySelector('input')?.value).toBe('/initial');
    await f.focusOnBrowse(row);
    expect(f.writes('cwd')).toHaveLength(0);
    await f.click(row, t('picker.browse'));
    await f.respond('/initial', { ...listing(null), directory: '/initial' });
    const input = f.dialog().querySelector('input')!;
    await act(async () => {
      input.value = chosen;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect((await f.respond(chosen, listing(chosen, "unavailable"))).args).toMatchObject({ path: chosen });
    expect(f.dialog().querySelector('[aria-current="location"]')?.textContent).toBe('/workspace');
    expect(f.dialog().textContent).toContain(t('picker.listingUnavailable'));
    expect(f.dialog().textContent).not.toContain(t('picker.truncated'));
    expect(f.dialog().querySelector('[role="status"]')?.textContent).toBe(t('picker.emptyChoice'));
    expect(f.button(f.dialog(), t('picker.use')).disabled).toBe(true);
    await f.click(f.dialog(), '/workspace');
    expect(f.dialog().querySelector('[role="status"]')?.textContent).toBe('/workspace');
    expect(f.button(f.dialog(), t('picker.use')).disabled).toBe(false);
    await f.click(f.dialog(), t('picker.use'));
    expect(row.querySelector('input')?.value).toBe('/workspace');
    await f.focusOnBrowse(row);
    expect(f.writes('cwd')).toHaveLength(0);
    await f.click(row, t('threadSettings.save'));
    await f.confirm('cwd', '/workspace');
  } finally { f.close(); }
});

it('uses one folder navigation for a double-click', async () => {
  const f = await mountSettings();
  const t = f.tLabel;
  const folder = '/workspace/guides';
  try {
    const row = f.row('agents');
    await f.click(row, t('threadSettings.change'));
    await f.click(row, t('picker.browse'));
    await f.respond(previous, { ...listing(previous), entries: [{ path: folder, name: 'guides', folder: true, kind: null, bytes: null, modified: null }] });
    const control = f.button(f.dialog(), 'guides');
    act(() => {
      control.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      control.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      control.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    });
    const read = await f.respond(folder, { ...listing(null), directory: folder, entries: [] });
    expect(f.dialog().querySelector('[aria-current="location"]')?.textContent).toBe(folder);
    expect(f.t.calls('bridge.path_browse').filter(call => (call.args as { path?: string }).path === folder).map(call => call.id)).toEqual([read.id]);
  } finally { f.close(); }
});

it('does not apply a previously opened folder picker after Core is replaced', async () => {
  const f = await mountSettings();
  const t = f.tLabel;
  try {
    const row = f.row('cwd');
    await f.click(row, t('threadSettings.change'));
    await f.click(row, t('picker.browse'));
    const held = await waitForCondition('original owner folder read held', () => f.t.calls('bridge.path_browse').find(call => {
      const args = call.args as { instance_id?: string; path?: string };
      return args.instance_id === 'i1' && args.path === '/initial';
    }));
    f.db.answered.add(held.id);
    await act(async () => {
      f.t.push({ t: 'hello', bridge_version: 'test', path_browse: true, owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'replacement', capabilities: ['thread.settings'] } } });
      await settle(f.t, f.db);
    });
    await act(async () => f.t.ok(held.id, listing(null)));
    expect(f.dialog()).toBeNull();
    const currentRow = f.row('cwd');
    const input = currentRow.querySelector('input');
    expect(input?.value ?? currentRow.textContent).toContain('/initial');
    expect(currentRow.textContent).not.toContain('/workspace');
    expect(f.writes('cwd')).toHaveLength(0);
  } finally { f.close(); }
});
