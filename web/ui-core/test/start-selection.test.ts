import { signal } from "@preact/signals-core";
import { expect, it, vi } from "vitest";
import { appDocument, documentRoute } from "../src/arrangement";
import { StartSelection, type StartChoice, type StartClient } from "../src/start-selection";
import type { ChoiceAnswer } from "../src/studio-choice";

const keptAs = (artifact_id: string, mark: string) => ({ kind: "kept", revision: mark.repeat(64), record: { version: 1, artifact_id, title: artifact_id } }) satisfies StartChoice;
const standard = { kind: "standard", revision: "standard" } satisfies StartChoice;
const broken = { kind: "broken", revision: "unreadable" } satisfies StartChoice;
const today = keptAs("today", "a"), other = keptAs("other", "b");
const lost = { kind: "unconfirmed" } as const, unread = { kind: "refused", reason: "unavailable" } as const;
const stale = (current: StartChoice) => ({ kind: "refused", reason: "stale", current }) as const;

/** One press on a page that shows `before`, its answer, and the one read that may follow. */
async function press(before: StartChoice, act: "keep" | "reset", answer: ChoiceAnswer<StartChoice>, after?: StartChoice | typeof unread) {
  const read = vi.fn<StartClient["read"]>().mockResolvedValueOnce(before);
  if (after) read.mockResolvedValueOnce(after);
  const write = vi.fn<StartClient["write"]>().mockResolvedValue(answer);
  const start = new StartSelection({ read, write }, signal("/data/a"), signal("a"));
  await start.read();
  const problem = await (act === "keep" ? start.keep({ name: "today", title: " today " }) : start.reset());
  expect(write).toHaveBeenCalledExactlyOnceWith("/data/a", act === "keep" ? { kind: "keep", revision: before.revision, record: today.record } : { kind: "reset", revision: before.revision });
  expect(read).toHaveBeenCalledTimes(after ? 2 : 1);
  expect(start.busy.value).toBe(false);
  return [problem, start.choice.value];
}

it.each([
  ["saved", standard, "keep", { kind: "saved", choice: today }, undefined, undefined, today],
  ["saved over a broken record", broken, "reset", { kind: "saved", choice: standard }, undefined, undefined, standard],
  ["refused", standard, "keep", unread, undefined, "start.writeRefused", standard],
  ["a refused reset", today, "reset", unread, undefined, "choice.resetRefused", today],
  ["another App chosen elsewhere first", standard, "keep", stale(other), undefined, "start.changedElsewhere", other],
  ["the same App chosen elsewhere first", standard, "keep", stale(today), undefined, undefined, today],
  ["already the default elsewhere", today, "reset", stale(standard), undefined, undefined, standard],
  ["a lost answer that was saved", standard, "keep", lost, today, undefined, today],
  ["a lost answer and another choice found", standard, "keep", lost, other, "choice.unconfirmed", other],
  ["a lost answer and no read either", other, "keep", lost, unread, "choice.unconfirmed", other],
] as const)("says and shows what is kept after one write: %s", async (_, before, act, answer, after, problem, shown) => {
  expect(await press(before, act, answer, after)).toEqual([problem, shown]);
});

it("ends the intent and the known choice when another data directory answers", async () => {
  const owner = signal<string | undefined>("a");
  const start = new StartSelection({ read: async () => today, write: async () => lost }, signal("/data"), owner);
  await start.read();
  start.starting.value = true;
  owner.value = undefined;
  owner.value = "a";
  expect(start.starting.value).toBe(true);
  owner.value = "b";
  expect(start.starting.value).toBe(false);
  expect(start.choice.value).toBeUndefined();
  start.close();
});

it("keeps a late answer of the directory before out of the one in use", async () => {
  const owner = signal<string | undefined>("a"), directory = signal("/data/a"), replies: ((choice: StartChoice) => void)[] = [];
  const start = new StartSelection({ read: () => new Promise(resolve => { replies.push(resolve); }), write: async () => lost }, directory, owner);
  start.starting.value = true;
  const before = start.read();
  directory.value = "/data/b";
  owner.value = "b";
  const now = start.read();
  replies[0]!(today);
  await before;
  expect(start.choice.value).toBeUndefined();
  replies[1]!(other);
  await now;
  expect(start.choice.value).toBe(other);
  expect(start.starting.value).toBe(false);
  start.close();
});

it("refuses an answer that was out when the bridge went away, and keeps the confirmed choice", async () => {
  const replies: ((choice: StartChoice) => void)[] = [];
  const start = new StartSelection({ read: () => new Promise(resolve => { replies.push(resolve); }), write: async () => lost }, signal("/data/a"), signal("a"));
  const first = start.read();
  replies[0]!(today);
  await first;
  const out = start.read();
  start.away();
  expect(start.reading.value).toBe(false);
  replies[1]!(other);
  await out;
  expect(start.choice.value).toBe(today);
  expect(start.newest.value).toBeUndefined();
  start.close();
});

it("knows what this start opened through its launch's own answer only, in this directory only", () => {
  const owner = signal<string | undefined>("a"), asked = appDocument("today"), answered = appDocument("today", "month=June");
  const start = new StartSelection({ read: async () => today, write: async () => lost }, signal("/data"), owner);
  const open = () => { start.opened.value = asked; start.answered(asked, answered); start.moved(documentRoute(answered)); };
  open();
  expect(start.opened.value).toBe(answered);
  // The same App with other values is another document, which a person asked for.
  start.moved(documentRoute(appDocument("today", "month=July")));
  expect(start.opened.value).toBeUndefined();
  open();
  owner.value = "b";
  expect(start.opened.value).toBeUndefined();
  start.close();
});
