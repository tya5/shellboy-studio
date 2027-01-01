// @vitest-environment happy-dom
// The page entry itself: which directory's Home the person sees (Studio issue 720).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeOwnerDb, FakeTransport, details, respondAsOwner, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import type { OwnerState } from "../../../data/src/protocol";
import type { WebSocketTransportOptions, WhyReply } from "../../../data/src/transport";

type Reply = (response: Response) => void;
const connected = (instance: string): OwnerState => ({ state: "connected", info: { protocol_version: 5, instance_id: instance, operation_epoch: instance,
  capabilities: ["history.window", "events.named_request_fence"] } });
const standard = { kind: "standard", revision: "standard" };
const kept = (title: string, revision: string) => {
  const source = JSON.stringify({ version: 1, title, sources: ["questions"] });
  return { kind: "kept", revision: revision.repeat(64), record: { version: 1, slug: "morning", digest: "d".repeat(64), source } };
};

let transport: FakeTransport;
let connections: WebSocketTransportOptions[];
let choices: { directory: string | null; reply: Reply; handled: Promise<unknown> }[];
let reads: Promise<unknown>[];
let arrived: (() => void) | undefined;
const undo: (() => void)[] = [];

/** The page's next request for one directory's Home choice. */
async function choiceRequest(directory: string) {
  for (;;) {
    const index = choices.findIndex(choice => choice.directory === directory);
    if (index >= 0) return choices.splice(index, 1)[0]!;
    await new Promise<void>(resolve => { arrived = resolve; });
  }
}
const shown = async (predicate: () => boolean) => {
  const publication = domPublication(document, predicate);
  try { await publication.promise; } finally { publication.dispose(); }
};
const says = (text: string) => document.body.textContent!.includes(text);
const hello = (directory: string, owner: OwnerState) => transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: directory, owner });
const reconnect = (directory: string, owner: OwnerState) => { transport.drop(); transport.open(); hello(directory, owner); };

async function openPage(hash = "#/home") {
  history.replaceState(null, "", `/${hash}`);
  const start = transport.start.bind(transport);
  const started = new Promise<void>(resolve => { transport.start = handlers => { start(handlers); resolve(); }; });
  await import("../../../app/main");
  await started;
  transport.open();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { queueMicrotask(() => run(0)); return 1; });
  document.body.innerHTML = '<div id="root"></div>';
  localStorage.clear();
  sessionStorage.clear();
  const db = new FakeOwnerDb();
  db.threads = { t: summary("t") };
  db.details.t = details("t");
  transport = new FakeTransport();
  respondAsOwner(transport, db);
  vi.doMock("../../../data/src/transport", async original => ({ ...await original<object>(), WebSocketTransport: function (options: WebSocketTransportOptions) { connections.push(options); return transport; } }));
  // Each read of the page's Home owner, ended once the owner has published what it made of its answer.
  vi.doMock("../../../ui-core/src/home-selection", async original => {
    const { HomeSelection } = await original<typeof import("../../../ui-core/src/home-selection")>();
    class Watched extends HomeSelection {}
    const owned = HomeSelection.prototype as unknown as { readChoice(...args: unknown[]): Promise<unknown> };
    Object.defineProperty(Watched.prototype, "readChoice", { value(this: unknown, ...args: unknown[]) {
      const read = owned.readChoice.apply(this, args);
      reads.push(read);
      return read;
    } });
    return { HomeSelection: Watched };
  });
  choices = [];
  reads = [];
  connections = [];
  vi.stubGlobal("fetch", (path: string) => {
    if (path === "/auth-mode") return Promise.resolve(Response.json({ authentication_required: true }));
    const url = new URL(path, "http://studio.test");
    if (url.pathname !== "/home-selection") return Promise.resolve(new Response(null, { status: 404 }));
    return new Promise<Response>(reply => {
      const index = reads.length;
      choices.push({ directory: url.searchParams.get("directory"), reply, get handled() { return reads[index]!; } });
      queueMicrotask(() => arrived?.());
    });
  });
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    listen(type, listener, options);
    undo.push(() => window.removeEventListener(type, listener, options));
  });
});
afterEach(() => {
  for (const remove of undo.splice(0)) remove();
  transport.stop();
  document.body.replaceChildren();
  vi.doUnmock("../../../data/src/transport");
  vi.doUnmock("../../../ui-core/src/home-selection");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const foreign = () => Response.json({ kind: "refused", reason: "other_directory" }, { status: 409 });

it.each(["standard", "kept"] as const)("ends the first directory's Home when the bridge names another one, before its Core connects (%s)", async second => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest("/data/a")).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));

  reconnect("/data/b", { state: "unreachable" });
  await shown(() => !says("Aの朝"));
  const request = await choiceRequest("/data/b");
  transport.push({ t: "owner", event: "connected", owner: connected("b") });
  request.reply(Response.json(second === "kept" ? kept("Bの朝", "b") : standard));
  await shown(() => second === "kept" ? says("Bの朝") : location.hash.startsWith("#/c"));
  expect(says("Aの朝")).toBe(false);
});

it("drops an answer about the first directory that arrives after the second one is named", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  const first = await choiceRequest("/data/a");
  reconnect("/data/b", connected("b"));
  const second = await choiceRequest("/data/b");
  first.reply(Response.json(kept("Aの朝", "a")));
  await first.handled;
  expect(says("Aの朝")).toBe(false);
  expect(location.hash).toBe("#/home");
  second.reply(Response.json(kept("Bの朝", "b")));
  await shown(() => says("Bの朝"));
});

it("changes nothing when the second directory's bridge answers before its hello", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest("/data/a")).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));
  location.hash = "#/settings/home";
  const early = await choiceRequest("/data/a");
  early.reply(foreign());
  await early.handled;
  expect(says("Aの朝")).toBe(true);
  expect(says("Could not read Home")).toBe(false);
  location.hash = "#/home";
  reconnect("/data/b", connected("b"));
  (await choiceRequest("/data/b")).reply(Response.json(kept("Bの朝", "b")));
  await shown(() => says("Bの朝"));
});

it("waits for the hello when the first read reaches another directory's bridge", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  const early = await choiceRequest("/data/a");
  early.reply(foreign());
  await early.handled;
  expect(location.hash).toBe("#/home");
  reconnect("/data/a", connected("a-again"));
  (await choiceRequest("/data/a")).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));
});

it("keeps the choice over a restart on the same directory", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest("/data/a")).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));
  transport.drop();
  await shown(() => !says("Connected"));
  transport.open();
  hello("/data/a", connected("a-again"));
  await shown(() => says("Connected") && says("Aの朝"));
  expect(location.hash).toBe("#/home");
});

it("keeps the known Home after a failed read in Settings", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest("/data/a")).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));
  location.hash = "#/settings/home";
  (await choiceRequest("/data/a")).reply(new Response(null, { status: 503 }));
  await shown(() => says("Could not read Home"));
  location.hash = "#/home";
  await shown(() => says("Aの朝"));
  expect(location.hash).toBe("#/home");
});

it("goes to the conversation when the first read of the choice fails", async () => {
  await openPage();
  // The page's one connection can ask over HTTP why an attempt did not open (#762); this server has no such page.
  const why = await new Promise<WhyReply>(reply => connections[0]!.askWhy!(new AbortController().signal, reply));
  expect([connections.length, why]).toEqual([1, { status: 404, words: "" }]);
  hello("/data/a", connected("a"));
  (await choiceRequest("/data/a")).reply(new Response(null, { status: 503 }));
  await shown(() => location.hash.startsWith("#/c"));
});
