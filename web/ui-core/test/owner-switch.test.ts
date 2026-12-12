import { expect, test } from "vitest";
import { RetainedBudget } from "../../data/src/retained-budget";
import { signalArrival } from "../../test-support/signal-arrival";
import { OwnerSwitch } from "../src/owner-switch";

const owner = { endpoint: "https://configured.example" };
const reply = (page: object) => ({ owner: owner.endpoint, state: "ready", page });
const row = (id: string) => ({ thread_id: id, title: id, state: "active", has_children: false,
  awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true });
const page = (id: string, next_cursor?: string) => reply({ limit: 50, filters: {}, items: [row(id)], next_cursor });
const history = (thread_id: string) => reply({ thread_id, revision: 1, total: 1,
  items: [{ node_id: "saved", kind: "user", excerpt: `Saved remote text for ${thread_id}`, selection: { ordinal: 0 } }] });

function fixture() {
  const budget = new RetainedBudget();
  let failHistory = false, revoked = false;
  const model = new OwnerSwitch(budget, async (path, args) => {
    if (revoked && path === "history" && "thread_id" in args && args.thread_id === "first")
      return { owner: owner.endpoint, state: "sign_in_needed" };
    if (path === "thread-list") return "cursor" in args && args.cursor === "next" ? page("second") : page("first", "next");
    if (path === "history" && "thread_id" in args && typeof args.thread_id === "string") return failHistory ? undefined : history(args.thread_id);
  });
  model.select(owner);
  return { model, budget, fail: () => { failHistory = true; }, revoke: () => { revoked = true; }, session: model.session.peek()! };
}

test("shared refresh keeps a later-page selection and accepted History after failure", async () => {
  const { model, session, fail } = fixture();
  const { data, historyView } = session;
  const listed = signalArrival(() => data.threadList.value.loaded ? true : undefined);
  const saved = signalArrival(() => historyView.value.items[0]?.excerpt);
  const failed = signalArrival(() => historyView.value.error);
  try {
    await listed.promise;
    await data.loadMoreThreads();
    model.open("second");
    expect(await saved.promise).toBe("Saved remote text for second");
    fail();
    model.refresh();
    await failed.promise;
    await signalArrival(() => !data.threadList.value.loading ? true : undefined).promise;
    expect(data.threadList.value.items.some(item => item.thread_id === "second")).toBe(true);
    expect(model.thread.value?.threadId).toBe("second");
    expect(historyView.value.items[0]?.excerpt).toBe("Saved remote text for second");
  } finally { listed.dispose(); saved.dispose(); failed.dispose(); model.select(); }
});

test("switching cools a disclosed cut; navigating back to a visited Thread still checks the grant", async () => {
  const { model, session, revoke } = fixture();
  const firstPage = signalArrival(() => session.data.threadList.value.loaded ? true : undefined);
  try {
    await firstPage.promise;
    await session.data.loadMoreThreads();
    model.open("first");
    await signalArrival(() => session.historyView.value.loaded ? true : undefined).promise;
    model.select();
    expect(session.historyView.value.items[0]?.excerpt).toBe("Saved remote text for first");
    expect(session.data.threadList.value.items.some(row => row.thread_id === "second")).toBe(true);
    model.select(owner);
    const resumedList = signalArrival(() => {
      const list = model.session.value?.data.threadList.value;
      return list && !list.stale && !list.loading && list.items.some(row => row.thread_id === "second") ? true : undefined;
    });
    const resumedHistory = signalArrival(() => {
      const history = model.session.value?.historyView.value;
      return history && !history.loading && history.items[0]?.excerpt === "Saved remote text for first" ? true : undefined;
    });
    await Promise.all([resumedList.promise, resumedHistory.promise]);
    model.open("second");
    await signalArrival(() => model.session.value?.historyView.value.items[0]?.excerpt === "Saved remote text for second" ? true : undefined).promise;
    const denied = signalArrival(() => model.signInNeeded.value ? true : undefined);
    revoke();
    model.open("first");
    await denied.promise;
    expect(model.thread.value).toBeUndefined();
    expect(session.historyView.value.items).toEqual([]);
    expect(session.data.threadList.value.items).toEqual([]);
  } finally { firstPage.dispose(); model.select(); }
});

test("cold list and History share the existing eviction boundary", async () => {
  const { model, budget, session } = fixture();
  await signalArrival(() => session.data.threadList.value.loaded ? true : undefined).promise;
  model.open("first");
  await signalArrival(() => session.historyView.value.loaded ? true : undefined).promise;
  model.select();
  budget.setLimit(0);
  expect(session.data.threadList.value.items).toEqual([]);
  expect(session.historyView.value.items).toEqual([]);
});

test.each([{ total: 0, empty: true }, { total: 3, empty: false }])(
  "zero returned rows with Core total $total publish Empty=$empty", async ({ total, empty }) => {
    let deliver!: (reply: unknown) => void;
    const held = new Promise(resolve => { deliver = resolve; });
    const model = new OwnerSwitch(new RetainedBudget(), async path => path === "thread-list" ? page("first") : held);
    model.select(owner);
    const { data, historyView } = model.session.peek()!;
    const listed = signalArrival(() => data.threadList.value.items.find(row => row.thread_id === "first"));
    const accepted = signalArrival(() => historyView.value.loaded ? historyView.value : undefined);
    try {
      await listed.promise;
      model.open("first");
      expect(historyView.value.emptyAllowed).toBe(false);
      deliver(reply({ thread_id: "first", revision: 1, total, items: [] }));
      expect(await accepted.promise).toMatchObject({ items: [], complete: empty, emptyAllowed: empty });
    } finally {
      listed.dispose(); accepted.dispose(); model.select(); data.retireReadOwner();
    }
  });
