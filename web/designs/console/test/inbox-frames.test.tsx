// @vitest-environment happy-dom
import { scopeOf } from "./fixtures/screen-data";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { summary } from "../../../data/test/harness";
import { projectThread } from "../../../ui-core/src/threads";
import { formatRoute, parseRoute } from "../../../ui-core/src/route";
import { translator } from "../../../ui-core/src/i18n";
import { InboxView, runInboxAction, type InboxViewState } from "../screens/Inbox";
import { inboxAges, transitionInbox as transition, type InboxState } from "../screens/inbox-state";

const owner = scopeOf({ state: "unknown" });
const step = (state: InboxState, event: Parameters<typeof transition>[3]) => transition(state, owner, "/owner-a", event);
const t = translator("en");
const question = { id: "question", threadId: "lead", question: "Synthetic question", askedAt: undefined, recipient: "human", sender: undefined };
const empty: InboxViewState = {
  t, rowOf: () => undefined, directory: { items: [], loading: false, loaded: true, complete: true },
  human: { items: [], loaded: true, loading: false, error: undefined, canAct: true, connected: true, hasMore: false, loadingMore: false, canRetry: true, count: { count: 0, exact: true } },
  groups: [], held: [], canCancel: true, canDiscard: true, canRecover: true, local: {}, ages: new Map(),
};
/** The You facts over one accepted cut: the count is the cut's (model.pendingCount), exact only when the cut is complete. */
const humanPage = (items: InboxViewState["human"]["items"], complete = true) => ({ ...empty.human, items, count: { count: items.length, exact: complete } });
const error = { kind: "owner", code: "synthetic", message: "Synthetic error" } as const;
let host: HTMLElement | undefined;
const draw = (view: InboxViewState, onIntent = vi.fn()) => {
  host ??= document.body.appendChild(document.createElement("div"));
  act(() => render(<InboxView view={view} onIntent={onIntent} />, host!));
  return host;
};
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });
const button = (root: ParentNode, text: string) => [...root.querySelectorAll("button")].find(node => node.textContent === text);
const visible = (state: InboxState, ...ids: string[]) => step(state, { type: "visible", ids });

it("does not confirm empty during unresolved or failed startup, and keeps published empty beside a refresh error", () => {
  const root = draw({ ...empty, human: { ...empty.human, loaded: false, loading: true, hasMore: true, count: undefined } });
  expect(root.querySelector(".empty-state-root")).toBeNull();
  expect(button(root, t("inbox.more"))).toBeDefined();
  draw({ ...empty, human: { ...empty.human, loaded: false, error, count: undefined } });
  expect(root.querySelector(".empty-state-root")).toBeNull();
  expect(root.querySelector(".qlist [role=alert]")?.textContent).toContain(error.message);
  draw({ ...empty, human: { ...empty.human, error } });
  expect(root.querySelector(".empty-state-root")).not.toBeNull();
  expect(root.querySelector(".qlist [role=alert]")?.textContent).toContain(t("inbox.refreshFailed"));
});

