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
