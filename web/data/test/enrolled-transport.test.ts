import { expect, it } from "vitest";
import { enrolledTransport } from "../src/enrolled-transport";
import { WatchClock, watchReady } from "../../test-support/enrolled-watch";
import { signal } from "@preact/signals-core";
import { signalArrival } from "../../test-support/signal-arrival";

const endpoint = "https://enrolled.example";
function fixture() {
  const clock = new WatchClock();
  const events: string[] = [];
  const revision = signal(0);
  const changed = () => { revision.value = revision.peek() + 1; };
  const record = (event: string) => { events.push(event); changed(); };
  const until = (test: () => boolean) => signalArrival(() => { revision.value; return test() ? true : undefined; }).promise;
  const calls: { path: string; body: object; signal?: AbortSignal; reply(value: unknown): void }[] = [];
  const transport = enrolledTransport(endpoint, (path, body, signal) => new Promise(reply => {
    calls.push({ path, body, signal, reply }); changed();
  }), () => record("denied"), reachable => record(reachable ? "reachable" : "lost"), clock);
  transport.start({ onOpen: () => record("open"), onClose: () => record("close"),
    onFrame: frame => record(frame.t), onRefused() {}, onInvalidFrame() {}, onEnrolledChanges: () => record("hint") });
  return { clock, calls, events, transport, until, watch: (list: boolean, named?: { grant: string }) => transport.send({ t: "watch", thread_ids: [], list, named }) };
}

it("admits demand while parked, backs off only the watch, and carries a fresh cursor through re-entry", async () => {
  const f = fixture();
  expect(f.calls).toEqual([]);
  expect(f.watch(true)).toBe(true);
  expect(f.events).toEqual([]);
  f.calls[0]!.reply(watchReady(endpoint, "initial")); await f.until(() => f.calls.length >= 2);
  expect(f.events).toEqual(["open", "hello", "reachable"]);
  expect(f.calls[1]!.body).toEqual({ cursor: "initial" });
  f.calls[1]!.reply(undefined); await f.until(() => f.clock.delays.includes(1000));
  const loss = [...f.events];
  expect(loss.slice(-2)).toEqual(["close", "lost"]);
  for (const [i, delay] of [1000, 2000, 4000, 8000, 10000, 10000].entries()) {
    expect(f.clock.delays).toEqual([delay]);
    f.clock.fire(delay);
    expect(f.calls.at(-1)).toMatchObject({ path: "changes", body: { cursor: undefined } });
    f.calls.at(-1)!.reply(i === 0 ? { owner: endpoint, state: "ready" } : watchReady("https://wrong.example"));
    await f.until(() => f.clock.delays.includes(Math.min(delay * 2, 10000)));
    expect(f.events).toEqual(loss);
  }
  f.clock.fire(10000);
  f.calls.at(-1)!.reply(watchReady(endpoint, "returned")); await f.until(() => (f.calls.at(-1)?.body as { cursor?: string })?.cursor === "returned");
  expect(f.events.slice(loss.length)).toEqual(["open", "hello", "reachable"]);
  expect(f.calls.at(-1)!.body).toEqual({ cursor: "returned" });
  const changed = watchReady(endpoint, "later"); changed.page.reconcile = true;
  f.calls.at(-1)!.reply(changed); await f.until(() => f.events.includes("hint"));
  expect(f.events.at(-1)).toBe("hint");
  f.transport.stop();
  expect(f.clock.delays).toEqual([]);
});

it("retires timed-out and folded attempts; only current sign-in denial can stop the new watch", async () => {
  const f = fixture();
  f.watch(true);
  const timedOut = f.calls[0]!;
  f.clock.fire(12000);
  expect(timedOut.signal?.aborted).toBe(true);
  f.watch(false);
  expect(f.clock.delays).toEqual([]);
  timedOut.reply(watchReady(endpoint));
  f.watch(false, { grant: "a".repeat(64) });
  expect(f.calls[1]!.path).toBe("changes");
  f.watch(false);
  expect(f.calls[1]!.signal?.aborted).toBe(true);
  f.watch(true);
  f.calls[1]!.reply({ owner: endpoint, state: "sign_in_needed" });
  f.calls[2]!.reply(watchReady(endpoint, "current"));
  await f.until(() => f.calls.length === 4);
  expect(f.events).toEqual(["lost", "open", "hello", "reachable"]);
  f.calls[3]!.reply({ owner: endpoint, state: "sign_in_needed" });
  await f.until(() => f.events.includes("denied"));
  expect(f.events.at(-1)).toBe("denied");
  expect(f.clock.delays).toEqual([]);
  expect(f.watch(true)).toBe(false);
  f.transport.stop();
});
