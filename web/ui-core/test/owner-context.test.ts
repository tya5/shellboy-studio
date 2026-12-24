import { expect, it } from "vitest";
import { connectedWithHistory, details, FakeTransport } from "../../data/test/harness";
import { Cancel, ShellboyData } from "../../data/src";
import { ReadLease } from "../../data/src/read-cache";
import { RetainedBudget } from "../../data/src/retained-budget";

function owner(endpoint: string) {
  const transport = new FakeTransport();
  const context = { endpoint };
  const data = new ShellboyData({ ownerContext: context, retainedBudget: new RetainedBudget(), connect: url => {
    expect(url).toBe(endpoint);
    return transport;
  } });
  data.start();
  transport.open();
  const hello = () => transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", owner: connectedWithHistory });
  hello();
  return { data, transport, hello, thread: data.threadContext("same") };
}

it.each(["success", "refusal", "invalid"])("isolates the cached read and retires a delivered %s", async delivery => {
  const a = owner("ws://laptop.example/ws");
  const b = owner("wss://mini.example/ws");
  const lease = new ReadLease(true);
  const read = (x: typeof a, context = x.thread) => x.data.operations.threadGet(context,
    { retain: { scope: context.threadId, lease } });
  const expectTitle = async (result: ReturnType<typeof read>, context: typeof a.thread, title: string) => {
    expect(await result).toMatchObject({ ok: true, source: { owner: context.owner, thread: context, availability: "connected" }, value: { title } });
  };
  try {
    const laptop = read(a), mini = read(b);
    a.transport.ok(a.transport.calls("thread.get")[0]!.id, details("same", { title: "Laptop work" }));
    b.transport.ok(b.transport.calls("thread.get")[0]!.id, details("same", { title: "Mini work" }));
    await expectTitle(laptop, a.thread, "Laptop work");
    await expectTitle(mini, b.thread, "Mini work");
    await expectTitle(read(a), a.thread, "Laptop work");
    await expectTitle(read(b), b.thread, "Mini work");
    expect(a.transport.calls("thread.get")).toHaveLength(1);
    expect(b.transport.calls("thread.get")).toHaveLength(1);
    expect(await read(a, b.thread)).toMatchObject({ ok: false, error: { kind: "not_applied" } });
    expect(a.transport.calls("thread.get")).toHaveLength(1);

    a.transport.push({ t: "changed", thread_ids: ["same"], list: false, config_changed: false });
    const old = read(a);
    // The Link accepts the frame now; the awaiting data-source continuation has not settled yet.
    const oldId = a.transport.calls("thread.get")[1]!.id;
    if (delivery === "success") a.transport.ok(oldId, details("same", { title: "Retired result" }));
    else if (delivery === "refusal") a.transport.ownerError(oldId, "not_found");
    else a.transport.okRaw(oldId, {});
    a.transport.drop();
    expect(a.data.availability.value).toBe("connecting");
    expect(b.data.availability.value).toBe("connected");
    a.transport.open();
    a.hello();
    expect(await old).toMatchObject({ ok: false, error: { kind: "cancelled" }, source: { thread: a.thread } });
    const fresh = read(a);
    a.transport.ok(a.transport.calls("thread.get")[2]!.id, details("same", { title: "New Laptop work" }));
    await expectTitle(fresh, a.thread, "New Laptop work");
    await expectTitle(read(b), b.thread, "Mini work");

    const laptopHandle = a.data.openThread(a.thread, () => 0);
    const miniHandle = b.data.openThread(b.thread, () => 0);
    if (!laptopHandle.ok || !miniHandle.ok) throw new Error("Expected both Thread handles");
    try {
      const laptopWindow = laptopHandle.value.readWindow({ before: 0, after: 0 }, new Cancel());
      const miniWindow = miniHandle.value.readWindow({ before: 0, after: 0 }, new Cancel());
      a.transport.ok(a.transport.calls("history.window")[0]!.id, { thread_id: "same", revision: 1, total: 0, items: [] });
      b.transport.ok(b.transport.calls("history.window")[0]!.id, { thread_id: "same", revision: 2, total: 0, items: [] });
      expect(await laptopWindow).toMatchObject({ ok: true, source: { owner: a.thread.owner, thread: a.thread }, value: { revision: 1 } });
      expect(await miniWindow).toMatchObject({ ok: true, source: { owner: b.thread.owner, thread: b.thread }, value: { revision: 2 } });
    } finally { laptopHandle.value.close(); miniHandle.value.close(); }
  } finally {
    lease.close(); a.data.stop(); b.data.stop();
  }
});
