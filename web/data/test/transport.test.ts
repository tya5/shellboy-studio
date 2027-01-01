import { scheduler } from "node:timers/promises";
import { effect } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import type { ClientFrame } from "../src/protocol";
import { signalArrival } from "../../test-support/signal-arrival";
import { Reconnect, WebSocketTransport, type SocketLike, type TransportHandlers, type WebSocketTransportOptions } from "../src/transport";

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  fail() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
}

/** Delays that only reconnect uses here, so its timer is known by its delay beside a question's deadline. */
const RETRY = { initialMs: 7, maxMs: 28 };

function setup(options: Pick<WebSocketTransportOptions, "read"> = {}) {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const events: string[] = [];
  const transport = new WebSocketTransport({
    url: () => "ws://x/ws",
    backoff: RETRY,
    read: () => new Promise(() => {}),
    ...options,
    createSocket: (u) => {
      const s = new FakeSocket(u);
      sockets.push(s);
      return s;
    },
    timers: {
      set: (fn, ms) => {
        const t = { fn, ms, live: true };
        timers.push(t);
        return t;
      },
      clear: (h) => {
        if (h) (h as { live: boolean }).live = false;
      },
    },
  });
  const handlers: TransportHandlers = {
    onOpen: () => events.push("open"),
    onClose: () => events.push("close"),
    onRefused: (r) => events.push(`refused:${r}`),
    onFrame: (f) => events.push(`frame:${f.t}`),
    onInvalidFrame: (r) => events.push(`invalid:${r}`),
  };
  const isReconnect = (t: { ms: number }) => t.ms <= RETRY.maxMs;
  const reconnect = () => timers.find(t => t.live && isReconnect(t))!;
  const deadline = () => timers.find(t => t.live && !isReconnect(t))!;
  const fire = (timer: { fn: () => void; live: boolean }) => { timer.live = false; timer.fn(); };
  return { transport, sockets, timers, events, handlers, reconnect, deadline, fire };
}

describe("Reconnect", () => {
  it("doubles its delay from 1 s to 10 s, and a reset starts it again", () => {
    let waiting!: { fn: () => void; ms: number };
    const reconnect = new Reconnect({ set: (fn, ms) => (waiting = { fn, ms }), clear() {} });
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      reconnect.schedule(() => {});
      delays.push(waiting.ms);
      waiting.fn();
    }
    reconnect.reset();
    reconnect.schedule(() => {});
    expect(delays).toEqual([1000, 2000, 4000, 8000, 10000, 10000]);
    expect(waiting.ms).toBe(1000);
  });
});

describe("WebSocketTransport", () => {
  it("delivers frames, reports invalid ones, and refuses to send while not open", () => {
    const { transport, sockets, events, handlers } = setup();
    const frame: ClientFrame = { t: "watch", thread_ids: [], list: true };
    transport.start(handlers);
    expect(transport.send(frame)).toBe(false);
    sockets[0]!.open();
    expect(transport.send(frame)).toBe(true);
    expect(JSON.parse(sockets[0]!.sent[0]!)).toEqual(frame);
    sockets[0]!.onmessage!({ data: '{"t":"resync"}' });
    sockets[0]!.onmessage!({ data: "{" });
    sockets[0]!.onmessage!({ data: new ArrayBuffer(1) });
    expect(events).toEqual(["open", "frame:resync", "invalid:not JSON", "invalid:binary frame"]);
  });

  it("reconnects after every close, later each time, and from the first delay again after an open", () => {
    const { transport, sockets, reconnect, fire, handlers } = setup();
    transport.start(handlers);
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      sockets.at(-1)!.fail();
      const t = reconnect();
      delays.push(t.ms);
      fire(t);
    }
    expect(delays).toEqual([7, 14, 28, 28]);
    sockets.at(-1)!.open();
    sockets.at(-1)!.fail();
    expect(reconnect().ms).toBe(7);
  });

  it("stop closes the socket, cancels the retry timer and never reconnects", () => {
    const { transport, sockets, timers, events, handlers } = setup();
    transport.start(handlers);
    sockets[0]!.fail();
    transport.stop();
    expect(timers.filter(t => t.live)).toEqual([]);
    expect(sockets).toHaveLength(1);

    const second = setup();
    second.transport.start(second.handlers);
    second.sockets[0]!.open();
    second.transport.stop();
    expect(second.sockets[0]!.closed).toBe(true);
    expect(second.events).toEqual(["open", "close"]);
    expect(events).toEqual(["close"]);
  });

  it("refuses a second start", () => {
    const { transport, handlers } = setup();
    transport.start(handlers);
    expect(() => transport.start(handlers)).toThrow();
  });
});

