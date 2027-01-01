import { translator } from "../../../ui-core/src/i18n";
// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import { HUMAN_PAGE_LIMIT, HUMAN_RETAINED } from "../../../data/src/human-inbox";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import { WatchClock, watchBaseline, watchReady } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import type { InboxEntry } from "../screens/Inbox";
import { EnrolledInboxFixture } from "./fixtures/enrolled-inbox-view";

/** The state mark in the group heading, by its name (Studio 608). */
const ownerMark = (host: HTMLElement) => host.querySelector(".owner-state [role=img]")?.getAttribute("aria-label") ?? undefined;

it("updates only the enrolled Inbox after a retention-only reconcile, allows picking during a reread, and stops on denial", async () => {
  const endpoint = "https://remote.example";
  const reserve = () => {
    type Release = (reply: unknown) => void;
    let arrive!: (value: { release: Release; signal?: AbortSignal }) => void;
    let admitted = false;
    const arrival = new Promise<{ release: Release; signal?: AbortSignal }>(resolve => { arrive = resolve; });
    return { arrival, admit: (signal?: AbortSignal) => {
      if (admitted) throw new Error("Reserved request was already admitted");
      admitted = true;
      return new Promise<unknown>(release => arrive({ release, signal }));
    } };
  };
  const firstChanges = reserve(), change = reserve(), removal = reserve(), idle = reserve(), failure = reserve(), denial = reserve();
  const changes = new Map([[undefined, firstChanges], ["baseline", change], ["next", removal], ["removed", idle]]);
  const firstQuestions = reserve(), revisedQuestions = reserve(), removalQuestions = reserve(), warmQuestions = reserve(), recoveryQuestions = reserve();
  let questions = firstQuestions;
  const denials = new Set<(owner: string) => void>();
  const request: EnrolledRequest = async (path, body, signal) => {
    const { cursor } = body as { cursor?: string };
    if (path === "changes") return changes.get(cursor)?.admit(signal);
    if (path === "questions" && cursor === undefined) return questions.admit(signal);
  };
  request.watchDenial = notify => { denials.add(notify); return () => { denials.delete(notify); }; };
  const clock = new WatchClock();
  const owners = new OwnerSwitch(new RetainedBudget(), request, clock);
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), owners.request, owner => { for (const notify of denials) notify(owner); }, () => "");
  const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
  const reply = (items: unknown[]) => ({ owner: endpoint, state: "ready", result: {
    grant: "a".repeat(64), instance: "remote-instance", epoch: "remote-instance.1", items, next_cursor: null,
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const published = signalArrival(() => answers.state.value?.items.some(row => row.message_id === "question") ? true : undefined);
  try {
    const t = translator("en");
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} />, host); });
    const label = `Inbox on ${new URL(endpoint).host}`;
    // The band is named by its visible text; aria-expanded carries the state (Studio 559).
    const toggle = () => [...host.querySelectorAll("button")].find(button => {
      const name = buttonAccessibleName(button);
      return name === label || name.startsWith(`${label}, `);
    })!;
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle().click(); });
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      (await firstChanges.arrival).release(watchReady(endpoint));
      (await firstQuestions.arrival).release(reply([]));
    });
    questions = revisedQuestions;
    await act(async () => {
      (await change.arrival).release(ready({ cursor: "next", reset: false, reconcile: false, thread_ids: ["new-thread"] }));
      (await revisedQuestions.arrival).release(reply([{ thread_id: "new-thread", message_id: "question", excerpt: "Question from remote", text_answer: true }]));
      await published.promise;
    });
    expect(host.textContent).toContain("Question from remote");
    questions = removalQuestions;
    await act(async () => {
      (await removal.arrival).release(ready({ cursor: "removed", reset: false, reconcile: true, thread_ids: [] }));
      await removalQuestions.arrival;
    });
    const namedButton = (name: string) => [...host.querySelectorAll("button")].find(button => buttonAccessibleName(button) === name);
    const editor = () => [...host.querySelectorAll("textarea")].find(field =>
      [...(field.labels ?? [])].some(label => label.textContent === t("inbox.answer")));
    const pickQuestion = [...host.querySelectorAll("button")].find(button =>
      buttonAccessibleName(button).startsWith(t("inbox.titleUnavailable")) && buttonAccessibleName(button).endsWith("Question from remote"));
    await act(async () => { pickQuestion!.click(); });
    expect(editor()).toBeDefined();
    await act(async () => {
      editor()!.value = "Draft";
      editor()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(editor()?.value).toBe("Draft");
    // Blocked during the reread: focusable and declining, like every blocked QuestionCard action (Studio issue 590).
    expect(namedButton(t("inbox.answerResume"))?.getAttribute("aria-disabled")).toBe("true");
    const retained = { thread_id: "new-thread", message_id: "other-question", excerpt: "Retained question", text_answer: true };
    const removed = domPublication(host, () => host.textContent?.includes(retained.excerpt) === true);
    try {
      await act(async () => { (await removalQuestions.arrival).release(reply([retained])); });
      await removed.promise;
      expect(editor()).toBeUndefined();
      expect(host.textContent).not.toContain("Question from remote");
    } finally { removed.dispose(); }
    const idleWait = await idle.arrival;
    const stopped = new Promise<void>(resolve => idleWait.signal!.addEventListener("abort", () => resolve(), { once: true }));
    await act(async () => { toggle().click(); });
    await stopped;
    await act(async () => { idleWait.release(undefined); });
    expect(host.textContent).not.toContain(retained.excerpt);

    changes.set("removed", failure);
    questions = warmQuestions;
    await act(async () => { toggle().click(); });
    expect((await failure.arrival).signal?.aborted).toBe(false);
    expect(host.textContent).toContain(retained.excerpt);
    expect(ownerMark(host)).not.toBe("Unavailable");
    const warmedQuestion = { ...retained, message_id: "warm-question", excerpt: "Accepted after reopening" };
    const warmedButton = () => [...host.querySelectorAll("button")].find(button =>
      buttonAccessibleName(button).endsWith(warmedQuestion.excerpt));
    const warmed = domPublication(host, () => host.textContent?.includes(warmedQuestion.excerpt) === true);
    try {
      await act(async () => { (await warmQuestions.arrival).release(reply([warmedQuestion])); });
      await warmed.promise;
      expect(host.textContent).not.toContain(retained.excerpt);
    } finally { warmed.dispose(); }
    const unavailable = domPublication(host, () => ownerMark(host) === "Unavailable");
    try {
      await act(async () => { (await failure.arrival).release(undefined); });
      await unavailable.promise;
      expect(ownerMark(host)).not.toBe("Sign-in needed");
      expect(host.textContent).toContain(warmedQuestion.excerpt);
      expect(warmedButton()?.getAttribute("aria-disabled")).toBe("true");
    } finally { unavailable.dispose(); }
    const returning = reserve();
    changes.set(undefined, returning);
    changes.set("back", denial);
    questions = recoveryQuestions;
    const recovered = domPublication(host, () => !!warmedButton() && !warmedButton()!.hasAttribute("aria-disabled"));
    try {
      await act(async () => {
        const refresh = namedButton("Refresh")!;
        const headingControls = [...(refresh.closest("header")?.querySelectorAll("button") ?? [])].map(buttonAccessibleName);
        expect(headingControls).toContain(buttonAccessibleName(toggle()));
        clock.fire(1000);
        (await returning.arrival).release(watchReady(endpoint, "back"));
        expect(toggle().getAttribute("aria-expanded")).toBe("true");
        (await recoveryQuestions.arrival).release(reply([warmedQuestion]));
      });
      await recovered.promise;
    } finally { recovered.dispose(); }
    expect(ownerMark(host)).not.toBe("Unavailable");
    const signIn = domPublication(host, () => ownerMark(host) === "Sign-in needed");
    try {
      await act(async () => { (await denial.arrival).release({ owner: endpoint, state: "sign_in_needed" }); });
      await signIn.promise;
      expect(ownerMark(host)).not.toBe("Unavailable");
      expect(host.textContent).not.toContain(warmedQuestion.excerpt);
    } finally { signIn.dispose(); }
  } finally {
    published.dispose();
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});

