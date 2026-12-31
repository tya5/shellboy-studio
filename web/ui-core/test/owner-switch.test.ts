import { translator } from "../src/i18n";
import { formatRoute, parseRoute, routeEntryState, type Route } from "../src/route";
import type { ThreadContext } from "../../data/src";
import { signal } from "@preact/signals-core";
import { expect, test } from "vitest";
import { RetainedBudget } from "../../data/src/retained-budget";
import { signalArrival } from "../../test-support/signal-arrival";
import { WatchClock, watchBaseline, watchReady } from "../../test-support/enrolled-watch";
import { OwnerSwitch } from "../src/owner-switch";
import { flush } from "../../data/test/harness";


const owner = { endpoint: "https://configured.example" };
const reply = (page: object) => ({ owner: owner.endpoint, state: "ready", page });
const row = (id: string) => ({ thread_id: id, title: id, state: "active", has_children: false,
  awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true });
const page = (id: string, next_cursor?: string) => reply({ limit: 50, filters: {}, items: [row(id)], next_cursor });
const history = (thread_id: string) => reply({ thread_id, revision: 1, total: 1,
  items: [{ node_id: "saved", kind: "user", excerpt: `Saved remote text for ${thread_id}`, selection: { ordinal: 0 } }] });

function conversation(owners: OwnerSwitch) {
  const route = signal<Route>({ view: "inbox" });
  const stop = owners.bindConversation(() => route.value);
  return { route, stop, leave: () => { route.value = { view: "inbox" }; }, open(thread: ThreadContext, awaiting = false) {
    const target = owners.routeFor(thread, awaiting);
    if (target) route.value = target;
    return !!target;
  } };
}

async function fixture() {
  const budget = new RetainedBudget();
  let failHistory = false, revoked = false, revision = 1;
  const polls: ((reply: unknown) => void)[] = [];
  const listReads = signal(0);
  const model = new OwnerSwitch(budget, watchBaseline(owner.endpoint, async (path, args) => {
    if (path === "changes") return new Promise(resolve => polls.push(resolve));
    if (revoked && path === "history" && "thread_id" in args && args.thread_id === "first")
      return { owner: owner.endpoint, state: "sign_in_needed" };
    if (path === "thread-list") { listReads.value++; return "cursor" in args && args.cursor === "next" ? page("second") : page("first", "next"); }
    if (path === "history" && "thread_id" in args && typeof args.thread_id === "string") return failHistory ? undefined : revision === 1 ? history(args.thread_id) : reply({ thread_id: args.thread_id, revision, total: 1,
        items: [{ node_id: "saved", kind: "user", excerpt: `Updated remote text for ${args.thread_id}`, selection: { ordinal: 0 } }] });
  }), new WatchClock());
  const target = conversation(model);
  const section = await openSection(model);
  // The other Studio reports a change: its list is read again, the product's only way besides the list's own Retry.
  const listChanged = async () => {
    const before = listReads.peek();
    const poll = await signalArrival(() => { listReads.value; return polls.length ? true : undefined; }).promise.then(() => polls.shift()!);
    poll({ ...watchReady(owner.endpoint, `changed-${before}`), page: { ...watchReady(owner.endpoint, `changed-${before}`).page, thread_ids: ["elsewhere"] } });
    const list = section.session.data.threadList;
    await signalArrival(() => listReads.value > before && !list.value.loading ? true : undefined).promise;
  };
  return { model, target, budget, fail: () => { failHistory = true; }, revoke: () => { revoked = true; },
    update: () => { revision++; }, listChanged, ...section };
}

async function openSection(model: OwnerSwitch) {
  model.follow(owner.endpoint);
  const enrolled = model.remote.peek()!;
  model.enableAwaiting(enrolled);
  const session = model.session.peek()!;
  const demand = session.data.trackThreadList();
  return { enrolled, session, demand };
}

test("list refresh keeps the later-page selection without requesting History", async () => {
  const { model, target, session, demand, update, fail, listChanged } = await fixture();
  const { data, historyView } = session;
  const listed = signalArrival(() => data.threadList.value.loaded ? true : undefined);
  const saved = signalArrival(() => historyView.value.items[0]?.excerpt);
  const failed = signalArrival(() => historyView.value.error);
  try {
    await listed.promise;
    await data.readThreadListAction("main", "more");
    target.open(model.session.peek()!.data.threadContext("second"));
    expect(await saved.promise).toBe("Saved remote text for second");
    update();
    await listChanged();
    expect(historyView.value.items[0]?.excerpt).toBe("Saved remote text for second");
    fail();
    await listChanged();
    expect(historyView.value.error).toBeUndefined();
    expect(data.threadList.value.items.some(item => item.thread_id === "second")).toBe(true);
    expect(target.route.value.threadId).toBe("second");
    expect(historyView.value.items[0]?.excerpt).toBe("Saved remote text for second");
  } finally { listed.dispose(); saved.dispose(); failed.dispose(); target.leave(); demand.close(); data.retireReadOwner(); }
});