describe("socket callback ownership", () => {
  it("ignores old open/message callbacks after replacement and accepts current callbacks", () => {
    const { transport, sockets, reconnect, fire, events, handlers } = setup();
    transport.start(handlers);
    const old = sockets[0]!;
    const open = old.onopen!;
    const message = old.onmessage!;
    old.fail();
    fire(reconnect());
    const current = sockets[1]!;
    open();
    message({ data: '{"t":"resync"}' });
    message({ data: "{" });
    message({ data: new ArrayBuffer(1) });
    expect(events).toEqual(["close"]);
    current.open();
    current.onmessage!({ data: '{"t":"resync"}' });
    expect(events).toEqual(["close", "open", "frame:resync"]);
    transport.stop();
  });

  it("ignores callbacks retained before stop, including after a new start", () => {
    const { transport, sockets, events, handlers } = setup();
    transport.start(handlers);
    const open = sockets[0]!.onopen!;
    const message = sockets[0]!.onmessage!;
    transport.stop();
    open(); message({ data: '{"t":"resync"}' });
    expect(events).toEqual(["close"]);
    transport.start(handlers);
    open(); message({ data: '{"t":"resync"}' });
    expect(events).toEqual(["close"]);
    sockets[1]!.open();
    expect(events).toEqual(["close", "open"]);
    transport.stop();
  });

  it("does not let an old open reset current reconnect backoff", () => {
    const { transport, sockets, reconnect, fire, handlers } = setup();
    transport.start(handlers);
    const oldOpen = sockets[0]!.onopen!;
    sockets[0]!.fail(); fire(reconnect());
    oldOpen();
    sockets[1]!.fail();
    expect(reconnect().ms).toBe(14);
    transport.stop();
  });
});

import {MAX_SERVER_FRAME_BYTES} from '../src/protocol';
import {Link} from '../src/link';
it.each(['normal','throw','stop','replace','reenter'] as const)('N2 oversize callback %s never dispatches or closes a replacement',mode=>{
 const h=setup();let savedMessage:FakeSocket['onmessage']=null;h.handlers.onInvalidFrame=()=>{
  h.events.push('invalid');
  if(mode==='reenter')savedMessage?.({data:'{"t":"resync"}'});
  if(mode==='throw')throw new Error('observer');
  if(mode==='stop')h.transport.stop();
  if(mode==='replace'){h.transport.stop();h.transport.start({...h.handlers,onInvalidFrame:()=>{}});}
 };
 h.transport.start(h.handlers);const old=h.sockets[0]!;old.open();savedMessage=old.onmessage;
 const deliver=()=>old.onmessage?.({data:'x'.repeat(MAX_SERVER_FRAME_BYTES+1)});
 if(mode==='throw')expect(deliver).toThrow('observer');else deliver();
 expect(h.events.filter(e=>e==='close')).toHaveLength(1);
 expect(h.events.some(e=>e.startsWith('frame:'))).toBe(false);
 expect(old.closed).toBe(true);
 if(mode==='replace')expect(h.sockets[1]!.closed).toBe(false);
 old.onclose?.();expect(h.events.filter(e=>e==='close')).toHaveLength(1);
 expect(h.timers.filter(t=>t.live)).toHaveLength(mode==='normal'||mode==='throw'||mode==='reenter'?1:0);
});
it('N2 rejected frame settles pending reads/mutations once without replacing prior body',async()=>{
 const h=setup();const link=new Link(h.transport);link.start();const socket=h.sockets[0]!;socket.open();
 const oldBody='previous saved body';let body=oldBody;
 link.subscribe(e=>{if(e.kind==='frame')body='unexpected';});
 const read=link.call('history.read',{node_id:'saved'});
 const mutation=link.call('message.send',{}, {mutation:true,operationId:'stable-op'});
 socket.onmessage?.({data:'x'.repeat(MAX_SERVER_FRAME_BYTES+1)});
 expect(await read.promise).toMatchObject({ok:false,error:{kind:'connection_lost'}});
 expect(await mutation.promise).toMatchObject({ok:false,error:{kind:'unconfirmed',operationId:'stable-op'}});
 expect(body).toBe(oldBody);
 expect(h.timers.filter(t=>t.live)).toHaveLength(1);
 link.stop();
});
it('N2 binary types retain rejection without conversion',()=>{
 const h=setup();h.transport.start(h.handlers);h.sockets[0]!.open();
 for(const data of [new ArrayBuffer(1),new Blob(['x'])])h.sockets[0]!.onmessage?.({data});
 expect(h.events.filter(e=>e==='invalid:binary frame')).toHaveLength(2);
 expect(h.sockets[0]!.closed).toBe(false);
});