it("shows a lower-bound question count after the owner reply exhausts local retention", async () => {
  const endpoint = "https://remote.example";
  const pages = new Map(Array.from({ length: Math.ceil(HUMAN_RETAINED / HUMAN_PAGE_LIMIT) }, (_, page) => {
    const cursor = page === 0 ? undefined : `page-${page}`;
    const items = Array.from({ length: Math.min(HUMAN_PAGE_LIMIT, HUMAN_RETAINED - page * HUMAN_PAGE_LIMIT) }, (_, offset) => ({
      thread_id: "remote-thread", message_id: `question-${page}-${offset}`,
      excerpt: `Remote question ${page}-${offset}`, text_answer: true,
    }));
    const reply = { owner: endpoint, state: "ready", result: {
      grant: "a".repeat(64), instance: "remote-instance", epoch: "remote-instance.1", items, next_cursor: `page-${page + 1}`,
    } };
    let admit!: () => void;
    const admitted = new Promise<void>(resolve => { admit = resolve; });
    let release!: (value: typeof reply) => void;
    const response = new Promise<typeof reply>(resolve => { release = resolve; });
    return [cursor, { admitted, admit, response, release: () => release(reply), witness: items[items.length - 1]!.excerpt }] as const;
  }));
  const request: EnrolledRequest = async (path, body, signal) => {
    if (path === "changes") return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
    if (path !== "questions") return;
    const page = pages.get((body as { cursor?: string }).cursor);
    if (!page) throw new Error("Unexpected enrolled question continuation");
    page.admit();
    return page.response;
  };
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), owners.request, () => {}, () => "");
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const label = `Inbox on ${new URL(endpoint).host}`;
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
  const lowerBoundName = (n: number) => {
    const questions = n.toLocaleString("en");
    return `${label}, ${t("org.bandCountMinimum", { value: questions })}`;
  };
  try {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} />, host); });
    const absentTitle = t("inbox.titleUnavailable");
    for (const [cursor, page] of pages) {
      const trigger = button(cursor === undefined ? label : "Show more questions");
      expect(trigger).toBeDefined();
      const publication = domPublication(host, () => [...host.querySelectorAll("button")]
        .some(row => {
          const name = buttonAccessibleName(row);
          return name.startsWith(absentTitle) && name.slice(absentTitle.length).trim() === page.witness;
        }));
      try {
        await act(async () => { trigger!.click(); });
        await page.admitted;
        await act(async () => { page.release(); });
        await publication.promise;
      } finally { publication.dispose(); }
    }
    expect(button(lowerBoundName(HUMAN_RETAINED))).toBeDefined();
    expect(button("Show more questions")).toBeUndefined();
  } finally {
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});


