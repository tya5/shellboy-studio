import { effect } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import type { ClientFrame } from "../src/protocol";
import { Reconnect, WebSocketTransport, type SocketLike, type TransportHandlers, type WebSocketTransportOptions, type WhyReply } from "../src/transport";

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

function setup(options: Pick<WebSocketTransportOptions, "askWhy"> = {}) {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const events: string[] = [];
  const transport = new WebSocketTransport({
    url: () => "ws://x/ws",
    backoff: RETRY,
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

  it("reconnects after every close, and an open resets the delay", () => {
    const { transport, sockets, reconnect, fire, handlers } = setup();
    transport.start(handlers);
    sockets[0]!.fail();
    fire(reconnect());
    sockets[1]!.fail();
    const grown = reconnect().ms;
    fire(reconnect());
    sockets[2]!.open();
    sockets[2]!.fail();
    expect(sockets).toHaveLength(3);
    expect(reconnect().ms).toBeLessThan(grown);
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
    sockets[0]!.fail();
    const first = reconnect().ms;
    fire(reconnect());
    oldOpen();
    sockets[1]!.fail();
    expect(reconnect().ms).toBeGreaterThan(first);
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

// Studio issue 762: why an attempt did not open. A reply is decided in the call that brings it, so nothing here waits.
describe("the question why an attempt did not open", () => {
  const says = (status: number, words = ""): WhyReply => ({ status, words });
  function held() {
    const asked: { canceled(): boolean; reply(reply: WhyReply): void }[] = [];
    const h = setup({ askWhy: (signal, reply) => { asked.push({ canceled: () => signal.aborted, reply }); } });
    const link = new Link(h.transport);
    // Every fact Link published, in order: a wrong one cannot be hidden by a later one.
    const facts: (string | undefined)[] = [];
    const stopFacts = effect(() => { facts.push(link.refusal.value); });
    const attemptFails = () => h.sockets.at(-1)!.fail();
    const retry = () => h.fire(h.reconnect());
    link.start();
    return { ...h, asked, link, facts, attemptFails, retry, open: () => h.sockets.at(-1)!.open(),
      nextAttemptFails() { retry(); attemptFails(); },
      end() { stopFacts(); link.stop(); } };
  }

  it.each([
    ["no session", says(401, "no session"), "token"], ["signed_out", says(401, "signed_out"), "signedOut"],
    ["another 401", says(401, "<h1>Sign in</h1>"), undefined], ["an empty 401", says(401), undefined],
    ["the words without a 401", says(200, "no session"), undefined], ["a redirect", says(0), undefined], ["403", says(403, "no session"), undefined],
    ["502", says(502), undefined], ["503", says(503), undefined], ["a failed read", undefined, undefined],
  ])("%s retires the current question, publishes only Studio's own words, and the next failed attempt asks again", (_, reply, fact) => {
    const h = held();
    h.attemptFails();
    h.asked[0]!.reply(reply);
    expect(h.facts).toEqual(fact ? [undefined, fact] : [undefined]);
    expect(h.asked[0]!.canceled()).toBe(false);
    expect(h.deadline()).toBeUndefined();
    h.nextAttemptFails();
    expect(h.asked).toHaveLength(2);
    h.end();
  });

  it("a fact stays through every other reply until Studio says the other word", () => {
    const h = held();
    h.attemptFails();
    h.asked[0]!.reply(says(401, "no session"));
    for (const reply of [says(200), says(502), undefined, says(401, "signed_out")]) {
      h.nextAttemptFails();
      h.asked.at(-1)!.reply(reply);
    }
    expect(h.facts).toEqual([undefined, "token", "signedOut"]);
    h.end();
  });

  it.each([["a word", says(401, "no session")], ["another reply", says(502)], ["a failure", undefined]])("%s for an older question leaves the current one alone", (_, late) => {
    const h = held();
    h.attemptFails();
    h.fire(h.deadline());
    h.nextAttemptFails();
    h.asked[0]!.reply(late);
    h.nextAttemptFails();
    expect(h.asked.map(q => q.canceled())).toEqual([true, false]);
    expect(h.deadline()).toBeDefined();
    expect(h.facts).toEqual([undefined]);
    h.asked[1]!.reply(says(401, "signed_out"));
    expect(h.facts).toEqual([undefined, "signedOut"]);
    h.end();
  });

  it("attempts go on while one question is held", () => {
    const h = held();
    h.attemptFails();
    h.nextAttemptFails();
    h.retry();
    expect(h.sockets).toHaveLength(3);
    expect(h.asked.map(q => q.canceled())).toEqual([false]);
    h.end();
  });

  it("an open cancels the question and clears the fact, and its break alone asks nothing", () => {
    const h = held();
    h.attemptFails();
    h.asked[0]!.reply(says(401, "no session"));
    h.nextAttemptFails();
    h.retry();
    h.open();
    h.asked[1]!.reply(says(401, "no session"));
    h.attemptFails();
    expect(h.asked.map(q => q.canceled())).toEqual([false, true]);
    expect(h.facts).toEqual([undefined, "token", undefined]);
    h.nextAttemptFails();
    expect(h.asked).toHaveLength(3);
    h.end();
  });

  it("a stop cancels the question and keeps the fact, also after the next start", () => {
    const h = held();
    h.attemptFails();
    h.asked[0]!.reply(says(401, "no session"));
    h.nextAttemptFails();
    h.link.stop();
    expect(h.asked[1]!.canceled()).toBe(true);
    expect(h.timers.filter(t => t.live)).toEqual([]);
    h.link.start();
    h.asked[1]!.reply(says(401, "signed_out"));
    expect(h.facts).toEqual([undefined, "token"]);
    h.end();
  });

  it("the deadline cancels the question and keeps the fact", () => {
    const h = held();
    h.attemptFails();
    h.asked[0]!.reply(says(401, "no session"));
    h.nextAttemptFails();
    h.fire(h.deadline());
    expect(h.asked[1]!.canceled()).toBe(true);
    expect(h.facts).toEqual([undefined, "token"]);
    h.end();
  });
});
