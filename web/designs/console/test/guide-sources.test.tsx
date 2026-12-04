// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import type { DesignContext } from '../../../ui-core/src';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { waitForCondition } from '../../../test-support/wait-for-condition.mjs';
import { App } from '../screens/App';

const config = { name: 'company', path: '/guides/company', launch_provided: true, read_only: true };
const team = { name: 'team', path: '/guides/team' };
const hint = { t: 'changed', list: false, thread_ids: [], config_changed: true } as const;

async function mountRegistry() {
  const f = await fixtureModel();
  const host = document.body.appendChild(document.createElement('div'));
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), setPrefs: () => {}, designs: [], submitToken: async () => false };
  const exact = async (command: string, owner: string, before: ReadonlySet<number>, match: (args: Record<string, unknown>) => boolean = () => true) => waitForCondition(`${command} for ${owner}`, () => f.t.calls(command).find(call => {
    const args = call.args as Record<string, unknown>;
    return !before.has(call.id) && (call.selected_instance ?? args.instance_id) === owner && match(args);
  }));
  const ids = (command = 'docs.source.list') => new Set(f.t.calls(command).map(call => call.id));
  const listIds = (owner: string) => f.t.calls('docs.source.list').filter(call => call.selected_instance === owner).map(call => call.id);
  const reply = (call: { id: number }, value: unknown) => act(async () => {
    f.db.answered.add(call.id);
    f.t.ok(call.id, value);
  });
  return { ...f, host, context, exact, ids, listIds, reply, close: () => { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); } };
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
  const changed = async () => {
    const before = f.ids();
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    return f.exact('docs.source.list', 'i1', before);
  };
  try {
    await act(async () => {
      f.t.push({ t: 'hello', bridge_version: 'test', core_management: true, path_browse: true,
        owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: [] } } });
      render(<App context={context} />, host);
      await settle(f.t, f.db);
      f.model.navigate({ view: 'settings', section: 'agent' });
    });
    await f.reply(await f.exact('docs.source.list', 'i1', new Set()), { items: [config] });
    await waitForCondition('visible Guide registry state', () => sources().textContent?.includes(t('guide.configOwned')));
    expect(button(sources(), t('guide.removeSource'))).toBeUndefined();
    await click(sources(), t('guide.addSource'));
    const beforePicker = f.listIds('i1');
    const beforeBrowse = f.ids('bridge.path_browse');
    await click(editor(), t('picker.browse'));
    const listing = { directory: '/guides/team', home: '/home', ancestors: [{ name: '/', path: '/' }], file: null, entries: [], listing_status: 'complete' };
    const first = await f.exact('bridge.path_browse', 'i1', beforeBrowse);
    await act(async () => f.t.ok(first.id, listing));
    expect(button(picker(), 'company')).toBeDefined();
    expect(f.listIds('i1')).toEqual(beforePicker);
    await f.reply(await changed(), { items: [{ ...config, name: 'new' }] });
    await waitForCondition('Guide control closed', () => button(picker(), 'company') === undefined);
    expect(button(picker(), 'new')).toBeDefined();
    await click(picker(), t('picker.use'));
    expect(f.t.calls('docs.source.add')).toHaveLength(0);
    await click(editor(), t('threadSettings.save'));
    const add = await f.exact('docs.source.add', 'i1', new Set(), args => args.name === team.name && args.path === team.path);
    const beforeAddReceipt = f.listIds('i1');
    await f.reply(add, { written: true, source: team });
    await waitForCondition('Guide control closed', () => editor() === null);
    expect(f.listIds('i1')).toEqual(beforeAddReceipt);
    expect(sources().textContent).not.toContain(team.path);
    await f.reply(await changed(), { items: [config, team] });
    await waitForCondition('visible Guide registry state', () => sources().textContent?.includes(team.path));
    await click(sources(), t('guide.removeSource'));
    await click(editor(), t('guide.removeSource'));
    const remove = await f.exact('docs.source.remove', 'i1', new Set(), args => args.name === team.name && args.expected_path === team.path);
    await f.reply(await changed(), { items: [config] });
    expect(editor()).not.toBeNull();
    const beforeRemoveReceipt = f.listIds('i1');
    await f.reply(remove, { removed: true, written: true, source: team });
    await waitForCondition('Guide control closed', () => editor() === null);
    expect(f.listIds('i1')).toEqual(beforeRemoveReceipt);
    await act(async () => { f.data.pathBrowse.value = false; });
    await click(sources(), t('guide.addSource'));
    expect(button(editor(), t('picker.browse'))).toBeUndefined();
    expect(editor().textContent).toContain(t('guide.manualPath'));
    const field = editor().querySelector('input')!;
    await act(async () => { field.value = '/remote/path'; field.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(editor(), t('threadSettings.save'));
    const refused = await f.exact('docs.source.add', 'i1', new Set([add.id]), args => args.name === 'path' && args.path === '/remote/path');
    const beforeRefusal = f.listIds('i1');
    await act(async () => f.t.ownerError(refused.id, 'target_unavailable', 'Docs folder is unavailable'));
    await waitForCondition('visible Guide registry state', () => editor().textContent?.includes('Docs folder is unavailable'));
    expect(f.listIds('i1')).toEqual(beforeRefusal);
  } finally {
    f.close();
  }
});

