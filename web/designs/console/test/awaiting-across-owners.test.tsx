// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { summary } from "../../../data/test/harness";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { translator } from "../../../ui-core/src/i18n";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { AwaitingSection } from "../screens/Awaiting";

it("distinguishes first load from the shared wait notice and keeps the accepted row during scoped Refresh and More", async () => {
  const endpoint = "https://studio.example";
  const held = () => {
    let arrive!: (release: (reply: unknown) => void) => void;
    const arrival = new Promise<(reply: unknown) => void>(resolve => { arrive = resolve; });
    return { arrival, arrive };
  };
  const reads = new Map([[undefined, held()], ["next-duty", held()]] as const);
  let wait = held();
  const owners = new OwnerSwitch(new RetainedBudget(), async (path, body) => {
    if (path === "changes") return new Promise(resolve => wait.arrive(resolve));
    if (path === "owner") return { owner: endpoint };
    const { awaiting_human, cursor } = body as { awaiting_human?: boolean; cursor?: string };
    if (path !== "thread-list" || awaiting_human !== true || (cursor !== undefined && cursor !== "next-duty")) return;
    return new Promise(resolve => reads.get(cursor as "next-duty" | undefined)?.arrive(resolve));
  });
  await owners.discover();
  const owner = owners.remote.peek()!;
  owners.enableAwaiting(owner);
  const data = owners.session.peek()!.data;
  const t = translator("en");
  const host = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.getAttribute("aria-label") === label || node.textContent?.endsWith(label))!;
  const rowButton = (title: string) => [...host.querySelectorAll("button")].find(node => node.querySelector("[data-row-title]")?.textContent === title);
  const reply = async (cursor: "next-duty" | undefined, id: string, title: string, next_cursor?: string) => {
    const release = await reads.get(cursor)!.arrival;
    reads.set(cursor, held());
    release({ owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [summary(id, { title })], next_cursor } });
  };
  const published = (title: string) => domPublication(host, () => host.textContent?.includes(title) === true);
  const first = published("First duty"), later = published("Later duty"), refreshed = published("Updated duty");
  try {
    act(() => render(<AwaitingSection t={t} binding={{ owner, data, label: "Studio B", open() {}, refresh: () => owners.refreshAwaiting(owner) }} />, host));
    expect(host.querySelector("[role=status]")?.textContent).toBe(t("common.loading"));
    await act(async () => { await reply(undefined, "first", "First duty", "next-duty"); });
    await first.promise;
    act(() => button("More from Studio B").click());
    expect(host.textContent).toContain("First duty");
    expect(host.querySelector("[data-section-slot=status]")).toBeNull();
    expect(host.querySelector("[data-blocked-action-notice] .notice.wait")?.textContent).toBe(t("common.loadingRows"));
    expect(button("More from Studio B").getAttribute("aria-busy")).toBe("true");
    await act(async () => { await reply("next-duty", "later", "Later duty"); });
    await later.promise;
    act(() => button("Refresh Studio B").click());
    expect(host.querySelector("[data-section-slot=status]")).toBeNull();
    expect(host.querySelector("[data-blocked-action-notice]")).toBeNull();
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
    const recovered = published("Recovered duty");
    try {
      await act(async () => {
        button("Refresh Studio B").click();
        await wait.arrival;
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