// Studio issue 762: why an attempt did not open, read from the HTTP answer behind the same session check.
describe("the question why an attempt did not open", () => {
  type Answer = { status: number; text(): Promise<string> };
  const says = (status: number, words = ""): Answer => ({ status, text: async () => words });
  /** Deliver one held HTTP event. The fixture holds everything else, so all that this event causes ends with its event-loop task. */
  const deliver = async (event: () => void) => { event(); await scheduler.yield(); };
  function held() {
    const asked: { path: string; redirect: string; cache: string; canceled(): boolean; answer(a: Answer): void; fail(): void }[] = [];
    const h = setup({ read: (path, { redirect, cache, signal }) => new Promise((resolve, reject) => {
      asked.push({ path, redirect, cache, canceled: () => signal.aborted, answer: resolve, fail: () => reject(new TypeError("no answer")) });
    }) });
    const link = new Link(h.transport);
    // Every fact Link published, in order: a wrong one cannot be hidden by a later one.
    const facts: (string | undefined)[] = [];
    const stopFacts = effect(() => { facts.push(link.refusal.value); });
    const refuse = () => h.sockets.at(-1)!.fail();
    link.start();
    return {
      ...h, asked, link, facts, refuse,
      open: () => h.sockets.at(-1)!.open(),
      retry: () => h.fire(h.reconnect()),
      published: (fact: "token" | "signedOut") => signalArrival(() => link.refusal.value === fact || undefined).promise,
      /** A late 401 for an old question: its head, then its body, each delivered as its own event. */
      async lateNoSession(question: { answer(a: Answer): void }) {
        let body!: (words: string) => void;
        const words = new Promise<string>(resolve => { body = resolve; });
        await deliver(() => question.answer({ status: 401, text: () => words }));
        await deliver(() => body("no session"));
      },
      end: () => { stopFacts(); link.stop(); },
    };
  }

  it("asks once per open question, without following a redirect, and never delays an attempt", async () => {
    const h = held();
    h.refuse();
    h.retry();
    h.refuse();
    h.retry();
    const whileHeld = { attempts: h.sockets.length, canceled: h.asked[0]!.canceled(), questions: h.asked.map(q => [q.path, q.redirect, q.cache]) };
    h.asked[0]!.answer(says(401, "no session"));
    await h.published("token");
    h.refuse();
    h.retry();
    const second = { attempts: h.sockets.length, questions: h.asked.length };
    h.asked[1]!.answer(says(401, "signed_out"));
    await h.published("signedOut");
    expect(whileHeld).toEqual({ attempts: 3, canceled: false, questions: [["/pairing", "manual", "no-store"]] });
    expect(second).toEqual({ attempts: 4, questions: 2 });
    expect(h.facts).toEqual([undefined, "token", "signedOut"]);
    h.end();
  });

  it.each([
    ["200", says(200, '{"hosts":[]}')], ["a page that is not Studio's", says(200, "no session")], ["a redirect", says(0)],
    ["another 401", says(401, "<h1>Sign in</h1>")], ["an empty 401", says(401)], ["403", says(403, "no session")], ["502", says(502)], ["503", says(503)],
  ])("%s leaves the fact as it is and lets the next failed attempt ask", async (_, answer) => {
    const h = held();
    h.refuse();
    await deliver(() => h.asked[0]!.answer(answer));
    h.retry();
    h.refuse();
    const askedAfterTheFirst = h.asked.length;
    h.asked[1]!.answer(says(401, "no session"));
    await h.published("token");
    h.retry();
    h.refuse();
    await deliver(() => h.asked[2]!.answer(answer));
    h.retry();
    h.refuse();
    expect(askedAfterTheFirst).toBe(2);
    expect(h.asked).toHaveLength(4);
    expect(h.facts).toEqual([undefined, "token"]);
    h.end();
  });

  it("a long cut without any answer stays without a fact", async () => {
    const h = held();
    h.open();
    h.refuse();
    const askedByTheBreak = h.asked.length;
    for (let i = 0; i < 6; i++) {
      h.retry();
      h.refuse();
      await deliver(() => h.asked.at(-1)!.fail());
    }
    expect(askedByTheBreak).toBe(0);
    expect(h.asked).toHaveLength(6);
    expect(h.facts).toEqual([undefined]);
    h.end();
  });

  it("an opened connection cancels the open question and clears the fact", async () => {
    const h = held();
    h.refuse();
    h.asked[0]!.answer(says(401, "no session"));
    await h.published("token");
    h.retry();
    h.refuse();
    h.retry();
    h.open();
    const canceled = h.asked[1]!.canceled();
    await h.lateNoSession(h.asked[1]!);
    expect(canceled).toBe(true);
    expect(h.facts).toEqual([undefined, "token", undefined]);
    h.end();
  });

  it("a stopped connection takes no answer, also after the next start", async () => {
    const h = held();
    h.refuse();
    h.link.stop();
    const stopped = { canceled: h.asked[0]!.canceled(), timers: h.timers.filter(t => t.live).length };
    h.link.start();
    h.refuse();
    await h.lateNoSession(h.asked[0]!);
    expect(stopped).toEqual({ canceled: true, timers: 0 });
    expect(h.asked.map(q => q.canceled())).toEqual([true, false]);
    expect(h.facts).toEqual([undefined]);
    h.end();
  });

  it("a question without an answer ends at its deadline and the next failed attempt asks again", async () => {
    const h = held();
    h.refuse();
    h.fire(h.deadline());
    const canceled = h.asked[0]!.canceled();
    h.retry();
    h.refuse();
    await h.lateNoSession(h.asked[0]!);
    expect(canceled).toBe(true);
    expect(h.asked.map(q => q.canceled())).toEqual([true, false]);
    expect(h.facts).toEqual([undefined]);
    h.end();
  });
});
