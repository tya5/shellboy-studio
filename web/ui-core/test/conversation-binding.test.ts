import { expect, it, vi } from "vitest";
import { signalArrival } from "../../test-support/signal-arrival";
import { fixtureModel } from "./fixture";

const options = { route: "conversation", threadId: "lead", capabilities: ["history.window"], ownerResponds: () => true } as const;
const fixture = () => fixtureModel({ ...options, capabilities: [...options.capabilities], localAttachments: true, operationEpoch: "i1.0" });
const args = (call: { args?: unknown }) => (call.args ?? {}) as Record<string, unknown>;

it("settles A's reserved path draft when its send is accepted while B is shown", async () => {
  const { model, data, t } = await fixture();
  const a = { thread: "lead" }, b = { thread: "broken" };
  try {
    model.pageDrafts.text(a, "A's draft");
    model.pageDrafts.selectPath(a, { path: "/fixture/a.txt", name: "a.txt", bytes: 4, kind: "file" }, model.ops.localMutationKey());
    model.pageDrafts.text(b, "B's draft");
    const attachment = t.request("attachment.add", () => true);
    const message = t.request("message.send", call => args(call).thread_id === a.thread);
    const sent = model.sendComposer(model.binding.peek(), a, "A's draft");
    t.ok((await attachment).id, [{ attachment_id: "fixture-a" }]);
    const call = await message;
    expect(model.pageDrafts.get(a).pathAttachment?.message.kind).toBe("uncertain");
    model.openThread(b.thread);
    expect(model.binding.peek()?.threadId).toBe(b.thread);
    t.ok(call.id, { message_id: "saved-a", thread_id: a.thread });
    expect(await sent).toBe(true);
    expect(model.pageDrafts.get(a)).toMatchObject({ text: "" });
    expect(model.pageDrafts.get(a).pathAttachment).toBeUndefined();
    expect(model.pageDrafts.get(b)).toMatchObject({ text: "B's draft" });
  } finally { model.dispose(); data.stop(); }
});

it("stops A's exact Run and suppresses its late refusal after B replaces A", async () => {
  const { model, data, t } = await fixture();
  try {
    const origin = model.binding.peek()!;
    const target = signalArrival(() => {
      const stopRun = model.controls.value?.stopRun;
      return stopRun && "runId" in stopRun ? stopRun.runId : undefined;
    });
    const run = await target.promise.finally(target.dispose);
    const request = t.request("run.stop", call => args(call).run_id === run);
    const settle = vi.fn();
    const stopped = model.stopRun(origin, run, { settle });
    const call = await request;
    model.openThread("broken");
    t.ownerError(call.id, "busy_thread");
    await stopped;
    expect(t.calls("run.stop").map(call => call.args)).toEqual([{ run_id: "run-1" }]);
    expect(settle).not.toHaveBeenCalled();
  } finally { model.dispose(); data.stop(); }
});

it("cancels A's requested History body and rejects its late answer after disposal", async () => {
  const { model, data, t, db } = await fixture();
  try {
    db.history.lead = [{ node_id: "held-body", kind: "user_message", items: [{ kind: "text", item_identity: "prose", text: "Excerpt", text_complete: false }] }];
    db.historyRevisions.lead = 42;
    const origin = model.binding.peek()!;
    const reader = origin.longReader.peek()!;
    const published = signalArrival(() => reader.acceptedView.current.revision === 42 ? true : undefined);
    try { reader.jumpToEnd(); await published.promise; } finally { published.dispose(); }
    const request = t.request("history.read", call => args(call).node_id === "held-body");
    const loading = origin.loadBody("held-body");
    const call = await request;
    model.openThread("broken");
    t.ok(call.id, { node_id: "held-body", kind: "user_message", text: "Old full body" });
    await loading;
    expect(t.cancels()).toContain(call.id);
    expect(reader.acceptedView.peek().rows).toEqual([]);
    expect(origin.longReader.peek()).toBeUndefined();
    expect(model.binding.peek()?.bodyState("held-body")).toBeUndefined();
  } finally { model.dispose(); data.stop(); }
});

it("returns to the starting active watch set and pinned read bytes after ten replacements", async () => {
  const { model, data, t } = await fixture();
  const accepted = (id: string) => signalArrival(() => {
    const binding = model.binding.value;
    return binding?.threadId === id && binding.longReader.value?.acceptedView.current.rows.length ? true : undefined;
  });
  try {
    const start = accepted("lead");
    try { await start.promise; } finally { start.dispose(); }
    const watch = () => [...(t.watches().at(-1)?.thread_ids ?? [])].sort();
    const pinned = () => data.retainedBudget.usage.peek().pinned;
    const replace = async (id: string) => {
      const arrived = accepted(id);
      const previous = model.binding.peek()!;
      const closed = vi.spyOn(previous.handle, "close");
      try { model.openThread(id); await arrived.promise; } finally { arrived.dispose(); }
      expect(closed).toHaveBeenCalledOnce();
      expect(previous.longReader.peek()).toBeUndefined();
      expect(watch()).toContain(id);
    };
    // Prime both Thread caches: their cold invalidation hints share the on-wire watch.
    await replace("broken");
    await replace("lead");
    const startingWatch = watch();
    const startingPins = pinned();
    for (let cycle = 0; cycle < 10; cycle++) {
      await replace("broken");
      await replace("lead");
      expect(watch()).toEqual(startingWatch);
      expect(pinned()).toBe(startingPins);
    }
  } finally { model.dispose(); data.stop(); }
});
