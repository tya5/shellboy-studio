// @vitest-environment happy-dom
// Studio issue 654 (the behaviour of #619): authority over the enrolled Studio's rows comes from each accepted cut, never from
// the connection. Through a loss, the watch's return, a refused re-read and each cut's own acceptance, the rows and More stay
// the same nodes; the heading's mark says why they do nothing, root and child pages apart. A denial removes the rows, and
// Needs you's Refresh brings them back.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { enrolledTreeHeader } from "../../../data/src/enrolled-tree-wire";
import { signalArrival } from "../../../test-support/signal-arrival";
import { domPublication } from "../../../test-support/dom-publication";
import { WatchClock, watchReady } from "../../../test-support/enrolled-watch";
import { render } from "../../../test/mounted-render";
import type { UnreadRecord } from "../../../ui-core/src/sidebar-unread";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const endpoint = "https://enrolled.example";
const ready = (page: unknown) => ({ owner: endpoint, state: "ready", page });
const summary = (id: string, extra: object = {}) => ({ thread_id: id, title: `Enrolled ${id}`, state: "idle", activity: "idle", updated_at: "2026-11-07T10:00:00+00:00",
  has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true, ...extra });
const roots = [summary("parent", { has_children: true }), ...Array.from({ length: 49 }, (_, i) => summary(`r${i}`))];
const children = Array.from({ length: 50 }, (_, i) => summary(`c${i}`, { parent_thread_id: "parent" }));
const rootsPage = () => ready({ kind: "roots", limit: 50, items: roots, next_cursor: "roots-next" });
const childPage = () => ready({ kind: "children", parent_thread_id: "parent", limit: 50, items: children, next_cursor: "children-next" });
const watch = (cursor: string) => ({ ...watchReady(endpoint, cursor), [enrolledTreeHeader]: true });

async function mounted() {
  const marks = signal<UnreadRecord[]>([]);
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: call => call.command !== "message.send", lang: "en",
    unreadPreferences: { marks: () => marks.value, update: change => { marks.value = change(marks.peek()); }, visible: () => true } });
  type Pending = { done(value: unknown): void; abort?: AbortSignal };
  const calls: string[] = [];
  const queued = new Map<string, Pending[]>(), listeners = new Map<string, (request: Pending) => void>();
  const clock = new WatchClock();
  let awaiting: unknown = ready({ limit: 50, filters: {}, items: [] });
  // Held: the watch, and the roots and children pages. Totals and Needs you answer at once.
  const owners = new OwnerSwitch(f.data.retainedBudget, async (path, body, abort) => {
    const args = body as { kind?: string; count?: string; awaiting_human?: boolean };
    if (path === "thread-list" && args.awaiting_human) return awaiting;
    if (path === "thread-tree" && args.kind === "child_total") return ready({ ...args, total: args.count === "running" ? 0 : 50 });
    const key = path === "thread-tree" ? `tree:${args.kind}` : path;
    calls.push(key);
    return new Promise(done => {
      const listener = listeners.get(key);
      if (listener) { listeners.delete(key); listener({ done, abort }); }
      else queued.set(key, [...queued.get(key) ?? [], { done, abort }]);
    });
  }, clock);
  const next = async (key: string) => {
    for (;;) {
      const pending = queued.get(key)?.shift() ?? await new Promise<Pending>(resolve => listeners.set(key, resolve));
      if (!pending.abort?.aborted) return pending;
    }
  };
  owners.follow(endpoint);
  const context = { model: f.model, owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS,
    submitToken: async () => false, updatePrefs() {} };
  const host = document.body.appendChild(document.createElement("div"));
  const t = f.model.t.value;
  const level = (name: string) => [...host.querySelectorAll<HTMLElement>('section[data-level="1"]')].find(section => section.getAttribute("aria-label") === name)!;
  const enrolled = () => level(new URL(endpoint).host);
  const mark = () => enrolled().querySelector<HTMLElement>(":scope > header .owner-state")?.dataset.ownerState || undefined;
  const markId = () => enrolled().querySelector(":scope > header .owner-state [role=img]")?.id;
  const row = (id: string) => [...enrolled().querySelectorAll<HTMLElement>('[role="treeitem"]')].find(node => node.querySelector(".thread-item-name")?.textContent === `Enrolled ${id}`);
  const bandMore = () => enrolled().querySelector<HTMLButtonElement>(".side-note button") ?? undefined;
  const childMore = () => enrolled().querySelector<HTMLButtonElement>(".thread-tree-continuation") ?? undefined;
  const shown = async (predicate: () => boolean) => {
    const publication = domPublication(host, predicate);
    try { await publication.promise; } finally { publication.dispose(); }
  };
  const finish = async (pending: Pending, value: unknown) => act(async () => { pending.done(value); });
  const close = () => { act(() => render(null, host)); owners.follow(null); host.remove(); };
  return { f, t, owners, clock, calls, level, enrolled, mark, markId, row, bandMore, childMore, shown, next, finish, close, host,
    setAwaiting: (value: unknown) => { awaiting = value; } };
}

