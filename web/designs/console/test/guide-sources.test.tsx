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

it('shares the registry read between Settings and open Places; only an owner hint refreshes it', async () => {
  const f = await fixtureModel();
  const host = document.body.appendChild(document.createElement('div'));
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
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
    expect(editor()).not.toBeNull();
    await changed();
    await reply('docs.source.list', 2, { items: [config, team] });
    await vi.waitFor(() => expect(editor()).toBeNull());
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
    render(null, host); host.remove(); f.model.dispose(); f.data.stop();
  }
});

it('reopens after an offscreen hint and never accepts a retired owner list', async () => {
  const f = await fixtureModel();
  const calls = () => f.t.calls('docs.source.list');
  function owner(instanceId: string) {
    return { state: 'connected' as const, info: { protocol_version: 87, instance_id: instanceId, capabilities: [] } };
  }
  const read = f.model.guideSources.value;
  try {
    f.t.push({ t: 'hello', bridge_version: 'test', core_management: true, owner: owner('i1') });
    await settle(f.t, f.db);
    f.model.navigate({ view: 'settings', section: 'agent' });
    await vi.waitFor(() => expect(calls()).toHaveLength(1));
    f.t.ok(calls()[0]!.id, { items: [team] });
    await vi.waitFor(() => expect(read.peek().rows?.[0]?.name).toBe('team'));

    f.model.navigate({ view: 'settings', section: 'general' });
    f.t.push({ ...hint, thread_ids: [] });
    expect(calls()).toHaveLength(1);
    f.model.navigate({ view: 'settings', section: 'agent' });
    await vi.waitFor(() => expect(calls()).toHaveLength(2));
    expect(read.peek().rows?.[0]?.name).toBe('team');

    f.t.push({ t: 'owner', event: 'restarted', owner: owner('i2') });
    await vi.waitFor(() => expect(calls()).toHaveLength(3));
    expect(read.peek().rows).toBeUndefined();
    expect(calls()[2]?.selected_instance).toBe('i2');
    f.t.ok(calls()[2]!.id, { items: [config] });
    await vi.waitFor(() => expect(read.peek().rows?.[0]?.name).toBe('company'));
    await act(async () => f.t.ok(calls()[1]!.id, { items: [team] }));
    expect(read.peek().rows?.[0]?.name).toBe('company');
    expect(calls()).toHaveLength(3);
  } finally {
    f.model.dispose(); f.data.stop();
  }
});
