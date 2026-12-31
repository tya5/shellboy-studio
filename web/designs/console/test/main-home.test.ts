// @vitest-environment happy-dom
// The page entry itself: which directory's Home the person sees (Studio issue 720).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeOwnerDb, FakeTransport, details, respondAsOwner, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import type { OwnerState } from "../../../data/src/protocol";

type Reply = (response: Response) => void;
const connected = (instance: string): OwnerState => ({ state: "connected", info: { protocol_version: 5, instance_id: instance, operation_epoch: instance,
  capabilities: ["history.window", "events.named_request_fence"] } });
const standard = { kind: "standard", revision: "standard" };
const kept = (title: string, revision: string) => {
  const source = JSON.stringify({ version: 1, title, sources: ["questions"] });
  return { kind: "kept", revision: revision.repeat(64), record: { version: 1, slug: "morning", digest: "d".repeat(64), source } };
};

let transport: FakeTransport;
let choices: { method: string; body?: unknown; reply: Reply }[];
let arrived: (() => void) | undefined;
const undo: (() => void)[] = [];

/** The next request for the Home choice, in the order the page made them. */
async function choiceRequest() {
  if (!choices.length) await new Promise<void>(resolve => { arrived = resolve; });
  return choices.shift()!;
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
  vi.doMock("../../../data/src/transport", async original => ({ ...await original<object>(), WebSocketTransport: function () { return transport; } }));
  choices = [];
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (path === "/auth-mode") return Promise.resolve(Response.json({ authentication_required: true }));
    if (path !== "/home-selection") return Promise.resolve(new Response(null, { status: 404 }));
    return new Promise<Response>(reply => {
      choices.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, reply });
      arrived?.();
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Every text the page shows from now on is watched for one that must not come back. */
function never(text: string) {
  let seen = false;
  const watch = domPublication(document, () => { seen ||= says(text); return false; });
  return () => { watch.dispose(); return !seen; };
}

it.each(["standard", "kept"] as const)("ends the first directory's Home when the bridge names another one, before its Core connects (%s)", async second => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest()).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));

  reconnect("/data/b", { state: "unreachable" });
  await shown(() => !says("Aの朝"));
  const clean = never("Aの朝");
  const request = await choiceRequest();
  transport.push({ t: "owner", event: "connected", owner: connected("b") });
  request.reply(Response.json(second === "kept" ? kept("Bの朝", "b") : standard));
  await shown(() => second === "kept" ? says("Bの朝") : location.hash.startsWith("#/c"));
  expect(clean()).toBe(true);
});

it("drops an answer about the first directory that arrives after the second one is named", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  const first = await choiceRequest();
  reconnect("/data/b", connected("b"));
  const second = await choiceRequest();
  const clean = never("Aの朝");
  first.reply(Response.json(kept("Aの朝", "a")));
  second.reply(Response.json(kept("Bの朝", "b")));
  await shown(() => says("Bの朝"));
  expect(clean()).toBe(true);
});

it("keeps the choice over a restart on the same directory", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest()).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));
  reconnect("/data/a", connected("a-again"));
  await transport.request("message.list", () => true);
  await shown(() => says("Aの朝"));
  expect(location.hash).toBe("#/home");
  expect(choices).toEqual([]);
});

it("keeps the known Home after a failed read in Settings", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest()).reply(Response.json(kept("Aの朝", "a")));
  await shown(() => says("Aの朝"));
  location.hash = "#/settings/home";
  (await choiceRequest()).reply(new Response(null, { status: 503 }));
  await shown(() => says("Could not read Home"));
  const entries = history.length;
  location.hash = "#/home";
  await shown(() => says("Aの朝"));
  expect(location.hash).toBe("#/home");
  expect(history.length).toBe(entries + 1);
});

it("goes to the conversation when the first read of the choice fails", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest()).reply(new Response(null, { status: 503 }));
  await shown(() => location.hash.startsWith("#/c"));
});