const blocked = (node: Element | undefined, by: string | undefined) => !!by && node?.getAttribute("aria-disabled") === "true"
  && (node.getAttribute("aria-describedby") ?? "").split(" ").includes(by);
const usable = (node: Element | undefined) => !!node && node.getAttribute("aria-disabled") === null;

it("keeps root and child rows and their More blocked from the loss until each cut's own replacement is accepted", async () => {
  const s = await mounted();
  try {
    await act(() => render(<App context={{ model: s.f.model, owners: s.owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)),
      designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, s.host));
    await act(() => s.enrolled().querySelector<HTMLButtonElement>(":scope > header > button")!.click());
    await s.finish(await s.next("changes"), watch("opening"));
    await s.finish(await s.next("tree:roots"), rootsPage());
    await s.shown(() => !!s.row("parent") && !!s.bandMore());
    await act(() => s.row("parent")!.querySelector<HTMLButtonElement>(".thread-item-disclosure button")!.click());
    await s.finish(await s.next("tree:children"), childPage());
    await s.shown(() => !!s.row("c0") && !!s.childMore());
    const parent = s.row("parent")!, child = s.row("c0")!, more = s.bandMore()!, childMore = s.childMore()!;
    const data = s.owners.session.peek()!.data;
    expect([s.mark(), usable(parent), usable(child), usable(more), usable(childMore)]).toEqual([undefined, true, true, true, true]);

    // Loss: every row and More stays, blocked and described by the mark.
    await s.finish(await s.next("changes"), undefined);
    await s.shown(() => s.mark() === "unavailable");
    expect([s.row("parent"), s.row("c0"), s.bandMore(), s.childMore()]).toEqual([parent, child, more, childMore]);
    for (const node of [parent, child, more, childMore]) expect(blocked(node, s.markId())).toBe(true);
    expect(s.enrolled().querySelector(".thread-tree-group-status")).toBeNull();
    const before = s.calls.slice();
    act(() => { parent.querySelector("a")!.click(); more.click(); childMore.click(); });
    expect(s.calls).toEqual(before);

    // The watch returns; both pages are read again and held. Nothing is admitted yet.
    s.clock.fire(1000);
    await s.finish(await s.next("changes"), watch("back"));
    const rootsAgain = await s.next("tree:roots");
    expect(s.owners.state.peek()).toBeUndefined();
    expect(s.mark()).toBe("unavailable");
    for (const node of [parent, child, more, childMore]) expect(blocked(node, s.markId())).toBe(true);
    expect(data.acceptsListedThread(data.threadContext("c0"))).toBe(false);

    // The roots read is refused: Retry takes More's node and is usable; the rows stay blocked.
    await s.finish(rootsAgain, undefined);
    await s.shown(() => s.bandMore()?.textContent?.endsWith(s.t("action.retry")) === true);
    expect(s.bandMore()).toBe(more);
    expect(usable(more)).toBe(true);
    expect([s.mark(), blocked(parent, s.markId()), blocked(child, s.markId())]).toEqual(["unavailable", true, true]);

    // The child page is accepted on its own: its rows open, the roots stay held.
    await s.finish(await s.next("tree:children"), childPage());
    await s.shown(() => usable(child));
    expect([s.row("c0"), s.childMore(), usable(childMore), blocked(parent, s.markId()), s.mark()]).toEqual([child, childMore, true, true, "unavailable"]);
    expect([data.acceptsListedThread(data.threadContext("c0")), data.acceptsListedThread(data.threadContext("parent"))]).toEqual([true, false]);

    // Retry is accepted: the mark goes, the roots open, and More is back in the same node.
    act(() => more.click());
    await s.finish(await s.next("tree:roots"), rootsPage());
    await s.shown(() => s.mark() === undefined && usable(parent));
    expect([s.row("parent"), s.bandMore(), s.bandMore()?.textContent]).toEqual([parent, more, s.t("threads.more")]);
    expect(usable(more)).toBe(true);
    expect(s.owners.routeFor(data.threadContext("parent"))?.threadId).toBe("parent");
  } finally { s.close(); }
});