test("switching cools a disclosed cut; navigating back to a visited Thread still checks the grant", async () => {
  const { model, target, session, demand, revoke, update, listChanged } = await fixture();
  const firstPage = signalArrival(() => session.data.threadList.value.loaded ? true : undefined);
  try {
    await firstPage.promise;
    await session.data.readThreadListAction("main", "more");
    target.open(model.session.peek()!.data.threadContext("first"));
    await signalArrival(() => session.historyView.value.loaded ? true : undefined).promise;
    target.leave();
    demand.close();
    expect(session.historyView.value.items).toEqual([]);
    expect(session.data.threadList.value.items.some(row => row.thread_id === "second")).toBe(true);
    const reopened = session.data.trackThreadList();
    const resumedList = signalArrival(() => {
      const list = model.session.value?.data.threadList.value;
      return list && !list.stale && !list.loading && list.items.some(row => row.thread_id === "second") ? true : undefined;
    });
    try { await resumedList.promise; } finally { resumedList.dispose(); }
    update();
    await listChanged();
    expect(session.historyView.value.items).toEqual([]);
    expect(target.open(session.data.threadContext("first"))).toBe(true);
    const refreshed = signalArrival(() => session.historyView.value.items[0]?.excerpt === "Updated remote text for first" ? true : undefined);
    try { await refreshed.promise; } finally { refreshed.dispose(); }
    reopened.close();
    target.open(model.session.peek()!.data.threadContext("second"));
    await signalArrival(() => model.session.value?.historyView.value.items[0]?.excerpt === "Updated remote text for second" ? true : undefined).promise;
    const denied = signalArrival(() => model.signInNeeded.value ? true : undefined);
    revoke();
    target.open(model.session.peek()!.data.threadContext("first"));
    await denied.promise;
    expect(model.session.value).toBeUndefined();
    expect(session.historyView.value.items).toEqual([]);
    expect(session.data.threadList.value.items).toEqual([]);
  } finally { firstPage.dispose(); target.leave(); demand.close(); session.data.retireReadOwner(); }
});

test("cold list and History share the existing eviction boundary", async () => {
  const { model, target, budget, session, demand } = await fixture();
  await signalArrival(() => session.data.threadList.value.loaded ? true : undefined).promise;
  target.open(model.session.peek()!.data.threadContext("first"));
  await signalArrival(() => session.historyView.value.loaded ? true : undefined).promise;
  target.leave();
  demand.close();
  try {
    budget.setLimit(0);
    expect(session.data.threadList.value.items).toEqual([]);
    expect(session.historyView.value.items).toEqual([]);
  } finally { session.data.retireReadOwner(); }
});

test.each([{ total: 0, empty: true }, { total: 3, empty: false }])(
  "zero returned rows with Core total $total publish Empty=$empty", async ({ total, empty }) => {
    let deliver!: (reply: unknown) => void;
    const held = new Promise(resolve => { deliver = resolve; });
    const model = new OwnerSwitch(new RetainedBudget(), watchBaseline(owner.endpoint, async path => path === "changes" ? new Promise(() => {}) : path === "thread-list" ? page("first") : held), new WatchClock());
    const target = conversation(model);
    const { session: { data, historyView }, demand } = await openSection(model);
    const listed = signalArrival(() => data.threadList.value.items.find(row => row.thread_id === "first"));
    const accepted = signalArrival(() => historyView.value.loaded ? historyView.value : undefined);
    try {
      await listed.promise;
      target.open(model.session.peek()!.data.threadContext("first"));
      expect(historyView.value.emptyAllowed).toBe(false);
      deliver(reply({ thread_id: "first", revision: 1, total, items: [] }));
      expect(await accepted.promise).toMatchObject({ items: [], complete: empty, emptyAllowed: empty });
    } finally {
      listed.dispose(); accepted.dispose(); target.leave(); demand.close(); data.retireReadOwner();
    }
  });