it("withdraws the retained Inbox count when the enrolled owner changes while folded", async () => {
  const endpoint = "https://remote.example";
  const replacement = "https://next.example";
  const reply = { owner: endpoint, state: "ready", result: {
    grant: "a".repeat(64), instance: "remote-instance", epoch: "remote-instance.1", next_cursor: null,
    items: [{ thread_id: "remote-thread", message_id: "remote-question", excerpt: "Remote question", text_answer: true }],
  } };
  let admit!: () => void;
  const admitted = new Promise<void>(resolve => { admit = resolve; });
  let release!: (value: typeof reply) => void;
  const response = new Promise<typeof reply>(resolve => { release = resolve; });
  const request: EnrolledRequest = async (path, body, signal) => {
    if (path === "changes") return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
    if (path !== "questions" || (body as { cursor?: string }).cursor !== undefined) throw new Error("Unexpected enrolled read");
    admit();
    return response;
  };
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const answers = new EnrolledAnswers(() => owners.remote.value, () => owners.session.value?.data,
    () => { const owner = owners.remote.peek(); if (owner) owners.enableAwaiting(owner); }, owners.request, () => {}, () => "");
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const label = (owner: string) => `Inbox on ${new URL(owner).host}`;
  const expand = (owner: string) => label(owner);
  const collapse = label(endpoint);
  const count = "1";
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
  try {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} />, host); });
    const publication = domPublication(host, () => button(`${collapse}, ${count}`)?.getAttribute("aria-expanded") === "true");
    try {
      await act(async () => { button(expand(endpoint))!.click(); });
      await admitted;
      await act(async () => { release(reply); });
      await publication.promise;
    } finally { publication.dispose(); }
    await act(async () => { button(`${collapse}, ${count}`)!.click(); });
    expect(button(`${expand(endpoint)}, ${count}`)?.getAttribute("aria-expanded")).toBe("false");

    // The old session still holds its cooled cut while the live owner changes.
    await act(async () => { owners.remote.value = Object.freeze({ endpoint: replacement }); });
    expect(button(expand(replacement))?.getAttribute("aria-expanded")).toBe("false");
    expect(button(`${expand(replacement)}, ${count}`)).toBeUndefined();
  } finally {
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});

type Wait = { path: string; body: { cursor?: string; named?: { grant: string; fence?: { page_cursor: string; unit_cursor?: string } } }; resolve: (reply: unknown) => void };

