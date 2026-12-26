// @vitest-environment happy-dom
// Studio issue 608: the enrolled Studio's state is a mark in a fixed slot of its own group heading, never a notice
// above its rows. Unreachable, back and sign-in needed: nothing already shown moves, and a blocked row sends nothing.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import { flush } from "../../../data/test/harness";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { render } from "../../../test/mounted-render";
import { signalArrival } from "../../../test-support/signal-arrival";
import { translator } from "../../../ui-core/src/i18n";
import { WatchClock, watchBaseline, watchReady } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { EnrolledInboxFixture } from "./fixtures/enrolled-inbox-view";
import { accessibleDescription, buttonAccessibleName } from "./fixtures/accessible-name";

const endpoint = "https://remote.example";
const rows = [
  { thread_id: "remote-thread", message_id: "q1", excerpt: "Deploy steps?", text_answer: true },
  { thread_id: "remote-thread", message_id: "q2", excerpt: "Invoice address?", text_answer: true },
];

it("marks unreachable, back and sign-in needed in the heading's slot and moves nothing", async () => {
  let mode: "ok" | "down" | "signin" = "ok";
  const sent: string[] = [];
  const request: EnrolledRequest = async (path, _body, signal) => {
    sent.push(path);
    if (path === "changes") return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
    if (mode === "signin") return { owner: endpoint, state: "sign_in_needed" };
    if (mode === "down") return undefined;
    return { owner: endpoint, state: "ready", result: { grant: "a".repeat(64), instance: "remote-1", epoch: "remote-1.1", items: rows, next_cursor: null } };
  };
  const denials = new Set<(owner: string) => void>();
  request.watchDenial = notify => { denials.add(notify); return () => { denials.delete(notify); }; };
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    intent => owners.enableAwaiting(remote, intent), owners.request, owner => { for (const notify of denials) notify(owner); }, () => "");
  const t = translator("en");
  const host = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node).endsWith(name));
  const slot = () => host.querySelector<HTMLElement>(".owner-state");
  const mark = () => slot()?.querySelector("[role=img]")?.getAttribute("aria-label") ?? undefined;
  const toggle = () => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  // Everything shown, outside the mark itself, in document order.
  const placed = () => [...host.querySelectorAll("*")].filter(node => !node.parentElement?.closest(".owner-state"));
  const until = async (ready: () => boolean) => {
    const arrival = signalArrival(() => ready() ? true : undefined);
    try { await arrival.promise; } finally { arrival.dispose(); }
    await act(async () => {});
  };
  const refresh = async (next: typeof mode, ready: () => boolean) => {
    mode = next;
    const arrival = until(ready);
    await act(async () => { button("Refresh")!.click(); });
    await arrival;
  };
  try {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} />, host); });
    // A group never opened has no known state: the slot is there, empty.
    expect([slot()?.dataset.ownerState, mark()]).toEqual(["", undefined]);
    const loaded = until(() => !!answers.state.value?.loaded);
    await act(async () => { toggle().click(); });
    await loaded;
    await act(async () => { button(rows[0]!.excerpt)!.click(); });
    const shown = placed();
    // The heading and every row, through the last one, are the same elements in the same order in each state.
    const rowsEnd = shown.indexOf(button(rows[1]!.excerpt)!) + 1;
    expect(rowsEnd).toBeGreaterThan(0);

    await refresh("down", () => answers.state.value?.unavailable === true);
    expect(mark()).toBe(t("owners.unavailable"));
    expect(buttonAccessibleName(toggle())).toContain(t("owners.unavailable"));
    expect(host.textContent).not.toContain(t("owners.unavailable"));
    expect(placed().slice(0, rowsEnd)).toEqual(shown.slice(0, rowsEnd));
    // The blocked row keeps its focus and says why through the mark; opening it sends nothing.
    const blocked = button(rows[1]!.excerpt)!;
    expect(blocked.getAttribute("aria-disabled")).toBe("true");
    expect(accessibleDescription(blocked)).toBe(t("owners.unavailable"));
    const before = sent.length;
    await act(async () => { blocked.click(); });
    // The opened question stays, blocked with its draft (Studio issue 602); the blocked row is not opened.
    expect([sent.length, answers.current.value?.message_id]).toEqual([before, rows[0]!.message_id]);

    await refresh("ok", () => answers.state.value?.unavailable === false && !!answers.state.value.loaded);
    expect([slot()?.dataset.ownerState, mark()]).toEqual(["", undefined]);
    expect(placed().slice(0, rowsEnd)).toEqual(shown.slice(0, rowsEnd));
    expect(button(rows[1]!.excerpt)!.getAttribute("aria-disabled")).toBeNull();

    const heading = placed().slice(0, placed().indexOf(toggle()) + 1);
    await refresh("signin", () => answers.permission.value === "sign_in_needed");
    expect(mark()).toBe(t("owners.signIn"));
    expect(slot()?.dataset.ownerState).toBe("sign_in_needed");
    expect(host.textContent).not.toContain(t("owners.signIn"));
    expect(placed().slice(0, heading.length)).toEqual(heading);
    expect(button(rows[0]!.excerpt)).toBeUndefined();
    const requests = sent.length;
    await act(async () => { toggle().click(); });
    await act(async () => { toggle().click(); });
    expect(sent).toHaveLength(requests);
    await refresh("ok", () => !!answers.state.value?.loaded && !owners.signInNeeded.value);
    expect(mark()).toBeUndefined();
    expect(button(rows[0]!.excerpt)).toBeDefined();
  } finally {
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});

