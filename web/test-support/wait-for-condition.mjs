/** Poll a read-only observation (or advance a synthetic fixture), not the action under test. */
export async function waitForCondition(label, observe, { timeout = 1000, interval = 10 } = {}) {
  const deadline = performance.now() + timeout;
  for (;;) {
    const value = await observe();
    if (value) return value;
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, Math.min(interval, remaining)));
  }
}
