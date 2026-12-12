import { expect, it } from "vitest";
import { HUMAN_RETAINED, InboxOutcomeLedger, type InboxOutcome } from "../src/human-inbox";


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
  ledger.retire("previous owner");
  expect(ledger.retiredOwner.value).toBe("previous owner");
  ledger.dismissRetired();
  expect(ledger.retiredOwner.value).toBeUndefined();
  expect(ledger.held()).toEqual([]);
  expect(ledger.admit("replacement-grant-question", () => ({}))).toBeDefined();
});
