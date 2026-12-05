import { AsyncLocalStorage } from 'node:async_hooks';
import { aroundEach } from 'vitest';
import { setTestWaitSignalProvider } from '../test-support/wait-for-condition.mjs';

const activeTest = new AsyncLocalStorage<AbortSignal>();
setTestWaitSignalProvider(() => activeTest.getStore());

aroundEach(async (runTest, { signal }) => {
  const finished = new AbortController();
  try {
    await activeTest.run(AbortSignal.any([signal, finished.signal]), runTest);
  } finally {
    finished.abort(new Error('Test finished'));
  }
});
