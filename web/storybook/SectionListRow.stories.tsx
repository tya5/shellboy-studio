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
  { ...base, id: 'schedule', title: 'Periodic checks', ...secondary, menu, line2: { ...command, right: { kind: 'time', iso: '2026-11-07T10:20:00Z' } } },
  { ...base, id: 'schedule-no-time', title: 'Periodic checks', ...secondary, menu, line2: command },
  { ...base, id: 'execution', title: 'Verification', mark: { kind: 'execution', icon: 'work.terminal', status: 'running', command: 'cargo test --locked' }, target: open, menu },
];

const meta = { title: 'Console/SectionListRow', decorators: [Story => <OverlayHost><Story /></OverlayHost>] } satisfies Meta;
export default meta;
function rect(root: Element, selector: string) {
  const node = root.querySelector<HTMLElement>(selector);
  if (!node) throw Error(`Missing ${selector}`);
  return node.getBoundingClientRect();
}
function textBottom(root: Element, selector: string) {
  const element = root.querySelector(selector);
  if (!element) throw Error(`Missing ${selector}`);
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().bottom;
}
function near(a: number, b: number, fact: string) {
  if (Math.abs(a - b) > 1) throw Error(`${fact}: ${a} versus ${b}`);
}
export const NarrowTracks: StoryObj = {
  render: () => <div data-catalogue-play="pending">{[268, 320, 340].map(width => <div key={width} data-witness-dock={width} style={{ width, maxWidth: '100%' }}>
    <Section subject={`tracks-${width}`} t={t} spec={{ title: `Section body ${width}`, state: 'ready', rows }} />
  </div>)}</div>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    const reference = rect(canvasElement, '[data-witness-dock="340"] [role=switch]');
    try { for (const root of canvasElement.querySelectorAll('[data-witness-dock]:not([data-witness-dock="340"])')) {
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
      const menuBox = (id: string) => rect(row(id), '[data-row-action] button');
      near(menuBox('execution').width, menuBox('with-menu').width, 'execution menu hit target');
      near(rect(row('value-a'), '[data-section-slot=value]').width, rect(row('value-b'), '[data-section-slot=value]').width, 'comparable value widths');
      const control = (id: string) => rect(row(id), '[role=switch]');
      near(control('instructions').x, control('instructions-peer').x, 'comparable switch column');
      near(control('instructions').height, reference.height, 'switch retains its hit height');
      near(control('instructions').width, reference.width, 'switch retains its hit width');
      near(control('instructions').top, row('instructions').getBoundingClientRect().top, 'switch aligns with the title edge');
      const slot = (id: string, selector: string) => rect(row(id), selector);
      near(textBottom(row('instructions'), '.panel-list-fact-left'), textBottom(row('instructions'), '[data-section-slot=value]'), 'path and status baseline');
      near(textBottom(row('schedule-no-time'), '.panel-list-fact-left'), textBottom(row('schedule-no-time'), '[data-section-slot=value]'), 'absent timestamp consumes no line');
      const time = row('schedule').querySelector('time');
      if (!time || time.scrollWidth > time.clientWidth + 1 && time.clientWidth !== 0) throw Error('Full date is clipped');
      const timeBox = slot('schedule', '.panel-list-fact-right');
      if (textBottom(row('schedule'), 'time') <= textBottom(row('schedule'), '.panel-list-fact-left') || timeBox.right > main('schedule').right + 1) throw Error(`Timestamp escapes its facts line: ${JSON.stringify(timeBox)}`);
    }
    } catch (error) {
      canvasElement.querySelector('[data-catalogue-play]')?.setAttribute('data-catalogue-play', String(error));
      throw error;
    }
    canvasElement.querySelector('[data-catalogue-play]')?.removeAttribute('data-catalogue-play');
  },
};