test("awaiting observers share one enrolled cut, and only that cut authorizes its exact History", async () => {
  let unavailable = false, revalidated = false, resumedOld = false, openingLater = false;
  const model = new OwnerSwitch(new RetainedBudget(), watchBaseline(owner.endpoint, async (path, args) => {
    if (path === "changes") return new Promise(() => {});
    if (path === "history" && "thread_id" in args) {
      if (openingLater && args.thread_id === "ordinary") resumedOld = true;
      return history(String(args.thread_id));
    }
    if (path !== "thread-list") return;
    if (!("awaiting_human" in args)) return page("ordinary");
    if (unavailable) return;
    return "cursor" in args && args.cursor === "awaiting-next" ? page(revalidated ? "revalidated-later-duty" : "later-duty") : page("first-duty", "awaiting-next");
  }), new WatchClock());
  const target = conversation(model);
  model.follow(owner.endpoint);
  model.enableAwaiting(model.remote.peek()!);
  const { data, historyView: reader } = model.session.peek()!;
  const first = data.trackAwaitingHuman(), second = data.trackAwaitingHuman(), section = data.trackThreadList();
  const initial = signalArrival(() => data.awaitingHuman.state.value.items.find(item => item.thread_id === "first-duty"));
  const next = signalArrival(() => data.awaitingHuman.state.value.items.find(item => item.thread_id === "later-duty"));
  const old = signalArrival(() => reader.value.items[0]?.excerpt === "Saved remote text for ordinary" || undefined);
  const exact = signalArrival(() => reader.value.items[0]?.excerpt === "Saved remote text for later-duty" || undefined);
  const ordinary = signalArrival(() => data.threadList.value.items.find(row => row.thread_id === "ordinary"));
  const warmed = signalArrival(() => data.awaitingHuman.state.value.items.find(item => item.thread_id === "revalidated-later-duty"));
  let reopened: ReturnType<typeof data.trackAwaitingHuman> | undefined;
  try {
    await initial.promise;
    first.close();
    await data.awaitingHuman.more();
    await next.promise;
    await ordinary.promise;
    target.open(model.session.peek()!.data.threadContext("ordinary"));
    await old.promise;
    target.leave();
    openingLater = true;
    expect(target.open({ owner, threadId: "later-duty" }, true)).toBe(false);
    expect(target.route.peek().view).toBe("inbox");
    expect(target.open(data.threadContext("later-duty"), true)).toBe(true);
    expect(model.conversationHeading(target.route.peek() as import("../src/route").EnrolledRoute, translator("en")).title).toBe("later-duty");
    await exact.promise;
    expect(resumedOld).toBe(false);
    second.close();
    revalidated = true;
    reopened = data.trackAwaitingHuman();
    expect(data.awaitingHuman.state.peek().items.map(row => row.thread_id)).toContain("later-duty");
    await warmed.promise;
    unavailable = true;
    await data.awaitingHuman.refreshPrefix();
    expect(data.awaitingHuman.state.peek().error).toBeDefined();
    target.open(data.threadContext("first-duty"), true);
    expect(target.route.peek().threadId).toBe("later-duty");
  } finally {
    initial.dispose(); next.dispose(); old.dispose(); exact.dispose(); ordinary.dispose(); warmed.dispose(); first.close(); second.close(); section.close(); reopened?.close(); data.retireReadOwner();
  }
});

test("the title comes from an accepted owner row, preferring the ordinary list", async () => {
  const model = new OwnerSwitch(new RetainedBudget(), watchBaseline(owner.endpoint, async (path, args) => {
    if (path === "changes") return new Promise(() => {});
    if (path === "history") return history("shared");
    if (path === "thread-list") return reply({ limit: 50, filters: {}, items: [
      { ...row("shared"), title: "awaiting_human" in args ? "Awaiting title" : "Renamed ordinary title" },
    ] });
  }), new WatchClock());
  const target = conversation(model);
  model.follow(owner.endpoint);
  model.enableAwaiting(model.remote.peek()!);
  const { data } = model.session.peek()!;
  const handle = data.trackAwaitingHuman();
  const listed = data.trackThreadList();
  const awaiting = signalArrival(() => data.awaitingHuman.state.value.items.find(row => row.title === "Awaiting title"));
  const ordinary = signalArrival(() => data.threadList.value.acceptedRows?.find(row => row.title === "Renamed ordinary title"));
  try {
    await awaiting.promise;
    expect(target.open(data.threadContext("shared"), true)).toBe(true);
    await ordinary.promise;
    expect(model.conversationHeading(target.route.peek() as import("../src/route").EnrolledRoute, translator("en")).title).toBe("Renamed ordinary title");
    handle.close();
    target.open(model.session.peek()!.data.threadContext("shared"));
    expect(model.conversationHeading(target.route.peek() as import("../src/route").EnrolledRoute, translator("en")).title).toBe("Renamed ordinary title");
  } finally {
    awaiting.dispose(); ordinary.dispose(); handle.close(); listed.close(); target.stop(); data.retireReadOwner();
  }
});


