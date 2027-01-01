import { AsyncLocalStorage } from "node:async_hooks";
import { aroundEach } from "vitest";

if (typeof document !== "undefined") {
  // Mounted tests use an English browser unless the case supplies a locale.
  Object.defineProperty(navigator, "language", { configurable: true, value: "en-US" });

  const unexpected = new AsyncLocalStorage<Set<string>>();
  // This scope only keeps a ledger; the test body still has its own watchdog.
  aroundEach(async runTest => {
    const reads = new Set<string>();
    await unexpected.run(reads, runTest);
    if (reads.size) throw new Error(`Unprepared mounted-test fetch: ${[...reads].join(", ")}`);
  }, 0);
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const path = url.origin === location.origin ? url.pathname + url.search : url.href;
    if (method === "GET") {
      // A host with no launcher, configured pairing hosts, or desktop reveal capability.
      if (path === "/login-startup") return Response.json({ state: "unavailable", refused: false });
      if (path === "/pairing") return Response.json({ hosts: [] });
      if (path === "/artifact-reveal") return Response.json({ platform: null });
    }
    const call = `${method} ${path}`;
    // Report even when production catches the rejected fetch from a mount effect.
    unexpected.getStore()?.add(call);
    throw new Error(`Unprepared mounted-test fetch: ${call}`);
  };
}
