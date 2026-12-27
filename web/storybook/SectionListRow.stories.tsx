import type { Meta, StoryObj } from '@storybook/preact-vite';
import { OverlayHost } from '../designs/console/system/components/OverlayHost';
import { Section } from '../designs/console/system/section/Section';
import type { ListRowSpec } from '../designs/console/system/section/spec';
import { translator } from '../ui-core/src/i18n';

const t = translator('en');
const noop = () => {};
const open = { kind: 'open', open: noop } as const;
const base = { family: 'list', title: 'Review migration instructions', mark: { kind: 'icon', icon: 'work.terminal' }, target: { kind: 'none' } } as const;
const menu = { label: 'Row actions', items: [{ id: 'stop', label: 'Stop', icon: 'action.stop', run: noop }] } as const;
const secondary = { valuePlacement: 'secondary', value: { kind: 'instruction-state', state: 'applied' } } as const;
const command = { left: { kind: 'command', command: 'cargo test --locked' } } as const;
const on = { kind: 'switch', label: 'Enable instructions', on: true, change: noop } as const;
const rows: ListRowSpec[] = [
  { ...base, id: 'plain', title: 'Model responding', mark: { kind: 'thread-status', state: 'running' }, line2: { left: { kind: 'scope', name: 'Verification model' } } },
  { ...base, id: 'disclosure', target: open },
  { ...base, id: 'with-menu', menu, line2: { left: { kind: 'scope', name: 'Verification model' } } },
  { ...base, id: 'value-a', value: { kind: 'definition-state', enabled: true } },
  { ...base, id: 'value-b', value: { kind: 'definition-state', enabled: false } },
  { ...base, ...secondary, id: 'instructions', control: on, target: open, line2: { left: { kind: 'path', path: '/workspace/AGENTS.md' } } },
  { ...base, ...secondary, id: 'instructions-peer', control: on, target: open, line2: { left: { kind: 'path', path: '/workspace/AGENTS.md' } } },
  { ...base, id: 'schedule', title: 'Periodic checks', valuePlacement: 'secondary', value: { kind: 'definition-state', enabled: true }, target: open, menu, line2: { ...command, right: { kind: 'time', iso: '2026-11-07T10:20:00Z' } } },
  { ...base, id: 'schedule-no-time', title: 'Periodic checks', valuePlacement: 'secondary', value: { kind: 'definition-state', enabled: false }, target: open, menu, line2: command },
  { ...base, id: 'execution', title: 'Verification', mark: { kind: 'execution', icon: 'work.terminal', status: 'running', command: 'cargo test --locked' }, target: open, menu },
];

const elapsedReference: ListRowSpec = { ...base, id: 'elapsed-reference', title: 'Elapsed reference', line2: { right: { kind: 'duration', ms: 42_000 } } };

const wallClock: ListRowSpec = { ...base, id: 'wall-clock', title: 'Wall clock', line2: { right: { kind: 'clock-time', iso: '2026-11-07T10:20:00Z' } } };

