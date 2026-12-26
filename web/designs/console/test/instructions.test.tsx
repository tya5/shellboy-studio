// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { type InstructionLayer } from '../../../data/src';
import { translator } from '../../../ui-core/src';
import { InstructionList } from '../screens/Instructions';
import { OverlayHost } from '../system/components/OverlayHost';

it('shows one ordered Thread list and previews a disabled layer without a write', () => {
  const t = translator('en');
  const global: InstructionLayer = { id: 'g', owner: 'user', registration: 'g1', source: { kind: 'text', text: 'Global policy' }, launch: false, readOnly: false, enabled: true, applied: false };
  const project: InstructionLayer = { id: 'agents', owner: 'user', thread: 't', source: { kind: 'file', path: '/work/AGENTS.md' }, launch: false, readOnly: true, enabled: false, applied: true };
  const local: InstructionLayer = { ...global, id: 'z', registration: 'z1', thread: 't', source: { kind: 'text', text: 'Thread rules' }, applied: true };
  const submit = vi.fn(() => false);
  const layerFilePage = vi.fn(() => { throw new Error('inline preview must not read a file'); });
  const model = { t: signal(t), ops: { layerFilePage, threadContext: () => { throw new Error("Unexpected Thread lookup"); } } };
  const host = document.body.appendChild(document.createElement('div'));
  const named = (label: string) => [...host.querySelectorAll('button')].find(node => node.querySelector('[data-row-title]')?.textContent === label);
  try {
    act(() => render(<OverlayHost><InstructionList {...{ model, submit }} confirmed directory={0} instance="selected" thread="t"
      rows={[global, project, { ...local, enabled: false, source: { kind: 'text', text: 'Thread rules\nUse the project style.' } }]} /></OverlayHost>, host));
    expect([...host.querySelectorAll('[data-row-title]')].map(node => node.textContent))
      .toEqual(['Global policy', 'AGENTS.md', 'Thread rules']);
    expect(host.textContent).toContain(t('instructions.next'));
    act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${t('instructions.actions', { name: 'Global policy' })}"]`)!.click());
    expect([...host.querySelectorAll('a')].find(node => node.textContent === t('instructions.settings'))?.getAttribute('href')).toMatch(/^#\/settings\/instructions\//);
    expect([...host.querySelectorAll('[role="switch"]')].map(node => [node.getAttribute('aria-label'), node.getAttribute('aria-checked')]))
      .toEqual([['AGENTS.md', 'false'], ['Thread rules', 'false']]);
    expect(host.textContent).toContain(t('instructions.previous'));
    expect(host.querySelector('dialog[open]')).toBeNull();
    act(() => named('Thread rules')!.click());
    const dialog = host.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain(t('threadSettings.instructionPreview'));
    expect(dialog?.textContent).toContain('Use the project style.');
    expect(layerFilePage).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  } finally { act(() => render(null, host)); host.remove(); }
});

it.each(['remove', 'edit'] as const)('shows the %s sheet action beside Cancel and sends it from the pointer (#537)', kind => {
  const t = translator('en');
  const row: InstructionLayer = { id: 'g', owner: 'user', registration: 'g1', source: { kind: 'text', text: 'Global policy' }, launch: false, readOnly: false, enabled: true, applied: false };
  const submit = vi.fn(() => true);
  const model = { t: signal(t), ops: { layerFilePage: vi.fn(), threadContext: () => { throw new Error('Unexpected Thread lookup'); } } };
  const host = document.body.appendChild(document.createElement('div'));
  const button = (label: string) => [...host.ownerDocument.querySelectorAll('dialog button')].find(node => node.textContent === label) as HTMLButtonElement | undefined;
  try {
    act(() => render(<OverlayHost><InstructionList {...{ model, submit }} confirmed directory={0} instance="selected" rows={[row]} /></OverlayHost>, host));
    act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${t('instructions.actions', { name: 'Global policy' })}"]`)!.click());
    act(() => [...host.ownerDocument.querySelectorAll('button')].find(node => node.textContent === t(kind === 'remove' ? 'instructions.remove' : 'instructions.edit'))!.click());
    const action = button(t(kind === 'remove' ? 'instructions.remove' : 'instructions.save'));
    expect(action).toBeDefined();
    expect(button(t('core.cancel'))).toBeDefined();
    act(() => action!.click());
    expect(submit).toHaveBeenCalledWith(kind === 'remove' ? { kind: 'remove', row } : { kind: 'edit', row, source: { kind: 'text', text: 'Global policy' } });
  } finally { act(() => render(null, host)); host.remove(); }
});
