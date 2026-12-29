import { expect, it } from 'vitest';
import type { Operations, ThreadDetails, ThreadReadOutcome, ThreadSummary } from '../../data/src';
import { RetainedBudget } from '../../data/src/retained-budget';
import { fixtureSource } from '../../data/test/read-session';
import { SenderTitles } from '../src/sender-titles';

const owner = { endpoint: 'test' };
const want = (...ids: string[]) => new Set(ids);
const good = (id: string, title: string): ThreadReadOutcome<ThreadDetails> => ({ ok: true,
  source: { ...fixtureSource, owner, thread: { owner, threadId: id } }, value: { thread_id: id, title } as ThreadDetails });
const refused: ThreadReadOutcome<ThreadDetails> = { ok: false, error: { kind: 'owner', code: 'not_found', diagnosticText: 'test' } };
function rig() {
  type Call = { id: string; resolve(out: ThreadReadOutcome<ThreadDetails>): void; cancelled(): boolean; onCancel(run: () => void): void };
  const calls: Call[] = [];
  const waits = new Map<string, (call: Call) => void>();
  const ops: Pick<Operations, 'threadGet'> = { threadGet: ({ threadId: id }, options) => new Promise(resolve => {
    const call = { id, resolve, cancelled: () => !!options?.cancel?.cancelled, onCancel: (run: () => void) => { options?.cancel?.add(run); } };
    calls.push(call); waits.get(id)?.(call); waits.delete(id);
  }) };
  const budget = new RetainedBudget();
  const titles = new SenderTitles(ops, owner, budget);
  const next = (id: string) => new Promise<Call>(resolve => { waits.set(id, resolve); });
  const shown = (id: string, title: string) => new Promise<void>(resolve => {
    const stop = titles.values.subscribe(rows => { if (rows.get(id)?.title === title) { queueMicrotask(() => stop()); resolve(); } });
  });
  return { calls, next, shown, budget, titles };
}

it('does not ask a concluded ID again until it leaves demand', async () => {
  const r = rig();
  const shared = r.next('shared');
  r.titles.update('store', 1, want('shared', 'after'));
  const after = r.next('after');
  (await shared).resolve(refused);
  const downstream = await after;
  r.titles.update('store', 1, want('shared', 'after'));
  expect(r.calls.map(call => call.id)).toEqual(['shared', 'after']);
  r.titles.update('store', 1, want('after'));
  const retry = r.next('shared');
  r.titles.update('store', 1, want('shared', 'after'));
  downstream.resolve(good('after', 'After'));
  const named = r.shown('shared', 'Shared title');
  (await retry).resolve(good('shared', 'Shared title'));
  await named;
});

it('cancels only the last demand and rejects its late answer before reusing the flight', async () => {
  const r = rig();
  const pending = r.next('pending');
  r.titles.update('store', 1, want('pending'));
  const old = await pending;
  r.titles.update('store', 1, want('pending'));
  expect(old.cancelled()).toBe(false);
  const replaced = r.next('fresh');
  r.titles.update('store', 1, want('fresh'));
  expect(old.cancelled()).toBe(true);
  expect(r.calls.map(call => call.id)).toEqual(['pending']);
  old.resolve(good('pending', 'Late title'));
  const fresh = await replaced;
  const done = r.shown('fresh', 'Fresh title');
  fresh.resolve(good('fresh', 'Fresh title'));
  await done;
  const retry = r.next('pending');
  const named = r.shown('pending', 'New title');
  r.titles.update('store', 1, want('pending'));
  expect(r.titles.values.peek().get('pending')?.title).toBeUndefined();
  (await retry).resolve(good('pending', 'New title'));
  await named;
});

it('retains a named title across absence and instance replacement, not across directories', async () => {
  const r = rig();
  const read = r.next('one'), done = r.shown('one', 'Read title');
  r.titles.update('store', 1, want('one'));
  (await read).resolve(good('one', 'Read title'));
  await done;
  r.titles.update('store', 1, want());
  expect(r.titles.values.peek().has('one')).toBe(false);
  r.titles.update('store', 2, want('one'));
  expect(r.titles.values.peek().get('one')?.title).toBe('Read title');
  const other = r.next('one');
  r.titles.update('other', 3, want('one'));
  expect(r.titles.values.peek().get('one')?.title).toBeUndefined();
  (await other).resolve(refused);
});

it('keeps a current list rename over an older answer', async () => {
  const r = rig();
  const first = r.next('one');
  r.titles.update('store', 1, want('one'));
  const call = await first;
  const second = r.next('two');
  r.titles.update('store', 1, want('one', 'two'), [{ thread_id: 'one', title: 'Renamed' } as ThreadSummary]);
  call.resolve(good('one', 'Old result'));
  (await second).resolve(refused);
  expect(r.titles.values.peek().get('one')?.title).toBe('Renamed');
});

it('does not overwrite a newer update made inside a cancellation callback', async () => {
  const r = rig();
  const first = r.next('old');
  r.titles.update('store', 1, want('old'));
  const old = await first;
  old.onCancel(() => r.titles.update('store', 1, want('winner'), [{ thread_id: 'winner', title: 'Winner' } as ThreadSummary]));
  r.titles.update('store', 1, want('stale'));
  expect([...r.titles.values.peek().keys()]).toEqual(['winner']);
  old.resolve(refused);
});
