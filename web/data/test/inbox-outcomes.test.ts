import { expect, it } from "vitest";
import { HUMAN_RETAINED, InboxOutcomeLedger, type InboxOutcome } from "../src/human-inbox";
import { ReadCharge } from "../src/read-cache";
import { RetainedBudget, retainedStringBytes } from "../src/retained-budget";


it("keeps unresolved outcomes outside accepted rows and reclaims only completed outcomes", () => {
  const ledger = new InboxOutcomeLedger<InboxOutcome>();
  ledger.admit("uncertain", () => ({ uncertain: true, settled: true, outcomeShown: true }));
  for (let i = 1; i < HUMAN_RETAINED; i++) ledger.admit(`completed-${i}`, () => ({ settled: true, outcomeShown: true }));
  expect(ledger.full).toBe(true);
  expect(ledger.admit("different", () => ({}))).toBeUndefined();
  ledger.reclaim(() => false);
  expect(ledger.held().map(([id]) => id)).toEqual(["uncertain"]);
  expect(ledger.admit("uncertain", () => ({}))).toBeUndefined();
  expect(ledger.admit("different", () => ({}))).toBeDefined();
  expect(ledger.retire()).toBe(true);
  expect(ledger.held()).toEqual([]);
  expect(ledger.admit("replacement-grant-question", () => ({}))).toBeDefined();
});

it("charges a retained question after its page leaves and releases every settled or retired reference", () => {
  const budget = new RetainedBudget(1024);
  const ledger = new InboxOutcomeLedger<InboxOutcome & { question: string; charge: ReadCharge }>(entry => entry.charge.close());
  const admit = (id: string, question: string, uncertain?: true) => ledger.admit(id, () => {
    const charge = ReadCharge.acquire(budget, retainedStringBytes(question));
    return charge && { question, charge, uncertain, settled: true, outcomeShown: true };
  });
  const question = "Saved question";
  expect(admit("q", question, true)).toBeDefined();
  const charged = budget.usage.value;
  expect(charged.pinned).toBeGreaterThanOrEqual(retainedStringBytes(question));
  ledger.reclaim(() => false);
  expect(ledger.held().map(([, outcome]) => outcome.question)).toEqual([question]);
  expect(budget.usage.value).toEqual(charged);
  expect(admit("large", "x".repeat(1024))).toBeUndefined();
  expect(admit("resolved", "Another question")).toBeDefined();
  ledger.remove("resolved");
  expect(budget.usage.value).toEqual(charged);
  expect(ledger.retire()).toBe(true);
  expect(budget.usage.value).toEqual({ used: 0, pinned: 0 });
});