const meta = { title: 'Console/SectionListRow', decorators: [Story => <OverlayHost><Story /></OverlayHost>] } satisfies Meta;
export default meta;
function rect(root: Element, selector: string) {
  const node = root.querySelector<HTMLElement>(selector);
  if (!node) throw Error(`Missing ${selector}`);
  return node.getBoundingClientRect();
}
function textRect(root: Element, selector: string, firstLine = false) {
  const element = root.querySelector(selector);
  if (!element) throw Error(`Missing ${selector}`);
  const range = document.createRange();
  range.selectNodeContents(element);
  const box = firstLine ? range.getClientRects()[0] : range.getBoundingClientRect();
  if (!box || box.width <= 0 || box.height <= 0) throw Error(`No rendered text in ${selector}`);
  return box;
}
function near(a: number, b: number, fact: string) {
  if (Math.abs(a - b) > 1) throw Error(`${fact}: ${a} versus ${b}`);
}
export const NarrowTracks: StoryObj = {
  render: () => <div data-catalogue-play="pending">{[268, 320, 358].map(width => <div key={width} data-witness-dock={width} style={{ width, maxWidth: '100%' }}>
    <Section subject={`tracks-${width}`} t={t} spec={{ title: `Section body ${width}`, state: 'ready', rows: width === 358 ? [...rows, elapsedReference, wallClock] : rows }} />
  </div>)}</div>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    try {
      const wide = canvasElement.querySelector('[data-witness-dock="358"]');
      if (!wide) throw Error('Missing wide reference row group');
      const switchReference = rect(wide, '[role=switch]');
      const menuSelector = '[data-row-action] button';
      const menuReference = rect(wide, `[data-panel-row-id=execution] ${menuSelector}`);
      if (menuReference.width <= 0 || menuReference.height <= 0) throw Error('Wide execution menu has no hit area');
      const wideDate = wide.querySelector<HTMLElement>('[data-panel-row-id=schedule] .panel-list-fact-right');
      const wideElapsed = wide.querySelector<HTMLElement>('[data-panel-row-id=elapsed-reference] [data-stable-value=elapsed]');
      if (!wideDate || !wideElapsed || wideDate.clientWidth <= 0 || wideDate.scrollWidth <= wideDate.clientWidth) {
        throw Error('Wide date must use the existing bounded time slot');
      }
      near(wideDate.getBoundingClientRect().width, wideElapsed.getBoundingClientRect().width, 'wide date and elapsed slots share a width');
      const wideTime = wideDate.querySelector('time');
      // #541: the truncated date reaches its full text through the shared Tooltip owner, not a native title.
      if (!wideTime || wideTime.title || !wideDate.hasAttribute('data-truncatable')) throw Error('Wide date has no full-date tooltip');
      const clock = wide.querySelector<HTMLElement>('[data-panel-row-id=wall-clock] time');
      const clockSlot = clock?.parentElement;
      if (!clock || !clockSlot || clock.clientWidth <= 0 || clockSlot.scrollWidth > clockSlot.clientWidth + 1 ||
        clock.getBoundingClientRect().right > clockSlot.getBoundingClientRect().right + 1) throw Error('Wide wall clock is clipped');
      for (const root of canvasElement.querySelectorAll('[data-witness-dock]:not([data-witness-dock="358"])')) {
        const row = (id: string) => {
          const found = root.querySelector(`[data-panel-row-id="${id}"]`);
          if (!found) throw Error(`Missing row ${id}`);
          return found;
        };
        const title = (id: string) => rect(row(id), '[data-row-title]');
        const main = (id: string) => rect(row(id), '.panel-list-main');
        near(title('plain').right, main('plain').right, 'menu-less and valueless title fills its row');
        const disclosure = rect(row('disclosure'), '.panel-list-chevron');
        near(disclosure.right, main('disclosure').right, 'disclosure ends at the trigger edge');
        const gap = disclosure.left - title('disclosure').right;
        near(title('plain').width - title('disclosure').width, disclosure.width + gap, 'only the disclosure and its gap reduce width');
        const menu = rect(row('execution'), menuSelector);
        near(menu.width, menuReference.width, 'execution menu retains its hit width');
        near(menu.height, menuReference.height, 'execution menu retains its hit height');
        const valueSelector = '[data-section-slot=value]';
        for (const [id, label] of [['value-a', t('schedule.on')], ['value-b', t('schedule.off')]] as const) {
          const value = row(id).querySelector(valueSelector);
          if (value?.textContent !== label) throw Error(`Missing visible state ${label}`);
          const box = rect(row(id), valueSelector);
          const text = textRect(row(id), valueSelector);
          near(text.left, box.left, `${label} uses its intrinsic width`);
          near(text.right, box.right, `${label} fits its slot`);
          near(box.right, main(id).right, `${label} aligns to the trailing edge`);
          near(title(id).left, title('plain').left, `${label} keeps the title start`);
          near(title(id).right, box.left - gap, `${label} leaves the remaining space to the title`);
        }
        const control = (id: string) => rect(row(id), '[role=switch]');
        near(control('instructions').x, control('instructions-peer').x, 'comparable switch column');
        near(control('instructions').height, switchReference.height, 'switch retains its hit height');
        near(control('instructions').width, switchReference.width, 'switch retains its hit width');
        near(control('instructions').top, row('instructions').getBoundingClientRect().top, 'switch aligns with the title edge');
        const slot = (id: string, selector: string) => rect(row(id), selector);
        near(textRect(row('instructions'), '.panel-list-fact-left').bottom, textRect(row('instructions'), '[data-section-slot=value]').bottom, 'path and status baseline');
        near(textRect(row('schedule-no-time'), '.panel-list-fact-left').bottom, textRect(row('schedule-no-time'), '[data-section-slot=value]').bottom, 'absent timestamp consumes no line');
        const time = row('schedule').querySelector('time');
        if (!time || time.clientWidth <= 0 || time.clientHeight <= 0 ||
          time.scrollWidth > time.clientWidth + 1 || time.scrollHeight > time.clientHeight + 1) throw Error('Full date is absent or clipped');
        const timeBox = time.getBoundingClientRect();
        const facts = slot('schedule', '.panel-list-facts');
        const datedStatus = slot('schedule', '[data-section-slot=value]');
        const undatedStatus = slot('schedule-no-time', '[data-section-slot=value]');
        near(textRect(row('schedule'), 'time', true).bottom, textRect(row('schedule'), '[data-section-slot=value]').bottom, 'date and status share a text line');
        near(datedStatus.right, undatedStatus.right, 'dated and undated status share an end edge');
        if (timeBox.right > datedStatus.left) throw Error('Timestamp overlaps status');
        if (textRect(row('schedule'), 'time').bottom <= textRect(row('schedule'), '.panel-list-fact-left').bottom ||
          timeBox.left < facts.left - 1 || timeBox.right > facts.right + 1 ||
          timeBox.top < facts.top - 1 || timeBox.bottom > facts.bottom + 1) throw Error('Timestamp escapes its facts line');
      }
    } catch (error) {
      canvasElement.querySelector('[data-catalogue-play]')?.setAttribute('data-catalogue-play', String(error));
      throw error;
    }
    canvasElement.querySelector('[data-catalogue-play]')?.removeAttribute('data-catalogue-play');
  },
};
