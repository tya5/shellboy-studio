// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { render } from "../../../test/mounted-render";
import { signalArrival } from "../../../test-support/signal-arrival";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { EnrolledInbox } from "../screens/EnrolledInbox";

it("updates only the enrolled Inbox after an uncovered change, allows picking during a reread, and stops on denial", async () => {
  const endpoint = "https://remote.example";
  const reserve = () => {
    type Release = (reply: unknown) => void;
    let arrive!: (value: { release: Release; signal?: AbortSignal }) => void;
    const arrival = new Promise<{ release: Release; signal?: AbortSignal }>(resolve => { arrive = resolve; });
    return { arrival, admit: (signal?: AbortSignal) => new Promise<unknown>(release => arrive({ release, signal })) };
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
  const retired = signalArrival(() => owners.signInNeeded.value ? true : undefined);
  try {
    await act(async () => { render(<EnrolledInbox answers={answers} lang="en" />, host); });
    await act(async () => {
      const section = host.querySelector("details")!;
      section.open = true;
      section.dispatchEvent(new Event("toggle"));
    });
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
    const removed = signalArrival(() => answers.state.value?.emptyAllowed && !answers.state.value.refreshing ? true : undefined);
    try {
      await act(async () => {
        (await removalQuestions.arrival).release(reply([]));
        await removed.promise;
      });
      expect(editor()).toBeUndefined();
    } finally { removed.dispose(); }
    const toggle = (open: boolean) => {
      const section = host.querySelector("details")!;
      section.open = open;
      section.dispatchEvent(new Event("toggle"));
    };

    const idleWait = await idle.arrival;
    const stopped = new Promise<void>(resolve => idleWait.signal!.addEventListener("abort", () => resolve(), { once: true }));
    await act(async () => { toggle(false); });

    await stopped;
    await act(async () => { idleWait.release(undefined); });
    expect(answers.state.peek()?.transportReady).toBe(true);
    expect(answers.state.peek()?.loaded).toBe(true);
    changes.set("removed", failure);
    questions = warmQuestions;
    await act(async () => { toggle(true); });

    expect((await failure.arrival).signal?.aborted).toBe(false);
    expect(answers.state.peek()?.loaded).toBe(true);

    const warmed = signalArrival(() => answers.state.value?.emptyAllowed ? true : undefined);
    try {
      await act(async () => { (await warmQuestions.arrival).release(reply([])); await warmed.promise; });
    } finally { warmed.dispose(); }
    await act(async () => { (await failure.arrival).release(undefined); });
    expect(answers.state.peek()?.transportReady).toBe(false);
    expect(owners.signInNeeded.peek()).toBe(false);
    changes.set(undefined, denial);
    questions = recoveryQuestions;
    await act(async () => {
      namedButton("Refresh")!.click();
      (await recoveryQuestions.arrival).release(reply([]));
    });
    expect(answers.state.peek()?.transportReady).toBe(true);
    await act(async () => {
      (await denial.arrival).release({ owner: endpoint, state: "sign_in_needed" });
      await retired.promise;
    });
    expect(host.textContent).not.toContain("Question from remote");
    expect(owners.session.peek()).toBeUndefined();
  } finally {
    published.dispose(); retired.dispose();
    await act(async () => { render(null, host); owners.session.peek()?.data.retireReadOwner(); });
    host.remove();
  }
});
