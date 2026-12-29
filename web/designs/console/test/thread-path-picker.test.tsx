// @vitest-environment happy-dom
import { screenData } from "./fixtures/screen-data";
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { signal } from '@preact/signals-core';
import { expect, it, vi } from 'vitest';
import type { Outcome, PathListing, ThreadDetails } from '../../../data/src';
import { translator } from '../../../ui-core/src/i18n';
import { OverlayHost } from '../system/components/OverlayHost';
import { ThreadSettingsPanel } from '../screens/ThreadSettingsPanel';
import { CorePathPickerView, pickerParentShortcut } from '../screens/CorePathPickerView';
import { choosePath, initCorePathPicker, pathChoice, transitionCorePathPicker as step, type CorePathState, type CorePathIntent } from '../screens/core-path-picker-state';

const button = (root: ParentNode, name: string) => [...root.querySelectorAll('button')].find(node => node.textContent?.trim() === name);

const owner = 'owner-one';
const chosen = '/workspace/AGENTS.md';
const file = { path: chosen, name: 'AGENTS.md', folder: false, kind: 'file', bytes: 100, modified: null } as const;
const folder = { path: '/workspace/guides', name: 'guides', folder: true, kind: null, bytes: null, modified: null } as const;
const image = { ...file, path: '/workspace/logo.PNG', name: 'logo.PNG', bytes: 9000 };
const hidden = { ...file, path: '/workspace/.draft.md', name: '.draft.md' };
const listing = (resolved: PathListing['file'] = null, listing_status: PathListing['listing_status'] = 'complete'): PathListing => ({
  directory: '/workspace', home: '/home/demo', ancestors: [{ name: '/', path: '/' }],
  file: resolved, listing_status, entries: [file, image, folder, hidden],
});
const browse = (state: CorePathState, path?: string, resolveChoice = true) => step(state, { type: 'browse', owner, path, resolveChoice });
const listed = (state: CorePathState, result: PathListing) => step(state, { type: 'listed', owner, request: state.request!, listing: result });

it('renders the file layout, returned slice, Places, and the staged choice from values', () => {
  const state = { ...initCorePathPicker('file', owner), listing: listing(file), staged: file, filter: 'md' };
  const host = document.body.appendChild(document.createElement('div'));
  const t = translator('en');
  try {
    act(() => render(<OverlayHost><CorePathPickerView view={{ state, t, locale: 'en', placesOpen: true, workingFolder: '/start',
      guidePlaces: [{ name: 'Guide sources', path: '/registry' }], choiceNote: 'Not saved' }} onIntent={() => {}} returnFocus={() => null} /></OverlayHost>, host));
    const sheet = host.querySelector('dialog[open]')!;
    expect(sheet.querySelector('h2')?.textContent).toBe(t('picker.file'));
    expect(sheet.querySelector('input')?.value).toBe('/workspace');
    expect(button(sheet.querySelector('details')!, 'Guide sources')).toBeDefined();
    expect(button(sheet, 'AGENTS.md')).toBeDefined();
    expect(button(sheet, 'logo.PNG')).toBeUndefined();
    expect(sheet.querySelector('table caption')?.textContent).toBe(t('picker.contents'));
    const status = sheet.querySelector('footer [role="status"]');
    expect(status?.textContent).toContain(chosen);
    expect(status?.textContent).toContain('Not saved');
    expect(button(sheet, t('picker.use'))?.disabled).toBe(false);
  } finally { act(() => render(null, host)); host.remove(); }
});

it('renders a navigable folder with an unavailable listing and no staged choice', () => {
  const state = { ...initCorePathPicker('folder', owner), listing: listing(file, 'unavailable') };
  const host = document.body.appendChild(document.createElement('div'));
  const t = translator('en');
  try {
    act(() => render(<OverlayHost><CorePathPickerView view={{ state, t, locale: 'en', placesOpen: false }} onIntent={() => {}} returnFocus={() => null} /></OverlayHost>, host));
    const sheet = host.querySelector('dialog[open]')!;
    expect(sheet.querySelector('h2')?.textContent).toBe(t('picker.folder'));
    expect(sheet.querySelector('span[aria-current="location"]')?.textContent).toBe('workspace');
    expect(button(sheet, t('picker.selectCurrent'))).toBeDefined();
    expect(sheet.querySelector('[role="alert"]')?.textContent).toBe(t('picker.listingUnavailable'));
    expect(sheet.textContent).not.toContain(t('picker.truncated'));
    expect(sheet.querySelector('footer [role="status"]')?.textContent).toBe(t('picker.emptyChoice'));
    expect(button(sheet, t('picker.use'))?.disabled).toBe(true);
  } finally { act(() => render(null, host)); host.remove(); }
});

