// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { summary } from "../../../data/test/harness";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { translator } from "../../../ui-core/src/i18n";
import { WatchClock, watchBaseline, watchReady } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { AwaitingSection } from "../screens/Awaiting";
import { buttonAccessibleName } from "./fixtures/accessible-name";

it("announces first-load only and keeps the accepted row during scoped Refresh and More", async () => {
  const endpoint = "https://studio.example";
  const held = () => {
    let arrive!: (release: (reply: unknown) => void) => void;
    const arrival = new Promise<(reply: unknown) => void>(resolve => { arrive = resolve; });
    return { arrival, arrive };
  };
  const reads = new Map([[undefined, held()], ["next-duty", held()]] as const);
  let wait = held();
  const clock = new WatchClock();
  let recovering = false;
  const owners = new OwnerSwitch(new RetainedBudget(), async (path, body) => {
    if (path === "changes" && !(body as { cursor?: string }).cursor && !recovering) return watchReady(endpoint);
    if (path === "changes") return new Promise(resolve => wait.arrive(resolve));
    const { awaiting_human, cursor } = body as { awaiting_human?: boolean; cursor?: string };
    if (path !== "thread-list" || awaiting_human !== true || (cursor !== undefined && cursor !== "next-duty")) return;
    return new Promise(resolve => reads.get(cursor as "next-duty" | undefined)?.arrive(resolve));
  }, clock);
  owners.follow(endpoint);
  const owner = owners.remote.peek()!;
  owners.enableAwaiting(owner);
  const data = owners.session.peek()!.data;
  const t = translator("en");
  const host = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node).endsWith(label))!;
  const rowButton = (title: string) => [...host.querySelectorAll("button")].find(node => node.querySelector("[data-row-title]")?.textContent === title);
  const reply = async (cursor: "next-duty" | undefined, id: string, title: string, next_cursor?: string) => {
    const release = await reads.get(cursor)!.arrival;
    reads.set(cursor, held());
    release({ owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [summary(id, { title })], next_cursor } });
  };
  const published = (title: string) => domPublication(host, () => host.textContent?.includes(title) === true);
  const first = published("First duty"), later = published("Later duty"), refreshed = published("Updated duty");
  try {
    await act(async () => render(<AwaitingSection t={t} binding={{ owner, data, label: "Studio B", open() {}, refresh: () => owners.refreshAwaiting(owner) }} />, host));
    await reads.get(undefined)!.arrival;
    await act(async () => {});
    expect(host.querySelector("[role=status]")?.textContent).toBe(t("common.loading"));
    await act(async () => { await reply(undefined, "first", "First duty", "next-duty"); });
    await first.promise;
    act(() => button("More from Studio B").click());
    expect(host.textContent).toContain("First duty");
    expect(host.querySelector("[role=status]")).toBeNull();
    expect(button("More from Studio B").getAttribute("aria-busy")).toBe("true");
    await act(async () => { await reply("next-duty", "later", "Later duty"); });
    await later.promise;
    act(() => button("Refresh Studio B").click());
    expect(host.querySelector("[role=status]")).toBeNull();
    await act(async () => { await reply(undefined, "first", "Updated duty", "next-duty"); });
    expect(host.textContent).toContain("Later duty");
    expect(button("Refresh Studio B").getAttribute("aria-busy")).toBe("true");
    await act(async () => { await reply("next-duty", "later", "Later duty"); });
    await refreshed.promise;
    expect(host.textContent).toContain("Later duty");
    expect(button("Refresh Studio B").disabled).toBe(false);
    const unavailable = published(t("owners.unavailable"));
    try {
      await act(async () => { (await wait.arrival)(undefined); });
      await unavailable.promise;
    } finally { unavailable.dispose(); }
    expect(host.textContent).toContain("Updated duty");
    expect(host.textContent).toContain("Later duty");
    const heading = host.querySelector("h3");
    const state = host.querySelector("[role=status]");
    expect(heading?.textContent).toBe("Studio B");
    expect(state?.textContent).toBe(t("owners.unavailable"));
    expect(heading?.contains(state)).toBe(false);
    expect(rowButton("Updated duty")).toBeUndefined();
    expect(rowButton("Later duty")).toBeUndefined();
    expect(button("More from Studio B")).toBeUndefined();
    expect(owners.signInNeeded.peek()).toBe(false);
    wait = held();
    recovering = true;
    const recovered = published("Recovered duty");
    try {
      await act(async () => {
        clock.fire(1000);
        (await wait.arrival)(watchReady(endpoint, "back"));
        await reply(undefined, "first", "Recovered duty");
      });
      await recovered.promise;

      expect(rowButton("Recovered duty")).toBeDefined();
      expect(host.textContent).not.toContain(t("owners.unavailable"));
      expect(host.textContent).not.toContain(t("owners.signIn"));
    } finally { recovered.dispose(); }
  } finally {
    first.dispose(); refreshed.dispose(); later.dispose();
    act(() => render(null, host)); host.remove(); data.retireReadOwner();
  }
});

it("keeps Refresh as it was while a hint re-reads the accepted list (#530)", async () => {
  const endpoint = "https://studio.example";
  const queue = () => {
    const waiting: ((reply: unknown) => void)[] = [];
    const arrivals: ((release: (reply: unknown) => void) => void)[] = [];
    return {
      take: () => new Promise<unknown>(resolve => { const next = arrivals.shift(); if (next) next(resolve); else waiting.push(resolve); }),
      next: () => new Promise<(reply: unknown) => void>(resolve => { const ready = waiting.shift(); if (ready) resolve(ready); else arrivals.push(resolve); }),
    };
  };
  const changes = queue(), reads = queue();
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, async (path, body) => {
    if (path === "changes") return changes.take();
    if (path !== "thread-list" || (body as { awaiting_human?: boolean }).awaiting_human !== true) return;
    return reads.take();
  }), new WatchClock());
  owners.follow(endpoint);
  const owner = owners.remote.peek()!;
  owners.enableAwaiting(owner);
  const data = owners.session.peek()!.data;
  const t = translator("en");
  const host = document.body.appendChild(document.createElement("div"));
  const refresh = () => [...host.querySelectorAll("button")].find(node => node.getAttribute("aria-label") === t("owners.refreshNamed", { owner: "Studio B" }))!;
  const page = (title: string) => ({ owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [summary("first", { title })] } });
  const shown = domPublication(host, () => host.textContent?.includes("First duty") === true);
  try {
    act(() => render(<AwaitingSection t={t} binding={{ owner, data, label: "Studio B", open() {}, refresh: () => owners.refreshAwaiting(owner) }} />, host));
    await act(async () => { (await reads.next())(page("First duty")); });
    await shown.promise;
    await act(async () => { (await changes.next())({ owner: endpoint, state: "ready", page: { cursor: "c1", reset: false, reconcile: false, thread_ids: [] } }); });
    const before = refresh().outerHTML;
    expect(refresh().disabled).toBe(false);
    const reread = reads.next();
    await act(async () => { (await changes.next())({ owner: endpoint, state: "ready", page: { cursor: "c2", reset: false, reconcile: false, thread_ids: ["first"] } }); });
    const release = await reread;
    expect(refresh().outerHTML).toBe(before);
    await act(async () => { release(page("First duty")); });
    expect(refresh().outerHTML).toBe(before);
  } finally {
    shown.dispose();
    act(() => render(null, host)); host.remove(); data.retireReadOwner();
  }
});
