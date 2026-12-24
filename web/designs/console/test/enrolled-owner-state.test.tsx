// @vitest-environment happy-dom
// Studio issue 608: the enrolled Studio's state is a mark in a fixed slot of its own group heading, never a notice
// above its rows. Unreachable, back and sign-in needed: nothing already shown moves, and a blocked row sends nothing.
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { render } from "../../../test/mounted-render";
import { signalArrival } from "../../../test-support/signal-arrival";
import { translator } from "../../../ui-core/src/i18n";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { EnrolledInbox } from "../screens/EnrolledInbox";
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
  const owners = new OwnerSwitch(new RetainedBudget(), request);
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), owners.request, owner => { for (const notify of denials) notify(owner); }, () => "");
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
    await act(async () => { render(<EnrolledInbox answers={answers} owners={owners} lang="en" t={t} />, host); });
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
    expect([sent.length, answers.current.value?.message_id]).toEqual([before, undefined]);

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
  } finally {
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});

it("unblocks the open group when another read finds the Studio back, without a press", async () => {
  let mode: "ok" | "down" = "ok";
  const request: EnrolledRequest = async (path, _body, signal) => {
    if (path === "changes") return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
    if (mode === "down") return undefined;
    if (path === "questions") return { owner: endpoint, state: "ready", result: { grant: "a".repeat(64), instance: "remote-1", epoch: "remote-1.1", items: rows, next_cursor: null } };
    return { owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [] } };
  };
  const owners = new OwnerSwitch(new RetainedBudget(), request);
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), owners.request, () => {}, () => "");
  const t = translator("en");
  const host = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node).endsWith(name));
  const mark = () => host.querySelector(".owner-state [role=img]")?.getAttribute("aria-label") ?? undefined;
  const until = async (ready: () => boolean) => {
    const arrival = signalArrival(() => ready() ? true : undefined);
    try { await arrival.promise; } finally { arrival.dispose(); }
    await act(async () => {});
  };
  try {
    await act(async () => { render(<EnrolledInbox answers={answers} owners={owners} lang="en" t={t} />, host); });
    const loaded = until(() => !!answers.state.value?.loaded);
    await act(async () => { host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click(); });
    await loaded;
    mode = "down";
    const failed = until(() => answers.state.value?.unavailable === true);
    await act(async () => { button("Refresh")!.click(); });
    await failed;
    expect([mark(), button(rows[0]!.excerpt)!.getAttribute("aria-disabled")]).toEqual([t("owners.unavailable"), "true"]);
    // Another read (here the Studio's list) is answered: the mark goes and the failed group reads once more by itself.
    mode = "ok";
    const unblocked = until(() => answers.state.value?.unavailable === false && !!answers.state.value.loaded);
    await act(async () => { await owners.request("thread-list", {}); });
    await unblocked;
    expect([mark(), button(rows[0]!.excerpt)!.getAttribute("aria-disabled")]).toEqual([undefined, null]);
  } finally {
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});
