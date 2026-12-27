// @vitest-environment happy-dom
import { DEFAULT_RETAINED_BYTES, retainedStringBytes } from '../../../data/src/retained-budget';
import { domPublication } from '../../../test-support/dom-publication';
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import type { DesignContext } from '../../../ui-core/src';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { App } from '../screens/App';

const config = { name: 'company', path: '/guides/company', launch_provided: true, read_only: true };
const team = { name: 'team', path: '/guides/team' };
const hint = { t: 'changed', list: false, thread_ids: [], config_changed: true } as const;

function namedDialog(host: HTMLElement, name: string) {
  return [...host.querySelectorAll<HTMLDialogElement>('dialog[open]')].find(dialog => {
    const label = dialog.getAttribute('aria-labelledby');
    return label && host.ownerDocument.getElementById(label)?.textContent === name;
  }) ?? null;
}

async function mountRegistry(options?: Parameters<typeof fixtureModel>[0]) {
  const f = await fixtureModel(options);
  const host = document.body.appendChild(document.createElement('div'));
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: 'console', themes: [{ name: 'light' }] }])), updatePrefs: () => {}, designs: [], submitToken: async () => false };
  const list = (owner: string) => f.t.request('docs.source.list', call =>
    call.selected_instance === owner && Object.keys(call.args as object).length === 0);
  const ids = (command = 'docs.source.list') => new Set(f.t.calls(command).map(call => call.id));
  const listIds = (owner: string) => f.t.calls('docs.source.list').filter(call => call.selected_instance === owner).map(call => call.id);
  const reply = (call: { id: number }, value: unknown) => act(async () => {
    f.db.answered.add(call.id);
    f.t.ok(call.id, value);
  });
  let pendingPublication: ReturnType<typeof domPublication> | undefined;
  const observe = (published: () => boolean) => { pendingPublication = domPublication(host, published); return pendingPublication.promise; };
  return { ...f, observe, host, context, list, ids, listIds, reply, close: () => { pendingPublication?.dispose(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('shares the registry read between Settings and open Places; only an owner hint refreshes it', async () => {
  const f = await mountRegistry({ ownerResponds: call => call.command !== 'docs.source.list' });
  const { host, context } = f;
  const t = f.model.t.value;
  const sources = () => host.querySelector<HTMLElement>(`section[aria-label="${t('guide.sources')}"]`)!;
  const editor = () => namedDialog(host, t('guide.addSource'))!;
  const picker = () => namedDialog(host, t('picker.folder'))!;
  const button = (root: HTMLElement, label: string) => [...root.querySelectorAll('button')].find(node => buttonAccessibleName(node) === label)!;
  const click = (root: HTMLElement, label: string) => act(async () => { const b = button(root, label); expect(b.disabled).toBe(false); b.focus(); b.click(); });
  const changed = async () => {
    const request = f.list('i1');
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    return request;
  };
  try {
    const initial = f.list('i1');
    await act(async () => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true, path_browse: "available",
        owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: [] } } });
      render(<App context={context} />, host);
      f.model.navigate({ view: 'settings', section: 'docs' });
    });
    const committed = f.observe(() => sources().textContent?.includes(t('guide.configOwned')) === true);
    await f.reply(await initial, { items: [config] });
    await committed;
    expect(sources().textContent).toContain(t('guide.configOwned'));
    expect(button(sources(), t('guide.removeSource'))).toBeUndefined();
    await click(sources(), t('guide.addSource'));
    const beforePicker = f.listIds('i1');
    const browse = f.t.request('bridge.path_browse', call => {
      const args = call.args as { instance_id?: string; path?: string; hidden?: boolean };
      return args.instance_id === 'i1' && args.path === undefined && args.hidden === false;
    });
    await click(editor(), t('picker.browse'));
    const listing = { directory: '/guides/team', home: '/home', ancestors: [{ name: '/', path: '/' }], file: null, entries: [], listing_status: 'complete' };
    const first = await browse;
    const pickerReady = f.observe(() => !!picker() && !!button(picker(), 'company'));
    await f.reply(first, listing);
    await pickerReady;
    expect(button(picker(), 'company')).toBeDefined();
    expect(f.listIds('i1')).toEqual(beforePicker);
    const refreshed = f.observe(() => !!picker() && !button(picker(), 'company') && !!button(picker(), 'new'));
    await f.reply(await changed(), { items: [{ ...config, name: 'new' }] });
    await refreshed;
    expect(button(picker(), 'company')).toBeUndefined();
    expect(button(picker(), 'new')).toBeDefined();
  } finally {
    f.close();
  }
});