it('reopens after an offscreen hint and never renders a retired owner list', async () => {
  const f = await mountRegistry();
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
    await f.reply(await f.exact('docs.source.list', 'i1', new Set()), { items: [team] });
    await waitForCondition('visible Guide registry state', () => visible()?.includes(team.path));

    await act(async () => f.model.navigate({ view: 'settings', section: 'general' }));
    const beforeHiddenHint = f.listIds('i1');
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    expect(f.listIds('i1')).toEqual(beforeHiddenHint);
    const beforeReopen = f.ids();
    await act(async () => f.model.navigate({ view: 'settings', section: 'agent' }));
    const retired = await f.exact('docs.source.list', 'i1', beforeReopen);
    expect(visible()).toContain(team.path);

    const beforeReplacement = f.ids();
    await act(async () => f.t.push({ t: 'owner', event: 'restarted', owner: owner('i2') }));
    const replacement = await f.exact('docs.source.list', 'i2', beforeReplacement);
    expect(visible()).not.toContain(team.path);
    await f.reply(replacement, { items: [config] });
    await waitForCondition('visible Guide registry state', () => visible()?.includes(config.path));
    const beforeRetired = f.listIds('i2');
    await f.reply(retired, { items: [team] });
    expect(visible()).toContain(config.path);
    expect(visible()).not.toContain(team.path);
    expect(f.listIds('i2')).toEqual(beforeRetired);

    await act(async () => f.data.retainedBudget.setLimit(0));
    expect(visible()).toContain(config.path); // The active Guides consumer pins the shared cut.
    await act(async () => f.model.navigate({ view: 'settings', section: 'general' }));
    const beforeColdOpen = f.ids();
    await act(async () => f.model.navigate({ view: 'settings', section: 'agent' }));
    await f.exact('docs.source.list', 'i2', beforeColdOpen);
    expect(visible()).not.toContain(config.path); // The cold cut was evicted under pressure.
  } finally { f.close(); }
});

it('ignores an unrelated hint for Add settlement and publishes later registry reads independently', async () => {
  const f = await mountRegistry();
  const t = f.model.t.value;
  const section = () => f.host.querySelector<HTMLElement>('[data-setting-id="guide.sources"]')!;
  const dialog = () => section().querySelector<HTMLDialogElement>('dialog[open]');
  const button = (root: HTMLElement, label: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent === label)!;
  try {
    await act(async () => {
      f.t.push({ t: 'hello', bridge_version: 'test', core_management: true,
        owner: { state: 'connected', info: { protocol_version: 87, instance_id: 'i1', capabilities: [] } } });
      render(<App context={f.context} />, f.host);
      await settle(f.t, f.db);
      f.model.navigate({ view: 'settings', section: 'agent' });
    });
    await f.reply(await f.exact('docs.source.list', 'i1', new Set()), { items: [] });
    await waitForCondition('Add source enabled', () => button(section(), t('guide.addSource'))?.disabled === false);
    await act(async () => button(section(), t('guide.addSource')).click());
    await act(async () => { const input = dialog()!.querySelector('input')!; input.value = team.path; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => button(dialog()!, t('threadSettings.save')).click());
    const add = await f.exact('docs.source.add', 'i1', new Set(), args => args.name === team.name && args.path === team.path);
    const changed = async () => {
      const before = f.ids();
      await act(async () => f.t.push({ ...hint, thread_ids: [] }));
      return f.exact('docs.source.list', 'i1', before);
    };
    await f.reply(await changed(), { items: [config] }); // An unrelated change before Add commits.
    await waitForCondition('visible Guide registry state', () => section().textContent?.includes(config.path));
    expect(dialog()).not.toBeNull();
    expect(button(dialog()!, t('threadSettings.save')).disabled).toBe(true);

    const beforeAddReceipt = f.listIds('i1');
    await act(async () => f.t.ok(add.id, { written: true, source: team }));
    await waitForCondition('Guide control closed', () => dialog() === null);
    expect(f.listIds('i1')).toEqual(beforeAddReceipt);
    expect(section().textContent).toContain(config.path);
    expect(section().textContent).not.toContain(team.path);

    const failed = await changed(); // The mutation hint can arrive after the receipt.
    await act(async () => f.t.ownerError(failed.id, 'invalid_state', 'Registry read failed'));
    await waitForCondition('visible Guide registry state', () => section().textContent?.includes('Registry read failed'));
    expect(section().textContent).toContain(config.path);
    expect(dialog()).toBeNull();

    await f.reply(await changed(), { items: [config, team] });
    await waitForCondition('visible Guide registry state', () => section().textContent?.includes(team.path));
    expect(section().textContent).not.toContain('Registry read failed');
  } finally { f.close(); }
});