test("an admitted list Thread selects its exact owner and History together", async () => {
  const model = new OwnerSwitch(new RetainedBudget(), watchBaseline(owner.endpoint, async path => path === "changes" ? new Promise(() => {}) : path === "thread-list" ? page("first") : history("first")), new WatchClock());
  const target = conversation(model);
  model.follow(owner.endpoint);
  model.enableAwaiting(model.remote.peek()!);
  const session = model.session.peek()!;
  const demand = session.data.trackThreadList();
  const listed = signalArrival(() => session.data.threadList.value.acceptedRows?.find(row => row.thread_id === "first"));
  const presented = signalArrival(() => session.historyView.value.items[0]?.excerpt);
  try {
    await listed.promise;
    expect(target.open({ owner, threadId: "first" })).toBe(false);
    expect(target.route.peek().view).toBe("inbox");
    const thread = session.data.threadContext("first");
    expect(target.open(thread)).toBe(true);
    expect(target.route.peek()).toEqual({ view: "enrolled", endpoint: thread.owner.endpoint, threadId: thread.threadId });
    expect(await presented.promise).toBe("Saved remote text for first");
  } finally {
    listed.dispose(); presented.dispose(); demand.close(); target.leave(); session.data.retireReadOwner();
  }
});

// Studio issue 600: the enrolled Studio follows the bridge's hello; the same value keeps the owner and its reads.
test("follows the hello's enrolled Studio: the same value changes nothing, another one retires the old reads", async () => {
  const { model, enrolled, session } = await fixture();
  model.follow(owner.endpoint);
  expect(model.remote.peek()).toBe(enrolled);
  expect(model.session.peek()).toBe(session);
  model.follow("https://other.example");
  expect(model.remote.peek()).toEqual({ endpoint: "https://other.example" });
  expect(model.session.peek()).toBeUndefined();
  model.follow(null);
  expect(model.remote.peek()).toBeNull();
});

// Studio issue 608: the enrolled Studio's state is its last answer, written where every enrolled request passes.
test("the enrolled state is the Studio's last answer, whichever read gave it", async () => {
  const endpoint = "https://remote.example";
  type Reply = (value: unknown) => void;
  const replies: Reply[] = [];
  const owners = new OwnerSwitch(new RetainedBudget(), (_path, _body, signal) => new Promise(resolve => {
    replies.push(resolve);
    signal?.addEventListener("abort", () => resolve(undefined), { once: true });
  }), new WatchClock());
  owners.follow(endpoint);
  const ask = (path: string, signal?: AbortSignal) => { const read = owners.request(path, {}, signal); return { read, reply: replies.at(-1)! }; };
  const ready = { owner: endpoint, state: "ready" };
  expect(owners.state.value).toBeUndefined();
  // The list read fails (its level is then folded and not read again); the Inbox later reads fine: no mark stays.
  const list = ask("thread-list");
  list.reply(undefined); await list.read;
  expect(owners.state.value).toBe("unavailable");
  const inbox = ask("questions");
  inbox.reply({ ...ready, result: {} }); await inbox.read;
  expect(owners.state.value).toBeUndefined();
  // Two reads overlap: the one that ended last decides, in either order.
  const first = ask("questions"), second = ask("thread-list");
  second.reply({ owner: endpoint, state: "unavailable" }); await second.read;
  first.reply({ owner: endpoint, state: "sign_in_needed" }); await first.read;
  expect(owners.state.value).toBe("sign_in_needed");
  const third = ask("questions"), fourth = ask("thread-list");
  third.reply(undefined); await third.read;
  fourth.reply({ ...ready, page: {} }); await fourth.read;
  expect(owners.state.value).toBeUndefined();
  // A read we abort, or one sent to an earlier endpoint, changes nothing.
  const down = ask("questions"); down.reply(undefined); await down.read;
  const abort = new AbortController(), aborted = ask("changes", abort.signal);
  abort.abort(); await aborted.read;
  expect(owners.state.value).toBe("unavailable");
  const earlier = ask("questions");
  owners.follow("https://other.example");
  expect(owners.state.value).toBeUndefined();
  earlier.reply(undefined); await earlier.read;
  expect(owners.state.value).toBeUndefined();
});

