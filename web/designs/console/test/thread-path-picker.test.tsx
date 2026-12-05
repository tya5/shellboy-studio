// @vitest-environment happy-dom
import { render } from 'preact';
import { expect, it } from 'vitest';
import type { PathListing } from '../../../data/src';
import { translator } from '../../../ui-core/src/i18n';
import { CorePathPickerView } from '../screens/CorePathPickerView';
import { choosePath, initCorePathPicker, pathChoice, transitionCorePathPicker as step, type CorePathState } from '../screens/core-path-picker-state';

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
  const state = { ...initCorePathPicker('file', owner), listing: listing(file), staged: file };
  const host = document.body.appendChild(document.createElement('div'));
  const t = translator('en');
  try {
    render(<CorePathPickerView view={{ state, t, locale: 'en', placesOpen: true, workingFolder: '/start',
      guidePlaces: [{ name: 'Guide sources', path: '/registry' }], choiceNote: 'Not saved' }} onIntent={() => {}} returnFocus={() => null} />, host);
    const sheet = host.querySelector('dialog[open]')!;
    expect(sheet.querySelector('h2')?.textContent).toBe(t('picker.file'));
    expect(sheet.querySelector('input')?.value).toBe('/workspace');
    expect(sheet.querySelector('details')?.textContent).toBe([t('picker.places'), t('picker.home'), t('picker.threadFolder'), t('picker.root'), 'Guide sources'].join(''));
    expect([...sheet.querySelectorAll('[data-picker-result]')].map(row => row.textContent)).toEqual(['guides', 'AGENTS.md', 'logo.PNG']);
    expect(sheet.querySelector('table caption')?.textContent).toBe(t('picker.contents'));
    expect(sheet.querySelector('footer [role="status"]')?.textContent).toBe(`${chosen}Not saved`);
    expect([...sheet.querySelectorAll<HTMLButtonElement>('footer button')].map(button => [button.textContent, button.disabled])).toEqual([[t('threadSettings.cancel'), false], [t('picker.use'), false]]);
  } finally { render(null, host); host.remove(); }
});

it('renders a navigable folder with an unavailable listing and no staged choice', () => {
  const state = { ...initCorePathPicker('folder', owner), listing: listing(file, 'unavailable') };
  const host = document.body.appendChild(document.createElement('div'));
  const t = translator('en');
  try {
    render(<CorePathPickerView view={{ state, t, locale: 'en', placesOpen: false }} onIntent={() => {}} returnFocus={() => null} />, host);
    const sheet = host.querySelector('dialog[open]')!;
    expect(sheet.querySelector('h2')?.textContent).toBe(t('picker.folder'));
    expect(sheet.querySelector('button[aria-current="location"]')?.textContent).toBe('/workspace');
    expect(sheet.querySelector('[role="alert"]')?.textContent).toBe(t('picker.listingUnavailable'));
    expect(sheet.textContent).not.toContain(t('picker.truncated'));
    expect(sheet.querySelector('footer [role="status"]')?.textContent).toBe(t('picker.emptyChoice'));
    expect(sheet.querySelector<HTMLButtonElement>('footer button:last-child')?.disabled).toBe(true);
  } finally { render(null, host); host.remove(); }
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
  expect(second.request).toMatchObject({ path: image.path, hidden: true, sequence: 2 });
  expect(step(second, old)).toBe(second);
  const current = listed(second, listing(image));
  expect(pathChoice(current)).toEqual(image);
  expect(step(current, old)).toBe(current);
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
  expect(step(revised, refusal)).toBe(revised);
  expect(step(retired, refusal)).toBe(retired);
  expect(step(pending, { ...refusal, owner: 'replacement' })).toBe(pending);
  expect(step(pending, { type: 'browse', owner: 'replacement', path: chosen })).toBe(pending);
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
