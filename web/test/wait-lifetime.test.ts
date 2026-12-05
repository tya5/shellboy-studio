import { afterAll, describe, expect, test } from 'vitest';
import { waitForCondition } from '../test-support/wait-for-condition.mjs';

describe('implicit runner lifetime', () => {
  let observations = 0;
  let pending: Promise<unknown>;

  test('starts a wait without an explicit caller signal', () => {
    pending = waitForCondition('unfinished observation', () => {
      observations++;
      return false;
    }).catch(error => error);
    expect(observations).toBe(1);
  });

  afterAll(async () => {
    expect(await pending).toMatchObject({
      message: 'Stopped waiting for unfinished observation',
      cause: { message: 'Test finished' },
    });
    expect(observations).toBe(1);
  });
});

test('caller abort cancels a pending observation without awaiting its result', async () => {
  const caller = new AbortController();
  const reason = new Error('Caller canceled');
  const observation = new Promise<false>(() => {});
  const wait = waitForCondition('pending observation', () => observation, { signal: caller.signal });
  caller.abort(reason);
  await expect(wait).rejects.toMatchObject({ cause: reason });
});