// Studio issue 608, decision 8025204529: what each answer to the current endpoint writes.
const ENDPOINT = "https://remote.example";
test.each([
  ["questions", { owner: ENDPOINT, state: "ready", result: {} }, undefined],
  ["thread-list", { owner: ENDPOINT, state: "sign_in_needed" }, "sign_in_needed"],
  ["thread-list", undefined, "unavailable"],
  ["changes", { owner: "https://other.example", state: "ready", page: {} }, "unchanged"],
  ["answer", { owner: ENDPOINT, state: "unavailable" }, "unavailable"],
  ["answer", { owner: ENDPOINT, state: "not_answered" }, "unavailable"],
  ["answer", { owner: ENDPOINT, state: "not_applied" }, "unchanged"],
  ["answer", { owner: ENDPOINT, state: "ready", result: "not_applied" }, undefined],
  ["history", undefined, "unchanged"],
  ["answer", { owner: ENDPOINT, state: "read_only" }, "unchanged"],
  ["answer", { owner: ENDPOINT, state: "grant_changed" }, "unchanged"],
] as const)("a %s reply %j writes %s", async (path, reply, expected) => {
  const prior = expected === "sign_in_needed" ? "unavailable" : "sign_in_needed";
  const answers: unknown[] = [{ owner: ENDPOINT, state: prior }, reply];
  const owners = new OwnerSwitch(new RetainedBudget(), async () => answers.shift(), new WatchClock());
  owners.follow(ENDPOINT);
  await owners.request("questions", {});
  expect(owners.state.value).toBe(prior);
  await owners.request(path, {});
  expect(owners.state.value).toBe(expected === "unchanged" ? prior : expected);
});

// Audit of ba2a242, item 2: an answer to an earlier enrollment of the same endpoint (A, then B, then A again) writes nothing.
test("an answer to an earlier enrollment of the same endpoint writes nothing", async () => {
  const replies: ((value: unknown) => void)[] = [];
  const owners = new OwnerSwitch(new RetainedBudget(), () => new Promise(resolve => { replies.push(resolve); }), new WatchClock());
  owners.follow(ENDPOINT);
  const old = owners.request("questions", {});
  owners.follow("https://other.example");
  owners.follow(ENDPOINT);
  replies[0]!(undefined);
  await old;
  expect(owners.state.value).toBeUndefined();
  const current = owners.request("questions", {});
  replies[1]!(undefined);
  await current;
  expect(owners.state.value).toBe("unavailable");
});

test("watch return reads list and selected History once; only the accepted list unlocks Open and More", async () => {
  const clock = new WatchClock();
  const endpoint = owner.endpoint;
  const changes: ((value: unknown) => void)[] = [];
  const lists: ((value: unknown) => void)[] = [];
  let histories = 0;
  const observed = signal(0);
  const dispatched = () => { observed.value = observed.peek() + 1; };
  const until = (ready: () => boolean) => signalArrival(() => { observed.value; return ready() ? true : undefined; }).promise;
  const model = new OwnerSwitch(new RetainedBudget(), async (path, body) => {
    if (path === "changes") return new Promise(resolve => { changes.push(resolve); dispatched(); });
    if (path === "thread-list") return new Promise(resolve => { lists.push(resolve); dispatched(); });
    if (path === "history") { histories++; dispatched(); return history(String((body as { thread_id: string }).thread_id)); }
  }, clock);
  const target = conversation(model);
  const { session: { data }, demand } = await openSection(model);
  const cut = signalArrival(() => data.threadList.value.acceptedRows?.[0]);
  try {
    await until(() => changes.length === 1);
    expect(lists).toHaveLength(0);
    changes[0]!(watchReady(endpoint)); await until(() => lists.length >= 1 && changes.length >= 2);
    lists[0]!(page("first", "next")); await cut.promise;
    const first = data.threadContext("first");
    expect(target.open(first)).toBe(true); await until(() => histories >= 1);
    expect(histories).toBe(1);
    changes[1]!(undefined); await until(() => clock.delays.includes(1000));
    expect(data.threadList.value.acceptedRows?.[0]?.thread_id).toBe("first");
    expect(target.open(first)).toBe(false);
    clock.fire(1000);
    changes[2]!(watchReady(endpoint, "return"));
    await until(() => histories >= 2 && lists.length >= 2 && changes.length >= 4);
    expect(histories).toBe(2);
    expect(lists).toHaveLength(2);
    expect(target.open(first)).toBe(false);
    await data.readThreadListAction("main", "more");
    expect(lists).toHaveLength(2);
    const changed = watchReady(endpoint, "new"); changed.page.thread_ids = ["new"];
    changes[3]!(changed); await until(() => changes.length >= 5);
    lists[1]!(page("superseded")); await until(() => lists.length >= 3);
    expect(target.open(first)).toBe(false);
    expect(lists).toHaveLength(3);
    lists[2]!(page("first"));
    await until(() => { data.threadList.value; return data.acceptsListedThread(first); });
    expect(target.open(first)).toBe(true);
  } finally { cut.dispose(); demand.close(); data.retireReadOwner(); }
});