/** One enrolled owner whose wait requests and question reads the test releases one by one. */
async function namedEnrolledOwner(seed: readonly Record<string, unknown>[], budget = new RetainedBudget()) {
  const endpoint = "https://remote.example";
  const grant = "b".repeat(64), instance = "issuer", epoch = "issuer.1";
  const waits: Wait[] = [];
  const watchers = new Set<() => void>();
  let reads = 0;
  let replacement: (() => Promise<unknown>) | undefined;
  let publishedRead: (() => void) | undefined;
  const nextQuestionsRead = () => new Promise<void>(resolve => { publishedRead = resolve; });
  const request: EnrolledRequest = async (path, raw) => {
    const body = raw as Wait["body"];
    if (path === "questions") {
      const offset = body.cursor === undefined ? 0 : Number(body.cursor.slice("page-".length)) * HUMAN_PAGE_LIMIT;
      reads++;
      publishedRead?.();
      publishedRead = undefined;
      if (replacement) return replacement();
      const end = offset + HUMAN_PAGE_LIMIT;
      return { owner: endpoint, state: "ready", result: { grant, instance, epoch, items: seed.slice(offset, end),
        next_cursor: end < seed.length ? `page-${end / HUMAN_PAGE_LIMIT}` : null, ...(offset === 0 && { change_cursor: "page-fence" }) } };
    }
    if (path === "changes" || path === "question-changes") {
      return new Promise(resolve => { waits.push({ path, body, resolve }); for (const notify of watchers) notify(); });
    }
    if (path === "answer") return new Promise(resolve => { answer = resolve; });
    return new Promise(() => {});
  };
  let answer: (reply: unknown) => void;
  /** The next unanswered wait request; it must satisfy `expectation`. */
  const nextWait = (expectation: (wait: Wait) => boolean) => new Promise<Wait>((resolve, reject) => {
    const take = () => {
      const wait = waits.shift();
      if (!wait) return false;
      watchers.delete(take);
      if (expectation(wait)) resolve(wait); else reject(new Error(`Unexpected wait ${JSON.stringify(wait)}`));
      return true;
    };
    if (!take()) watchers.add(take);
  });
  const ready = (cursor: string, named?: object) => ({ owner: endpoint, state: "ready", page: { cursor, reset: false, reconcile: false, thread_ids: [], named } });
  const owners = new OwnerSwitch(budget, request, new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), owners.request, () => {}, () => "");
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const label = `Inbox on ${new URL(endpoint).host}`;
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
  const named = (extra: object) => ({ grant, instance, epoch, gap: false, facts: [], ...extra });
  /** Open the section, accept the first page and join it on the named wait. */
  const open = async () => {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} />, host); });
    const visible = signalArrival(() => answers.state.value?.items.length ? true : undefined);
    try {
      await act(async () => { button(label)!.click(); });
      const first = await nextWait(wait => wait.path === "changes" && wait.body.cursor === undefined);
      await act(async () => { first.resolve(ready("ordinary")); });
      await visible.promise;
    } finally { visible.dispose(); }
    const ordinary = await nextWait(wait => wait.body.cursor === "ordinary");
    await act(async () => { ordinary.resolve(ready("joining")); });
    const join = await nextWait(wait => wait.body.cursor === "joining" && wait.body.named?.fence?.page_cursor === "page-fence");
    await act(async () => { join.resolve(ready("joined", named({ fence: { position: "at", coverage: "covered" } }))); });
  };
  const close = async () => { await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); }); host.remove(); };
  return { answers, owners, endpoint, grant, answered: (result: string) => answer({ owner: endpoint, state: "ready", result }), host, t, label, button, nextWait, ready, named, open, close, nextQuestionsRead, replaceQuestions: (next: typeof replacement) => { replacement = next; }, reads: () => reads };
}

const namedQuestion = (i: number) => ({ thread_id: "asking-thread", message_id: `seed-${i}`, excerpt: `Prior question ${i}`, text_answer: true,
  order_key: ["2026-12-13T01:00:00Z", String(i).padStart(3, "0")] });

it("opens another Core's question alone at phone width, for its own grant only, and takes its accepted answer also after it closed", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0), namedQuestion(1)]);
  const clear = vi.fn(), leave = vi.fn();
  const entry = (grant: string, messageId: string): InboxEntry => ({ narrow: true, question: undefined, row: { messageId, endpoint: owner.endpoint, grant }, fromList: { list: owner.endpoint, id: messageId },
    visit: { grant }, show() {}, leave, clear });
  const show = (grant: string, messageId: string) => act(async () => { render(<EnrolledInboxFixture answers={owner.answers} owners={owner.owners} t={owner.t} entry={entry(grant, messageId)} />, owner.host); });
  const field = () => owner.host.querySelector("textarea");
  try {
    await owner.open();
    const shown = domPublication(owner.host, () => !!field());
    try { await show(owner.grant, "seed-0"); await shown.promise; } finally { shown.dispose(); }
    expect(owner.button("Back to Inbox")).toBeDefined();
    expect(owner.host.textContent).toContain("Prior question 0");
    expect(owner.host.textContent).not.toContain("Prior question 1");
    await act(async () => { field()!.value = "Yes."; field()!.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { owner.button(owner.t("inbox.answerResume"))!.click(); });
    const change = await owner.nextWait(wait => wait.body.cursor === "joined");
    const gone = domPublication(owner.host, () => !!owner.host.textContent?.includes(owner.t("panel.requestUnavailable")));
    try {
      await act(async () => { change.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "replied", message_id: "seed-0" }] }))); });
      await gone.promise;
    } finally { gone.dispose(); }
    expect(owner.host.textContent).not.toContain("Prior question 1");
    expect(leave).not.toHaveBeenCalled();
    await act(async () => { owner.answered("answered"); });
    await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
    expect(clear).not.toHaveBeenCalled();
    await show("c".repeat(64), "seed-1");
    expect(clear).toHaveBeenCalled();
    expect(owner.button("Back to Inbox")).toBeUndefined();
    expect(owner.host.textContent).toContain("Prior question 1");
  } finally { await owner.close(); }
});

