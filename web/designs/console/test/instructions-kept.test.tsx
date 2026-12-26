// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import type { ServerFrame } from '../../../data/src/protocol';
import { domPublication } from '../../../test-support/dom-publication';
import { signalArrival } from '../../../test-support/signal-arrival';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { Instructions } from '../screens/Instructions';
import { ConnectionStatus } from '../system/connection-status';
import { OverlayHost } from '../system/components/OverlayHost';

const layer = { id: 'policy', owner: 'user', scope: 'global', thread_id: null, read_only: false, enabled: true, applied: false, source: { kind: 'text', text: 'Global policy' }, registration_id: 'R1' };
const hello = (instance_id: string, data_dir = '/temp/owner-a'): ServerFrame => ({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', data_dir,
  owner: { state: 'connected', info: { protocol_version: 5, instance_id, operation_epoch: `${instance_id}.0`, capabilities: ['config.edit', 'events.named_request_fence'] } } });

/** The Core Instructions page over the real store: its layer reads and writes are answered by the test. */
async function page() {
  const f = await fixtureModel({ route: 'settings', section: 'instructions', capabilities: ['config.edit'], ownerResponds: call => !call.command.startsWith('layer.') });
  const host = document.body.appendChild(document.createElement('div'));
  const list = () => f.t.request('layer.list', () => true);
  const read = list();
  act(() => render(<ConnectionStatus.Provider value="connection-status"><OverlayHost><Instructions model={f.model} /></OverlayHost></ConnectionStatus.Provider>, host));
  const shown = (test: () => boolean) => domPublication(host, test).promise;
  const answer = async (call: { id: number }) => {
    // Accepted from the live instance: the switch takes a press again.
    const published = shown(() => host.querySelector('[role="switch"]')?.getAttribute('aria-disabled') === null);
    f.t.okRaw(call.id, { items: [layer] });
    await published;
  };
  await answer(await read);
  const tr = f.model.t.value;
  const button = (label: string) => [...host.ownerDocument.querySelectorAll('button')].find(node => node.textContent === label || node.getAttribute('aria-label') === label);
  const toggle = () => host.querySelector<HTMLElement>('[role="switch"]')!;
  const sheetField = () => host.ownerDocument.querySelector<HTMLInputElement | HTMLTextAreaElement>('dialog[open] input, dialog[open] textarea');
  const type = (text: string) => act(() => { const field = sheetField()!; field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); });
  /** The switch names the status bar's connection status: only the lost connection blocks it. */
  const byConnection = () => (toggle()?.getAttribute('aria-describedby') ?? '').split(' ').includes('connection-status');
  /** The bridge drops; settles when the page shows the loss. */
  const lose = async () => {
    const lost = signalArrival(() => f.model.connection.value === 'connected' ? undefined : true);
    const shownLost = shown(() => !!host.querySelector('[role="switch"]') && byConnection());
    f.t.drop();
    await lost.promise;
    await shownLost;
  };
  /** A new hello after a loss; resolves with the layer read it asks, once the page shows `rendered`. */
  const greet = async (instance: string, rendered: () => boolean, dataDir?: string) => {
    const asked = list();
    const published = shown(rendered);
    f.t.open(); f.t.push(hello(instance, dataDir));
    const call = await asked;
    await published;
    return call;
  };
  return { ...f, host, tr, button, toggle, byConnection, sheetField, type, lose, greet, answer, dispose() { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('keeps the layers and the typed text of an open sheet over a loss and a restart, and saves only after the new instance has read them (#678)', async () => {
  const p = await page();
  const { tr, host, button, toggle } = p;
  try {
    act(() => button(tr('instructions.add'))!.click());
    p.type('docs/review.md');
    const save = () => button(tr('instructions.save'))!;
    await p.lose();
    expect([host.textContent?.includes('Global policy'), p.sheetField()?.value, save().getAttribute('aria-disabled')]).toEqual([true, 'docs/review.md', 'true']);
    // Connected again: the switch is held by its read, no longer by the connection.
    const confirming = await p.greet('i2', () => !p.byConnection());
    expect([host.textContent?.includes('Global policy'), p.sheetField()?.value]).toEqual([true, 'docs/review.md']);
    expect([save().getAttribute('aria-disabled'), toggle().getAttribute('aria-disabled')]).toEqual(['true', 'true']);
    act(() => save().click());
    expect(p.t.calls('layer.add')).toHaveLength(0);
    await p.answer(confirming);
    expect([save().getAttribute('aria-disabled'), toggle().getAttribute('aria-disabled')]).toEqual([null, null]);
    act(() => save().click());
    const add = p.t.calls('layer.add');
    expect(add.map(call => [call.selected_instance, (call.args as { file?: string }).file])).toEqual([['i2', 'docs/review.md']]);
  } finally { p.dispose(); }
});

it('keeps the layers of a refused read with its Retry, holds every write, and reads again only on Retry (#678)', async () => {
  const p = await page();
  const { tr, host, button, toggle } = p;
  try {
    const refused = p.t.request('layer.list', () => true);
    p.t.push({ t: 'changed', thread_ids: [], list: false, config_changed: true });
    const call = await refused;
    const failed = domPublication(host, () => !!button(tr('action.retry'))).promise;
    p.t.ownerError(call.id, 'io_failed', 'unreadable');
    await failed;
    const reads = p.t.calls('layer.list').length;
    // The refusal is the section's alone: the kept rows' controls are held without words of their own.
    expect([host.textContent?.includes('Global policy'), host.textContent?.includes(tr('instructions.unavailable')), toggle().getAttribute('aria-disabled')]).toEqual([true, false, 'true']);
    act(() => toggle().click());
    // A read is asked inside the event that asks it: none was asked after the refusal.
    expect([p.t.calls('layer.update').length, p.t.calls('layer.list').length]).toEqual([0, reads]);
    const again = p.t.request('layer.list', () => true);
    act(() => button(tr('action.retry'))!.click());
    await p.answer(await again);
    expect([button(tr('action.retry')), toggle().getAttribute('aria-disabled')]).toEqual([undefined, null]);
  } finally { p.dispose(); }
});

it('drops the layers and the open sheet of another data directory before its layers are read (#678)', async () => {
  const p = await page();
  const { tr, host, button } = p;
  try {
    act(() => button(tr('instructions.actions', { name: 'Global policy' }))!.click());
    act(() => button(tr('instructions.edit'))!.click());
    p.type('Edited policy');
    await p.lose();
    expect(p.sheetField()?.value).toBe('Edited policy');
    await p.greet('i3', () => !host.querySelector('[data-row-title]') && !p.sheetField(), '/temp/owner-b');
    expect([host.textContent?.includes('Global policy'), p.sheetField()]).toEqual([false, null]);
  } finally { p.dispose(); }
});
