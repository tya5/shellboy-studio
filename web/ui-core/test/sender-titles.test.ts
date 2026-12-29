import { expect, it } from 'vitest';
import type { Operations, ThreadDetails, ThreadReadOutcome, ThreadSummary } from '../../data/src';
import { RetainedBudget } from '../../data/src/retained-budget';
import { fixtureSource } from '../../data/test/read-session';
import { SenderTitles } from '../src/sender-titles';

const owner = { endpoint: 'test' };
const place = (key: object, ids: string[], details: string[] = []) => ({ key, ids, details });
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

it('serves both places with one read; a later place may retry their shared failure', async () => {
  const r = rig(), a = {}, b = {}, c = {};
  const shared = r.next('shared');
  r.titles.update('store', 'instance', [place(a, ['shared']), place(b, ['shared', 'after'])]);
  const after = r.next('after');
  (await shared).resolve(refused);
  const downstream = await after;
  expect(r.calls.map(call => call.id)).toEqual(['shared', 'after']);
  const retry = r.next('shared');
  r.titles.update('store', 'instance', [place(a, ['shared']), place(b, ['shared', 'after']), place(c, ['shared'])]);
  downstream.resolve(good('after', 'After'));
  const named = r.shown('shared', 'Shared title');
  (await retry).resolve(good('shared', 'Shared title'));
  await named;
});

it('cancels only the last demand and rejects its late answer before reusing the flight', async () => {
  const r = rig(), a = {}, b = {};
  const pending = r.next('pending');
  r.titles.update('store', 'instance', [place(a, ['pending']), place(b, ['pending'])]);
  const old = await pending;
  r.titles.update('store', 'instance', [place(b, ['pending'])]);
  expect(old.cancelled()).toBe(false);
  const replaced = r.next('fresh');
  r.titles.update('store', 'instance', [place(b, ['fresh'])]);
  expect(old.cancelled()).toBe(true);
  expect(r.calls.map(call => call.id)).toEqual(['pending']);
  old.resolve(good('pending', 'Late title'));
  const fresh = await replaced;
  const done = r.shown('fresh', 'Fresh title');
  fresh.resolve(good('fresh', 'Fresh title'));
  await done;
  r.titles.update('store', 'instance', [place(a, ['pending'])], [{ thread_id: 'pending', title: 'New title' } as ThreadSummary]);
  expect(r.titles.values.peek().get('pending')?.title).toBe('New title');
});

it('retains a named title across absence and instance replacement, not across directories', async () => {
  const r = rig(), key = {};
  const read = r.next('one'), done = r.shown('one', 'Read title');
  r.titles.update('store', 'first', [place(key, ['one'])]);
  (await read).resolve(good('one', 'Read title'));
  await done;
  r.titles.update('store', 'first', []);
  expect(r.titles.values.peek().has('one')).toBe(false);
  r.titles.update('store', 'second', [place({}, ['one'])]);
  expect(r.titles.values.peek().get('one')?.title).toBe('Read title');
  const other = r.next('one');
  r.titles.update('other', 'third', [place({}, ['one'])]);
  expect(r.titles.values.peek().get('one')?.title).toBeUndefined();
  (await other).resolve(refused);
});

it('ignores an answer older than the current list rename and bounds read candidates', async () => {
  const r = rig(), key = {};
  const ids = Array.from({ length: 16 }, (_, index) => `id${index}`);
  const first = r.next('id0');
  r.titles.update('store', 'instance', [place(key, ids)]);
  const call = await first;
  const newer = { thread_id: 'id0', title: 'Renamed' } as ThreadSummary;
  const tail = r.next('party');
  r.titles.update('store', 'instance', [place(key, ['id0', 'overflow'], ['party'])], [newer]);
  call.resolve(good('id0', 'Old result'));
  const party = await tail;
  expect(r.titles.values.peek().get('id0')?.title).toBe('Renamed');
  expect(r.titles.values.peek().has('overflow')).toBe(false);
  expect(r.calls.map(row => row.id)).toEqual(['id0', 'party']);
  party.resolve(refused);
});

it('does not overwrite a newer update made inside a cancellation callback', async () => {
  const r = rig(), key = {};
  const first = r.next('old');
  r.titles.update('store', 'instance', [place(key, ['old'])]);
  const old = await first;
  old.onCancel(() => r.titles.update('store', 'instance', [place(key, ['winner'])], [{ thread_id: 'winner', title: 'Winner' } as ThreadSummary]));
  r.titles.update('store', 'instance', [place(key, ['stale'])]);
  expect([...r.titles.values.peek().keys()]).toEqual(['winner']);
  old.resolve(refused);
});
