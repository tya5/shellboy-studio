// @vitest-environment happy-dom
import { scopeOf } from "./fixtures/screen-data";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { summary } from "../../../data/test/harness";
import { projectThread } from "../../../ui-core/src/threads";
import { formatRoute, parseRoute } from "../../../ui-core/src/route";
import { translator } from "../../../ui-core/src/i18n";
import { InboxView, type InboxViewState } from "../screens/Inbox";
import { dispatchInboxAction, inboxAges, transitionInbox as transition, type InboxState } from "../screens/inbox-state";
import { CONNECTION_STATUS_ID } from "../screens/AppConnection";
import { accessibleDescription, buttonAccessibleName, visibleText } from "./fixtures/accessible-name";

const owner = scopeOf({ state: "unknown" });
const step = (state: InboxState, event: Parameters<typeof transition>[3]) => transition(state, owner, "/owner-a", event);
const t = translator("en");
const question = { id: "question", threadId: "lead", question: "Synthetic question", askedAt: undefined, recipient: "human", sender: undefined };
const empty: InboxViewState = {
  t, rows: new Map(), directory: { items: [], loading: false, loaded: true, complete: true },
  human: { items: [], loaded: true, loading: false, error: undefined, canAct: true, connected: true, hasMore: false, moreBlocked: undefined, loadingMore: false, canRetry: true, count: { count: 0, exact: true } },
  groups: [], drafts: new Map(), actions: new Map(), editDraft: undefined, canCancel: true, canRetryHandoff: true, local: {}, ages: new Map(),
};
/** The You facts over one accepted cut: the count is the cut's (model.pendingCount), exact only when the cut is complete. */
const humanPage = (items: InboxViewState["human"]["items"], complete = true) => ({ ...empty.human, items, count: { count: items.length, exact: complete } });
const error = { kind: "owner", code: "synthetic", diagnosticText: "Synthetic error" } as const;
let host: HTMLElement | undefined;
const draw = (view: InboxViewState, onIntent = vi.fn()) => {
  host ??= document.body.appendChild(document.createElement("div"));
  act(() => render(<InboxView view={view} onIntent={onIntent} />, host!));
  return host;
};
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });
const button = (root: ParentNode, text: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === text);
const visible = (state: InboxState, ...ids: string[]) => step(state, { type: "visible", ids });

it("does not confirm empty during unresolved or failed startup, and keeps published empty beside a refresh error", () => {
  const root = draw({ ...empty, human: { ...empty.human, loaded: false, loading: true, hasMore: true, count: undefined } });
  expect(root.querySelector(".empty-state-root")).toBeNull();
  expect(button(root, t("inbox.more"))).toBeDefined();
  draw({ ...empty, human: { ...empty.human, loaded: false, error, count: undefined } });
  expect(root.querySelector(".empty-state-root")).toBeNull();
  expect(root.querySelector(".qlist [role=alert]")?.textContent).toContain(t("refusal.read"));
  draw({ ...empty, human: { ...empty.human, error } });
  expect(root.querySelector(".empty-state-root")).not.toBeNull();
  expect(root.querySelector(".qlist [role=alert]")?.textContent).toContain(t("section.namedStale", { subject: t("inbox.readQuestions") }));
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
  draw({ ...view, human: { ...view.human, loading: true, moreBlocked: "busy", loadingMore: true } }, onIntent);
  const more = button(root, t("inbox.more"))!;
  expect(root.querySelector("textarea")?.value).toBe("half-written");
  // Its own page read only dims it: busy, described by the pending words, nothing shown (Studio issue 624).
  expect([more.getAttribute("aria-disabled"), more.getAttribute("aria-busy"), accessibleDescription(more)]).toEqual(["true", "true", t("inbox.loadingQuestions")]);
  expect(visibleText(root)).not.toContain(t("inbox.loadingQuestions"));
  act(() => more.click());
  expect(onIntent).toHaveBeenCalledTimes(2);
  // A reread the person did not ask for blocks Show more with no caption, so nothing below it moves (Studio issue 602).
  draw({ ...view, human: { ...view.human, moreBlocked: "busy", loadingMore: false } }, onIntent);
  const rereading = button(root, t("inbox.more"))!;
  expect([rereading.getAttribute("aria-disabled"), rereading.disabled, rereading.hasAttribute("aria-describedby"), root.textContent?.includes(t("inbox.loadingQuestions"))]).toEqual(["true", false, false, false]);
  act(() => rereading.click());
  expect(onIntent).toHaveBeenCalledTimes(2);
  // A lost connection keeps Show more in its place, with no caption, described by the status bar's connection status.
  draw({ ...view, human: { ...view.human, moreBlocked: "unavailable" } }, onIntent);
  const offline = button(root, t("inbox.more"))!;
  expect([offline.getAttribute("aria-disabled"), offline.getAttribute("aria-describedby")]).toEqual(["true", CONNECTION_STATUS_ID]);
  act(() => offline.click());
  expect(onIntent).toHaveBeenCalledTimes(2);
  draw({ ...empty, human: { ...humanPage([], false), error } }, onIntent);
  expect(root.textContent).not.toContain(question.question);
  expect(root.querySelector(".empty-state-root")).toBeNull();
});