it("ends a send whose question closed when its grant goes, also when the same grant comes back before the reply", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0)]);
  const reads = async (grant: string) => {
    const arrived = signalArrival(() => owner.answers.state.value?.header?.grant === grant && !owner.answers.state.value.loading ? true : undefined);
    try { await act(async () => { owner.answers.refresh(); await arrived.promise; }); } finally { arrived.dispose(); }
  };
  try {
    await owner.open();
    owner.answers.pick("seed-0");
    owner.answers.edit("Yes.");
    const sent = owner.answers.send();
    const change = await owner.nextWait(wait => wait.body.cursor === "joined");
    const closed = domPublication(owner.host, () => !owner.host.textContent?.includes("Prior question 0"));
    try {
      await act(async () => { change.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "replied", message_id: "seed-0" }] }))); });
      await closed.promise;
    } finally { closed.dispose(); }
    owner.replaceQuestions(async () => ({ owner: owner.endpoint, state: "ready", result: { grant: "c".repeat(64), instance: "issuer", epoch: "issuer.1", items: [], next_cursor: null } }));
    await reads("c".repeat(64));
    owner.replaceQuestions(undefined);
    await reads(owner.grant);
    owner.answered("answered");
    expect(await sent).toBe(false);
  } finally { await owner.close(); }
});

it("keeps another Core's question while its list is partial or failed, and reads that list again from the same screen", async () => {
  const owner = await namedEnrolledOwner(Array.from({ length: HUMAN_PAGE_LIMIT + 1 }, (_, i) => namedQuestion(i)));
  const clear = vi.fn(), last = `seed-${HUMAN_PAGE_LIMIT}`;
  const entry: InboxEntry = { narrow: true, question: undefined, row: { messageId: last, endpoint: owner.endpoint, grant: owner.grant }, fromList: undefined,
    visit: {}, show() {}, leave() {}, clear };
  const until = async (predicate: () => boolean, action: () => void) => {
    const shown = domPublication(owner.host, predicate);
    try { await act(async () => { action(); }); await shown.promise; } finally { shown.dispose(); }
  };
  const says = (words: string) => !!owner.host.textContent?.includes(words);
  const show = () => render(<EnrolledInboxFixture answers={owner.answers} owners={owner.owners} t={owner.t} entry={entry} />, owner.host);
  try {
    await owner.open();
    await until(() => says(owner.t("panel.partial")), show);
    owner.replaceQuestions(async () => ({ owner: owner.endpoint, state: "unavailable" }));
    await until(() => says(owner.t("owners.unavailable")) && owner.button("Retry")?.getAttribute("aria-disabled") !== "true", () => owner.answers.refresh());
    expect([!!owner.button("Back to Inbox"), says(owner.label)]).toEqual([true, true]);
    owner.replaceQuestions(undefined);
    await until(() => says(owner.t("panel.partial")) && !owner.button("Retry"), () => owner.button("Retry")!.click());
    await until(() => says(`Prior question ${HUMAN_PAGE_LIMIT}`), () => owner.button(owner.t("inbox.more"))!.click());
    expect(clear).not.toHaveBeenCalled();
  } finally { await owner.close(); }
});

it("says that another Core's question is loading, not unavailable, until that Core first answers", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0)]);
  const entry: InboxEntry = { narrow: true, question: undefined, row: { messageId: "seed-0", endpoint: owner.endpoint, grant: owner.grant }, fromList: undefined,
    visit: {}, show() {}, leave() {}, clear() {} };
  try {
    await act(async () => { render(<EnrolledInboxFixture answers={owner.answers} owners={owner.owners} t={owner.t} entry={entry} />, owner.host); });
    expect(owner.host.querySelector(".qdetail")!.textContent).toContain(owner.t("common.loading"));
    expect(owner.host.textContent).not.toContain(owner.t("owners.unavailable"));
  } finally { await owner.close(); }
});