// One fixture for the two cases below: the watch is answered by the test, the Inbox page by the mode.
// `hold`: a `questions` request waits until the test answers it (`held`).
function watchedInbox(nextCursor: string | null = null) {
  const clock = new WatchClock();
  let mode: "ok" | "down" | "hold" = "ok";
  const heldCount = signal(0), watchCount = signal(0);
  const sent: string[] = [], watches: ((reply: unknown) => void)[] = [], held: ((reply: unknown) => void)[] = [];
  const request: EnrolledRequest = async (path, _body, signal) => {
    sent.push(path);
    if (path === "changes") return new Promise(resolve => {
      watches.push(resolve); watchCount.value = watches.length;
      signal?.addEventListener("abort", () => resolve(undefined), { once: true });
    });
    if (mode === "hold" && path === "questions") return new Promise(resolve => { held.push(resolve); heldCount.value = held.length; });
    if (mode !== "ok") return undefined;
    if (path === "questions") return { owner: endpoint, state: "ready", result: { grant: "a".repeat(64), instance: "remote-1", epoch: "remote-1.1", items: rows, next_cursor: nextCursor } };
    return { owner: endpoint, state: "ready", result: {} };
  };
  let firstWatch = true;
  const owners = new OwnerSwitch(new RetainedBudget(), (path, body, signal) => {
    if (firstWatch && path === "changes") { firstWatch = false; return Promise.resolve(watchReady(endpoint)); }
    return request(path, body, signal);
  }, clock);
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    intent => owners.enableAwaiting(remote, intent), owners.request, () => {}, () => "");
  const t = translator("en");
  const host = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node).endsWith(name));
  const mark = () => host.querySelector(".owner-state [role=img]")?.getAttribute("aria-label") ?? undefined;
  const until = async (ready: () => boolean) => {
    const arrival = signalArrival(() => ready() ? true : undefined);
    try { await arrival.promise; } finally { arrival.dispose(); }
    await act(async () => {});
  };
  const changes = (cursor: string) => ({ owner: endpoint, state: "ready", page: { cursor, reset: false, reconcile: false, thread_ids: [] } });
  const open = async () => {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} />, host); });
    const loaded = until(() => !!answers.state.value?.loaded);
    await act(async () => { host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click(); });
    await loaded;
  };
  const close = async () => {
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  };
  return { clock, owners, answers, t, sent, watches, held, heldCount, watchCount, button, mark, until, changes, open, close, host,
    down: (next: boolean) => { mode = next ? "down" : "ok"; }, hold: () => { mode = "hold"; } };
}

it("marks the group whose page failed while the watch answers, and reads nothing again by itself", async () => {
  const f = watchedInbox();
  try {
    await f.open();
    f.down(true);
    const failed = f.until(() => f.answers.state.value?.unavailable === true);
    await act(async () => { f.button("Refresh")!.click(); });
    await failed;
    expect([f.mark(), f.button(rows[0]!.excerpt)!.getAttribute("aria-disabled")]).toEqual([f.t("owners.unavailable"), "true"]);
    // Every change of the mark from here on is recorded: it must not blink while the watch keeps answering.
    const seen: (string | undefined)[] = [];
    const observer = new MutationObserver(() => seen.push(f.mark()));
    observer.observe(f.host, { subtree: true, childList: true, attributes: true });
    const reads = f.sent.filter(path => path === "questions").length;
    for (const [answer, cursor] of [[1, "c2"], [2, "c3"]] as const) {
      const continued = f.until(() => f.watchCount.value >= answer + 1);
      await act(async () => { f.watches[answer - 1]!(f.changes(cursor)); });
      await continued;
      expect(f.watches.length).toBe(answer + 1);
      // The Studio answered: its last answer is none (the sidebar level's mark), the group keeps its own.
      expect(f.owners.state.value).toBeUndefined();
      expect([f.mark(), f.button(rows[0]!.excerpt)!.getAttribute("aria-disabled")]).toEqual([f.t("owners.unavailable"), "true"]);
    }
    await act(async () => {});
    observer.disconnect();
    expect(seen.filter(value => value !== f.t("owners.unavailable"))).toEqual([]);
    expect(f.sent.filter(path => path === "questions").length).toBe(reads);
  } finally {
    await f.close();
  }
});

