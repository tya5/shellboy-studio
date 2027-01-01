import { effect } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import type { ClientFrame } from "../src/protocol";
import { WebSocketTransport, type SocketLike, type TransportHandlers, type WebSocketTransportOptions } from "../src/transport";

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

function setup(options: Pick<WebSocketTransportOptions, "read" | "backoff"> = {}) {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const events: string[] = [];
  const transport = new WebSocketTransport({
    url: () => "ws://x/ws",
    // Held for good unless a test answers, so at most one question is open and it has one deadline.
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
  /** The waiting reconnect. The question's deadline is the first 10 s timer: it is set at the first close, where reconnect waits 1 s. */
  const reconnect = () => {
    const deadline = timers.find(t => t.ms === 10000);
    return timers.find(t => t.live && t !== deadline)!;
  };
  const fire = (timer: { fn: () => void; live: boolean }) => { timer.live = false; timer.fn(); };
  return { transport, sockets, timers, events, handlers, reconnect, fire };
}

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

  it("reconnects with doubling delay up to the cap, and resets after an open", () => {
    const { transport, sockets, reconnect, fire, handlers } = setup();
    transport.start(handlers);
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      sockets.at(-1)!.fail();
      const t = reconnect();
      delays.push(t.ms);
      fire(t);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 10000, 10000]);
    sockets.at(-1)!.open();
    sockets.at(-1)!.fail();
    expect(reconnect().ms).toBe(1000);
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
    expect(reconnect().ms).toBe(2000);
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
  const RECONNECT = 7;
  function held() {
    type Question = { path: string; redirect: string; cache: string; ended: () => boolean; settled: Promise<void>; answer(a: Answer): void; fail(): void };
    const asked: Question[] = [];
    const h = setup({
      // One delay that only reconnect uses, so its timer and the question's deadline are told apart by what they are.
      backoff: { initialMs: RECONNECT, maxMs: RECONNECT },
      read: (path, { redirect, cache, signal }) => new Promise((resolve, reject) => {
        // The transport ends a question by its signal: after a taken answer, an open, a stop or the deadline.
        const settled = new Promise<void>(done => signal.addEventListener("abort", () => done(), { once: true }));
        asked.push({ path, redirect, cache, ended: () => signal.aborted, settled, answer: resolve, fail: () => reject(new TypeError("no answer")) });
      }),
    });
    const link = new Link(h.transport);
    // Every fact Link published, in order: a wrong one cannot be hidden by a later one.
    const facts: (string | undefined)[] = [];
    const stopFacts = effect(() => { facts.push(link.refusal.value); });
    const fire = (reconnect: boolean) => {
      const timer = h.timers.find(t => t.live && (t.ms === RECONNECT) === reconnect);
      if (!timer) throw new Error(reconnect ? "no reconnect is waiting" : "no question is open");
      timer.live = false;
      timer.fn();
    };
    const refuse = () => h.sockets.at(-1)!.fail();
    link.start();
    return {
      ...h, asked, link, facts, refuse, open: () => h.sockets.at(-1)!.open(),
      reconnect: () => fire(true), deadline: () => fire(false),
      /** A later question, answered after everything before it: once its fact is out, an earlier late answer has had its turn. */
      async nextQuestionSaysSignedOut() {
        const question = asked.at(-1)!;
        question.answer(says(401, "signed_out"));
        await question.settled;
      },
      end: () => { stopFacts(); link.stop(); },
    };
  }

  it("asks once per open question, without following a redirect, and never delays an attempt", async () => {
    const h = held();
    h.refuse();
    h.reconnect();
    h.refuse();
    h.reconnect();
    const whileHeld = { attempts: h.sockets.length, ended: h.asked[0]!.ended(), questions: h.asked.map(q => [q.path, q.redirect, q.cache]) };
    h.asked[0]!.answer(says(401, "no session"));
    await h.asked[0]!.settled;
    const first = h.link.refusal.value;
    h.refuse();
    h.reconnect();
    const second = { attempts: h.sockets.length, questions: h.asked.length, ended: h.asked[1]!.ended() };
    await h.nextQuestionSaysSignedOut();
    expect(whileHeld).toEqual({ attempts: 3, ended: false, questions: [["/pairing", "manual", "no-store"]] });
    expect(first).toBe("token");
    expect(second).toEqual({ attempts: 4, questions: 2, ended: false });
    expect(h.facts).toEqual([undefined, "token", "signedOut"]);
    h.end();
  });

  it.each([
    ["200", says(200, '{"hosts":[]}')], ["a page that is not Studio's", says(200, "no session")], ["a redirect", says(0)],
    ["another 401", says(401, "<h1>Sign in</h1>")], ["an empty 401", says(401)], ["403", says(403, "no session")], ["502", says(502)], ["503", says(503)],
  ])("%s leaves the fact as it is", async (_, answer) => {
    const h = held();
    for (const each of [answer, says(401, "no session"), answer]) {
      h.refuse();
      const question = h.asked.at(-1)!;
      question.answer(each);
      await question.settled;
      h.reconnect();
    }
    expect(h.asked).toHaveLength(3);
    expect(h.facts).toEqual([undefined, "token"]);
    h.end();
  });

  it("a long cut without any answer stays without a fact", async () => {
    const h = held();
    h.open();
    h.refuse();
    const askedByTheBreak = h.asked.length;
    for (let i = 0; i < 6; i++) {
      h.reconnect();
      h.refuse();
      const question = h.asked.at(-1)!;
      question.fail();
      await question.settled;
    }
    expect(askedByTheBreak).toBe(0);
    expect(h.asked).toHaveLength(6);
    expect(h.facts).toEqual([undefined]);
    h.end();
  });

  it("an opened connection drops the open question and clears the fact", async () => {
    const h = held();
    h.refuse();
    h.asked[0]!.answer(says(401, "no session"));
    await h.asked[0]!.settled;
    h.reconnect();
    h.refuse();
    h.reconnect();
    h.open();
    await h.asked[1]!.settled;
    h.asked[1]!.answer(says(401, "no session"));
    h.refuse();
    h.reconnect();
    h.refuse();
    await h.nextQuestionSaysSignedOut();
    expect(h.asked).toHaveLength(3);
    expect(h.facts).toEqual([undefined, "token", undefined, "signedOut"]);
    h.end();
  });

  it("a stopped connection takes no answer, also after the next start", async () => {
    const h = held();
    h.refuse();
    h.link.stop();
    await h.asked[0]!.settled;
    const waiting = h.timers.filter(t => t.live).length;
    h.link.start();
    h.asked[0]!.answer(says(401, "no session"));
    h.refuse();
    await h.nextQuestionSaysSignedOut();
    expect(waiting).toBe(0);
    expect(h.asked).toHaveLength(2);
    expect(h.facts).toEqual([undefined, "signedOut"]);
    h.end();
  });

  it("a question without an answer ends at its deadline and the next failed attempt asks again", async () => {
    const h = held();
    h.refuse();
    h.deadline();
    await h.asked[0]!.settled;
    h.asked[0]!.answer(says(401, "no session"));
    h.reconnect();
    h.refuse();
    await h.nextQuestionSaysSignedOut();
    expect(h.asked).toHaveLength(2);
    expect(h.facts).toEqual([undefined, "signedOut"]);
    h.end();
  });
});