it('settles the same-owner guide registry before a single refresh for a hint burst', async () => {
  const f = await mountRegistry({ ownerResponds: call => call.command !== 'docs.source.list' });
  const visible = () => f.host.querySelector('[data-setting-id="guide.sources"]')?.textContent ?? '';
  try {
    const initial = f.list('i1');
    await act(async () => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true,
        owner: { state: 'connected', info: { protocol_version: 85, instance_id: 'i1', capabilities: [] } } });
      render(<App context={f.context} />, f.host);
      f.model.navigate({ view: 'settings', section: 'docs' });
    });
    const first = await initial;
    const refresh = f.list('i1');
    await act(async () => { for (const _ of [0, 1, 2]) f.t.push({ ...hint, thread_ids: [] }); });
    expect(f.listIds('i1')).toEqual([first.id]);
    expect(f.t.cancels()).not.toContain(first.id);
    const committed = f.observe(() => visible().includes('company'));
    await f.reply(first, { items: [config] });
    await committed;
    const next = await refresh;
    const updated = f.observe(() => visible().includes('team') && !visible().includes('company'));
    await f.reply(next, { items: [team] });
    await updated;
    expect(f.listIds('i1')).toEqual([first.id, next.id]);
  } finally { f.close(); }
});

it('keeps the prior registry on budget refusal and lets its Section retry', async () => {
  const f = await mountRegistry({ ownerResponds: call => call.command !== 'docs.source.list' });
  const registry = () => f.model.guideSources.value.rows?.map(row => row.name);
  const navigate = (section: 'docs' | 'general') => act(async () => f.model.navigate({ view: 'settings', section }));
  const budget = f.data.retainedBudget;
  try {
    const initial = f.list('i1');
    await act(async () => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true,
        owner: { state: 'connected', info: { protocol_version: 87, instance_id: 'i1', capabilities: [] } } });
      render(<App context={f.context} />, f.host);
      f.model.navigate({ view: 'settings', section: 'docs' });
    });
    const visible = () => f.host.querySelector('[data-setting-id="guide.sources"]')?.textContent ?? '';
    const first = await initial;
    const prior = f.observe(() => visible().includes(config.path));
    await f.reply(first, { items: [config] });
    await prior;

    const refresh = f.list('i1');
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    const held = await refresh;
    const oversized = '/guides/' + 'x'.repeat(32 * 1024);
    const limit = budget.usage.peek().used + 16 * 1024;
    budget.setLimit(limit);
    expect(registry()).toEqual(['company']);
    expect(retainedStringBytes(oversized)).toBeGreaterThan(limit - budget.usage.peek().pinned);
    const refused = f.observe(() => !!f.host.querySelector('[data-section-state="stale"] [data-section-slot="retry"]'));
    await f.reply(held, { items: [{ ...team, path: oversized }] });
    await refused;
    expect(registry()).toEqual(['company']);
    expect(f.model.guideSources.value.error?.kind).toBe('invalid_response');
    budget.setLimit(DEFAULT_RETAINED_BYTES);
    expect(f.listIds('i1')).toEqual([first.id, held.id]);
    const reopened = f.list('i1');
    await act(async () => f.host.querySelector<HTMLButtonElement>('[data-setting-id="guide.sources"] [data-section-slot="retry"]')!.click());
    const next = await reopened;
    expect(visible()).toContain(config.path);
    const updated = f.observe(() => visible().includes(team.path) && !visible().includes(config.path));
    await f.reply(next, { items: [team] });
    await updated;
    await navigate('general');
    await navigate('docs');
    expect(visible()).toContain(team.path);
    expect(f.listIds('i1')).toEqual([first.id, held.id, next.id]);
  } finally { f.close(); }
});