it('stages only eligible outcomes, using the current filter and the request purpose', () => {
  const pending = browse(initCorePathPicker('file', owner), chosen);
  const filtered = step(pending, { type: 'filter', value: 'png' });
  expect(pathChoice(listed(filtered, listing(file)))).toBeUndefined();
  expect(pathChoice(listed(filtered, listing(image)))).toEqual(image);
  const typed = step(listed(pending, listing()), { type: 'type', value: '/workspace/A' });
  expect(pathChoice(typed)).toBeUndefined();
  expect(pathChoice(step(typed, { type: 'stage', selected: file }))).toEqual(file);
  const start = initCorePathPicker('folder', owner);
  expect(pathChoice(listed(browse(start, chosen), listing(file)))).toBeUndefined();
  expect(pathChoice(listed(browse(start, '/workspace'), listing()))).toEqual({ path: '/workspace', folder: true });
  expect(pathChoice(listed(browse(start, '/workspace', false), listing()))).toBeUndefined();
});

it.each(['listed', 'refused'] as const)('ignores an old %s before and after the newer result', type => {
  const first = browse(initCorePathPicker('file', owner), chosen);
  const second = step(first, { type: 'browse', owner, path: image.path, hidden: true });
  const old = type === 'listed'
    ? { type, request: first.request!, owner, listing: listing(file) }
    : { type, request: first.request!, owner, error: 'Obsolete refusal' };
  const stillPending = step(second, old);
  expect(stillPending.request).toMatchObject({ path: image.path, hidden: true });
  expect(stillPending.listing).toBeUndefined();
  expect(stillPending.error).toBeUndefined();
  expect(pathChoice(stillPending)).toBeUndefined();
  const latest = listing(image);
  const current = step(stillPending, { type: 'listed', owner, request: second.request!, listing: latest });
  const afterLate = step(current, old);
  expect(afterLate.request).toBeUndefined();
  expect(afterLate.listing).toEqual(latest);
  expect(afterLate.error).toBeUndefined();
  expect(pathChoice(afterLate)).toEqual(image);
});

it('keeps the listing and typed text on refusal; typing, retirement, and owner changes invalidate results', () => {
  const prior = listed(browse(initCorePathPicker('file', owner), chosen), listing(file));
  const typed = step(prior, { type: 'type', value: '/not-readable' });
  const pending = browse(typed, typed.typed);
  const refusal = { type: 'refused', request: pending.request!, owner, error: 'Path refused' } as const;
  const refused = step(pending, refusal);
  expect(refused).toMatchObject({ listing: prior.listing, typed: typed.typed, error: 'Path refused' });
  expect(refused.request).toBeUndefined();
  expect(pathChoice(refused)).toBeUndefined();
  const revised = step(pending, { type: 'type', value: '/new-address' });
  const retired = step(pending, { type: 'retire' });
  for (const state of [revised, retired]) {
    const afterLate = step(state, refusal);
    expect(afterLate.request).toBeUndefined();
    expect(afterLate.typed).toEqual(state.typed);
    expect(afterLate.listing).toEqual(prior.listing);
    expect(afterLate.error).toBeUndefined();
    expect(pathChoice(afterLate)).toBeUndefined();
  }
  for (const afterMismatch of [
    step(pending, { ...refusal, owner: 'replacement' }),
    step(pending, { type: 'browse', owner: 'replacement', path: chosen }),
  ]) {
    expect(afterMismatch.request).toMatchObject({ owner, path: typed.typed });
    expect(afterMismatch.listing).toEqual(prior.listing);
    expect(afterMismatch.error).toBeUndefined();
    expect(pathChoice(afterMismatch)).toBeUndefined();
  }
});

it('commits only a ready choice or eligible direct activation for the original owner', () => {
  const pending = browse(initCorePathPicker('file', owner), chosen);
  const ready = listed(pending, listing(file));
  expect(choosePath(ready, owner)).toEqual(file);
  expect(choosePath(ready, 'replacement', file)).toBeUndefined();
  expect(choosePath(pending, owner, file)).toBeUndefined();
  const typed = step(ready, { type: 'type', value: '/workspace/l' });
  expect(choosePath(typed, owner)).toBeUndefined();
  expect(choosePath(typed, owner, image)).toEqual(image);
});


