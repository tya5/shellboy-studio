// @vitest-environment happy-dom
// Recreated from S7's diagnostic scenario (74f0e08); no private ancestry or data.
// These assertions describe the requested continuity, not the old diagnostic's green loss.
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { settle } from '../../../data/test/harness';
import type { Prefs } from '../../../ui-core/src';
import { DESIGNS } from '../../registry';
import { App } from '../screens/App';
let host: HTMLElement | undefined;
let cleanup: (() => void) | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; cleanup?.(); cleanup = undefined; });
async function setup() {
  const r = await fixtureModel({ capabilities: ['live.text', 'history.window'], route: 'conversation', threadId: 'lead' });
  host = document.createElement('div'); document.body.append(host);
  cleanup = () => { r.model.dispose(); r.data.stop(); };
  const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang: 'en', weights: { cached: 0.1, output: 5 } });
  act(() => render(<App context={{ model: r.model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => true }} />, host!));
  const pump = async (fn: () => void) => { await act(async () => { fn(); await settle(r.t, r.db); for (let n = 0; n < 12; n++) await Promise.resolve(); }); };
  const live = (attempt_id: string, text: string) => r.t.push({ t: 'live', thread_id: 'lead', attempt_id, gap: false, deltas: [{ offset: 0, reasoning: false, text }] });
  return { ...r, host: host!, pump, live };
}
describe('visible conversation ownership across attempts', () => {
  it('keeps the prior visible body when a tool or subsequent generation starts before canonical readback', async () => {
    const r = await setup();
    await r.pump(() => r.live('synthetic-a1', 'FIRST_VISIBLE_BODY'));
    expect(r.host.textContent).toContain('FIRST_VISIBLE_BODY');
    const first = [...r.host.querySelectorAll('.msg')].find(e => e.textContent?.includes('FIRST_VISIBLE_BODY'));
    await r.pump(() => r.t.push({ t: 'live_end', thread_id: 'lead' }));
    await r.pump(() => r.live('synthetic-a2', 'SECOND_VISIBLE_BODY'));
    expect(r.host.textContent).toContain('FIRST_VISIBLE_BODY');
    expect(r.host.textContent).toContain('SECOND_VISIBLE_BODY');
    expect([...r.host.querySelectorAll('.msg')].find(e => e.textContent?.includes('FIRST_VISIBLE_BODY'))).toBe(first);
  });
});


it('announces reply arrival once, then save once from the authoritative outcome without hiding the answer', async () => {
  const r = await setup();
  const id = '00000000-0000-4000-8000-000000000130';
  const region = r.host.querySelector('[data-reply-announcement]')!;
  expect(region.getAttribute('aria-live')).toBe('polite');
  expect(region.textContent).toBe('');
  await r.pump(() => r.live(id, 'First'));
  expect(region.textContent?.trim()).toBe('Reply is arriving.');
  const announced = region.firstElementChild;
  await r.pump(() => r.t.push({ t: 'live', thread_id: 'lead', attempt_id: id, gap: false,
    deltas: [{ offset: 5, reasoning: false, text: ' second' }] }));
  expect(r.host.textContent).toContain('First second');
  expect(region.firstElementChild).toBe(announced);
  await r.pump(() => r.t.push({ t: 'live_end', thread_id: 'lead' }));
  expect(region.firstElementChild).toBe(announced);
  const end = { t: 'attempt_end' as const, thread_id: 'lead', attempt_id: id, outcome: 'adopted' as const, seq: 1 };
  await r.pump(() => r.t.push(end));
  expect(region.textContent?.trim()).toBe('Reply saved.');
  expect(r.host.textContent).toContain('First second');
  expect(r.host.textContent).not.toContain(r.model.t.value('convo.live'));
  const saved = region.firstElementChild;
  await r.pump(() => r.t.push(end));
  expect(region.firstElementChild).toBe(saved);
  const rows = r.db.history.lead ?? [];
  r.db.history.lead = [...rows, { node_id: 'saved-reply', kind: 'assistant_response', selection: { ordinal: rows.length },
    provenance: { attempt_id: id, sender: { kind: 'assistant' } },
    items: [{ kind: 'text', item_identity: 'saved-text', text: 'First second', text_complete: true }] }];
  await r.pump(() => r.model.longReader.peek()!.changed());
  expect(region.textContent?.trim()).toBe('Reply saved.');
  expect(region.firstElementChild).not.toBe(announced);
  expect(region.firstElementChild).toBe(saved);
});
