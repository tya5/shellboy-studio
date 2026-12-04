// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import type { DesignContext } from '../../../ui-core/src';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { App } from '../screens/App';

const config = { name: 'company', path: '/guides/company', launch_provided: true, read_only: true };
const team = { name: 'team', path: '/guides/team' };
const hint = { t: 'changed', list: false, thread_ids: [], config_changed: true } as const;

async function mountRegistry() {
  const f = await fixtureModel();
  const host = document.body.appendChild(document.createElement('div'));
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  return { ...f, host, context, close: () => { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('shares the registry read between Settings and open Places; only an owner hint refreshes it', async () => {
  const f = await mountRegistry();
  const { host, context } = f;
  const t = f.model.t.value;
  const sources = () => host.querySelector<HTMLElement>('[data-setting-id="guide.sources"]')!;
  const editor = () => sources().querySelector<HTMLDialogElement>('dialog[open]:not([data-picker-sheet])')!;
  const picker = () => sources().querySelector<HTMLDialogElement>('dialog[data-picker-sheet][open]')!;
  const button = (root: HTMLElement, label: string) => [...root.querySelectorAll('button')].find(node => node.textContent?.trim() === label)!;
  const click = (root: HTMLElement, label: string) => act(async () => { const b = button(root, label); expect(b.disabled).toBe(false); b.focus(); b.click(); });
  const reply = (command: string, index: number, value: unknown) => act(async () => {
    const call = f.t.calls(command)[index]!;
    expect(call.selected_instance ?? (call.args as { instance_id?: string }).instance_id).toBe('i1');
    f.db.answered.add(call.id);
    f.t.ok(call.id, value);
  });
  const changed = () => act(async () => f.t.push({ ...hint, thread_ids: [] }));
  try {
    await act(async () => {
      f.t.push({ t: 'hello', bridge_version: 'test', core_management: true, path_browse: true,
        owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: [] } } });
      render(<App context={context} />, host);
      await settle(f.t, f.db);
      f.model.navigate({ view: 'settings', section: 'agent' });
    });
    await reply('docs.source.list', 0, { items: [config] });
    await vi.waitFor(() => expect(sources().textContent).toContain(t('guide.configOwned')));
    expect(button(sources(), t('guide.removeSource'))).toBeUndefined();
    await click(sources(), t('guide.addSource'));
    await click(editor(), t('picker.browse'));
    const listing = { directory: '/guides/team', home: '/home', ancestors: [{ name: '/', path: '/' }], file: null, entries: [], truncated: false };
    const first = f.t.calls('bridge.path_browse')[0]!;
    await act(async () => f.t.ok(first.id, listing));
    expect(button(picker(), 'company')).toBeDefined();
    expect(f.t.calls('docs.source.list')).toHaveLength(1);
    await changed();
    await reply('docs.source.list', 1, { items: [{ ...config, name: 'new' }] });
    await vi.waitFor(() => expect(button(picker(), 'company')).toBeUndefined());
    expect(button(picker(), 'new')).toBeDefined();
    await click(picker(), t('picker.use'));
    expect(f.t.calls('docs.source.add')).toHaveLength(0);
    await click(editor(), t('threadSettings.save'));
    expect(f.t.calls('docs.source.add')[0]?.args).toEqual(team);
    await reply('docs.source.add', 0, { written: true, source: team });
    expect(f.t.calls('docs.source.list')).toHaveLength(2);
    await vi.waitFor(() => expect(editor()).toBeNull());
    expect(sources().textContent).not.toContain(team.path);
    await changed();
    await reply('docs.source.list', 2, { items: [config, team] });
    await vi.waitFor(() => expect(sources().textContent).toContain(team.path));
    await click(sources(), t('guide.removeSource'));
    await click(editor(), t('guide.removeSource'));
    expect(f.t.calls('docs.source.remove')[0]?.args).toEqual({ name: team.name, expected_path: team.path });
    await changed();
    await reply('docs.source.list', 3, { items: [config] });
    expect(editor()).not.toBeNull();
    await reply('docs.source.remove', 0, { removed: true, written: true, source: team });
    await vi.waitFor(() => expect(editor()).toBeNull());
    expect(f.t.calls('docs.source.list')).toHaveLength(4);
    await act(async () => { f.data.pathBrowse.value = false; });
    await click(sources(), t('guide.addSource'));
    expect(button(editor(), t('picker.browse'))).toBeUndefined();
    expect(editor().textContent).toContain(t('guide.manualPath'));
    const field = editor().querySelector('input')!;
    await act(async () => { field.value = '/remote/path'; field.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(editor(), t('threadSettings.save'));
    const refused = f.t.calls('docs.source.add')[1]!;
    expect(refused.args).toEqual({ name: 'path', path: '/remote/path' });
    await act(async () => f.t.ownerError(refused.id, 'target_unavailable', 'Docs folder is unavailable'));
    await vi.waitFor(() => expect(editor().textContent).toContain('Docs folder is unavailable'));
    expect(f.t.calls('docs.source.list')).toHaveLength(4);
  } finally {
    f.close();
  }
});

it('reopens after an offscreen hint and never renders a retired owner list', async () => {
  const f = await mountRegistry();
  const calls = () => f.t.calls('docs.source.list');
  const visible = () => f.host.querySelector('[data-setting-id="guide.sources"]')?.textContent ?? '';
  function owner(instanceId: string) {
    return { state: 'connected' as const, info: { protocol_version: 87, instance_id: instanceId, capabilities: [] } };
  }
  try {
    await act(async () => {
      f.t.push({ t: 'hello', bridge_version: 'test', core_management: true, owner: owner('i1') });
      render(<App context={f.context} />, f.host);
      await settle(f.t, f.db);
      f.model.navigate({ view: 'settings', section: 'agent' });
    });
    await vi.waitFor(() => expect(calls()).toHaveLength(1));
    await act(async () => f.t.ok(calls()[0]!.id, { items: [team] }));
    await vi.waitFor(() => expect(visible()).toContain(team.path));

    await act(async () => f.model.navigate({ view: 'settings', section: 'general' }));
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    expect(calls()).toHaveLength(1);
    await act(async () => f.model.navigate({ view: 'settings', section: 'agent' }));
    await vi.waitFor(() => expect(calls()).toHaveLength(2));
    expect(visible()).toContain(team.path);

    await act(async () => f.t.push({ t: 'owner', event: 'restarted', owner: owner('i2') }));
    await vi.waitFor(() => expect(calls()).toHaveLength(3));
    expect(visible()).not.toContain(team.path);
    expect(calls()[2]?.selected_instance).toBe('i2');
    await act(async () => f.t.ok(calls()[2]!.id, { items: [config] }));
    await vi.waitFor(() => expect(visible()).toContain(config.path));
    await act(async () => f.t.ok(calls()[1]!.id, { items: [team] }));
    expect(visible()).toContain(config.path);
    expect(visible()).not.toContain(team.path);
    expect(calls()).toHaveLength(3);

    await act(async () => f.data.retainedBudget.setLimit(0));
    expect(visible()).toContain(config.path); // The active Guides consumer pins the shared cut.
    await act(async () => f.model.navigate({ view: 'settings', section: 'general' }));
    expect(calls()).toHaveLength(3);
    await act(async () => f.model.navigate({ view: 'settings', section: 'agent' }));
    await vi.waitFor(() => expect(calls()).toHaveLength(4));
    expect(visible()).not.toContain(config.path); // The cold cut was evicted under pressure.
  } finally { f.close(); }
});

it('ignores an unrelated hint for Add settlement and publishes later registry reads independently', async () => {
  const f = await mountRegistry();
  const t = f.model.t.value;
  const section = () => f.host.querySelector<HTMLElement>('[data-setting-id="guide.sources"]')!;
  const dialog = () => section().querySelector<HTMLDialogElement>('dialog[open]');
  const button = (root: HTMLElement, label: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent === label)!;
  const lists = () => f.t.calls('docs.source.list');
  try {
    await act(async () => {
      f.t.push({ t: 'hello', bridge_version: 'test', core_management: true,
        owner: { state: 'connected', info: { protocol_version: 87, instance_id: 'i1', capabilities: [] } } });
      render(<App context={f.context} />, f.host);
      await settle(f.t, f.db);
      f.model.navigate({ view: 'settings', section: 'agent' });
    });
    await act(async () => f.t.ok(lists()[0]!.id, { items: [] }));
    await vi.waitFor(() => expect(button(section(), t('guide.addSource')).disabled).toBe(false));
    await act(async () => button(section(), t('guide.addSource')).click());
    await act(async () => { const input = dialog()!.querySelector('input')!; input.value = team.path; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => button(dialog()!, t('threadSettings.save')).click());
    const add = f.t.calls('docs.source.add')[0]!;
    const changed = () => act(async () => f.t.push({ ...hint, thread_ids: [] }));
    await changed(); // An unrelated config change before Core commits the Add.
    await act(async () => f.t.ok(lists()[1]!.id, { items: [config] }));
    await vi.waitFor(() => expect(section().textContent).toContain(config.path));
    expect(dialog()).not.toBeNull();
    expect(button(dialog()!, t('threadSettings.save')).disabled).toBe(true);

    await act(async () => f.t.ok(add.id, { written: true, source: team }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(lists()).toHaveLength(2);
    expect(section().textContent).toContain(config.path);
    expect(section().textContent).not.toContain(team.path);
    expect(section().querySelector('.notice')).toBeNull();

    await changed(); // The actual mutation hint can arrive after the receipt.
    await act(async () => f.t.ownerError(lists()[2]!.id, 'invalid_state', 'Registry read failed'));
    await vi.waitFor(() => expect(section().textContent).toContain('Registry read failed'));
    expect(section().textContent).toContain(config.path);
    expect(dialog()).toBeNull();

    await changed();
    await act(async () => f.t.ok(lists()[3]!.id, { items: [config, team] }));
    await vi.waitFor(() => expect(section().textContent).toContain(team.path));
    expect(section().textContent).not.toContain('Registry read failed');
    expect(lists()).toHaveLength(4);
  } finally { f.close(); }
});