it("applies an enrolled answer-grant withdrawal without rereading questions", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0)]);
  try {
    await owner.open();
    owner.answers.pick("seed-0");
    expect(owner.answers.edit("Typed before closure")).toBe(true);
    expect(owner.answers.draft.peek()).toBe("Typed before closure");
    const before = owner.reads();
    const wait = await owner.nextWait(wait => wait.body.cursor === "joined");
    const publication = domPublication(owner.host, () => !owner.host.textContent?.includes("Prior question 0"));
    try {
      await act(async () => { wait.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "replied", message_id: "seed-0" }] }))); });
      await publication.promise;
    } finally { publication.dispose(); }
    expect(owner.host.textContent).not.toContain("Prior question 0");
    expect(owner.reads()).toBe(before);
    expect(owner.answers.draft.peek()).toBe("");
  } finally { await owner.close(); }
});

it("admits a newer enrolled ask into a capped cut without changing its continuation or exactness", async () => {
  const seed = Array.from({ length: HUMAN_RETAINED + HUMAN_PAGE_LIMIT }, (_, i) => namedQuestion(i));
  const owner = await namedEnrolledOwner(seed, new RetainedBudget(0));
  const { button, t, label } = owner;
  const lowerBound = (n: number) => `${label}, ${t("org.bandCountMinimum", { value: n.toLocaleString("en") })}`;
  try {
    await owner.open();
    for (let count = HUMAN_PAGE_LIMIT; count < HUMAN_RETAINED; count += HUMAN_PAGE_LIMIT) {
      const loaded = signalArrival(() => owner.answers.state.value?.items.some(item => item.message_id === `seed-${count}`) ? true : undefined);
      try {
        await act(async () => { button("Show more questions")!.click(); });
        await loaded.promise;
      } finally { loaded.dispose(); }
    }
    expect(button(lowerBound(HUMAN_RETAINED))).toBeDefined();
    expect(button("Show more questions")).toBeUndefined();
    const reads = owner.reads();
    // Newest key: it belongs past the unread continuation, yet the mounted cut admits it.
    const asked = { ...namedQuestion(999), message_id: "named-new", excerpt: "Newest committed question", order_key: ["2026-12-14T00:00:00Z", "receipt-new"] };
    const wait = await owner.nextWait(wait => wait.body.cursor === "joined");
    const publication = domPublication(owner.host, () => !!owner.host.textContent?.includes(asked.excerpt));
    try {
      await act(async () => { wait.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "pending", message_id: asked.message_id, row: asked }] }))); });
      await publication.promise;
    } finally { publication.dispose(); }
    expect(button(lowerBound(HUMAN_RETAINED + 1))).toBeDefined();
    expect(button("Show more questions")).toBeUndefined();
    expect(owner.host.textContent).toContain("Prior question 0");
    expect(owner.host.textContent).toContain(`Prior question ${HUMAN_RETAINED - 1}`);
    expect(owner.reads()).toBe(reads);
  } finally { await owner.close(); }
});

it("enables Send for a recovered draft when the live watch adds its question to the accepted cut", async () => {
  const question = namedQuestion(0), other = namedQuestion(1);
  const owner = await namedEnrolledOwner([question, other]);
  const identity = { instance: "new", epoch: "new.1" };
  const page = (items: object[], next_cursor: string | null = null) => ({ owner: "https://remote.example", state: "ready", result: {
    grant: "b".repeat(64), ...identity, items, next_cursor, change_cursor: "restart-fence",
  } });
  try {
    await owner.open();
    owner.answers.pick("seed-0");
    expect(owner.answers.edit("typed before restart")).toBe(true);
    const pending = await owner.nextWait(wait => wait.body.cursor === "joined");
    owner.replaceQuestions(async () => page([other], "next"));
    const accepted = signalArrival(() => owner.answers.state.value?.header?.instance === "new" ? true : undefined);
    try { await act(async () => { owner.answers.refresh(); await accepted.promise; }); }
    finally { accepted.dispose(); }
    expect(owner.answers.canSend.peek()).toBe(false);
    // Complete the already-issued wait, then join the replacement instance's page.
    await act(async () => { pending.resolve(owner.ready("resume", owner.named(identity))); });
    const join = await owner.nextWait(wait => wait.body.cursor === "resume" && wait.body.named?.fence?.page_cursor === "restart-fence");
    const shown = domPublication(owner.host, () => !!owner.host.textContent?.includes(question.excerpt));
    try {
      await act(async () => { join.resolve(owner.ready("restored", owner.named({ ...identity, fence: { position: "at", coverage: "covered" },
        unit_cursor: "unit", facts: [{ disposition: "pending", message_id: question.message_id, row: question }] }))); });
      await shown.promise;
    } finally { shown.dispose(); }
    await act(async () => { owner.answers.pick(question.message_id); });
    expect([owner.answers.draft.peek(), owner.answers.canSend.peek()]).toEqual(["typed before restart", true]);
  } finally { await owner.close(); }
});

