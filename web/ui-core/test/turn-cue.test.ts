import { expect, it } from 'vitest';
import { turnCue } from '../src/turn-cue';

it.each([
  { active: [], expected: undefined },
  { active: ['t'], expected: 't' },
  { active: ['t', 't'], expected: 't' },
  { active: ['t', 'other'], expected: undefined },
])('uses one unambiguous qualified active Turn: $active', ({ active, expected }) => {
  expect(turnCue(active)).toBe(expected);
});
