import { translator } from "../../../ui-core/src/i18n";
// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import { HUMAN_PAGE_LIMIT, HUMAN_RETAINED } from "../../../data/src/human-inbox";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { EnrolledInbox } from "../screens/EnrolledInbox";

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
  const firstQuestions = reserve(), baselineQuestions = reserve(), revisedQuestions = reserve(), removalQuestions = reserve(), warmQuestions = reserve(), recoveryQuestions = reserve();
  let questions = firstQuestions;
  const denials = new Set<(owner: string) => void>();
  const request: EnrolledRequest = async (path, body, signal) => {
    if (path === "owner") return { owner: endpoint };
    const { cursor } = body as { cursor?: string };
    if (path === "changes") return changes.get(cursor)?.admit(signal);
    if (path === "questions" && cursor === undefined) return questions.admit(signal);
  };
  request.watchDenial = notify => { denials.add(notify); return () => { denials.delete(notify); }; };
  const owners = new OwnerSwitch(new RetainedBudget(), request);
  await owners.discover();
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, owner => { for (const notify of denials) notify(owner); }, () => "");
  const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
  const reply = (items: unknown[]) => ({ owner: endpoint, state: "ready", result: {
    grant: "a".repeat(64), instance: "remote-instance", epoch: "remote-instance.1", items, next_cursor: null,
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const published = signalArrival(() => answers.state.value?.items.some(row => row.message_id === "question") ? true : undefined);
  try {
    const t = translator("en");
    await act(async () => { render(<EnrolledInbox answers={answers} lang="en" t={t} />, host); });
    const label = `Inbox on ${new URL(endpoint).host}`;
    const toggle = (key: "sidebar.expandGroup" | "sidebar.collapseGroup") => {
      const action = t(key, { name: label });
      return [...host.querySelectorAll("button")].find(button => {
        const name = buttonAccessibleName(button);
        return name === action || name.startsWith(`${action}, `);
      })!;
    };
    expect(toggle("sidebar.expandGroup").getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle("sidebar.expandGroup").click(); });
    expect(toggle("sidebar.collapseGroup").getAttribute("aria-expanded")).toBe("true");
    const first = await firstQuestions.arrival;
    questions = baselineQuestions;
    await act(async () => {
      first.release(reply([]));
      (await firstChanges.arrival).release(ready({ cursor: "baseline", reset: false, reconcile: false, thread_ids: [] }));
    });
    const baseline = await baselineQuestions.arrival;
    await act(async () => {
      baseline.release(reply([]));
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
      [...(field.labels ?? [])].some(label => label.textContent === "Answer to remote.example"));
    const pickQuestion = [...host.querySelectorAll("button")].find(button =>
      /^remote\.example\s*Question from remote$/.test(buttonAccessibleName(button)));
    await act(async () => { pickQuestion!.click(); });
    expect(editor()).toBeDefined();
    await act(async () => {
      editor()!.value = "Draft";
      editor()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(editor()?.value).toBe("Draft");
    expect(namedButton("Send answer")?.disabled).toBe(true);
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
    await act(async () => { toggle("sidebar.collapseGroup").click(); });
    await stopped;
    await act(async () => { idleWait.release(undefined); });
    expect(host.textContent).not.toContain(retained.excerpt);

    changes.set("removed", failure);
    questions = warmQuestions;
    await act(async () => { toggle("sidebar.expandGroup").click(); });
    expect((await failure.arrival).signal?.aborted).toBe(false);
    expect(host.textContent).toContain(retained.excerpt);
    expect(host.textContent).not.toContain("Unavailable");
    const warmedQuestion = { ...retained, message_id: "warm-question", excerpt: "Accepted after reopening" };
    const warmedButton = () => [...host.querySelectorAll("button")].find(button =>
      buttonAccessibleName(button).replace(/^remote\.example\s*/, "") === warmedQuestion.excerpt);
    const warmed = domPublication(host, () => host.textContent?.includes(warmedQuestion.excerpt) === true);
    try {
      await act(async () => { (await warmQuestions.arrival).release(reply([warmedQuestion])); });
      await warmed.promise;
      expect(host.textContent).not.toContain(retained.excerpt);
    } finally { warmed.dispose(); }
    const unavailable = domPublication(host, () => host.textContent?.includes("Unavailable") === true);
    try {
      await act(async () => { (await failure.arrival).release(undefined); });
      await unavailable.promise;
      expect(host.textContent).not.toContain("Sign-in needed");
      expect(host.textContent).toContain(warmedQuestion.excerpt);
      expect(warmedButton()?.disabled).toBe(true);
    } finally { unavailable.dispose(); }
    changes.set(undefined, denial);
    questions = recoveryQuestions;
    const recovered = domPublication(host, () => warmedButton()?.disabled === false);
    try {
      await act(async () => {
        const refresh = namedButton("Refresh")!;
        const headingControls = [...(refresh.closest("header")?.querySelectorAll("button") ?? [])].map(buttonAccessibleName);
        expect(headingControls).toContain(buttonAccessibleName(toggle("sidebar.collapseGroup")));
        refresh.click();
        expect(toggle("sidebar.collapseGroup").getAttribute("aria-expanded")).toBe("true");
        (await recoveryQuestions.arrival).release(reply([warmedQuestion]));
      });
      await recovered.promise;
    } finally { recovered.dispose(); }
    expect(host.textContent).not.toContain("Unavailable");
    const signIn = domPublication(host, () => host.textContent?.includes("Sign-in needed") === true);
    try {
      await act(async () => { (await denial.arrival).release({ owner: endpoint, state: "sign_in_needed" }); });
      await signIn.promise;
      expect(host.textContent).not.toContain("Unavailable");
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
    if (path === "owner") return { owner: endpoint };
    if (path === "changes") return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
    if (path !== "questions") return;
    const page = pages.get((body as { cursor?: string }).cursor);
    if (!page) throw new Error("Unexpected enrolled question continuation");
    page.admit();
    return page.response;
  };
  const owners = new OwnerSwitch(new RetainedBudget(), request);
  await owners.discover();
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "");
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const label = `Inbox on ${new URL(endpoint).host}`;
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
  const lowerBoundName = (n: number) => {
    const action = t("sidebar.collapseGroup", { name: label });
    const questions = t("sidebar.ownQuestions", { n: n.toLocaleString("en") });
    return `${action}, ${t("org.bandCountMinimum", { value: questions })}`;
  };
  try {
    await act(async () => { render(<EnrolledInbox answers={answers} lang="en" t={t} />, host); });
    const ownerName = new URL(endpoint).host;
    for (const [cursor, page] of pages) {
      const trigger = button(cursor === undefined ? t("sidebar.expandGroup", { name: label }) : "Show more");
      expect(trigger).toBeDefined();
      const publication = domPublication(host, () => [...host.querySelectorAll("button")]
        .some(row => {
          const name = buttonAccessibleName(row);
          return name.startsWith(ownerName) && name.slice(ownerName.length).trim() === page.witness;
        }));
      try {
        await act(async () => { trigger!.click(); });
        await page.admitted;
        await act(async () => { page.release(); });
        await publication.promise;
      } finally { publication.dispose(); }
    }
    expect(button(lowerBoundName(HUMAN_RETAINED))).toBeDefined();
    expect(button("Show more")).toBeUndefined();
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
    if (path === "owner") return { owner: endpoint };
    if (path === "changes") return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
    if (path !== "questions" || (body as { cursor?: string }).cursor !== undefined) throw new Error("Unexpected enrolled read");
    admit();
    return response;
  };
  const owners = new OwnerSwitch(new RetainedBudget(), request);
  await owners.discover();
  const answers = new EnrolledAnswers(() => owners.remote.value?.endpoint, () => owners.session.value?.data,
    () => { const owner = owners.remote.peek(); if (owner) owners.enableAwaiting(owner); }, request, () => {}, () => "");
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const label = (owner: string) => `Inbox on ${new URL(owner).host}`;
  const expand = (owner: string) => t("sidebar.expandGroup", { name: label(owner) });
  const collapse = t("sidebar.collapseGroup", { name: label(endpoint) });
  const count = t("sidebar.ownQuestions", { n: "1" });
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
  try {
    await act(async () => { render(<EnrolledInbox answers={answers} lang="en" t={t} />, host); });
    const publication = domPublication(host, () => !!button(`${collapse}, ${count}`));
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
    if (path === "owner") return { owner: endpoint };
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
    return new Promise(() => {});
  };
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
  const owners = new OwnerSwitch(budget, request);
  await owners.discover();
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "");
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const label = `Inbox on ${new URL(endpoint).host}`;
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
  const named = (extra: object) => ({ grant, instance, epoch, gap: false, facts: [], ...extra });
  /** Open the section, accept the first page and join it on the named wait. */
  const open = async () => {
    await act(async () => { render(<EnrolledInbox answers={answers} lang="en" t={t} />, host); });
    const visible = signalArrival(() => answers.state.value?.items.length ? true : undefined);
    try {
      await act(async () => { button(t("sidebar.expandGroup", { name: label }))!.click(); });
      await visible.promise;
    } finally { visible.dispose(); }
    const first = await nextWait(wait => wait.path === "changes" && wait.body.cursor === undefined);
    await act(async () => { first.resolve(ready("ordinary")); });
    const join = await nextWait(wait => wait.body.cursor === "ordinary" && wait.body.named?.fence?.page_cursor === "page-fence");
    await act(async () => { join.resolve(ready("joined", named({ fence: { position: "at", coverage: "covered" } }))); });
  };
  const close = async () => { await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); }); host.remove(); };
  return { answers, host, t, label, button, nextWait, ready, named, open, close, nextQuestionsRead, replaceQuestions: (next: typeof replacement) => { replacement = next; }, reads: () => reads };
}

