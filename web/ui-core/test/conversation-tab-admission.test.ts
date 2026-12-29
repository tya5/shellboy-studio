import { expect, test } from "vitest";
import { MAX_WATCHED_THREADS } from "../../data/src/store";
import { signalArrival } from "../../test-support/signal-arrival";
import { fixtureModel } from "./fixture";

const matchesThread = (thread_id: string) => (call: { args?: unknown }) => (call.args as { thread_id?: string } | undefined)?.thread_id === thread_id;

test("a refused target keeps its address; Retry admits that target without navigating", async () => {
  const writes: [string, string][] = [];
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _route, mode) => writes.push([hash, mode]) });
  try {
    const lease = (id: string) => {
      const out = data.observeThread(data.threadContext(id));
      if (!out.ok) throw new Error(`Unexpected refusal opening ${id}`);
      return out.value;
    };
    const holds = [lease("lead"), ...Array.from({ length: MAX_WATCHED_THREADS-1 }, (_, i) => lease(`hold-${i}`))];
    model.conversationTabAct({ kind: "place", id: "broken" });
    expect(writes).toEqual([["#/conversation/broken", "push"]]);
    expect(model.selectedId.value).toBe("broken");
    expect(model.threadOpenError.value).toBeTruthy();
    expect(model.handle.value).toBeUndefined();
    holds.pop()!.close();
    const detail = t.request("thread.get", matchesThread("broken"));
    const admitted = signalArrival(() => model.details.value?.thread_id === "broken" ? true : undefined);
    try {
      model.retryConversationOpen();
      t.ok((await detail).id, db.details.broken);
      await admitted.promise;
    } finally { admitted.dispose(); }
    expect(model.threadOpenError.value).toBeUndefined();
    expect(writes).toEqual([["#/conversation/broken", "push"]]);
    for (const hold of holds) hold.close();
  } finally { model.dispose(); }
});

test("a refused destination before opening a tab leaves the existing route and reader in place", async () => {
  const writes: string[] = [];
  const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: hash => writes.push(hash) });
  try {
    for (let i = 0; i < MAX_WATCHED_THREADS - 1; i++) {
      const lease = data.observeThread(data.threadContext(`hold-${i}`));
      expect(lease.ok).toBe(true);
    }
    model.openThread("broken");
    expect(model.threadOpenError.value).toBeTruthy();
    expect(model.selectedId.value).toBe("lead");
    expect(model.handle.value?.threadId).toBe("lead");
    expect(model.conversationTabs.value).toBeUndefined();
    expect(writes).toEqual([]);
    model.retryConversationOpen();
    expect(model.threadOpenError.value).toBeTruthy();
  } finally { model.dispose(); }
});

test("route replay and hidden close write nothing; close of selected replaces", async () => {
  const writes: [string, string][] = [];
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _route, mode) => writes.push([hash, mode]) });
  try {
    model.conversationTabAct({ kind: "place", id: "child" });
    model.conversationTabAct({ kind: "place", id: "broken" });
    model.applyRoute({ view: "conversation", threadId: "child" });
    model.conversationTabAct({ kind: "close", id: "lead" });
    model.conversationTabAct({ kind: "close", id: "child" });
    expect(model.selectedId.value).toBe("broken");
    expect(writes).toEqual([["#/conversation/child", "push"], ["#/conversation/broken", "push"], ["#/conversation/broken", "replace"]]);
  } finally { model.dispose(); }
});


test("a first-detail refusal owns the tab until the same handle accepts Retry", async () => {
  const writes: string[] = [];
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: hash => writes.push(hash) });
  try {
    const target = () => t.request("thread.get", matchesThread("broken"));
    const first = target();
    model.conversationTabAct({ kind: "place", id: "broken" });
    expect(writes).toEqual(["#/conversation/broken"]);
    expect(model.conversationOpen.value.kind).toBe("pending");
    expect(model.longReader.value).toBeUndefined();
    const refused = signalArrival(() => model.conversationOpen.value.kind === "detail-refused" ? true : undefined);
    try {
      t.ownerError((await first).id, "busy", "Fixture detail refusal");
      await refused.promise;
    } finally { refused.dispose(); }
    expect(model.threadOpenError.value).toBeTruthy();
    expect(model.admittedConversation.value).toBeUndefined();
    const binding = model.handle.value;
    const retry = target();
    const admitted = signalArrival(() => model.admittedConversation.value?.threadId === "broken" ? true : undefined);
    try {
      model.retryConversationOpen();
      t.ok((await retry).id, db.details.broken);
      await admitted.promise;
    } finally { admitted.dispose(); }
    expect(model.admittedConversation.value).toBe(binding);
    expect(model.threadOpenError.value).toBeUndefined();
    expect(writes).toEqual(["#/conversation/broken"]);
  } finally { model.dispose(); }
});

test("confirmed deletion remains a fact of its tab only until that tab is closed or replaced", async () => {
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
  try {
    model.conversationTabAct({ kind: "place", id: "broken" });
    model.onThreadSetDeleted(["lead"]);
    expect(model.tabDeleted("lead")).toBe(true);
    expect(model.selectedTabDeleted.value).toBe(false);
    model.conversationTabAct({ kind: "close", id: "lead" });
    expect(model.tabDeleted("lead")).toBe(false);
    model.onThreadSetDeleted(["broken"]);
    expect(model.selectedTabDeleted.value).toBe(true);
    expect(model.handle.value).toBeUndefined();
    model.applyRoute({ view: "conversation", threadId: "done" });
    expect(model.tabDeleted("broken")).toBe(false);
    expect(model.selectedTabDeleted.value).toBe(false);
    expect(model.selectedId.value).toBe("done");
  } finally { model.dispose(); }
});