it("renders human facts without a directory row, keeps a draft on refresh, and emits exact cancel and paging intents", () => {
  const onIntent = vi.fn();
  const view = { ...empty, human: { ...humanPage([question], false), hasMore: true }, local: visible({}, question.id) };
  const root = draw(view, onIntent);
  const box = root.querySelector("textarea")!;
  act(() => { box.value = "half-written"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => button(root, t("inbox.more"))?.click());
  act(() => button(root, t("work.cancel"))?.click());
  expect(onIntent.mock.calls).toEqual([[{ type: "moreHuman" }], [{ type: "cancel", id: question.id }]]);
  draw({ ...view, human: { ...view.human, loading: true, loadingMore: true } }, onIntent);
  const more = button(root, t("inbox.more"))!;
  expect(root.querySelector("textarea")?.value).toBe("half-written");
  expect(more.getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(more.getAttribute("aria-describedby")!)?.textContent).toBe(t("inbox.loadingQuestions"));
  act(() => more.click());
  expect(onIntent).toHaveBeenCalledTimes(2);
  draw({ ...empty, human: { ...humanPage([], false), error } }, onIntent);
  expect(root.textContent).not.toContain(question.question);
  expect(root.querySelector(".empty-state-root")).toBeNull();
});

it("keeps named questions read-only and emits only the selected continuation", () => {
  const onIntent = vi.fn();
  const named = { ...question, recipient: "reviewer", sender: "Sender", askedAt: "2026-12-05T00:00:00Z", answerSchema: undefined };
  const row = { name: "reviewer", pending: { count: 4, exact: false } };
  const root = draw({ ...empty, directory: { items: [row], cursor: "directory", loading: false },
    groups: [{ row, items: [named], state: { items: [], cursor: "group", loading: false } }], local: visible({}, named.id) }, onIntent);
  expect(root.textContent).toContain("4+");
  expect(root.textContent).toContain(t("inbox.answeredOutside"));
  expect(root.querySelector("textarea")).toBeNull();
  expect(button(root, t("work.cancel"))).toBeUndefined();
  act(() => button(root, t("inbox.more"))?.click());
  act(() => button(root, t("inbox.moreRecipients"))?.click());
  expect(onIntent.mock.calls).toEqual([[{ type: "moreGroup", name: "reviewer" }], [{ type: "moreRecipients" }]]);
});

it("explains why recovery controls are blocked and only offers Discard for a discardable attempt", () => {
  const onIntent = vi.fn();
  const pending = step({}, { type: "start", action: { type: "recover", id: question.id, withdraw: false } });
  const root = draw({ ...empty, local: pending, held: [
    { id: question.id, question: question.question, action: "answer", text: "Draft", discardable: false, choice: "restart" },
    { id: "settled", question: "Other question", action: "withdraw", text: undefined, discardable: true, choice: undefined },
  ] }, onIntent);
  const retry = button(root, t("branches.tryAgain"))!;
  const discard = button(root, t("composer.discard"))!;
  expect(discard.closest("[role=status]")?.textContent).toContain("Other question");
  expect(root.textContent).toContain("Draft");
  for (const control of [retry, discard]) {
    expect(control.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe(t("inbox.recovering"));
    act(() => control.click());
  }
  expect(onIntent).not.toHaveBeenCalled();
});

it("prefers a picked question, keeps the displayed fallback across reordering, and restores the pick when it returns", () => {
  const picked = visible(step({}, { type: "pick", id: "b" }), "a", "b");
  expect(picked.current).toBe("b");
  const fallback = visible(picked, "c", "a");
  expect(visible(fallback, "a", "c").current).toBe("c");
  expect(visible(fallback, "a", "b", "c").current).toBe("b");
});

it("publishes refusal only for the active mutation and does not remove a question on an acknowledged cancel", () => {
  const initial = visible({}, question.id);
  const cancel = { type: "cancel", id: question.id } as const;
  const old = step(initial, { type: "start", action: cancel });
  const replacement = scopeOf({ state: "unknown" });
  const inReplacement = transition(old, replacement, "/owner-a", { type: "visible", ids: [question.id] });
  expect(inReplacement.request).toBeUndefined();
  const current = transition(old, replacement, "/owner-a", { type: "start", action: cancel });
  const stale = transition(current, replacement, "/owner-a", { type: "result", request: old.request!, result: { ok: false, error } });
  expect(stale.failure).toBeUndefined();
  const refused = transition(stale, replacement, "/owner-a", { type: "result", request: current.request!, result: { ok: false, error } });
  expect(refused.failure).toMatchObject({ id: question.id, kind: "work.cancelFailed", error });
  expect(refused.request).toBeUndefined();
  expect(step(refused, { type: "visible", ids: [question.id] }).failure).toBeUndefined();
  const ready = transition(refused, replacement, "/owner-a", { type: "visible", ids: [question.id] });
  const retried = transition(ready, replacement, "/owner-a", { type: "start", action: cancel });
  expect(transition(retried, replacement, "/owner-a", { type: "result", request: retried.request!, result: { ok: true, value: undefined } }).current).toBe(question.id);
});


it("keeps the pick and the question being answered over an owner change and starts over only for another data directory (Studio issue 590)", () => {
  const picked = visible(step({}, { type: "pick", id: "b" }), "a", "b");
  const asking = step(picked, { type: "start", action: { type: "answer", id: "b", input: "typed" } });
  const disconnected = transition(asking, scopeOf({ state: "unknown" }), "/owner-a", { type: "visible", ids: ["a", "b"] });
  expect(disconnected).toMatchObject({ picked: "b", current: "b", request: undefined, failure: undefined });
  const moved = transition(disconnected, owner, "/owner-b", { type: "visible", ids: ["c", "b"] });
  expect(moved.picked).toBeUndefined();
  expect(moved.current).toBe("c");
});

it("dispatches the selected Cancel from the real view to the pending command sink", () => {
  const sink = { answer: vi.fn(), cancel: vi.fn(), recover: vi.fn() };
  let local = visible({}, question.id);
  const root = draw({ ...empty, human: humanPage([question]), local }, vi.fn(intent => {
    if (intent.type === "cancel") void runInboxAction(intent, sink, () => local, next => { local = next; }, () => ({ owner, directory: "/owner-a" }));
  }));
  act(() => button(root, t("work.cancel"))?.click());
  expect(sink.cancel.mock.calls).toEqual([[question.id]]);
  expect(sink.answer).not.toHaveBeenCalled();
  expect(sink.recover).not.toHaveBeenCalled();
});


it("shows the legacy Thread's lower-bound count without inventing an age", () => {
  const legacy = { ...question, id: "legacy", question: "Synthetic legacy question" };
  const published = summary("lead", { awaiting_named_count: 17, awaiting_named_count_exact: false });
  const dated = { ...question, askedAt: "2026-12-05T00:00:00Z" };
  const items = [legacy, dated];
  const root = draw({ ...empty, human: humanPage(items), local: visible({}, legacy.id, dated.id),
    rowOf: id => id === published.thread_id ? projectThread(published) : undefined,
    ages: inboxAges(items, Date.parse("2026-12-05T00:12:00Z")) });
  const questionRow = (text: string) => [...root.querySelectorAll(".qitem")]
    .find(row => row.querySelector(":scope > span")?.textContent === text);
  const legacyRow = questionRow(legacy.question);
  const datedRow = questionRow(dated.question);
  expect(legacyRow?.querySelector("[data-stable-value]")?.textContent).toBe("17+");
  expect(legacyRow?.querySelector("small b")?.textContent).toBe(published.title);
  expect(legacyRow?.querySelector("small > .mono")).toBeNull();
  expect(datedRow?.querySelector("small > .mono")).toBeInstanceOf(HTMLElement);
});

it("dispatches a text answer for the selected question from the real view", () => {
  const sink = { answer: vi.fn(), cancel: vi.fn(), recover: vi.fn() };
  const other = { ...question, id: "other", question: "Other question" };
  let local = visible({}, question.id, other.id);
  const root = draw({ ...empty, human: humanPage([question, other]), local }, vi.fn(intent => {
    if (intent.type === "answer") void runInboxAction(intent, sink, () => local, next => { local = next; }, () => ({ owner, directory: "/owner-a" }));
  }));
  expect(root.querySelectorAll(".qitem")).toHaveLength(2);
  expect(root.querySelector(".question-card-text")?.textContent).toBe(question.question);
  const box = root.querySelector("textarea")!;
  act(() => { box.value = "Company A"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(sink.answer).not.toHaveBeenCalled();
  act(() => button(root, t("inbox.answerResume"))!.click());
  expect(sink.answer.mock.calls).toEqual([[question.id, "Company A"]]);
});

it("keeps the same question and draft through reordered facts and resets the editor for a different question", () => {
  const other = { ...question, id: "other", question: "Other question" };
  const first = visible({}, question.id, other.id);
  const facts = humanPage([question, other]);
  const root = draw({ ...empty, human: facts, local: first });
  const box = root.querySelector("textarea")!;
  act(() => { box.value = "synthetic draft"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  const items = [other, { ...question, question: "Updated same message" }];
  const reordered = visible(first, other.id, question.id);
  draw({ ...empty, human: humanPage(items), local: reordered });
  expect(root.querySelector("textarea")).toBe(box);
  expect(box.value).toBe("synthetic draft");
  expect(root.querySelector(".question-card-text")?.textContent).toBe("Updated same message");
  draw({ ...empty, human: humanPage([other]), local: visible(reordered, other.id) });
  expect(root.querySelector("textarea")).not.toBe(box);
  expect(root.querySelector("textarea")?.value).toBe("");
  expect(root.querySelector(".question-card-text")?.textContent).toBe(other.question);
});


it("keeps an exact Inbox target unresolved across paging, then uses the existing answer action", () => {
  const route = parseRoute(formatRoute({ view: "inbox", messageId: "request/child%?" }));
  const id = route.messageId!;
  expect(route).toEqual({ view: "inbox", messageId: "request/child%?" });
  const target = { ...question, id, question: "Target child question" };
  const onIntent = vi.fn();
  const before = visible({}, question.id);
  const page = (humanIds: string[], status: "partial" | "failed" | "unavailable") => step(before, {
    type: "visible", ids: humanIds, target: { id, humanIds, status },
  });
  const root = draw({ ...empty, human: { ...humanPage([question], false), hasMore: true }, local: page([question.id], "partial") }, onIntent);
  expect(root.querySelector(".qdetail [role=status]")?.textContent).toBe(t("panel.partial"));
  expect(root.querySelector(".qdetail textarea")).toBeNull();
  act(() => button(root, t("inbox.more"))?.click());
  expect(onIntent.mock.calls).toEqual([[{ type: "moreHuman" }]]);

  draw({ ...empty, human: humanPage([question, target]), local: page([question.id, id], "unavailable") }, onIntent);
  const detail = root.querySelector(".qdetail")!;
  expect(detail.textContent).toContain(target.question);
  expect(detail.textContent).not.toContain(question.question);
  const input = detail.querySelector("textarea")!;
  act(() => { input.value = "Exact answer"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => button(detail, t("inbox.answerResume"))?.click());
  expect(onIntent.mock.calls).toEqual([[{ type: "moreHuman" }], [{ type: "answer", id, input: "Exact answer" }]]);

  draw({ ...empty, human: { ...humanPage([question]), error }, local: page([question.id], "failed") }, onIntent);
  expect(root.querySelector(".qlist [role=alert]")).not.toBeNull();
  expect(detail.textContent).not.toContain(t("panel.requestUnavailable"));
  draw({ ...empty, human: humanPage([question]), local: page([question.id], "unavailable") }, onIntent);
  expect(root.querySelector(".qdetail [role=status]")?.textContent).toBe(t("panel.requestUnavailable"));
  expect(root.querySelector(".qdetail textarea")).toBeNull();
});
