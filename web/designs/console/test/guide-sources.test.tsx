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

async function mountRegistry(options?: Parameters<typeof fixtureModel>[0]) {
  const f = await fixtureModel(options);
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
  const editor = () => host.querySelector<HTMLDialogElement>('dialog[open]:not([data-picker-sheet])')!;
  const picker = () => host.querySelector<HTMLDialogElement>('dialog[data-picker-sheet][open]')!;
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

it('keeps Guide registry refresh and recovery independent of Add acknowledgement', async ({ onTestFinished }) => {
  const f = await mountRegistry({ route: 'settings', section: 'agent', settle: false });
  const t = f.model.t.value;
  let observer: MutationObserver | undefined;
  onTestFinished(() => { observer?.disconnect(); f.close(); });
  const section = () => f.host.querySelector<HTMLElement>('[data-setting-id="guide.sources"]')!;
  const dialog = () => f.host.querySelector<HTMLDialogElement>('dialog[open]');
  const click = (root: ParentNode, label: string) => [...root.querySelectorAll('button')].find(b => b.textContent === label)!.click();
  const nextList = (before: ReadonlySet<number>) => {
    const calls = f.t.calls('docs.source.list').filter(call => !before.has(call.id));
    expect(calls.map(call => call.selected_instance)).toEqual(['i1']);
    return calls[0]!;
  };
  const refresh = async () => {
    const before = f.ids();
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    return nextList(before);
  };
  const publication = (published: () => boolean) => new Promise<void>(resolve => {
    observer = new MutationObserver(check);
    function check() {
      if (!published()) return;
      observer?.disconnect();
      observer = undefined;
      resolve();
    }
    observer.observe(f.host, { childList: true, subtree: true, characterData: true });
    check();
  });
  const shows = (text: string) => section().textContent?.includes(text) === true;
  const beforeMount = f.ids();
  await act(async () => {
    f.t.push({ t: 'hello', bridge_version: 'test', core_management: true,
      owner: { state: 'connected', info: { protocol_version: 87, instance_id: 'i1', capabilities: [] } } });
    render(<App context={f.context} />, f.host);
  });
  const ready = publication(() => shows(t('guide.noSources')));
  await f.reply(nextList(beforeMount), { items: [] });
  await ready;
  await act(async () => click(section(), t('guide.addSource')));
  await act(async () => {
    const input = dialog()!.querySelector('input')!;
    input.value = team.path;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submitted = dialog()!;
  await act(async () => click(submitted, t('threadSettings.save')));
  const adds = f.t.calls('docs.source.add');
  expect(adds.map(call => [call.selected_instance, call.args])).toEqual([['i1', team]]);

  const priorList = await refresh();
  const priorRows = publication(() => shows(config.path));
  await f.reply(priorList, { items: [config] });
  await priorRows;
  expect(dialog()).toBe(submitted);

  const beforeReceipt = f.ids();
  const closed = publication(() => !submitted.isConnected);
  await f.reply(adds[0]!, { written: true, source: team });
  await closed;
  expect(f.ids()).toEqual(beforeReceipt);
  expect(section().textContent).toContain(config.path);
  expect(section().textContent).not.toContain(team.path);

  const failed = await refresh();
  const problem = 'Registry read failed';
  const refused = publication(() => shows(problem));
  await act(async () => f.t.ownerError(failed.id, 'invalid_state', problem));
  await refused;
  expect(section().textContent).toContain(config.path);
  expect(section().textContent).not.toContain(team.path);

  const recovery = await refresh();
  const recovered = publication(() => shows(team.path) && !shows(problem));
  await f.reply(recovery, { items: [config, team] });
  await recovered;
  expect(section().textContent).toContain(config.path);
  expect(section().textContent).toContain(team.path);
  expect(section().textContent).not.toContain(problem);
});
