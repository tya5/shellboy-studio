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