it("keeps the Answer control and its tooltip anchor while the first character comes and goes", () => {
  const onIntent = vi.fn();
  const root = draw({ ...empty, human: humanPage([question]), local: visible({}, question.id) }, onIntent);
  const input = root.querySelector("textarea")!;
  const card = input.closest("section")!;
  const answer = button(card, t("inbox.answerResume"))!;
  const anchor = answer.parentElement;
  const reason = t("inbox.answerEmpty");
  const type = (value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const blocked = () => {
    expect(answer.getAttribute("aria-disabled")).toBe("true");
    expect(anchor?.querySelector('[role="tooltip"]')?.textContent).toBe(reason);
    expect(accessibleDescription(answer)).toContain(reason);
    act(() => answer.click());
    expect(onIntent).not.toHaveBeenCalled();
  };
  blocked();
  type("x");
  expect(button(card, t("inbox.answerResume"))).toBe(answer);
  expect(answer.parentElement).toBe(anchor);
  expect(answer.getAttribute("aria-disabled")).toBeNull();
  expect(anchor?.querySelector('[role="tooltip"]')).toBeNull();
  type("");
  expect(button(card, t("inbox.answerResume"))).toBe(answer);
  expect(answer.parentElement).toBe(anchor);
  blocked();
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

// Studio issue 602: the list's Retry keeps its place over a lost connection, named by the status bar's connection status.
it("blocks the list Retry on a lost connection", () => {
  const onIntent = vi.fn();
  const root = draw({ ...empty, human: { ...empty.human, connected: false, error } }, onIntent);
  const retry = button(root, t("action.retry"))!;
  expect([retry.getAttribute("aria-disabled"), retry.getAttribute("aria-describedby")]).toEqual(["true", CONNECTION_STATUS_ID]);
  act(() => retry.click());
  expect(onIntent).not.toHaveBeenCalled();
  draw({ ...empty, human: { ...empty.human, error } }, onIntent);
  expect(button(root, t("action.retry"))!.hasAttribute("aria-disabled")).toBe(false);
});

// Studio issue 602: the answer is the question's draft. A send, and the wait for the read after its reply, block the
// actions, never the editing; a failure shows under the same draft; there is no held answer, no Try again and no Discard.
it.each([["sending", { sending: "answer" as const }, false], ["waiting for the read that decides it", { waiting: true as const }, true]] as const)(
  "shows the question's draft, blocks only its actions while %s, and shows a failure under the same draft", (_, blocking, reading) => {
  const onIntent = vi.fn(), editDraft = vi.fn(() => true);
  const view = { ...empty, human: { ...humanPage([question]), loading: reading }, local: visible({}, question.id), editDraft, drafts: new Map([[question.id, { text: "kept draft" }]]) };
  const root = draw({ ...view, actions: new Map([[question.id, blocking]]) }, onIntent);
  const box = root.querySelector("textarea")!;
  expect([box.value, box.disabled]).toEqual(["kept draft", false]);
  act(() => { box.value = "kept draft, changed"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(editDraft.mock.calls).toEqual([[question.id, { text: "kept draft, changed" }]]);
  // The running action only dims the card's buttons: no caption under each, nothing moves (Studio issue 624).
  expect(visibleText(root)).not.toContain(t("activity.actionPending"));
  for (const label of [t("inbox.answerResume"), t("work.cancel")]) {
    const action = button(root, label)!;
    expect([action.getAttribute("aria-disabled"), action.getAttribute("aria-busy"), accessibleDescription(action)]).toEqual(["true", "true", t("activity.actionPending")]);
    act(() => action.click());
  }
  expect(onIntent).not.toHaveBeenCalled();
  const failed = { kind: "unconfirmed", diagnosticText: "Synthetic unknown outcome" } as const;
  draw({ ...view, actions: new Map([[question.id, { failure: { action: "answer" as const, error: failed } }]]) }, onIntent);
  expect(root.querySelector("textarea")).toBe(box);
  expect(box.value).toBe("kept draft");
  expect(root.querySelector('.q [role="alert"]')?.textContent).toBe(t("inbox.answerNotAccepted"));
  expect(button(root, t("inbox.answerResume"))!.hasAttribute("aria-disabled")).toBe(false);
  for (const gone of [t("composer.discard"), t("composer.checkReceipt")]) expect(button(root, gone)).toBeUndefined();
});

// Studio issue 625: what one press proves. While the read after it runs nothing is said; once that read leaves the
// question open, Core holds no reply for it: one sentence, whatever the failure was, never Core's or the link's words.
// Only a too long answer is said, because the person can act on it.
it.each([
  ["answer", { kind: "unconfirmed", diagnosticText: "connection lost after sending; the mutation may have been applied" }, "inbox.answerNotAccepted"],
  ["answer", { kind: "owner", code: "invalid_state", diagnosticText: "Core is shutting down" }, "inbox.answerNotAccepted"],
  ["decline", { kind: "owner", code: "busy", diagnosticText: "capacity" }, "inbox.answerNotAccepted"],
  ["answer", { kind: "owner", code: "input_limit", diagnosticText: "reply text exceeds the limit" }, "inbox.answerTooLong"],
  ["withdraw", { kind: "unconfirmed", diagnosticText: "connection lost after sending; the mutation may have been applied" }, "inbox.withdrawNotAccepted"],
  ["withdraw", { kind: "invalid_response", diagnosticText: "already_admitted" }, "inbox.withdrawNotAccepted"],
] as const)("says nothing during the wait after a failed %s, then only what is known (%j)", (action, error, key) => {
  const view = { ...empty, human: humanPage([question]), local: visible({}, question.id), editDraft: () => true, drafts: new Map([[question.id, { text: "kept draft" }]]) };
  const root = draw({ ...view, actions: new Map([[question.id, { waiting: true as const, failure: { action, error } }]]) }, vi.fn());
  expect(root.querySelector('.q [role="alert"]')).toBeNull();
  draw({ ...view, actions: new Map([[question.id, { failure: { action, error } }]]) }, vi.fn());
  expect(root.querySelector('.q [role="alert"]')?.textContent).toBe(t(key));
  expect(root.textContent).not.toContain(error.diagnosticText);
});

// Studio issue 602, decision 8028744707 point 4: a waiting question whose deciding read is not running gives the true
// reason, never "current action": the lost connection, then the list's failure.
it("names the connection or the list's failure, not the current action, on a waiting question with no read running", () => {
  const view = { ...empty, local: visible({}, question.id), actions: new Map([[question.id, { waiting: true as const }]]),
    editDraft: () => true, drafts: new Map([[question.id, { text: "kept draft" }]]) };
  const failed = draw({ ...view, human: { ...humanPage([question]), error } });
  const answer = () => button(failed, t("inbox.answerResume"))!;
  expect(answer().getAttribute("aria-disabled")).toBe("true");
  expect(failed.textContent).not.toContain(t("activity.actionPending"));
  expect(failed.querySelector(`[id="${answer().getAttribute("aria-describedby")}"]`)?.textContent).toContain(t("section.namedStale", { subject: t("inbox.readQuestions") }));
  draw({ ...view, human: { ...humanPage([question]), connected: false } });
  expect(answer().getAttribute("aria-describedby")).toBe(CONNECTION_STATUS_ID);
  expect(failed.textContent).not.toContain(t("activity.actionPending"));
});

// Show more after a failed read waits for the list's Retry, named by that failure (decision 8028885890 point 2).
it("blocks Show more by the list's failure", () => {
  const root = draw({ ...empty, human: { ...humanPage([question], false), error, hasMore: true, moreBlocked: "failed" } });
  const more = button(root, t("inbox.more"))!;
  expect(more.getAttribute("aria-disabled")).toBe("true");
  expect(root.querySelector(`[id="${more.getAttribute("aria-describedby")}"]`)?.textContent).toContain(t("section.namedStale", { subject: t("inbox.readQuestions") }));
});

// Decision bdb68b95: an edit refused at the drafts' bound leaves the box as it was, with the line on that card until an
// edit is accepted.
it("keeps the box as it was when the drafts' bound refuses an edit, with the line on its card until one is accepted", () => {
  let room = false;
  const editDraft = vi.fn(() => room);
  const root = draw({ ...empty, human: humanPage([question]), local: visible({}, question.id), editDraft, drafts: new Map() });
  const box = root.querySelector("textarea")!;
  act(() => { box.value = "a"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(box.value).toBe("");
  expect(root.querySelector(".q")!.textContent).toContain(t("inbox.draftCapacity"));
  room = true;
  act(() => { box.value = "a"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.textContent).not.toContain(t("inbox.draftCapacity"));
});

it("keeps typed fields as they were when the drafts' bound refuses an edit", () => {
  const typed = { ...question, answerSchema: { type: "object" as const, properties: { amount: { type: "number" as const }, ok: { type: "boolean" as const }, name: { type: "string" as const } } } };
  const root = draw({ ...empty, human: humanPage([typed]), local: visible({}, typed.id), editDraft: () => false, drafts: new Map() });
  const form = root.querySelector("form")!;
  const edit = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const amount = form.querySelector<HTMLInputElement>("input[type=number]")!, name = form.querySelector<HTMLInputElement>("input[type=text]")!;
  edit(amount, "4"); edit(name, "x");
  act(() => form.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
  expect([amount.value, name.value, form.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked]).toEqual(["", "", false]);
  expect(root.querySelector(".q")!.textContent).toContain(t("inbox.draftCapacity"));
});

it("prefers a picked question, keeps the displayed fallback across reordering, and restores the pick when it returns", () => {
  const picked = visible(step({}, { type: "pick", id: "b" }), "a", "b");
  expect(picked.current).toBe("b");
  const fallback = visible(picked, "c", "a");
  expect(visible(fallback, "a", "c").current).toBe("c");
  expect(visible(fallback, "a", "b", "c").current).toBe("b");
});

it("keeps the pick and the question being answered over an owner change and starts over only for another data directory (Studio issue 590)", () => {
  const picked = visible(step({}, { type: "pick", id: "b" }), "a", "b");
  const disconnected = transition(picked, scopeOf({ state: "unknown" }), "/owner-a", { type: "visible", ids: ["a", "b"] });
  expect(disconnected).toMatchObject({ picked: "b", current: "b" });
  const moved = transition(disconnected, owner, "/owner-b", { type: "visible", ids: ["c", "b"] });
  expect(moved.picked).toBeUndefined();
  expect(moved.current).toBe("c");
});

it("dispatches the selected Cancel from the real view to the pending command sink", () => {
  const sink = { answer: vi.fn(), cancel: vi.fn() };
  const local = visible({}, question.id);
  const root = draw({ ...empty, human: humanPage([question]), local }, vi.fn(intent => {
    if (intent.type === "cancel") void dispatchInboxAction(sink, intent);
  }));
  act(() => button(root, t("work.cancel"))?.click());
  expect(sink.cancel.mock.calls).toEqual([[question.id]]);
  expect(sink.answer).not.toHaveBeenCalled();
});


it("shows the legacy Thread's lower-bound count without inventing an age", () => {
  const legacy = { ...question, id: "legacy", question: "Synthetic legacy question" };
  const published = summary("lead", { awaiting_named_count: 17, awaiting_named_count_exact: false });
  const dated = { ...question, askedAt: "2026-12-05T00:00:00Z" };
  const items = [legacy, dated];
  const root = draw({ ...empty, human: humanPage(items), local: visible({}, legacy.id, dated.id),
    rows: new Map([[published.thread_id, projectThread(published)]]),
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
  const sink = { answer: vi.fn(), cancel: vi.fn() };
  const other = { ...question, id: "other", question: "Other question" };
  const local = visible({}, question.id, other.id);
  const root = draw({ ...empty, human: humanPage([question, other]), local }, vi.fn(intent => {
    if (intent.type === "answer") void dispatchInboxAction(sink, intent);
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

// Studio issue 602: a failed reread of the handed-off question is shown on that question, with Retry, after its card;
// it blocks that question only, and the card is busy only while its read runs.
it("shows a failed handed-off question read on that question, with Retry, and blocks only that question", () => {
  const onIntent = vi.fn();
  const far = { ...question, id: "far", question: "Question far" };
  const item = { id: far.id, threadId: far.threadId, question: far.question, askedAt: undefined };
  const base = { ...empty, human: humanPage([question]), target: far };
  const reading = { ...base, exact: { id: far.id, item, unconfirmed: true as const, reading: true as const }, local: { current: far.id } };
  const root = draw(reading, onIntent);
  const box = root.querySelector("textarea")!;
  act(() => { box.value = "half-written"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  const answer = () => button(root, t("inbox.answerResume"))!;
  const card = () => root.querySelector(".qdetail section.q")!;
  expect(card().getAttribute("aria-busy")).toBe("true");
  expect(answer().getAttribute("aria-disabled")).toBe("true");
  expect(button(root, t("work.cancel"))!.getAttribute("aria-disabled")).toBe("true");
  expect(root.querySelector(".qlist [aria-busy]")).toBeNull();
  draw({ ...reading, exact: { id: far.id, item, unconfirmed: true, error } }, onIntent);
  expect(card().hasAttribute("aria-busy")).toBe(false);
  const failure = root.querySelector(".qdetail section.q ~ .notice, .qdetail section.q + *");
  expect(failure?.textContent).toContain(t("section.namedStale", { subject: t("inbox.readQuestions") }));
  expect(answer().getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(answer().getAttribute("aria-describedby")!)?.textContent).toBe(t("section.namedStale", { subject: t("inbox.readQuestions") }));
  act(() => button(failure!, t("action.retry"))!.click());
  expect(onIntent).toHaveBeenLastCalledWith({ type: "retryHandoff" });
  // Another question stays answerable.
  draw({ ...reading, exact: { id: far.id, item, unconfirmed: true, error }, local: { current: question.id } }, onIntent);
  expect(button(root, t("work.cancel"))!.getAttribute("aria-disabled")).toBeNull();
  expect(root.textContent).not.toContain(t("section.namedStale", { subject: t("inbox.readQuestions") }));
});

it("keeps the same editor, draft and focus when the list takes over a handed-off question (Studio issue 602)", () => {
  const far = { ...question, id: "far", question: "Question far" };
  const item = { id: far.id, threadId: far.threadId, question: far.question, askedAt: undefined };
  const drafts = new Map([[far.id, { text: "half-written" }]]);
  const handed = { ...empty, editDraft: () => true, drafts, human: humanPage([question]), target: far, exact: { id: far.id, item }, local: { current: far.id } };
  const root = draw(handed);
  const box = root.querySelector("textarea")!;
  act(() => box.focus());
  draw({ ...handed, human: humanPage([question, far]), target: undefined, exact: undefined });
  expect(root.querySelector("textarea")).toBe(box);
  expect([box.value, document.activeElement === box]).toEqual(["half-written", true]);
});
