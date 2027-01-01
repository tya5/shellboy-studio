// Fixture for sidebar-rows.mjs: the real Console on a synthetic owner, with the layout file named in the query.
// Every App is the page that sidebar-rows.mjs serves; it reports its own document, draft and field.
import { signal } from '@preact/signals-core';
import { mount } from '../../index';
import { DESIGNS } from '../../../registry';
import { loadPrefs, type DesignContext, type Prefs } from '../../../../ui-core/src';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { summary } from '../../../../data/test/harness';
import { createLayoutFiles } from '../../../../app/layout-files';
import { admitConsoleLayout } from '../../layout';
import defaultLayout from '../../layout/default.json';

const query = new URLSearchParams(location.search);
const app = (name: string) => ({ part: 'app', name, threadId: 'lead', height: 'regular', params: {} });
const horizontal = (...children: unknown[]) => ({ container: 'horizontal', children });
const part = (name: string) => ({ part: name });
const tabs = defaultLayout.regions.rightSidebar[0]!;
const layouts: Record<string, Record<string, unknown[]>> = {
  'right-two': { rightSidebar: [horizontal(part('decisions'), part('activity')), part('outputs'), part('thread')] },
  'right-four': { rightSidebar: [horizontal(part('decisions'), part('activity'), part('outputs'), part('thread'))] },
  'left-two': { leftSidebar: [part('thread-tools'), horizontal(part('thread-list'), app('notes'))] },
  'left-four': { leftSidebar: [part('thread-tools'), horizontal(part('thread-list'), app('notes'), app('second'), app('third'))] },
  'tabs-app': { rightSidebar: [horizontal(tabs, app('notes'))] },
  main: { main: [horizontal(part('route-content'), app('notes'), app('second'), app('third'))] },
};
const { t, model } = await fixtureModel({ route: 'conversation', threadId: 'lead', lang: 'en', ownerResponds: call => !call.command.startsWith('apps.'),
  configure(db) { db.threads.lead = summary('lead', { title: 'Search history', activity: 'idle' }); } });
const pages = new Map<string, string>();
const answerOwner = t.onOwnerCall!;
t.onOwnerCall = call => {
  const name = (call.args as { name?: string }).name ?? '';
  if (call.command === 'apps.availability') return queueMicrotask(() => t.ok(call.id, { installed: true }));
  if (call.command === 'apps.open') {
    if (!pages.has(name)) pages.set(name, String(pages.size + 1).padStart(32, '0'));
    const key = pages.get(name)!;
    return queueMicrotask(() => t.ok(call.id, { name, thread: 'lead', title: name, url: `/a/${key}/index.html`, session: key, params: {}, labels: [], page: false }));
  }
  if (call.command.startsWith('apps.')) return queueMicrotask(() => t.ok(call.id, {}));
  answerOwner(call);
};
const revision = 'f'.repeat(64);
const fetchReal = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  if (input === '/layout-files') return Promise.resolve(Response.json({ witness: revision }));
  if (input === '/layout-files/witness') return Promise.resolve(Response.json({ version: 1,
    regions: { ...defaultLayout.regions, ...layouts[query.get('layout')!] } }, { headers: { etag: `"${revision}"` } }));
  return fetchReal(input, init);
};
const width = (name: string) => query.has(name) ? Number(query.get(name)) : undefined;
const prefs = signal<Prefs>({ ...loadPrefs({ read: () => null, write: () => {} }, DESIGNS), lang: 'en', theme: query.get('theme')!,
  ...(width('left') && { sidebarWidth: width('left') }), ...(width('right') && { rightPanelWidth: width('right') }) } as Prefs);
const updatePrefs: DesignContext['updatePrefs'] = change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; };
const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({ layoutFile })), admitConsoleLayout);

const box = (element: Element) => { const { x, y, width: w, height, right, bottom } = element.getBoundingClientRect(); return { x, y, width: w, height, right, bottom }; };
const regions = { left: '.side-region', right: '.inspector-region', main: '.main-region' };
const witness = {
  /** Resolves in the frame that draws `match`; a frame is the only notice a changed position gives. The caller's watchdog names the outcome. */
  drawn(match: () => unknown) {
    return new Promise<void>(resolve => {
      const look = () => { if (match()) resolve(); else requestAnimationFrame(look); };
      look();
    });
  },
  cells(region: keyof typeof regions) { return [...document.querySelectorAll(`${regions[region]} .layout-horizontal>.layout-cell`)]; },
  /** The cells' order numbers, row by row from the top and left to right: [[1,2],[3]] is two cells above a third. */
  rows(region: keyof typeof regions) {
    const rows = new Map<number, { x: number; order: number }[]>();
    witness.cells(region).forEach((cell, index) => {
      const { x, y } = box(cell);
      rows.set(Math.round(y), [...rows.get(Math.round(y)) ?? [], { x, order: index + 1 }]);
    });
    return [...rows].sort(([a], [b]) => a - b).map(([, cells]) => cells.sort((a, b) => a.x - b.x).map(cell => cell.order));
  },
  measured(region: keyof typeof regions) {
    return { rows: witness.rows(region), widths: witness.cells(region).map(cell => box(cell).width),
      names: witness.cells(region).flatMap(cell => [...cell.querySelectorAll('.section-title :is(h2,h3)>span:first-child')])
        .filter(name => name.closest('.section-heading')!.getBoundingClientRect().height).map(name => [name.textContent, box(name).width] as const) };
  },
  slot(name: string) { return document.querySelector(`section[aria-label="${name}"]`); },
  frame(name: string) { return document.querySelector<HTMLIFrameElement>(`iframe[title="${name}"]`); },
  box,
  /** The last event of an App's field: 'focus' or 'blur'. */
  field: '',
  /** The App windows that have drawn their page: from then on it takes input. */
  painted: [] as unknown[],
  /** What the App itself holds: its document's identity, draft and focused field. */
  sample(name: string) {
    return new Promise(resolve => {
      const accept = (event: MessageEvent) => {
        if (event.source !== witness.frame(name)?.contentWindow || !event.data?.rowsWitness) return;
        window.removeEventListener('message', accept);
        resolve(event.data.rowsWitness);
      };
      window.addEventListener('message', accept);
      witness.frame(name)!.contentWindow!.postMessage({ sampleRows: true }, '*');
    });
  },
};
Object.assign(window, { witness });
window.addEventListener('message', event => { 
  if (event.data?.rowsField) witness.field = event.data.rowsField;
  if (event.data?.rowsDrawn) witness.painted.push(event.source);
});
mount(document.querySelector('#app')! as HTMLElement, { model, designs: DESIGNS, prefs, updatePrefs, layoutFiles, submitToken: async () => false });
await layoutFiles.select('witness', revision);
window.dispatchEvent(new Event('rows-witness-ready'));
