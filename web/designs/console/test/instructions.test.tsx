// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { type InstructionLayer, type LayerPage, type Outcome } from '../../../data/src';
import { domPublication } from '../../../test-support/dom-publication';
import { translator } from '../../../ui-core/src';
import { Instructions } from '../screens/Instructions';
import { OverlayHost } from '../system/components/OverlayHost';

it('shows one ordered Thread list and previews a disabled layer without a write', async () => {
  const t = translator('en');
  const global: InstructionLayer = { id: 'g', owner: 'user', registration: 'g1', source: { kind: 'text', text: 'Global policy' }, launch: false, readOnly: false, enabled: true, applied: false };
  const project: InstructionLayer = { id: 'agents', owner: 'user', thread: 't', source: { kind: 'file', path: '/work/AGENTS.md' }, launch: false, readOnly: true, enabled: false, applied: true };
  const local: InstructionLayer = { ...global, id: 'z', registration: 'z1', thread: 't', source: { kind: 'text', text: 'Thread rules' }, applied: true };
  const rows: Outcome<LayerPage> = { ok: true, value: { rows: [global, project, local] } };
  const instructionLayers = vi.fn(async () => rows);
  const writeInstruction = vi.fn(() => { throw new Error('unexpected layer write'); });
  const layerFilePage = vi.fn(async () => ({ ok: true as const, value: { text: 'Work rules', offset: 0, bytes: 10, hash: 'a'.repeat(64) } }));
  const model: Parameters<typeof Instructions>[0]['model'] = { t: signal(t), data: {
    owner: signal({ state: 'connected', info: { protocol_version: 95, instance_id: 'selected', capabilities: ['config.edit'] } }),
    capabilities: signal(['config.edit']), configChanged: signal(0),
  }, ops: { instructionLayers, writeInstruction, layerFilePage } };
  const host = document.body.appendChild(document.createElement('div'));
  const buttons = (node: ParentNode) => [...node.querySelectorAll('button')];
  const scope = () => [...host.querySelectorAll('[data-layout="actions"]')];
  try {
    const accepted = domPublication(host, () => scope().length === 3);
    act(() => render(<OverlayHost><Instructions model={model} thread="t" /></OverlayHost>, host));
    await accepted.promise;
    const [a, b, c] = scope();
    expect(scope().map(row => buttons(row)[0]?.textContent)).toEqual(['Global policy', 'AGENTS.md', 'Thread rules']);
    expect(a?.textContent).toContain(t('instructions.next'));
    expect(a?.querySelector('a')?.getAttribute('href')).toMatch(/^#\/settings\/instructions\//);
    expect(a?.querySelector('[role="switch"]')).toBeNull();
    expect(b?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    expect(b?.textContent).toContain(t('instructions.previous'));
    expect(c?.textContent).toContain(t('instructions.applied'));
    expect(instructionLayers).toHaveBeenCalledWith('t', undefined, expect.objectContaining({ selectedInstance: 'selected' }));
    const opener = buttons(b!)[0]!;
    const content = domPublication(host, () => host.querySelector('dialog .message-markdown')?.textContent === 'Work rules');
    act(() => opener.click());
    await content.promise;
    expect(layerFilePage).toHaveBeenCalledWith(project, 'selected', undefined, expect.anything());
    expect(writeInstruction).not.toHaveBeenCalled();
  } finally { act(() => render(null, host)); host.remove(); }
});
