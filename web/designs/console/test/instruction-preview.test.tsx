// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { Cancel } from '../../../data/src';
import type { Link } from '../../../data/src/link';
import { Operations, type InstructionPage } from '../../../data/src/operations';
import { translator } from '../../../ui-core/src/i18n';
import { OverlayHost } from '../system/components/OverlayHost';
import { InstructionPreviewView } from '../screens/InstructionPreview';
import { closedInstructionPreview, transitionInstructionPreview as step, type InstructionPreviewState, type InstructionRead } from '../screens/instruction-preview-state';

const path = '/workspace/AGENTS.md';
const target = { thread: 'lead', path, instance: 'i1' };
const hash = 'a'.repeat(64);
const cursor = { offset: 5, hash };
const first = { text: '# \u00e9\n', offset: 0, bytes: 10, hash, next: cursor };
const last = { text: 'fresh', offset: 5, bytes: 10, hash };
const refusal = { kind: 'owner', code: 'operation_conflict', message: 'Instruction layer content changed; restart at the first page' } as const;
const open = (state = closedInstructionPreview) => step(state, { type: 'open', target });
function demand(state: InstructionPreviewState): InstructionRead {
  if (state.kind !== 'loading') throw new Error('expected a pending instruction page');
  return state.read;
}
const page = (state: InstructionPreviewState, value: InstructionPage) => step(state, { type: 'page', read: demand(state), result: { ok: true, value } });
const refuse = (state: InstructionPreviewState) => step(state, { type: 'page', read: demand(state), result: { ok: false, error: refusal } });

it('advances the exact UTF-8 cursor and publishes only the complete body', () => {
  const start = open();
  expect(demand(start)).toEqual({ ...target, revision: 1 });
  const pending = page(start, first);
  expect(demand(pending)).toEqual({ ...target, revision: 1, cursor });
  expect(page(pending, last)).toEqual({ kind: 'ready', revision: 1, text: '# \u00e9\nfresh' });
});

it('discards the partial body on owner refusal or a mismatched hash, length, or offset', () => {
  const pending = page(open(), first);
  expect(refuse(pending)).toEqual({ kind: 'refused', revision: 1, error: refusal });
  for (const malformed of [{ ...last, hash: 'b'.repeat(64) }, { ...last, bytes: 11 }, { ...last, offset: 4 }]) {
    expect(page(pending, malformed)).toEqual({ kind: 'refused', revision: 1,
      error: { kind: 'invalid_response', message: 'Invalid instruction file page' } });
  }
});

it('retires stale pages and starts reopening at the first page', () => {
  const pending = page(open(), first);
  const closed = step(pending, { type: 'close' });
  const reopened = open(closed);
  const old = { type: 'page', read: demand(pending), result: { ok: true, value: last } } as const;
  expect(step(closed, old)).toEqual({ kind: 'closed', revision: 1 });
  expect(demand(step(reopened, old))).toEqual({ ...target, revision: 2 });
  for (const changed of [{ instance: 'i2' }, { path: '/workspace/other.md' }, { thread: 'other' }, { cursor }]) {
    const stale = { ...old, read: { ...demand(reopened), ...changed } };
    expect(demand(step(reopened, stale))).toEqual({ ...target, revision: 2 });
  }
  expect(demand(open(step(refuse(pending), { type: 'close' })))).toEqual({ ...target, revision: 2 });
});

it('renders a committed sheet only while open, with complete Markdown or verbatim refusal', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const t = translator('en');
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const draw = (state: InstructionPreviewState) => act(() => render(<OverlayHost><InstructionPreviewView
    path={path} t={t} enabled state={state} description="instruction-description" returnFocus={() => null}
    onOpen={onOpen} onClose={onClose} /></OverlayHost>, host));
  const dialog = () => host.querySelector('dialog[open]');
  try {
    draw(closedInstructionPreview);
    expect(dialog()).toBeNull();
    act(() => [...host.querySelectorAll('button')].find(button => button.textContent === path)!.click());
    expect(onOpen).toHaveBeenCalledOnce();
    const pending = page(open(), first);
    draw(pending);
    expect(dialog()?.querySelector('[role=status]')?.textContent).toBe(t('artifact.loading'));
    expect(dialog()?.querySelector('.message-markdown')).toBeNull();
    draw(refuse(pending));
    expect(dialog()?.querySelector('[role=alert]')?.textContent).toBe(refusal.message);
    expect(dialog()?.querySelector('.message-markdown')).toBeNull();
    draw(page(pending, last));
    expect(dialog()?.querySelector('.message-markdown')?.textContent).toContain('fresh');
    expect(dialog()?.querySelector('.message-markdown')?.textContent).toContain('\u00e9');
    act(() => dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally { act(() => render(null, host)); host.remove(); }
});

it('dispatches only the exact project-layer page to the selected Core and forwards cancellation', async () => {
  const cancel = new Cancel();
  const cancelled = vi.fn();
  const call = vi.fn<Link['call']>(() => ({ cancel: cancelled, promise: Promise.resolve({ ok: false, error: refusal }) }));
  const operations = new Operations({ call }, () => 'unused');
  const read = demand(page(open(), first));
  const settlement = operations.instructionPage(read.thread, read.path, read.instance, read.cursor, cancel);
  expect(call).toHaveBeenCalledExactlyOnceWith('layer.read',
    { thread_id: 'lead', id: 'agents', expected_path: path, cursor }, { selectedInstance: 'i1' });
  cancel.cancel();
  expect(cancelled).toHaveBeenCalledOnce();
  expect(await settlement).toEqual({ ok: false, error: refusal });
});
