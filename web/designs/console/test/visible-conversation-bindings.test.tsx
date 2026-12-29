// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { oneColumn, reduceArrangement } from "../../../ui-core/src/arrangement";
import { ArrangementRecord } from "../../../ui-core/src/arrangement-record";
import { MAX_WATCHED_THREADS } from "../../../data/src/store";
import type { Handle } from "../../../data/src";
import { Conversation } from "../screens/Conversation";

it("admits each visible selection, retries just the busy slot, and retires hidden and replaced conversations", async () => {
  const initial = reduceArrangement(oneColumn(["lead"], "lead"), "lead", { kind: "right", id: "broken" })!;
  const records = new Map<string, string>();
  const record = new ArrangementRecord(() => ({ getItem: key => records.get(key) ?? null,
    setItem: (key, value) => { records.set(key, value); }, removeItem: key => { records.delete(key); } }));
  record.write("/temp/owner-a", initial);
  const saved = new Map(records);
  const leases: Handle[] = [];
  const writes: string[] = [];
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", arrangementRecord: record,
    onNavigate: hash => writes.push(hash), ownerResponds: () => true,
    configureData(store) {
      for (let i = 0; i < MAX_WATCHED_THREADS - 1; i++) {
        const out = store.observeThread(store.threadContext(`held-watch-${i}`));
        if (!out.ok) throw new Error("Could not fill the admission budget");
        leases.push(out.value);
      }
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const section = (id: string) => host.querySelector(`[data-test-host="${id}"]`);
  const composer = (id: string) => section(id)?.querySelector("[data-conversation-composer]");
  const retry = () => [...(section("broken")?.querySelectorAll("button") ?? [])].find(button => button.textContent === model.t.peek()("action.retry"));
  const visible = async (published: () => boolean, action?: () => void) => {
    const outcome = domPublication(host, published);
    try { if (action) act(action); await outcome.promise; }
    finally { outcome.dispose(); }
  };
  const args = (call: { args?: unknown }) => (call.args as { thread_id?: string } | undefined)?.thread_id;
  const Slots = () => <>{model.visibleThreadIds.value.map(id => <section key={id} data-test-host={id}>
    <Conversation model={model} surface={model.conversationSurface(id)} panelView={{ kind: "absent" }} />
  </section>)}</>;
  try {
    await visible(() => !!composer("lead") && !!retry(), () => render(<Slots />, host));
    expect(composer("broken")).toBeFalsy();
    const lead = composer("lead");
    const leadBinding = model.bindingFor("lead");
    const brokenDetail = t.request("thread.get", call => args(call) === "broken");
    const retiredLead = t.request("history.pending_cohort", call => args(call) === "lead");
    const retainedBroken = t.request("history.pending_cohort", call => args(call) === "broken");
    leases.pop()!.close();
    act(() => retry()!.click());
    const call = await brokenDetail;
    expect(args(call)).toBe("broken");
    await visible(() => !!composer("broken"), () => t.ok(call.id, db.details.broken));
    expect(writes).toEqual([]);
    expect(composer("lead")).toBe(lead);
    expect(model.bindingFor("lead")).toBe(leadBinding);

    const lost = (thread_ids: string[]) => t.pushRaw(JSON.stringify({ t: "pending_hold_lost", thread_ids }));
    act(() => lost(["lead"]));
    const a = await retiredLead;
    const b = await retainedBroken;
    const broken = composer("broken");
    const brokenBinding = model.bindingFor("broken");
    const send = t.send.bind(t);
    let finishWatch!: () => void;
    const watch = new Promise<void>(resolve => { finishWatch = resolve; });
    const wire = vi.spyOn(t, "send").mockImplementation(frame => {
      const sent = send(frame);
      if (sent && frame.t === "watch" && !frame.thread_ids.includes("lead") && frame.thread_ids.includes("broken")) finishWatch();
      return sent;
    });
    try {
      await visible(() => !section("lead") && !!composer("broken"), () => model.conversationTabAct({ kind: "close", id: "lead" }));
      await watch;
    } finally { wire.mockRestore(); }
    expect(t.wasCanceled(a.id)).toBe(true);
    expect(t.wasCanceled(b.id)).toBe(false);
    expect(composer("broken")).toBe(broken);
    expect(model.bindingFor("broken")).toBe(brokenBinding);
    const nextBroken = t.request("history.pending_cohort", call => args(call) === "broken");
    act(() => {
      lost(["lead", "broken"]);
      t.ok(b.id, { read_sequence: 0, pending: { items: [], total: 0, total_exact: true } });
    });
    const live = await nextBroken;
    expect(t.calls("history.pending_cohort").at(-1)?.id).toBe(live.id);
    expect(t.calls("history.pending_cohort").filter(call => args(call) === "lead").at(-1)?.id).toBe(a.id);

    // Return to the original record, then switch stores with both selections visible.
    const announce = (data_dir: string, instance_id: string) => t.push({ t: "hello", data_dir, enrolled_owner: null, bridge_version: "0.0.1",
      owner: { state: "connected", info: { protocol_version: 5, instance_id, capabilities: ["history.window"] } } });
    const switchRead = t.request("thread.get", call => args(call) === "broken");
    act(() => announce("/temp/intermediate", "middle"));
    await visible(() => !!composer("broken"), () => model.applyRoute({ view: "conversation", threadId: "broken" }));
    t.ok((await switchRead).id, db.details.broken);
    for (const [key, value] of saved) records.set(key, value);
    await visible(() => !!composer("lead") && !!composer("broken"), () => announce("/temp/owner-a", "return"));
    const leadAtSwitch = t.request("history.pending_cohort", call => args(call) === "lead");
    const brokenAtSwitch = t.request("history.pending_cohort", call => args(call) === "broken");
    act(() => lost(["lead", "broken"]));
    const [holdA, holdB] = await Promise.all([leadAtSwitch, brokenAtSwitch]);
    const freshDetail = t.request("thread.get", call => args(call) === "broken");
    act(() => announce("/temp/other", "other"));
    const fresh = await freshDetail;
    await visible(() => !section("lead") && !!composer("broken"), () => t.ok(fresh.id, db.details.broken));
    expect(t.wasCanceled(holdA.id)).toBe(true);
    expect(t.wasCanceled(holdB.id)).toBe(true);
    expect(t.wasCanceled(live.id)).toBe(true);
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose();
    for (const lease of leases) lease.close();
  }
});
