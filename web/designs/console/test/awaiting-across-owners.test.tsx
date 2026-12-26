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
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label);
  const row = (title: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(node => node.textContent?.includes(title));
  const loading = () => host.querySelector('.loadrows[role="status"]')?.getAttribute("aria-label");
  const mark = () => host.querySelector('header .owner-state [role="img"]')?.getAttribute("aria-label") ?? undefined;
  const reply = async (cursor: "next-duty" | undefined, id: string, title: string, next_cursor?: string) => {
    const release = await reads.get(cursor)!.arrival;
    reads.set(cursor, held());
    release({ owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [summary(id, { title })], next_cursor } });
  };
  const published = (title: string) => domPublication(host, () => host.textContent?.includes(title) === true);
  const first = published("First duty"), later = published("Later duty"), refreshed = published("Updated duty");
  try {
    await act(async () => render(<AwaitingSection t={t} lang="en" binding={{ owner, data, label: "Studio B", open() {}, enrolled: { state: undefined, refresh: () => owners.refreshAwaiting(owner) } }} />, host));
    await reads.get(undefined)!.arrival;
    await act(async () => {});
    expect(loading()).toBe(t("common.loading"));
    await act(async () => { await reply(undefined, "first", "First duty", "next-duty"); });
    await first.promise;
    act(() => button(t("threads.more"))!.click());
    expect(host.textContent).toContain("First duty");
    expect(loading()).toBeUndefined();
    expect(button(t("threads.more"))!.getAttribute("aria-busy")).toBe("true");
    await act(async () => { await reply("next-duty", "later", "Later duty"); });
    await later.promise;
    act(() => button(t("common.refresh"))!.click());
    expect(loading()).toBeUndefined();
    await act(async () => { await reply(undefined, "first", "Updated duty", "next-duty"); });
    expect(host.textContent).toContain("Later duty");
    expect(button(t("common.refresh"))!.getAttribute("aria-busy")).toBe("true");
    await act(async () => { await reply("next-duty", "later", "Later duty"); });
    await refreshed.promise;
    expect(host.textContent).toContain("Later duty");
    expect(button(t("common.refresh"))!.disabled).toBe(false);
    const unavailable = domPublication(host, () => mark() === t("owners.unavailable"));
    try {
      await act(async () => { (await wait.arrival)(undefined); });
      await unavailable.promise;
    } finally { unavailable.dispose(); }
    // The rows stay where they were and open nothing; the heading's mark says why, not a note.
    for (const title of ["Updated duty", "Later duty"]) {
      expect(row(title)?.getAttribute("aria-disabled")).toBe("true");
      expect(row(title)?.getAttribute("aria-describedby")).toContain(host.querySelector('header .owner-state [role="img"]')!.id);
    }
    expect(host.querySelector('.side-note[role="status"]')).toBeNull();
    expect(button(t("threads.more"))).toBeUndefined();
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

      expect(row("Recovered duty")?.getAttribute("aria-disabled")).toBeNull();
      expect(mark()).toBeUndefined();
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
  const refresh = () => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === t("common.refresh"))!;
  const page = (title: string) => ({ owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [summary("first", { title })] } });
  const shown = domPublication(host, () => host.textContent?.includes("First duty") === true);
  try {
    act(() => render(<AwaitingSection t={t} lang="en" binding={{ owner, data, label: "Studio B", open() {}, enrolled: { state: undefined, refresh: () => owners.refreshAwaiting(owner) } }} />, host));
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