test("a restored history entry opens an unlisted Thread directly, but never without its endpoint", async () => {
  let reads = 0;
  const model = new OwnerSwitch(new RetainedBudget(), watchBaseline(owner.endpoint, async (path, body) => {
    if (path === "changes") return new Promise(() => {});
    if (path === "history") { reads++; return history(String((body as { thread_id: string }).thread_id)); }
  }), new WatchClock());
  const target = conversation(model);
  const saved = { view: "enrolled", threadId: "unlisted", endpoint: owner.endpoint } as const;
  const hash = formatRoute(saved);
  try {
    target.route.value = parseRoute(hash, routeEntryState(saved));
    model.follow(null);
    expect(model.conversationState(saved)).toBe("unavailable");
    expect(reads).toBe(0);
    target.route.value = parseRoute(hash);
    model.follow(owner.endpoint);
    expect(model.session.value).toBeUndefined();
    target.route.value = parseRoute(hash, routeEntryState(saved));
    expect(await signalArrival(() => model.session.value?.historyView.value.items[0]?.excerpt).promise).toBe("Saved remote text for unlisted");
    expect(reads).toBe(1);
    expect(model.conversationHeading(saved, translator("en")).title).toBeUndefined();
  } finally { target.stop(); model.follow(null); }
});


test("the enrolled title follows the existing same-owner list cut without a title read", async () => {
  let result: unknown = page("first"), reads = 0;
  let deliver!: (resolve: (value: unknown) => void) => void;
  const poll = new Promise<(value: unknown) => void>(resolve => { deliver = resolve; });
  const model = new OwnerSwitch(new RetainedBudget(), watchBaseline(owner.endpoint, async (path, _args, signal) => {
    if (path === "thread-list") { reads++; return result; }
    if (path === "changes") return new Promise(resolve => {
      if ((_args as { cursor?: string }).cursor === "baseline") deliver(resolve);
      signal?.addEventListener("abort", () => resolve(undefined), { once: true });
    });
    throw new Error(`Unexpected read: ${path}`);
  }), new WatchClock());
  model.follow(owner.endpoint);
  const enrolled = model.remote.peek()!;
  model.enableAwaiting(enrolled);
  const { data } = model.session.peek()!;
  expect(model.listedQuestionTitle(owner.endpoint, "first", translator("en"))).toBeUndefined();
  expect(reads).toBe(0);
  const appeared = signalArrival(() => model.listedQuestionTitle(owner.endpoint, "first", translator("en")));
  const demand = data.trackThreadList();
  try {
    expect(await appeared.promise).toBe("first");
    expect(model.listedQuestionTitle("https://other.example", "first", translator("en"))).toBeUndefined();
    expect(reads).toBe(1);
    result = page("different");
    const withdrawn = signalArrival(() => model.listedQuestionTitle(owner.endpoint, "first", translator("en")) === undefined ? true : undefined);
    try {
      const change = watchReady(owner.endpoint, "next");
      (await poll)({ ...change, page: { ...change.page, thread_ids: ["first"] } });
      await withdrawn.promise;
      expect(reads).toBe(2);
      expect(model.listedQuestionTitle(owner.endpoint, "first", translator("en"))).toBeUndefined();
    } finally { withdrawn.dispose(); }
  } finally { appeared.dispose(); demand.close(); data.retireReadOwner(); }
});
