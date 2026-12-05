/** Poll an observation; the enclosing test or script owns hang detection. */
export async function waitForCondition(label, observe, { signal, interval = 10 } = {}) {
  for (;;) {
    if (signal?.aborted) throw new Error(`Stopped waiting for ${label}`, { cause: signal.reason });
    const value = await observe();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, interval));
  }
}