it("keeps both sidebar levels, their rows and continuation mounted across Conversation owners (#673)", async () => {
  const s = await mounted();
  try {
    await act(() => render(<App context={{ model: s.f.model, owners: s.owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)),
      designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, s.host));
    const local = s.level(s.t("owners.local"));
    const enrolled = s.enrolled();
    await act(() => enrolled.querySelector<HTMLButtonElement>(":scope > header > button")!.click());
    await s.finish(await s.next("changes"), watch("opening"));
    await s.finish(await s.next("tree:roots"), ready({ kind: "roots", limit: 50, items: [...roots.slice(0, -1), summary("lead")], next_cursor: "roots-next" }));
    await s.shown(() => !!s.row("parent") && !!s.bandMore());
    await act(() => s.row("parent")!.querySelector<HTMLButtonElement>(".thread-item-disclosure button")!.click());
    await s.finish(await s.next("tree:children"), childPage());
    await s.shown(() => !!s.row("c0") && !!s.childMore());
    const retained = () => [s.level(s.t("owners.local")), s.enrolled(), local.querySelector('[role="treeitem"] a'), s.row("parent"), s.row("c0"), s.bandMore(), s.childMore()];
    const before = retained();
    expect(before.every(Boolean)).toBe(true);
    const localLead = () => [...local.querySelectorAll('[role="treeitem"]')].find(row => row.querySelector(".thread-item-name")?.textContent === "Improve history search");
    const current = (row: Element | undefined) => row?.getAttribute("aria-current");
    await s.shown(() => current(localLead()) === "true");
    expect(current(s.row("lead"))).toBeNull();
    expect(localLead()?.querySelector("[data-unread]")).toBeNull();
    const localText = "Refused in this Studio only";
    const request = s.f.t.request("message.send", () => true);
    await act(async () => {
      const send = s.f.model.send(s.f.model.binding.peek(), localText);
      s.f.t.ownerError((await request).id, "temporary_failure");
      expect(await send).toBe(false);
    });
    const localRow = () => [...s.host.querySelectorAll('.convo [data-send-state="refused"]')].find(row => row.textContent?.includes(localText));
    expect(localRow()).toBeDefined();
    await act(() => s.row("lead")!.querySelector("a")!.click());
    const pending = await s.next("history");
    const accepted = signalArrival(() => s.owners.session.value?.historyView.value.loaded || undefined);
    await s.finish(pending, ready({ thread_id: "lead", revision: 1, total: 1,
      items: [{ node_id: "saved", kind: "assistant_response", excerpt: "Accepted answer", excerpt_truncated: true, selection: { ordinal: 0 } }] }));
    try { await accepted.promise; } finally { accepted.dispose(); }
    await s.shown(() => s.host.querySelector(".scroll-frame .scroll")?.textContent?.includes("Accepted answer") === true);
    expect(s.owners.session.value?.historyView.value).toMatchObject({ items: [expect.objectContaining({ excerpt: "Accepted answer" })] });
    expect(s.host.querySelector(".scroll-frame .scroll")?.textContent).toContain("Accepted answer");
    expect(s.host.querySelector(".convo")?.textContent).not.toContain(localText);
    expect(s.f.model.ownSends.peek()).toContainEqual(expect.objectContaining({ state: "refused", text: localText }));
    expect(retained()).toEqual(before);
    expect(s.host.querySelector(".convo .dock")).toBeNull();
    const caption = s.host.querySelector(".convo [data-item-partial]");
    expect(caption?.previousElementSibling?.querySelector(".msg-acts[aria-hidden=true]:empty")).not.toBeNull();
    expect(current(localLead())).toBeNull();
    expect(current(s.row("lead"))).toBe("true");
    const { db, t } = s.f;
    db.threads.lead = { ...db.threads.lead!, last_end_message: { node_id: "local-finish" } };
    await act(() => t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }));
    await s.shown(() => !!localLead()?.querySelector("[data-unread]"));
    expect(current(s.row("lead"))).toBe("true");
    const enrolledRoute = s.f.model.route.peek();
    await act(() => s.f.model.onThreadSetDeleted([s.f.model.selectedId.peek()!]));
    expect(s.f.model.route.value).toBe(enrolledRoute);
    await act(() => s.f.model.openThread("lead"));
    expect(s.f.model.route.value).toEqual({ view: "conversation", threadId: "lead" });
    expect(s.host.querySelector(".convo .dock")).not.toBeNull();
    expect(retained()).toEqual(before);
  } finally { s.close(); }
});

