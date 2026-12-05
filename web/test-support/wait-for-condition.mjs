let testWaitSignal;

/** Install the runner's test-local signal lookup without importing it in browser callers. */
export function setTestWaitSignalProvider(provider) {
  testWaitSignal = provider;
}

/** Poll an observation; the enclosing test or script owns hang detection. */
export async function waitForCondition(label, observe, { signal, interval = 10 } = {}) {
  const lifetime = testWaitSignal?.();
  signal = signal && lifetime ? AbortSignal.any([signal, lifetime]) : signal ?? lifetime;
  return new Promise((resolve, reject) => {
    let timer;
    const stop = () => {
      clearTimeout(timer);
      reject(new Error(`Stopped waiting for ${label}`, { cause: signal.reason }));
    };
    const poll = async () => {
      try {
        const value = await observe();
        if (signal?.aborted) return;
        if (value) {
          signal?.removeEventListener('abort', stop);
          resolve(value);
        }
        else timer = setTimeout(poll, interval);
      } catch (error) {
        signal?.removeEventListener('abort', stop);
        reject(error);
      }
    };
    if (signal?.aborted) stop();
    else {
      signal?.addEventListener('abort', stop, { once: true });
      void poll();
    }
  });
}
