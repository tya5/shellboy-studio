import { canonicalAttemptId } from "./work-fixture";
import { RetainedBudget } from "../src/retained-budget";
import { expect, it } from 'vitest';
import { Handoff } from '../src/handoff';

it('marks the exact resync attempt saved without discarding text before placement', () => {
  const handoff = new Handoff(fn => fn(), () => 0, new RetainedBudget());
  const text = (id: string) => handoff.apply({ attempt_id: id, input_through_node_id: 'p', gap: false, deltas: [{ offset: 0, reasoning: false, text: id }] });
  text(canonicalAttemptId(1)); text('next');
  handoff.discard('resync');
  text(canonicalAttemptId(1)); text('next');
  handoff.observeSaved([{ node_id: 'answer', kind: 'assistant_response', provenance: { attempt_id: canonicalAttemptId(1) } }]);
  text(canonicalAttemptId(1));
  expect(handoff.records.peek()[0]).toMatchObject({ attemptId: canonicalAttemptId(1), status: "saved", text: canonicalAttemptId(1) });
  expect(handoff.captureReplacement()?.map(r => r.attemptId)).toEqual([canonicalAttemptId(1), 'next']);
  handoff.commitReplacement();
  handoff.releasePlaced(canonicalAttemptId(1));
  expect(handoff.records.peek().map(r => r.attemptId)).toEqual(['next']);
});

it("does not re-admit an attempt saved before its first live frame, including after resync", () => {
  const h = new Handoff(fn => fn(), () => 0, new RetainedBudget());
  const saved = canonicalAttemptId(1), other = canonicalAttemptId(2);
  const live = (attempt_id: string) => h.apply({ attempt_id, gap: false, deltas: [{ offset: 0, reasoning: false, text: attempt_id }] });
  h.observeSaved([{ node_id: "saved", kind: "assistant_response", provenance: { attempt_id: saved } }]);
  live(saved);
  expect(h.records.peek()).toEqual([]);
  h.discard("resync");
  live(saved);
  live(other);
  expect(h.records.peek().map(record => record.attemptId)).toEqual([other]);
});

it("charges two settled sends independently until their exact placements or owner retirement", () => {
  const budget = new RetainedBudget();
  const h = new Handoff(fn => fn(), () => 0, budget);
  for (const n of [1, 2]) {
    expect(h.putOwn({ threadId: "t", scope: "s", operationId: `local-${n}`, text: `send ${n}`, phase: "sending", plainMessageSend: true, clientOrdinal: n })).toBe(true);
  }
  const first = h.ownRows.peek()[0]!;
  h.observeSaved([{ kind: "user", node_id: "unrelated" }]);
  expect(h.ownRows.peek()[0]).toBe(first);
  for (const [i, row] of h.ownRows.peek().entries()) h.putOwn({ ...row, phase: "accepted", messageId: `saved-${i}` });
  h.observeSaved([0, 1].map(i => ({ kind: "user", node_id: `saved-${i}`, items: null })));
  h.discard("resync");
  const [one, two] = h.ownRows.peek();
  expect([one?.phase, two?.phase]).toEqual(["saved", "saved"]);
  const pinned = budget.usage.peek().pinned;
  h.placeOwn(one!, "saved-1");
  expect(budget.usage.peek().pinned).toBe(pinned);
  h.placeOwn(one!, "saved-0");
  expect(h.ownRows.peek()).toEqual([two]);
  expect(budget.usage.peek().pinned).toBeGreaterThan(0);
  expect(budget.usage.peek().pinned).toBeLessThan(pinned);
  h.close();
  expect(budget.usage.peek().pinned).toBe(0);
});

it('admits lifecycle metadata up front and settles admitted sends and answers at capacity', () => {
  const budget = new RetainedBudget();
  const h = new Handoff(fn => fn(), () => 0, budget);
  const send = { threadId: 't', scope: 'history', operationId: 'local', text: 'original send', phase: 'sending' as const, clientOrdinal: 1 };
  expect(h.putOwn(send)).toBe(true);
  const attempt = canonicalAttemptId(1);
  const live = (attempt_id: string) => h.apply({ attempt_id, gap:false, deltas:[{ offset:0, reasoning:false, text:'original reply' }] });
  live(attempt);
  budget.setLimit(budget.usage.peek().pinned);
  expect(h.putOwn({ ...send, operationId:'refused' })).toBe(false);
  const receiptId = 'owner.0:receipt';
  expect(h.putOwn({ ...send, receiptId })).toBe(true);
  h.observeSaved([{ kind:'user', node_id:'saved-send', provenance:{ client_operation_id:receiptId } },
    { kind:'assistant_response', node_id:'saved-answer', provenance:{ attempt_id:attempt } }]);
  expect(h.ownRows.peek()).toEqual([{ ...send, receiptId, messageId:'saved-send', phase:'saved' }]);
  expect(h.records.peek()[0]).toMatchObject({ attemptId:attempt, status:'saved', text:'original reply' });
  const limit = { stop:true, sent_max_tokens:4096, source:'connection' as const, connection:'owner-connection' };
  h.end(attempt, 'adopted', limit);
  h.releasePlaced(attempt);
  live(attempt);
  expect(h.outputLimitFor(attempt)).toEqual(limit);
  expect(h.records.peek()).toEqual([]);
});

it('reserves the UTF-8 connection name at history-first admission and retains it verbatim', () => {
  const budget = new RetainedBudget(1024);
  const h = new Handoff(fn => fn(), () => 0, budget);
  const attempt = canonicalAttemptId(1);
  h.observeSaved([{ kind: 'assistant_response', node_id: 'saved', provenance: { attempt_id: attempt } }]);
  const reserved = budget.usage.peek().pinned;
  expect(reserved).toBeGreaterThan(0);
  budget.setLimit(reserved);
  const limit = { stop: true, sent_max_tokens: 4096, source: 'connection' as const, connection: 'a'.repeat(253) + '\u00e9a' };
  h.end(attempt, 'adopted', { ...limit, connection: limit.connection + 'a' });
  expect(h.outputLimitFor(attempt)).toBeUndefined();
  h.end(attempt, 'adopted', limit);
  expect(h.outputLimitFor(attempt)).toEqual(limit);
  expect(budget.usage.peek().pinned).toBe(reserved);
  h.discard('resync');
  expect(h.outputLimitFor(attempt)).toEqual(limit);
});