it('keeps the old cut unconfirmed until replacement and ignores its retired read', async () => {
  const f = await mountRegistry({ ownerResponds: call => call.command !== 'docs.source.list' });
  const visible = () => f.host.querySelector('[data-setting-id="guide.sources"]')?.textContent ?? '';
  function owner(instanceId: string) {
    return { state: 'connected' as const, info: { protocol_version: 87, instance_id: instanceId, capabilities: [] } };
  }
  try {
    const initial = f.list('i1');
    await act(async () => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true, owner: owner('i1') });
      render(<App context={f.context} />, f.host);
      f.model.navigate({ view: 'settings', section: 'docs' });
    });
    const committed = f.observe(() => visible().includes(team.path));
    await f.reply(await initial, { items: [team] });
    await committed;
    expect(visible()).toContain(team.path);

    await act(async () => f.model.navigate({ view: 'settings', section: 'general' }));
    const beforeHiddenHint = f.listIds('i1');
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    expect(f.listIds('i1')).toEqual(beforeHiddenHint);
    const reopening = f.list('i1');
    await act(async () => f.model.navigate({ view: 'settings', section: 'docs' }));
    const retired = await reopening;
    expect(visible()).toContain(team.path);

    const replacing = f.list('i2');
    await act(async () => f.t.push({ t: 'owner', event: 'restarted', owner: owner('i2') }));
    const replacement = await replacing;
    expect(visible()).toContain(team.path);
    expect(f.model.guideSources.proof()).toBeUndefined();
    const replaced = f.observe(() => visible().includes(config.path));
    await f.reply(replacement, { items: [config] });
    await replaced;
    expect(visible()).toContain(config.path);
    const beforeRetired = f.listIds('i2');
    await f.reply(retired, { items: [team] });
    expect(visible()).toContain(config.path);
    expect(visible()).not.toContain(team.path);
    expect(f.listIds('i2')).toEqual(beforeRetired);

    await act(async () => f.data.retainedBudget.setLimit(0));
    expect(visible()).toContain(config.path); // The active Guides consumer pins the shared cut.
    await act(async () => f.model.navigate({ view: 'settings', section: 'general' }));
    const cold = f.list('i2');
    await act(async () => f.model.navigate({ view: 'settings', section: 'docs' }));
    await cold;
    expect(visible()).not.toContain(config.path); // The cold cut was evicted under pressure.
  } finally { f.close(); }
});

it('keeps Guide registry refresh and recovery independent of Add acknowledgement', async ({ onTestFinished }) => {
  // The owner answers the sidebar's awaiting read, so the reads this test holds keep their link slots.
  const f = await mountRegistry({ route: 'settings', section: 'docs', settle: false,
    ownerResponds: call => call.command === 'thread.list' && (call.args as { awaiting?: string }).awaiting === 'human' });
  const t = f.model.t.value;
  let observer: MutationObserver | undefined;
  onTestFinished(() => { observer?.disconnect(); f.close(); });
  const section = () => f.host.querySelector<HTMLElement>(`section[aria-label="${t('guide.sources')}"]`)!;
  const dialog = () => namedDialog(f.host, t('guide.addSource'));
  const click = (root: ParentNode, label: string) => [...root.querySelectorAll('button')].find(b => buttonAccessibleName(b) === label)!.click();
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
    f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true,
      owner: { state: 'connected', info: { protocol_version: 87, instance_id: 'i1', capabilities: [] } } });
    render(<App context={f.context} />, f.host);
  });
  const ready = publication(() => shows(t('panel.emptyList')));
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
  expect(dialog()?.querySelector('input')?.value).toBe(team.path);

  const beforeReceipt = f.ids();
  const closed = publication(() => !dialog());
  await f.reply(adds[0]!, { written: true, source: team });
  await closed;
  expect(f.ids()).toEqual(beforeReceipt);
  expect(section().textContent).toContain(config.path);
  expect(section().textContent).not.toContain(team.path);

  const failed = await refresh();
  const problem = t('activity.refreshFailed');
  const refused = publication(() => shows(problem));
  await act(async () => f.t.ownerError(failed.id, 'invalid_argument', 'Registry read failed'));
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

