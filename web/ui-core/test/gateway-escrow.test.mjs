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

it.skipIf(!origin)("keeps the applied write in local escrow under the page's own ID when the gateway's reply is lost", async () => {
  let drop = true;
  let sendCall;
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
        send(data) {
          const frame = JSON.parse(data);
          if (frame.t === "call" && frame.command === "message.send") sendCall ??= frame;
          ws.send(data);
        },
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
        if (drop && sendCall && frame.t === "result" && frame.id === sendCall.id) {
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
    await when(() => data.owner.value.state === "connected" && model.binding.value?.handle);
    expect(await model.send(model.binding.peek(), "This was applied once")).toBe(false);
    // The page made the ID in the owner's epoch before the first dispatch (#618), so nothing is announced for it.
    expect(sendCall.operation_id).toMatch(/^inst1\.0:/);
    expect(appResult).toMatchObject({ ok: true, result: { message_id: "written-once" } });
    manual.advance(await scheduled);
    await when(() => data.owner.value.state === "connected" && data.connection.value === "open" && replaced);
    const read = await data.operations.threadGet(data.threadContext("t"));
    expect(read.ok).toBe(true);
    // The open send's record is the one owner of an unconfirmed outcome and its text (Studio #613, #618).
    expect(model.ownSendIn("t")).toMatchObject({ state: "unconfirmed", text: "This was applied once", operationId: sendCall.operation_id });
  } finally { model.dispose(); data.stop(); }
}, 12000);
