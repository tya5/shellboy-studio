import { signal } from "@preact/signals-core";
import { enrolledTransport } from "../src/enrolled-transport";
import { enrolledTreeHeader } from "../src/enrolled-tree-wire";
import { RetainedBudget } from "../src/retained-budget";
import { ShellboyData } from "../src/store";
import { WatchClock, watchReady } from "../../test-support/enrolled-watch";
import { signalArrival } from "../../test-support/signal-arrival";

export const endpoint = "https://enrolled.example";
export const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
export const capable = (cursor: string) => ({ ...watchReady(endpoint, cursor), [enrolledTreeHeader]: true });

export function fixture() {
  const clock = new WatchClock();
  type Call = { path: string; body: Record<string, unknown>; signal?: AbortSignal; reply: (raw: unknown) => void };
  const calls: Call[] = [];
  const sent = signal(0);
  const data = new ShellboyData({ ownerContext: { endpoint }, retainedBudget: new RetainedBudget(),
    connect: () => enrolledTransport(endpoint, (path, body, abort) => new Promise(reply => {
      calls.push({ path, body: body as Call["body"], signal: abort, reply });
      sent.value = calls.length;
    }), () => {}, undefined, clock) });
  data.start();
  const list = data.trackThreadList();
  const awaitCall = (path: string, after = 0, test: (body: Call["body"]) => boolean = () => true) => signalArrival(() => {
    sent.value;
    return calls.slice(after).find(call => call.path === path && test(call.body));
  }).promise;
  const tree = (kind: string, after = 0) => awaitCall("thread-tree", after, body => body.kind === kind);
  const close = () => { list.close(); data.retireReadOwner(); };
  return { data, calls, awaitCall, tree, close, clock };
}
