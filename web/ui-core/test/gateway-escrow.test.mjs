// @vitest-environment node
import { idleScheduler, manualScheduler } from "../../test-support/manual-scheduler";
import { expect, it } from "vitest";
import WebSocket from "ws";
import { effect } from "@preact/signals-core";
import { ShellboyData } from "../../data/src/store";
import { WebSocketTransport } from "../../data/src/transport";
import { RetainedBudget } from "../../data/src/retained-budget";
import { AppModel, noPending } from "../src";

const origin = process.env.STUDIO_ESCROW_ORIGIN;

function when(read) {
  return new Promise(resolve => {
    const dispose = effect(() => {
      const value = read();
      if (value) { resolve(value); queueMicrotask(() => dispose()); }
    });
  });
}

it.skipIf(!origin)("keeps the applied write in local escrow when gateway frames are lost", async () => {
  let drop = true;
  let lostAnnouncement;
  let appResult;
  let replaced = false;
  let firstSocket;
  const manual = manualScheduler();
  let reconnectScheduled;
  const scheduled = new Promise(resolve => { reconnectScheduled = resolve; });
  const transport = new WebSocketTransport({
    url: origin.replace(/^http:/, "ws:") + "/ws",
    timers: {
      set(callback, delay) {
        const cancel = manual.scheduler.timeout(callback, delay);
        reconnectScheduled(delay);
        return cancel;
      },
      clear(cancel) { cancel?.(); },
    },
    createSocket(url) {
      const ws = new WebSocket(url, { headers: { origin, cookie: process.env.STUDIO_ESCROW_COOKIE } });
      const socket = {
        get readyState() { return ws.readyState; },
        send(data) { ws.send(data); },
        close() { ws.terminate(); },
      };
      firstSocket ??= ws;
      ws.onopen = () => {
        if (ws !== firstSocket) replaced = true;
        socket.onopen?.();
      };
      ws.onclose = () => socket.onclose?.();
      ws.onerror = () => socket.onerror?.();
      ws.onmessage = event => {
        const frame = JSON.parse(event.data);
        if (drop && frame.t === "operation_id") { lostAnnouncement = frame; return; }
        if (drop && lostAnnouncement && frame.t === "result" && frame.id === lostAnnouncement.id) {
          appResult = frame.response;
          drop = false;
          ws.terminate();
          return;
        }
        socket.onmessage?.(event);
      };
      return socket;
    },
  });
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => transport });
  const model = new AppModel({ data, scheduler: idleScheduler, pending: noPending });
  try {
    model.applyRoute({ view: "conversation", threadId: "t" });
    model.start();
    await when(() => data.owner.value.state === "connected" && model.handle.value);
    expect(await model.send("This was applied once")).toBe(false);
    expect(lostAnnouncement.operation_id).toEqual(expect.any(String));
    expect(appResult).toMatchObject({ ok: true, result: { message_id: "written-once" } });
    manual.advance(await scheduled);
    await when(() => data.owner.value.state === "connected" && data.connection.value === "open" && replaced);
    const read = await data.operations.threadGet(data.threadContext("t"));
    expect(read.ok).toBe(true);
    // The open send's record is the one owner of an unconfirmed outcome and its text (Studio #613).
    expect(model.pendingOwnMessage.peek()).toMatchObject({ phase: "unconfirmed", text: "This was applied once" });
    expect(model.pendingOwnMessage.peek().receiptId).toBeUndefined();
  } finally { model.dispose(); data.stop(); }
}, 12000);
