import { effect } from "@preact/signals-core";
import { HISTORY_WINDOW_EXCERPT_CHARS, type HistoryWindowArgs } from "../../data/src";
import { manualScheduler } from "../../test-support/manual-scheduler";
import { signalArrival } from "../../test-support/signal-arrival";
import { PAUSE_MS, WINDOW_NODES } from "../src/window";
import { describe, expect, it } from "vitest";
import { activeCursor, flush, settle } from "../../data/test/harness";
import { fixtureModel } from "./fixture";

describe("the long-thread reader in the model", () => {
  it("with history.window reads by position and never lists the history", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["history.window"] });
    expect(model.longReader.value).toBeDefined();
    expect(t.calls("history.window").length).toBeGreaterThan(0);
    expect(t.calls("history.list")).toHaveLength(0);
  });

  it("delivers viewport demand after the supplied pause and cancels it when the reader retires", async () => {
    const clock = manualScheduler();
    const { model, data, t } = await fixtureModel({ scheduler: clock.scheduler, route: "conversation", threadId: "lead",
      ownerResponds: call => call.command !== "history.window" || (call.args as { ordinal?: number }).ordinal === undefined,
      configure(db) {
        db.history.lead = Array.from({ length: 4 * WINDOW_NODES }, (_, i) => ({ node_id: `node-${i}`, kind: "user", excerpt: `Row ${i}` }));
      },
    });
    const ready = signalArrival(() => {
      const reader = model.longReader.value;
      return reader?.acceptedView.current.total === 4 * WINDOW_NODES ? reader : undefined;
    });
    try {
      const reader = await ready.promise;
      const bucket = (args: unknown, ordinal: number) => {
        const a = args as HistoryWindowArgs;
        return a.thread_id === "lead" && a.ordinal === ordinal && a.before === 0 && a.after === WINDOW_NODES - 1 &&
          a.excerpt_chars === HISTORY_WINDOW_EXCERPT_CHARS && a.items === true;
      };
      const request = t.request("history.window", call => call.selected_instance === undefined && bucket(call.args, WINDOW_NODES));
      const view = (ordinal: number) => reader.view(reader.offsetOf(ordinal), 1, false, {
        ordinal, totalHeight: reader.totalHeight(), range: { first: ordinal, last: ordinal },
      });
      view(WINDOW_NODES);
      expect(clock.pendingTimeouts).toBe(1);
      clock.advance(PAUSE_MS - 1);
      expect(t.calls("history.window").some(call => bucket(call.args, WINDOW_NODES))).toBe(false);
      clock.advance(1);
      const held = await request;
      // Re-arm a pause while the exact previous bucket read is still held.
      reader.view(reader.offsetOf(WINDOW_NODES) + 1, 1, false, {
        ordinal: WINDOW_NODES, totalHeight: reader.totalHeight(), range: { first: WINDOW_NODES, last: WINDOW_NODES },
      });
      expect(clock.pendingTimeouts).toBe(1);
      model.navigate({ view: "settings", section: "general" });
      expect(reader.acceptedView.peek().disposed).toBe(true);
      expect(clock.pendingTimeouts).toBe(0);
      expect(t.cancels()).toContain(held.id);
      const before = t.calls("history.window").length;
      clock.advance(PAUSE_MS);
      expect(t.calls("history.window")).toHaveLength(before);
    } finally { ready.dispose(); model.dispose(); data.stop(); }
  });

  it("waits for the new viewport measurement before starting the next receipt", async () => {
    const first = "first-request";
    const second = "second-request";
    const { model, data, t, db } = await fixtureModel({
      route: "conversation", threadId: "lead", configure(db) {
        db.history.lead = [first, second].map(node_id => ({ node_id, kind: "user", excerpt: node_id,
          provenance: { message: { expect_reply: true } } }));
        for (const message_id of [first, second]) db.messages[message_id] = {
          message_id, thread_id: "lead", delivery_status: "applied", expect_reply: true, reply: { state: message_id === first ? "pending" : "ignored" },
        };
      },
    });
    try {
      const reader = model.longReader.peek()!;
      const before = reader.acceptedView.peek();
      const callsFor = (id: string) => t.calls("message.get").filter(call => (call.args as { message_id?: string }).message_id === id);
      const onCall = t.onCall;
      t.onCall = call => {
        onCall?.(call);
        if (call.command === "message.get" && (call.args as { message_id: string }).message_id === first) db.answered.add(call.id);
      };
      reader.setVisibleRequestNodes(before, [first, second]);
      expect(callsFor(first)).toHaveLength(1);
      expect(callsFor(second)).toHaveLength(0);

      db.history.lead = db.history.lead!.map(row => row.node_id === first ? { ...row, excerpt: "updated" } : row);
      db.historyRevisions.lead = (before.revision ?? 0) + 1;
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(t, db);
      const after = reader.acceptedView.peek();
      expect(after).not.toBe(before);
      expect(after.rows.some(row => row.node_id === second)).toBe(true);

      t.ok(callsFor(first)[0]!.id, db.messages[first]);
      await settle(t, db);
      expect(callsFor(second)).toHaveLength(0);
      reader.setVisibleRequestNodes(before, [second]);
      expect(callsFor(second)).toHaveLength(0);
      reader.setVisibleRequestNodes(after, [second]);
      await settle(t, db);
      expect(callsFor(second)).toHaveLength(1);
      const retiredReceipt = callsFor(first).length;
      reader.setVisibleRequestNodes(reader.acceptedView.peek(), [first]);
      expect(callsFor(first)).toHaveLength(retiredReceipt + 1);
      const retiredCall = callsFor(first).at(-1)!;
      const retiredMeasurement = reader.acceptedView.peek();
      model.showView("inbox");
      await settle(t, db);
      model.openThread("lead");
      await settle(t, db);
      const replacement = model.longReader.peek()!;
      const readsBeforeLateInputs = callsFor(first).length;
      reader.setVisibleRequestNodes(retiredMeasurement, [first]);
      t.ok(retiredCall.id, db.messages[first]);
      await settle(t, db);
      expect(callsFor(first)).toHaveLength(readsBeforeLateInputs);
      replacement.setVisibleRequestNodes(replacement.acceptedView.peek(), [first]);
      expect(callsFor(first)).toHaveLength(readsBeforeLateInputs + 1);
    } finally {
      model.dispose();
      data.stop();
    }
  });

  it("without it the reader stays off and history is unavailable without a legacy RPC", async () => {
    const { model, t } = await fixtureModel({ capabilities: [] });
    expect(model.longReader.value).toBeUndefined();
    expect(t.calls("history.window")).toHaveLength(0);
    expect(t.calls("history.list")).toHaveLength(0);
  });

  it("resumes positional History on the parked handle after an away hint", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", settle: false });
    const handle = model.handle.peek()!;
    type Call = ReturnType<typeof t.calls>[number];
    const positional = () => new Promise<Call>(resolve => {
      t.onCall = call => {
        if (call.command === "history.window" && (call.args as { thread_id?: string }).thread_id === "lead") resolve(call);
      };
    });
    const answer = (call: Call) => {
      const reply = db.answer(call);
      if (!reply.ok) throw new Error(reply.code);
      t.ok(call.id, reply.result);
    };
    const initial = positional();
    // Free the initial read slots explicitly; do not settle unrelated successors.
    for (const command of ["thread.branches", "thread.list", "thread.active", "thread.get"]) answer(t.calls(command)[0]!);
    answer(await initial);
    try {
      model.showView("inbox");
      expect(model.longReader.value).toBeUndefined();
      const away = t.calls("history.window").length;
      db.history.lead!.push({ node_id: "after-away", kind: "user_message", excerpt: "after away" });
      db.historyRevisions.lead = 2;
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false,
        summaries: { from: activeCursor(0), to: activeCursor(1), changes: [{ thread_id: "lead", seq: 1, active_unchanged: true }] } });
      expect(t.calls("history.window")).toHaveLength(away);
      const dispatched = positional();
      model.openThread("lead");
      expect(model.handle.value).toBe(handle); // Distinguish resuming from admitting another handle.
      const next = await dispatched;
      const reply = db.answer(next);
      if (!reply.ok) throw new Error(reply.code);
      let stop: (() => void) | undefined;
      const accepted = new Promise<void>(resolve => {
        stop = effect(() => {
          if (model.longReader.value?.acceptedView.current.rows.some(row => row.node_id === "after-away")) resolve();
        });
      });
      try { t.ok(next.id, reply.result); await accepted; }
      finally { stop?.(); }
      expect(t.calls("history.list")).toHaveLength(0);
    } finally { model.dispose(); }
  });
});