it('keeps a mounted Add draft when its in-flight write loses the connection', async () => {
  const f = await mountRegistry({ ownerResponds: call => !call.command.startsWith('docs.source.') });
  const t = f.model.t.value;
  const sourceSection = () => f.host.querySelector<HTMLElement>(`section[aria-label="${t('guide.sources')}"]`)!;
  const sheet = () => namedDialog(f.host, t('guide.addSource'));
  const button = (root: ParentNode, label: string) => [...root.querySelectorAll('button')].find(b => buttonAccessibleName(b) === label)!;
  const owner = (instance_id: string, data_dir = '/fixture') => ({ state: 'connected' as const, info: {
    protocol_version: 87, instance_id, capabilities: [], locations: { data_dir, config_path: null },
  } });
  try {
    const initial = f.list('i1');
    await act(async () => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true, path_browse: 'available', data_dir: '/fixture', owner: owner('i1') });
      render(<App context={f.context} />, f.host);
      f.model.navigate({ view: 'settings', section: 'docs' });
    });
    const shown = f.observe(() => sourceSection().textContent?.includes(config.path) === true);
    await f.reply(await initial, { items: [config] });
    await shown;
    await act(async () => button(sourceSection(), t('guide.addSource')).click());
    const draft = sheet()!;
    const path = draft.querySelector('input')!;
    const save = button(draft, t('threadSettings.save'));
    const browse = button(draft, t('picker.browse'));
    expect(browse.disabled).toBe(false);
    const writing = f.t.request('docs.source.add', () => true);
    await act(async () => {
      path.value = team.path;
      path.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => save.click());
    const write = await writing;
    await act(async () => f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } }));
    expect(sheet()?.querySelector('input')?.value).toBe(team.path);
    expect(button(sheet()!, t('picker.browse')).disabled).toBe(true);
    expect(sheet()!.textContent).not.toContain(t('guide.manualPath'));
    expect(sheet()!.textContent).toContain(t('schedule.unconfirmed'));
    const saveBlocked = () => {
      const action = button(sheet()!, t('threadSettings.save'));
      return action.disabled || action.getAttribute('aria-disabled') === 'true';
    };
    expect(saveBlocked()).toBe(true);
    expect(sourceSection().textContent).toContain(config.path);
    expect(sourceSection().querySelector('[role=alert]')).toBeNull();

    const replacement = f.list('i2');
    await act(async () => f.t.push({ t: 'owner', event: 'restarted', owner: owner('i2') }));
    const reread = await replacement;
    await f.reply(write, { written: true, source: team });
    expect(sheet()?.querySelector('input')?.value).toBe(team.path);
    const confirmed = f.observe(() => !saveBlocked());
    await f.reply(reread, { items: [config] });
    await confirmed;
    expect(f.t.calls('docs.source.add').map(call => call.id)).toEqual([write.id]);

    const moved = f.list('i3');
    await act(async () => f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true, data_dir: '/other-fixture', owner: owner('i3', '/other-fixture') }));
    await moved;
    expect(sheet()).toBeNull();
    expect(sourceSection().textContent).not.toContain(config.path);
  } finally { f.close(); }
});

it('keeps Remove through a hint and closes it only if the confirmed row is gone', async () => {
  const f = await mountRegistry({ ownerResponds: call => call.command !== 'docs.source.list' });
  const t = f.model.t.value;
  const section = () => f.host.querySelector(`section[aria-label="${t('guide.sources')}"]`)!;
  const sheet = () => namedDialog(f.host, t('guide.removeSource'));
  const add = () => [...section().querySelectorAll('button')].find(b => buttonAccessibleName(b) === t('guide.addSource'))!;
  const owner = { state: 'connected' as const, info: { protocol_version: 87, instance_id: 'i1', capabilities: [] } };
  try {
    const initial = f.list('i1');
    await act(async () => {
      f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: 'test', core_management: true, owner });
      render(<App context={f.context} />, f.host);
      f.model.navigate({ view: 'settings', section: 'docs' });
    });
    const loaded = f.observe(() => section()?.textContent?.includes(team.path) === true);
    await f.reply(await initial, { items: [team] });
    await loaded;
    await act(async () => section().querySelector<HTMLButtonElement>(`button[aria-label="${t('guide.removeSource')}"]`)!.click());
    expect(sheet()?.textContent).toContain(team.path);
    const kept = f.list('i1');
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    expect(sheet()?.textContent).toContain(team.path);
    expect(add().disabled).toBe(false);
    const published = f.observe(() => section().textContent?.includes(config.path) === true);
    await f.reply(await kept, { items: [team, config] });
    await published;
    expect(sheet()?.textContent).toContain(team.path);

    const removed = f.list('i1');
    await act(async () => f.t.push({ ...hint, thread_ids: [] }));
    expect(sheet()?.textContent).toContain(team.path);
    const closed = f.observe(() => sheet() === null);
    await f.reply(await removed, { items: [config] });
    await closed;
    expect(f.t.calls('docs.source.remove')).toHaveLength(0);
  } finally { f.close(); }
});