it('browses once per folder gesture, stages Choose locally, and writes only on settings Save', async () => {
  const prior = '/workspace';
  const details: ThreadDetails = { thread_id: 'lead', title: 'Lead', cwd: prior, connection: 'local', model: 'default', shells_count: 0 };
  const t = translator('en');
  const reads: { path: string | undefined; deliver: (outcome: Outcome<PathListing>) => void }[] = [];
  const browsePath = vi.fn((_owner: string, path: string | undefined, _hidden: boolean) => new Promise<Outcome<PathListing>>(deliver => {
    reads.push({ path, deliver });
  }));
  const setThreadSetting = vi.fn(async (_thread: string, _field: string, value: string): Promise<Outcome<ThreadDetails>> => ({ ok: true, value: { ...details, cwd: value } }));
  const cwdWrites = () => setThreadSetting.mock.calls.filter(([thread, field]) => thread === 'lead' && field === 'cwd');
  const scope = { threadId: details.thread_id, capture: (current: () => boolean) => current };
  const pathBrowse = signal<import('../../../data/src/protocol').PathBrowse>('available');
  const model: Parameters<typeof ThreadSettingsPanel>[0]['model'] = {
    t: signal(t), lang: signal<'en' | 'ja'>('en'), details: signal(details), connection: signal('connected'), config: { connectionKind: () => 'http' },
    data: screenData({
      owner: signal({ state: 'connected', info: { instance_id: owner, protocol_version: 85, capabilities: ['thread.settings'] } }),
      capabilities: signal(['thread.settings']), pathBrowse, availability: signal('connected'), connection: signal('open'), threadRows: signal(new Map()),
    }),
    guideSources: { value: { rows: undefined, error: undefined }, watchPicker: () => () => {} },
    ops: { browsePath, setThreadSetting },
  };
  const host = document.body.appendChild(document.createElement('div'));
  const click = (root: ParentNode, label: string) => act(() => button(root, label)!.click());
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog[open]')!;
  const deliver = async (path: string, value: PathListing) => {
    const request = reads.shift()!;
    expect(request.path).toBe(path);
    await act(async () => { request.deliver({ ok: true, value }); });
  };
  try {
    act(() => render(<OverlayHost><ThreadSettingsPanel model={model} scope={scope} details={details} saved={{...details, detail_revision: 0}} action={{threadId: details.thread_id, isCurrent: () => true, commit: () => {}}} /></OverlayHost>, host));
    const row = host.querySelector('[data-setting-id="thread.cwd"]')!;
    const draft = () => row.querySelector('input')?.value;
    act(() => row.querySelector<HTMLButtonElement>(`button[aria-label="${t('threadSettings.changeNamed', { field: t('threadSettings.cwd') })}"]`)!.click());
    click(row, t('picker.browse'));
    await deliver(prior, listing(file));
    click(dialog(), t('threadSettings.cancel'));
    expect(draft()).toBe(prior);
    expect(cwdWrites()).toHaveLength(0);

    for (const [reason, message] of [
      ['remote_owner', 'Core is on another computer. Enter the path manually.'],
      ['rescue_session', 'Browsing is unavailable in a rescue session. Enter the path manually.'],
    ] as const) {
      act(() => { pathBrowse.value = reason; });
      expect(button(row, t('picker.browse'))).toBeUndefined();
      expect(row.textContent).toContain(message);
      expect(draft()).toBe(prior);
    }
    act(() => { pathBrowse.value = 'available'; });

    click(row, t('picker.browse'));
    await deliver(prior, listing());
    const destination = button(dialog(), 'guides')!;
    act(() => {
      destination.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      destination.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      destination.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    });
    expect(browsePath.mock.calls.filter(([, path]) => path === folder.path)).toEqual([[owner, folder.path, false]]);
    await deliver(folder.path, { ...listing(), directory: folder.path });
    click(dialog(), t('picker.use'));
    expect(draft()).toBe(folder.path);
    expect(cwdWrites()).toHaveLength(0);
    await act(async () => { button(row, t('threadSettings.save'))!.click(); });
    expect(cwdWrites().map(([, , value]) => value)).toEqual([folder.path]);
  } finally { act(() => render(null, host)); host.remove(); }
});

it('uses the platform parent shortcut without swallowing plain, repeated or IME arrows', () => {
  const key = (fields: KeyboardEventInit) => new KeyboardEvent('keydown', { key: 'ArrowUp', ...fields });
  expect(pickerParentShortcut(key({ metaKey: true }), true)).toBe(true);
  expect(pickerParentShortcut(key({ altKey: true }), false)).toBe(true);
  for (const mac of [true, false]) {
    const modifier = mac ? { metaKey: true } : { altKey: true };
    expect(pickerParentShortcut(key({}), mac)).toBe(false);
    expect(pickerParentShortcut(key({ ...modifier, isComposing: true }), mac)).toBe(false);
    expect(pickerParentShortcut(key({ ...modifier, repeat: true }), mac)).toBe(false);
    expect(pickerParentShortcut(key({ ...modifier, ctrlKey: true }), mac)).toBe(false);
  }
});