const namedQuestion = (i: number) => ({ thread_id: "asking-thread", message_id: `seed-${i}`, excerpt: `Prior question ${i}`, text_answer: true,
  order_key: ["2026-12-13T01:00:00Z", String(i).padStart(3, "0")] });

it("applies an enrolled answer-grant withdrawal without rereading questions", async () => {
  const owner = await namedEnrolledOwner([namedQuestion(0)]);
  try {
    await owner.open();
    const before = owner.reads();
    const wait = await owner.nextWait(wait => wait.body.cursor === "joined");
    const publication = domPublication(owner.host, () => !owner.host.textContent?.includes("Prior question 0"));
    try {
      await act(async () => { wait.resolve(owner.ready("after", owner.named({ unit_cursor: "unit", facts: [{ disposition: "replied", message_id: "seed-0" }] }))); });
      await publication.promise;
    } finally { publication.dispose(); }
    expect(owner.host.textContent).not.toContain("Prior question 0");
    expect(owner.reads()).toBe(before);
  } finally { await owner.close(); }
});

it("admits a newer enrolled ask into a capped cut without changing its continuation or exactness", async () => {
  const seed = Array.from({ length: HUMAN_RETAINED + HUMAN_PAGE_LIMIT }, (_, i) => namedQuestion(i));
  const owner = await namedEnrolledOwner(seed, new RetainedBudget(0));
  const { button, t, label } = owner;
  const lowerBound = (n: number) => `${t("sidebar.collapseGroup", { name: label })}, ${t("org.bandCountMinimum", { value: t("sidebar.ownQuestions", { n: n.toLocaleString("en") }) })}`;
  try {
    await owner.open();
    for (let count = HUMAN_PAGE_LIMIT; count < HUMAN_RETAINED; count += HUMAN_PAGE_LIMIT) {
      const loaded = signalArrival(() => owner.answers.state.value?.items.some(item => item.message_id === `seed-${count}`) ? true : undefined);
      try {
        await act(async () => { button("Show more")!.click(); });
        await loaded.promise;
      } finally { loaded.dispose(); }
    }
    expect(button(lowerBound(HUMAN_RETAINED))).toBeDefined();
    expect(button("Show more")).toBeUndefined();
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
    expect(button("Show more")).toBeUndefined();
    expect(owner.host.textContent).toContain("Prior question 0");
    expect(owner.host.textContent).toContain(`Prior question ${HUMAN_RETAINED - 1}`);
    expect(owner.reads()).toBe(reads);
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
    const failed = domPublication(owner.host, () => !!owner.host.textContent?.includes("Unavailable"));
    try {
      await act(async () => { fail({ owner: "https://remote.example", state: "unavailable" }); });
      await failed.promise;
    } finally { failed.dispose(); }
    expect(owner.host.textContent).toContain("Prior question 0");
    expect(owner.host.textContent).toContain(ask.excerpt);
    expect(owner.reads()).toBe(reads + 1);
  } finally { await owner.close(); }
});
