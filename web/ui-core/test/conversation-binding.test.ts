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
    const returned = signalArrival(() => {
      const binding = model.binding.value;
      return binding?.threadId === "lead" && binding.longReader.value?.acceptedView.current.revision === 42 ? binding : undefined;
    });
    try {
      model.openThread("lead");
      expect((await returned.promise).bodyState("held-body")?.text).not.toBe("Old full body");
    } finally { returned.dispose(); }
  } finally { model.dispose(); data.stop(); }
});

it("returns to the starting watch set and pinned History budget after ten replacements", async () => {
  const { model, data, t } = await fixture();
  const accepted = (id: string) => signalArrival(() => {
    const binding = model.binding.value;
    return binding?.threadId === id && binding.longReader.value?.acceptedView.current.rows.length ? true : undefined;
  });
  try {
    const start = accepted("lead");
    try { await start.promise; } finally { start.dispose(); }
    const pinned = () => data.retainedBudget.usage.peek().pinned;
    const move = async (id?: string) => {
      const arrived = id ? accepted(id) : undefined;
      const previous = model.binding.peek()!;
      let retire!: (ids: string[]) => void;
      const retirement = new Promise<string[]>(resolve => { retire = resolve; });
      const send = t.send.bind(t);
      const wire = vi.spyOn(t, "send").mockImplementation(frame => {
        const sent = send(frame);
        if (sent && frame.t === "watch" && (id === undefined || frame.thread_ids.includes(id)) && !frame.thread_ids.includes(previous.threadId))
          retire(frame.thread_ids);
        return sent;
      });
      try {
        if (id) model.openThread(id);
        else model.navigate({ view: "inbox" });
        // Cold cache hints share the wire watch. Let the owner invalidate the retired Thread's cache.
        if (id !== previous.threadId) t.push({ t: "changed", thread_ids: [previous.threadId], list: false, config_changed: false });
        const [watch] = await Promise.all([retirement, arrived?.promise]);
        return watch;
      } finally { arrived?.dispose(); wire.mockRestore(); }
    };
    await move("broken");
    await move("lead");
    const startingWatch = await move();
    const startingPins = pinned();
    for (let cycle = 0; cycle < 10; cycle++) {
      await move("broken");
      await move("lead");
      expect(await move()).toEqual(startingWatch);
    }
    expect(pinned()).toBe(startingPins);
  } finally { model.dispose(); data.stop(); }
});


it("retains confirmed shell output across Thread replacement", async () => {
  const { model, data, t } = await fixture();
  const reader = (threadId: string) => signalArrival(() => {
    const binding = model.binding.value;
    return binding?.threadId === threadId && binding.longReader.value?.acceptedView.current.revision !== undefined ? binding : undefined;
  });
  try {
    const initial = reader("lead");
    const origin = await initial.promise.finally(initial.dispose);
    const request = t.request("shell.read", call => args(call).execution_id === "exec-1");
    const accepted = signalArrival(() => model.binding.value?.shellActivity.outputs.value.get("exec-1")?.text === "Saved output" ? true : undefined);
    const release = origin.shellActivity.watchOutput("exec-1");
    try {
      t.ok((await request).id, { execution_id: "exec-1", text: "Saved output", output_complete: true });
      await accepted.promise;
    } finally { accepted.dispose(); release(); }
    model.openThread("broken");
    expect(model.binding.peek()?.shellActivity.outputs.peek().has("exec-1")).toBe(false);
    const back = reader("lead");
    model.openThread("lead");
    await back.promise.finally(back.dispose);
    expect(model.binding.peek()?.shellActivity.outputs.peek().get("exec-1")?.text).toBe("Saved output");
  } finally { model.dispose(); data.stop(); }
});

it.each(["turn.interrupt", "run.stop"] as const)("shows an unconfirmed %s after the same pane reconnects without resending", async command => {
  const { model, data, t } = await fixtureModel({ ...options, capabilities: [...options.capabilities], configure(db) {
    db.details.lead = { ...db.details.lead!, turn_id: "turn-1" };
  } });
  const modelStop = command === "turn.interrupt";
  const control = signalArrival(() => {
    const controls = model.controls.value;
    const action = modelStop ? controls?.interruptTurn : controls?.stopRun;
    return action && ("turnId" in action || "runId" in action) ? action : undefined;
  });
  try {
    await control.promise;
    const request = t.request(command, call => modelStop ? args(call).turn_id === "turn-1" : args(call).run_id === "run-1");
    const binding = model.binding.peek();
    const stopped = modelStop ? model.stopModel(binding, "turn-1") : model.stopRun(binding, "run-1");
    const unanswered = await request;
    const notice = model.t.peek()("refusal.kind.unconfirmed");
    const visible = signalArrival(() => {
      const text = model.bandFeedback.value.feedback.value;
      return model.connection.value === "connected" && text?.includes(notice) ? text : undefined;
    });
    try {
      t.drop();
      await stopped;
      t.open();
      t.push({ t: "hello", data_dir: "/temp/owner-a", enrolled_owner: null, bridge_version: "test",
        owner: { state: "connected", info: { instance_id: "i1", protocol_version: 5, operation_epoch: "epoch-1", capabilities: ["history.window"] } } });
      await visible.promise;
      expect(t.calls(command).map(call => call.id)).toEqual([unanswered.id]);
    } finally { visible.dispose(); }
  } finally { control.dispose(); model.dispose(); data.stop(); }
});
