// @vitest-environment happy-dom
import { render } from 'preact';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import type { Cancel, Outcome, ThreadDetails } from '../../../data/src';
import type { InstructionCursor, InstructionPage } from '../../../data/src/operations';
import { translator } from '../../../ui-core/src/i18n';
import { OverlayHost } from '../system/components/OverlayHost';
import { ThreadSettingsPanel } from '../screens/ThreadSettingsPanel';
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
function expectRead(state: InstructionPreviewState, next?: InstructionCursor) {
  const read = demand(state);
  expect(read).toMatchObject(target);
  expect(read.cursor).toEqual(next);
}
const page = (state: InstructionPreviewState, value: InstructionPage) => step(state, { type: 'page', read: demand(state), result: { ok: true, value } });
const refuse = (state: InstructionPreviewState) => step(state, { type: 'page', read: demand(state), result: { ok: false, error: refusal } });

it('advances the exact UTF-8 cursor and publishes only the complete body', () => {
  const start = open();
  expectRead(start);
  const pending = page(start, first);
  expectRead(pending, cursor);
  expect(page(pending, last)).toMatchObject({ kind: 'ready', text: '# \u00e9\nfresh' });
});

it('discards the partial body on owner refusal or a mismatched hash, length, or offset', () => {
  const pending = page(open(), first);
  expect(refuse(pending)).toMatchObject({ kind: 'refused', error: refusal });
  for (const malformed of [{ ...last, hash: 'b'.repeat(64) }, { ...last, bytes: 11 }, { ...last, offset: 4 }]) {
    expect(page(pending, malformed)).toMatchObject({ kind: 'refused', error: { kind: 'invalid_response' } });
  }
});

it('retires stale pages and starts reopening at the first page', () => {
  const pending = page(open(), first);
  const closed = step(pending, { type: 'close' });
  const reopened = open(closed);
  const old = { type: 'page', read: demand(pending), result: { ok: true, value: last } } as const;
  expect(step(closed, old).kind).toBe('closed');
  const retired = { ...old, read: { ...demand(reopened), revision: old.read.revision }, result: { ok: false, error: refusal } } as const;
  expectRead(step(reopened, retired));
  for (const changed of [{ instance: 'i2' }, { path: '/workspace/other.md' }, { thread: 'other' }, { cursor }]) {
    const stale = { ...old, read: { ...demand(reopened), ...changed } };
    expectRead(step(reopened, stale));
  }
  expectRead(open(step(refuse(pending), { type: 'close' })));
});

it('binds the saved path to exact pages, renders complete content or refusal, and cancels a held read on Close', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const t = translator('en');
  const details: ThreadDetails = { thread_id: target.thread, title: 'Lead', cwd: '/workspace', connection: 'local',
    model: 'default', shells_count: 0, agents_path: path };
  type Port = Parameters<typeof ThreadSettingsPanel>[0]['model']['ops']['instructionPage'];
  let reserved: ((...args: Parameters<Port>) => ReturnType<Port>) | undefined;
  const reserve = (expected: InstructionCursor | undefined) => {
    expect(reserved).toBeUndefined();
    let cancel: Cancel | undefined;
    let deliver!: (result: Outcome<InstructionPage>) => void;
    const receipt = new Promise<Outcome<InstructionPage>>(resolve => { deliver = resolve; });
    reserved = (thread, shownPath, instance, continuation, token) => {
      expect({ thread, path: shownPath, instance }).toEqual(target);
      expect(continuation).toEqual(expected);
      cancel = token;
      return receipt;
    };
    return {
      token() { expect(cancel).toBeDefined(); return cancel!; },
      async reply(result: Outcome<InstructionPage>) {
        this.token();
        await act(async () => { deliver(result); await receipt; });
      },
    };
  };
  const unexpected = () => { throw new Error('unexpected settings command'); };
  const model: Parameters<typeof ThreadSettingsPanel>[0]['model'] = {
    t: signal(t), lang: signal<'en' | 'ja'>('en'), details: signal(details), handle: { peek: () => ({ threadId: target.thread }) },
    data: {
      owner: signal({ state: 'connected', info: { instance_id: target.instance, protocol_version: 94, capabilities: ['thread.settings'] } }),
      capabilities: signal(['thread.settings']), pathBrowse: signal(undefined), connection: signal('open'),
    },
    guideSources: { value: { rows: undefined, error: undefined }, watchPicker: () => () => {} },
    ops: { browsePath: unexpected, setThreadSetting: unexpected, instructionPage: (...args) => {
      const read = reserved;
      reserved = undefined;
      if (!read) throw new Error('unreserved instruction page');
      return read(...args);
    } },
  };
  const dialog = () => host.querySelector('dialog[open]');
  const close = () => act(() => dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  try {
    act(() => render(<OverlayHost><ThreadSettingsPanel model={model} details={details} /></OverlayHost>, host));
    expect(dialog()).toBeNull();
    const trigger = [...host.querySelectorAll('button')].find(button => button.textContent === path)!;
    const start = reserve(undefined);
    act(() => { trigger.focus(); trigger.click(); });
    expect(dialog()?.querySelector('[role=status]')?.textContent).toBe(t('artifact.loading'));

    const continuation = reserve(cursor);
    await start.reply({ ok: true, value: first });
    expect(continuation.token().cancelled).toBe(false);
    expect(dialog()?.querySelector('.message-markdown')).toBeNull();
    await continuation.reply({ ok: false, error: refusal });
    expect(dialog()?.querySelector('[role=alert]')?.textContent).toBe(refusal.message);
    expect(dialog()?.querySelector('.message-markdown')).toBeNull();
    close();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);

    const successful = reserve(undefined);
    act(() => trigger.click());
    const terminal = reserve(cursor);
    await successful.reply({ ok: true, value: first });
    expect(terminal.token().cancelled).toBe(false);
    expect(dialog()?.querySelector('[role=status]')?.textContent).toBe(t('artifact.loading'));
    expect(dialog()?.querySelector('.message-markdown')).toBeNull();
    await terminal.reply({ ok: true, value: last });
    const body = dialog()?.querySelector('.message-markdown');
    expect(body?.textContent).toContain('\u00e9');
    expect(body?.textContent).toContain('fresh');
    expect(dialog()?.querySelector('[role=status]')).toBeNull();
    close();
    expect(dialog()).toBeNull();

    const held = reserve(undefined);
    act(() => trigger.click());
    expect(held.token().cancelled).toBe(false);
    close();
    expect(held.token().cancelled).toBe(true);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await held.reply({ ok: true, value: first });
    expect(dialog()).toBeNull();
  } finally { act(() => render(null, host)); host.remove(); }
});