it("brings the rows back from a denial through Needs you's Refresh", async () => {
  const s = await mounted();
  try {
    await act(() => render(<App context={{ model: s.f.model, owners: s.owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)),
      designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, s.host));
    await act(() => s.enrolled().querySelector<HTMLButtonElement>(":scope > header > button")!.click());
    await s.finish(await s.next("changes"), watch("opening"));
    await s.finish(await s.next("tree:roots"), rootsPage());
    await s.shown(() => !!s.row("parent"));
    await act(() => s.level(s.t("sidebar.needsYou")).querySelector<HTMLButtonElement>(":scope > header > button")!.click());
    const needs = () => s.level(s.t("sidebar.needsYou"));
    await act(() => s.row("parent")!.querySelector("a")!.click());
    await s.finish(await s.next("history"), ready({ thread_id: "parent", revision: 1, total: 1,
      items: [{ node_id: "saved", kind: "assistant_response", excerpt: "Saved before denial", selection: { ordinal: 0 } }] }));
    const history = () => s.host.querySelector(".convo .scroll-frame .scroll")!;
    await s.shown(() => history().textContent?.includes("Saved before denial") === true);
    await s.finish(await s.next("changes"), { owner: endpoint, state: "sign_in_needed" });
    await s.shown(() => s.mark() === "sign_in_needed" && !s.row("parent") && history().textContent === s.t("owners.signIn"));
    expect(history().textContent).not.toContain("Saved before denial");
    const refresh = () => [...needs().querySelectorAll<HTMLButtonElement>(".side-note button")].find(button => button.textContent === s.t("common.refresh"));
    expect(usable(refresh())).toBe(true);
    const note = needs().querySelector('.side-note[role="status"]')!;
    expect([note.textContent, !!(note.compareDocumentPosition(refresh()!) & Node.DOCUMENT_POSITION_FOLLOWING)]).toEqual([s.t("owners.signIn"), true]);
    // The person signed in again on the issuing Studio; Refresh rechecks and the rows come back.
    act(() => refresh()!.click());
    await s.finish(await s.next("changes"), watch("again"));
    await s.finish(await s.next("tree:roots"), rootsPage());
    await s.shown(() => s.mark() === undefined && usable(s.row("parent")));
  } finally { s.close(); }
});

it("keeps the list's note, without a mark, when no list was accepted", async () => {
  const s = await mounted();
  try {
    await act(() => render(<App context={{ model: s.f.model, owners: s.owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)),
      designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, s.host));
    await act(() => s.enrolled().querySelector<HTMLButtonElement>(":scope > header > button")!.click());
    await s.finish(await s.next("changes"), watch("opening"));
    await s.finish(await s.next("tree:roots"), ready({ kind: "roots", limit: 50, items: "invalid" }));
    await s.shown(() => !!s.enrolled().querySelector('.side-note[role="status"]'));
    expect([s.row("parent"), s.mark(), s.enrolled().querySelector('.side-note[role="status"]')?.textContent]).toEqual([undefined, undefined, s.t("owners.unavailable")]);
  } finally { s.close(); }
});

it("keeps a flat list's rows blocked after a refused re-read and leaves the Studio's reachability as it was (#619)", async () => {
  const s = await mounted();
  // An older Studio reads no trees: its list is one flat page.
  const flatPage = () => ready({ limit: 50, filters: {}, items: roots, next_cursor: "roots-next" });
  try {
    await act(() => render(<App context={{ model: s.f.model, owners: s.owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)),
      designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, s.host));
    await act(() => s.enrolled().querySelector<HTMLButtonElement>(":scope > header > button")!.click());
    await s.finish(await s.next("changes"), watchReady(endpoint, "opening"));
    await s.finish(await s.next("thread-list"), flatPage());
    await s.shown(() => !!s.row("r0") && !!s.bandMore());
    const r0 = s.row("r0")!, more = s.bandMore()!;
    const data = s.owners.session.peek()!.data;

    // A change re-reads the list while the link stays; the read gets no answer.
    const changed = watchReady(endpoint, "changed");
    await s.finish(await s.next("changes"), { ...changed, page: { ...changed.page, thread_ids: ["elsewhere"] } });
    await s.finish(await s.next("thread-list"), undefined);
    await s.shown(() => s.mark() === "unavailable" && s.bandMore()?.textContent?.endsWith(s.t("action.retry")) === true);
    expect(s.owners.state.peek()).toBeUndefined();
    expect([s.row("r0"), s.bandMore(), blocked(r0, s.markId()), usable(more)]).toEqual([r0, more, true, true]);
    expect(data.acceptsListedThread(data.threadContext("r0"))).toBe(false);

    // Retry is accepted: the mark and the block end together.
    act(() => more.click());
    await s.finish(await s.next("thread-list"), flatPage());
    await s.shown(() => s.mark() === undefined && usable(r0));
    expect([s.row("r0"), s.bandMore()?.textContent]).toEqual([r0, s.t("threads.more")]);
    expect(s.owners.routeFor(data.threadContext("r0"))?.threadId).toBe("r0");
  } finally { s.close(); }
});
