import { expect, it } from "vitest";
import { connected, details, flush } from "../../data/test/harness";
import { fixtureModel, settle } from "./fixture";

it("isolates equal Thread IDs across owner contexts and ignores an old session's result", async () => {
  const laptop = { endpoint: "ws://laptop.example/ws" };
  const mini = { endpoint: "wss://mini.example/ws" };
  const a = await fixtureModel({ ownerContext: laptop, route: "conversation", threadId: "lead",
    ownerResponds: call => call.command !== "thread.get" });
  const b = await fixtureModel({ ownerContext: mini, route: "conversation", threadId: "lead",
    configure(db) { db.details.lead = details("lead", { title: "Mini work" }); } });
  try {
    const old = a.t.calls("thread.get").find(call => (call.args as { thread_id?: string }).thread_id === "lead")!;
    const miniContext = b.model.selectedThreadContext.value!;
    const miniDetail = b.model.handle.value?.captureDetail();
    expect(miniContext).toEqual({ owner: mini, threadId: "lead" });
    expect(miniDetail).toMatchObject({ context: miniContext, value: { title: "Mini work" } });
    expect(a.model.selectedThreadContext.value).toEqual({ owner: laptop, threadId: "lead" });
    expect(a.model.details.value).toBeUndefined();
    expect(a.data.openThread(miniContext, () => 0)).toMatchObject({ ok: false, error: { kind: "not_applied" } });

    a.t.drop();
    expect(a.model.connection.value).toBe("connecting");
    expect(b.model.connection.value).toBe("connected");
    a.t.open();
    a.t.push({ t: "hello", bridge_version: "0.0.1", owner: connected });
    a.t.ok(old.id, details("lead", { title: "Obsolete Laptop read" }));
    await flush();
    expect(a.model.details.value).toBeUndefined();
    const fresh = a.t.calls("thread.get").find(call => call.id !== old.id && (call.args as { thread_id?: string }).thread_id === "lead")!;
    a.t.ok(fresh.id, details("lead", { title: "Laptop work" }));
    await settle(a.t, a.db);
    expect(a.model.handle.value?.captureDetail()).toMatchObject({
      context: { owner: laptop, threadId: "lead" }, value: { title: "Laptop work" },
    });
    expect(b.model.details.value?.title).toBe("Mini work");
    expect(miniDetail?.isCurrent()).toBe(true);
  } finally {
    a.model.dispose(); a.data.stop();
    b.model.dispose(); b.data.stop();
  }
});