it("rejoins a repaired enrolled first page that returns the same fence", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0), namedQuestion(1)]);
  try {
    await owner.open();
    const reads = owner.reads();
    const repair = { ...namedQuestion(0), excerpt: "Repaired question" };
    owner.replaceQuestions(async () => ({ owner: "https://remote.example", state: "ready", result: {
      grant: "b".repeat(64), instance: "issuer", epoch: "issuer.1", items: [repair, namedQuestion(1)], next_cursor: null, change_cursor: "page-fence",
    } }));
    const gap = await owner.nextWait(wait => wait.body.cursor === "joined");
    const publication = domPublication(owner.host, () => !!owner.host.textContent?.includes(repair.excerpt));
    try {
      await act(async () => { gap.resolve(owner.ready("gap", owner.named({ gap: true }))); });
      await publication.promise;
    } finally { publication.dispose(); }
    // The already-issued ordinary cut advances once after the repaired page is visibly accepted.
    const unfenced = await owner.nextWait(wait => wait.body.cursor === "gap" && !wait.body.named?.fence);
    await act(async () => { unfenced.resolve(owner.ready("repair-cut", owner.named({}))); });
    const join = await owner.nextWait(wait => wait.body.cursor === "repair-cut" && wait.body.named?.fence?.page_cursor === "page-fence");
    expect(join.body.named?.fence).toEqual({ page_cursor: "page-fence" });
    expect(owner.reads()).toBe(reads + 1);
    await act(async () => { join.resolve(owner.ready("rejoined", owner.named({ fence: { position: "before", coverage: "covered" } }))); });
    const change = await owner.nextWait(wait => wait.body.cursor === "rejoined");
    const withdrawal = domPublication(owner.host, () => !owner.host.textContent?.includes("Prior question 1"));
    try {
      await act(async () => { change.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "replied", message_id: "seed-1" }] }))); });
      await withdrawal.promise;
    } finally { withdrawal.dispose(); }
    expect(owner.host.textContent).toContain(repair.excerpt);
    expect(owner.host.textContent).not.toContain("Prior question 1");
    expect(owner.reads()).toBe(reads + 1);
  } finally { await owner.close(); }
});


it("keeps the committed ask when an overlapping enrolled refresh fails", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0)]);
  try {
    await owner.open();
    const reads = owner.reads();
    const wait = await owner.nextWait(wait => wait.body.cursor === "joined");
    let fail!: (value: unknown) => void;
    owner.replaceQuestions(() => new Promise(resolve => { fail = resolve; }));
    const requested = owner.nextQuestionsRead();
    await act(async () => { owner.button("Refresh")!.click(); });
    await requested;
    const ask = { ...namedQuestion(1), excerpt: "Committed during refresh" };
    await act(async () => { wait.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "pending", message_id: ask.message_id, row: ask }] }))); });
    await owner.nextWait(wait => wait.body.cursor === "after");
    const failed = domPublication(owner.host, () => ownerMark(owner.host) === "Unavailable");
    try {
      await act(async () => { fail({ owner: "https://remote.example", state: "unavailable" }); });
      await failed.promise;
    } finally { failed.dispose(); }
    expect(owner.host.textContent).toContain("Prior question 0");
    expect(owner.host.textContent).toContain(ask.excerpt);
    expect(owner.reads()).toBe(reads + 1);
  } finally { await owner.close(); }
});


