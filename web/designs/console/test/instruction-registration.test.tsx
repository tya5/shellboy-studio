// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { domPublication } from '../../../test-support/dom-publication';
import { flush } from '../../../data/test/harness';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { Instructions } from '../screens/Instructions';
import { OverlayHost } from '../system/components/OverlayHost';

const conflict = 'The instruction layer changed since it was read; nothing was changed';
const layer = { id: 'policy', owner: 'user', scope: 'global', thread_id: null, read_only: false, enabled: true, applied: false, source: { kind: 'text', text: 'Global policy' }, registration_id: 'R1' };

async function mount() {
  const f = await fixtureModel({ route: 'settings', section: 'instructions', capabilities: ['config.edit'], operationEpoch: 'a', ownerResponds: call => !call.command.startsWith('layer.') });
  const host = document.body.appendChild(document.createElement('div'));
  const read = f.t.request('layer.list', () => true);
  act(() => render(<OverlayHost><Instructions model={f.model} /></OverlayHost>, host));
  const first = await read;
  const shown = domPublication(host, () => host.textContent!.includes('Global policy'));
  f.t.okRaw(first.id, { items: [layer] });
  await shown.promise;
  const tr = f.model.t.value;
  const button = (label: string) => [...host.ownerDocument.querySelectorAll('button')].find(node => node.textContent === label || node.getAttribute('aria-label') === label);
  const row = () => host.querySelector<HTMLElement>('[data-row-title]')!.closest<HTMLElement>('[data-setting-id]')!;
  // Core holds R2 now: a write that names another registration is refused; one that names none is applied (the silent overwrite).
  const core = (call: { id: number; args?: unknown }) => {
    const expected = (call.args as { registration_id?: string }).registration_id;
    if (expected === undefined) f.t.okRaw(call.id, { outcome: 'changed' });
    else f.t.ownerError(call.id, 'operation_conflict', conflict, { reason: 'expected_registration_changed', request_may_have_been_applied: false, current: 'R2' });
  };
  return { ...f, host, tr, button, row, core, accepted: () => f.model.instructionLayers.rows.peek()![0]!, dispose() { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it.each(['toggle', 'edit', 'remove'] as const)('sends the accepted registration on a %s and shows Core\'s refusal in the row, leaving it unchanged', async kind => {
  const m = await mount();
  const { tr, host, button, row } = m;
  try {
    const before = row().textContent;
    const command = kind === 'remove' ? 'layer.remove' : 'layer.update';
    const menu = () => act(() => button(tr('instructions.actions', { name: 'Global policy' }))!.click());
    if (kind === 'toggle') act(() => host.querySelector<HTMLElement>('[role="switch"]')!.click());
    else if (kind === 'edit') {
      menu();
      act(() => button(tr('instructions.edit'))!.click());
      const field = host.ownerDocument.querySelector<HTMLTextAreaElement>('dialog textarea')!;
      act(() => { field.value = 'Edited policy'; field.dispatchEvent(new Event('input', { bubbles: true })); });
      act(() => { host.ownerDocument.querySelector('dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    } else {
      act(() => { m.model.instructionLayers.submit({ kind: 'remove', row: m.accepted() }); });
    }
    const call = m.t.calls(command).at(-1)!;
    expect(call.args).toMatchObject({ id: 'policy', owner: 'user', registration_id: 'R1' });
    m.core(call);
    await flush();
    expect(host.textContent).toContain(tr("refusal.code.operation_conflict"));
    expect(row().textContent).toBe(before);
    expect(row().querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
  } finally { m.dispose(); }
});