it("reconnects an ended watch without a press of its own", async () => {
  const f = watchedInbox();
  try {
    await f.open();
    // The outage ends the watch, which closes the link: the open group is marked, its rows stay where they are, blocked.
    const shown = f.button(rows[0]!.excerpt);
    f.down(true);
    const failed = f.until(() => f.answers.state.value?.unavailable === true);
    await act(async () => { f.watches[0]!(undefined); });
    await failed;
    expect([f.mark(), f.button(rows[0]!.excerpt), shown!.getAttribute("aria-disabled")]).toEqual([f.t("owners.unavailable"), shown, "true"]);
    const presses = f.sent.length;
    // The first qualified watch answer re-enters the link; the group works again after its page returns.
    f.down(false);
    const back = f.until(() => f.answers.state.value?.unavailable === false && !!f.answers.state.value.loaded);
    await act(async () => { f.clock.fire(1000); f.watches[1]!(f.changes("back")); });
    await back;
    expect([f.mark(), f.button(rows[0]!.excerpt), shown!.getAttribute("aria-disabled")]).toEqual([undefined, shown, null]);
    // Only the watch and its re-entered page are requested.
    expect(f.sent.slice(presses).filter(path => path !== "questions" && path !== "changes")).toEqual([]);
  } finally {
    await f.close();
  }
});

// Decision 8026042150: one state of the group, read by the mark, the rows and Show more.
it("keeps the same rows and Show more blocked in every step of a Refresh while the Studio is still down", async () => {
  const f = watchedInbox("next");
  try {
    await f.open();
    const shown = rows.map(row => f.button(row.excerpt)!), more = f.button("Show more questions")!;
    expect(more).toBeDefined();
    f.down(true);
    const failed = f.until(() => f.answers.state.value?.unavailable === true);
    await act(async () => { f.watches[0]!(undefined); });
    await failed;
    // Every step from here on is recorded: the same elements, in order, all blocked under the unreachable mark.
    const step = () => ({ mark: f.mark(), rows: rows.map(row => f.button(row.excerpt)), more: f.button("Show more questions"),
      blocked: [...shown, more].map(node => node.getAttribute("aria-disabled")) });
    const steady = { mark: f.t("owners.unavailable"), rows: shown, more, blocked: ["true", "true", "true"] };
    const steps = [step()];
    const observer = new MutationObserver(() => steps.push(step()));
    observer.observe(f.host, { subtree: true, childList: true, attributes: true });
    f.hold();
    await act(async () => { f.button("Refresh")!.click(); await flush(); });
    expect(f.held).toHaveLength(0);
    const retry = f.until(() => f.clock.delays.includes(2000));
    await act(async () => { f.clock.fire(1000); f.watches[1]!({ owner: endpoint, state: "ready" }); });
    await retry;
    const requested = f.until(() => f.heldCount.value >= 1);
    await act(async () => { f.clock.fire(2000); f.watches[2]!(f.changes("back")); });
    await requested;
    expect(f.held).toHaveLength(1);
    // The page is read again, its reply still open: nothing can be pressed.
    await act(async () => { shown[0]!.click(); more.click(); });
    expect(f.answers.current.value).toBeUndefined();
    const refused = f.until(() => f.answers.state.value?.unavailable === true && !f.answers.state.value?.refreshing && !f.answers.state.value?.loading);
    await act(async () => { f.held[0]!(undefined); });
    await refused;
    observer.disconnect();
    expect(steps.filter(seen => JSON.stringify(seen) !== JSON.stringify(steady) || seen.rows.some((node, i) => node !== shown[i]) || seen.more !== more)).toEqual([]);
    expect(f.answers.state.value?.unavailable).toBe(true);
    // Back: one read is answered, the page is read again, and the same elements are free.
    f.down(false);
    const back = f.until(() => f.answers.state.value?.unavailable === false && !!f.answers.state.value.loaded);
    await act(async () => { f.button("Refresh")!.click(); });
    await back;
    expect(step()).toEqual({ mark: undefined, rows: shown, more, blocked: [null, null, null] });
  } finally {
    await f.close();
  }
});

it("marks a folded group only by the Studio's last answer, not by a page failure of an earlier opening", async () => {
  const f = watchedInbox();
  try {
    await f.open();
    f.down(true);
    const failed = f.until(() => f.answers.state.value?.unavailable === true);
    await act(async () => { f.button("Refresh")!.click(); });
    await failed;
    expect(f.mark()).toBe(f.t("owners.unavailable"));
    await act(async () => { f.host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click(); });
    // Folded: the Studio's last answer is still unreachable.
    expect(f.mark()).toBe(f.t("owners.unavailable"));
    // The Studio answers elsewhere: the folded group's page failure marks nothing.
    f.down(false);
    await act(async () => { await f.owners.request("answer", {}); });
    expect([f.owners.state.value, f.answers.state.value?.unavailable, f.mark()]).toEqual([undefined, true, undefined]);
  } finally {
    await f.close();
  }
});