it("holds focus and the caret across a same-grant restart, then restores the local question when the enrolled one closes", async () => {
  const endpoint = "https://remote.example";
  const question = { thread_id: "same-thread", message_id: "q", excerpt: "Enrolled question", text_answer: true };
  const localQuestion = { id: "q", threadId: "same-thread", question: "Local question", askedAt: undefined, recipient: "human", sender: undefined };
  const page = (instance: string, items: unknown[], grant = "a") => ({ owner: endpoint, state: "ready", result: {
    grant: grant.repeat(64), instance, epoch: `${instance}.1`, items, next_cursor: null } });
  const next = page("first", [question]);
  let reads = 0, finish: ((value: unknown) => void) | undefined;
  const request = watchBaseline(endpoint, async (path, _args, signal) => {
    if (path === "questions") {
      reads++;
      return finish === undefined && reads === 1 ? next : new Promise(resolve => { finish = resolve; });
    }
    return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
  });
  const owners = new OwnerSwitch(new RetainedBudget(), request, new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), owners.request, () => {}, () => "nonce");
  const t = translator("en"), host = document.body.appendChild(document.createElement("div"));
  const current = () => [...host.querySelectorAll('.qitem[aria-current="true"]')].map(el => el.textContent);
  const detail = () => host.querySelector(".qdetail");
  const buttons = () => [...host.querySelectorAll("button")];
  const row = () => buttons().find(b => b.textContent?.endsWith(question.excerpt));
  const pick = async () => {
    const shown = domPublication(host, () => !!row());
    try { await shown.promise; await act(async () => { row()!.click(); }); } finally { shown.dispose(); }
  };
  const refresh = () => buttons().find(b => buttonAccessibleName(b) === "Refresh")!;
  try {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} localQuestion={localQuestion} />, host); });
    expect(detail()?.textContent).toContain(localQuestion.question);
    await act(async () => { buttons().find(b => buttonAccessibleName(b) === "Inbox on remote.example")!.click(); });
    await signalArrival(() => answers.state.value?.header?.instance === "first" ? true : undefined).promise;
    await pick();
    expect(current()).toEqual([expect.stringContaining(question.excerpt)]);
    const editor = detail()!.querySelector("textarea")!;
    await act(async () => {
      editor.focus(); editor.value = "partial answer";
      editor.dispatchEvent(new Event("input", { bubbles: true })); editor.setSelectionRange(4, 4);
      refresh().click();
    });
    expect(refresh().getAttribute("aria-disabled")).toBe("true");
    await act(async () => { refresh().click(); });
    expect(reads).toBe(2);
    expect(detail()?.textContent).toContain(question.excerpt);
    expect(detail()?.querySelector("textarea")).toBe(editor);
    const restarted = signalArrival(() => answers.state.value?.header?.instance === "restart" ? true : undefined);
    await act(async () => { finish!(page("restart", [question])); await restarted.promise; });
    expect(detail()?.querySelector("textarea")).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect([editor.value, editor.selectionStart, editor.selectionEnd]).toEqual(["partial answer", 4, 4]);
    await act(async () => { refresh().click(); });
    const closed = signalArrival(() => answers.state.value?.header?.instance === "closed" ? true : undefined);
    await act(async () => { finish!(page("closed", [])); await closed.promise; });
    expect(detail()?.textContent).toContain(localQuestion.question);
    expect(current()).toEqual([expect.stringContaining(localQuestion.question)]);
    await act(async () => { refresh().click(); });
    const changed = signalArrival(() => answers.state.value?.header?.grant === "b".repeat(64) ? true : undefined);
    await act(async () => { finish!(page("new-grant", [question], "b")); await changed.promise; });
    await pick();
    expect(detail()?.querySelector("textarea")?.value).toBe("");
  } finally {
    await act(async () => { render(null, host); });
    host.remove(); owners.session.peek()?.data.retireReadOwner();
  }
});


it("keeps this Studio's first read, failure and Retry visible with another Studio configured", async () => {
  const endpoint = "https://remote.example";
  const request: EnrolledRequest = async () => { throw new Error("The folded group must not read"); };
  const owners = new OwnerSwitch(new RetainedBudget(), request, new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "nonce");
  const t = translator("en"), host = document.body.appendChild(document.createElement("div")), onIntent = vi.fn();
  const draw = async (human?: Parameters<typeof EnrolledInboxFixture>[0]["human"]) => {
    await act(async () => { render(<EnrolledInboxFixture answers={answers} owners={owners} t={t} human={human} onIntent={onIntent} />, host); });
  };
  try {
    await draw({ loaded: false, loading: true, canAct: false, count: undefined });
    expect(host.querySelector(`[aria-label="${t("inbox.loadingQuestions")}"]`)).not.toBeNull();
    await draw({ loaded: false, canAct: false, count: undefined, error: { kind: "owner", code: "synthetic", diagnosticText: "Local read failed" } });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't read this.");
    await act(async () => { [...host.querySelectorAll("button")].find(b => buttonAccessibleName(b) === t("action.retry"))!.click(); });
    expect(onIntent).toHaveBeenCalledWith({ type: "retryHuman" });
    await draw();
    expect(host.textContent).not.toContain(t("inbox.emptyTitle"));
    expect(host.textContent).toContain("Inbox on remote.example");
  } finally {
    await act(async () => { render(null, host); });
    host.remove(); owners.follow(null);
  }
});