it('publishes a collapsed ancestor and a suggested path, keeping focus at the address', () => {
  const t = translator('ja');
  const host = document.body.appendChild(document.createElement('div'));
  const visits: string[] = [];
  const ancestors = [{ name: '/', path: '/' }, { name: 'workspace', path: '/workspace' }, { name: 'teams', path: '/workspace/teams' }];
  const directory = '/workspace/teams/projects';
  const row = { ...folder, path: `${directory}/guides` };
  const facts = { ...listing(), directory, ancestors, entries: [row] };
  const workspace = { ...facts, directory: '/workspace', ancestors: ancestors.slice(0, 1), entries: [] };
  const guides = { ...facts, directory: row.path, ancestors: [...ancestors, { name: 'projects', path: directory }], entries: [] };
  let state: CorePathState = { ...initCorePathPicker('folder', owner), listing: facts };
  const onIntent = (intent: CorePathIntent) => {
    if (intent.type === "choose" || intent.type === "close") return;

    if (intent.type === 'browse') visits.push(intent.path!);
    state = intent.type === "browse" ? step(state, { ...intent, owner }) : step(state, intent); draw();
  };
  const draw = () => render(<OverlayHost><CorePathPickerView view={{ state, t, locale: 'ja', placesOpen: false }} onIntent={onIntent} returnFocus={() => null} /></OverlayHost>, host);
  const accept = (published: PathListing) => act(() => { state = step(state, { type: 'listed', owner, request: state.request!, listing: published }); draw(); });
  try {
    act(draw);
    const dialog = host.querySelector('dialog[open]')!;
    const address = dialog.querySelector('input')!;
    const nav = dialog.querySelector('nav')!;
    const crumb = () => nav.querySelector('[aria-current=location]')!;
    expect(crumb().matches('button,a,input,[role=button],[role=link]')).toBe(false);
    expect(crumb().textContent).toBe('projects');
    expect(address.value).toBe(directory);
    expect(button(dialog, t('picker.selectCurrent'))).toBeDefined();
    const type = (value: string) => act(() => { address.focus(); address.value = value; address.dispatchEvent(new Event('input', { bubbles: true })); });
    const openOverflow = () => act(() => nav.querySelector<HTMLButtonElement>('[aria-haspopup=menu]')!.click());
    type(`${directory}/g`);
    expect(dialog.querySelector('[data-picker-suggestions]')?.textContent).toContain(t('picker.suggestions'));
    openOverflow();
    const middle = [...dialog.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find(item => item.getAttribute('aria-label') === 'workspace')!;
    act(() => middle.click());
    expect(visits).toEqual(['/workspace']);
    expect(crumb().textContent).toBe('projects');
    accept(workspace);
    expect(crumb().textContent).toBe('workspace');
    expect(document.activeElement).toBe(address);
    expect(dialog.querySelector('[data-picker-suggestions]')).toBeNull();
    act(() => onIntent({ type: 'browse', path: directory }));
    accept(facts);
    type(`${directory}/g`);
    act(() => void address.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
    const suggestion = button(dialog.querySelector('[data-picker-suggestions]')!, row.path)!;
    expect(document.activeElement).toBe(suggestion);
    act(() => suggestion.click());
    expect(visits.at(-1)).toBe(row.path);
    accept(guides);
    expect(crumb().textContent).toBe('guides');
    expect(document.activeElement).toBe(address);
    expect(dialog.querySelector('[data-picker-suggestions]')).toBeNull();
    const shortcut = dialog.getAttribute('aria-keyshortcuts');
    expect(['Meta+ArrowUp', 'Alt+ArrowUp']).toContain(shortcut);
    const goUp = () => act(() => void address.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'ArrowUp', bubbles: true, cancelable: true, metaKey: shortcut === 'Meta+ArrowUp', altKey: shortcut === 'Alt+ArrowUp',
    })));
    goUp();
    expect(visits.at(-1)).toBe(directory);
    accept(facts);
    expect(crumb().textContent).toBe('projects');
    act(() => onIntent({ type: 'browse', path: '/' }));
    accept({ ...facts, directory: '/', ancestors: [], entries: [] });
    expect(crumb().textContent).toBe('/');
    const count = visits.length;
    goUp();
    expect(visits).toHaveLength(count);
  } finally { act(() => render(null, host)); host.remove(); }
});
