// @vitest-environment happy-dom
import '@preact/signals';
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { expect, it, vi } from 'vitest';
import type { CallFrame } from '../../../data/test/harness';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { ThreadSettingsPanel } from '../screens/ThreadSettingsPanel';

const path = '/workspace/AGENTS.md';
const hash = 'a'.repeat(64);
const selector = { thread_id: 'lead', id: 'agents', expected_path: path };

async function setup() {
  const f = await fixtureModel({ capabilities: ['thread.settings'], configure(db) {
    db.details.lead = { ...db.details.lead!, agents_path: path };
  } });
  const host = document.body.appendChild(document.createElement('div'));
  const previous = f.t.onCall;
  const pending = new Map<string, (call: CallFrame) => void>();
  f.t.onCall = call => {
    previous?.(call);
    if (call.command !== 'layer.read') return;
    expect(call.selected_instance).toBe('i1');
    expect(call.operation_id).toBeUndefined();
    const args = call.args as typeof selector & { cursor?: { offset: number; hash: string } };
    const key = args.cursor ? `${args.cursor.offset}:${args.cursor.hash}` : 'first';
    expect(args).toEqual({ ...selector, ...(args.cursor && { cursor: args.cursor }) });
    const matched = pending.get(key);
    if (!matched) throw new Error(`Unexpected instruction request ${key}`);
    pending.delete(key);
    matched(call);
  };
  const reserve = (key = 'first') => new Promise<CallFrame>(resolve => {
    if (pending.has(key)) throw new Error('Duplicate instruction request reservation');
    pending.set(key, resolve);
  });
  const operation = vi.spyOn(f.model.ops, 'instructionFile');
  act(() => render(<ThreadSettingsPanel model={f.model} details={f.db.details.lead!} />, host));
  const trigger = () => [...host.querySelectorAll('button')].find(button => button.textContent === path)!;
  return { ...f, host, operation, reserve, trigger, close() { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('previews only the complete Markdown from the restarted read', async () => {
  const f = await setup();
  try {
    expect(f.t.calls('layer.read')).toEqual([]);
    const first = f.reserve();
    act(() => f.trigger().click());
    const firstCall = await first;
    expect(f.host.querySelector('dialog[open] [role=status]')).not.toBeNull();
    const second = f.reserve(`3:${hash}`);
    act(() => f.t.ok(firstCall.id, { text: 'old', offset: 0, bytes: 4, hash, next_cursor: { offset: 3, hash } }));
    const secondCall = await second;
    expect(f.host.querySelector('dialog[open]')?.textContent).not.toContain('old');
    const restart = f.reserve();
    act(() => f.t.ownerError(secondCall.id, 'operation_conflict', 'Instruction layer content changed; restart at the first page'));
    const restarted = await restart;
    const fresh = 'b'.repeat(64);
    const final = f.reserve(`5:${fresh}`);
    // Offset 5 is the UTF-8 byte length, not the JavaScript string length.
    act(() => f.t.ok(restarted.id, { text: '# \u00e9\n', offset: 0, bytes: 10, hash: fresh, next_cursor: { offset: 5, hash: fresh } }));
    const last = await final;
    await act(async () => {
      f.t.ok(last.id, { text: 'fresh', offset: 5, bytes: 10, hash: fresh });
      await f.operation.mock.results[0]!.value;
    });
    await act(() => vi.dynamicImportSettled());
    expect(f.host.querySelector('dialog[open] .message-markdown h1')?.textContent).toBe('\u00e9');
    expect(f.host.querySelector('dialog[open] .message-markdown p')?.textContent).toBe('fresh');
    expect(f.t.calls('thread.set')).toEqual([]);
    const close = f.host.querySelector<HTMLButtonElement>('dialog[open] button[aria-label="Close"]')!;
    act(() => close.click());
    expect(f.host.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(f.trigger());
  } finally { f.close(); }
});

it('shows the loader refusal verbatim without a partial preview', async () => {
  const f = await setup();
  try {
    const first = f.reserve();
    act(() => f.trigger().click());
    const call = await first;
    const message = 'AGENTS.md exceeds the 8 MiB instruction limit';
    await act(async () => {
      f.t.ownerError(call.id, 'input_limit', message);
      await f.operation.mock.results[0]!.value;
    });
    expect(f.host.querySelector('dialog[open] [role=alert]')?.textContent).toBe(message);
    expect(f.host.querySelector('dialog[open] .message-markdown')).toBeNull();
    expect(f.t.calls('layer.read')).toHaveLength(1);
  } finally { f.close(); }
});
