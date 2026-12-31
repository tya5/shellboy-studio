import { expect, it, vi } from "vitest";
import { Cancel } from "../../data/src";
import type { HistoryItem } from "../../data/src/protocol";
import { givenAnswerFact } from "../../data/src/typed-answer";
import { givenAnswerAdmission } from "../src/given-answer";
import { translator } from "../src/i18n";

const answer: HistoryItem = { node_id: "answer", kind: "user", items: [
  { kind: "text", item_identity: "answer-text", text_complete: true, text: '{"day":"2027-03-14"}' },
], provenance: { message: { expect_reply: false, reply_to: "question", reply_action: "accept" } } };
const question = (title: string): HistoryItem => ({ node_id: "question", kind: "assistant", provenance: { message: {
  expect_reply: true, answer_schema: { type: "object", properties: { day: { title, type: "string", format: "date" } } },
} } });

it("uses held question facts, prefers the incoming question, and keeps the decided words when provenance is omitted", async () => {
  const lookup = vi.fn(async () => undefined);
  const admission = givenAnswerAdmission(() => "ja", () => translator("ja"), lookup);
  const cancel = new Cancel();
  const [held] = await admission.page([answer], [question("Held")], cancel);
  const [fresh] = await admission.page([answer, question("Page")], [question("Held")], cancel);
  const [refreshed] = await admission.page([{ ...answer, provenance: undefined }], [fresh!], cancel);
  expect(held?.[givenAnswerFact]).toMatchObject({ kind: "words", words: [{ label: "Held", values: ["2027年3月14日"] }] });
  expect(refreshed?.[givenAnswerFact]).toMatchObject({ kind: "words", words: [{ label: "Page", values: ["2027年3月14日"] }] });
  expect(lookup).not.toHaveBeenCalled();
});

it("does not retry the saved body when a cached bucket reattaches in the same mount", async () => {
  const lookup = vi.fn(async () => undefined);
  const admission = givenAnswerAdmission(() => "en", () => translator("en"), lookup);
  const cancel = new Cancel();
  const [unavailable] = await admission.page([answer], [], cancel);
  lookup.mockClear();
  const [reattached] = await admission.page([unavailable!], [question("Later")], cancel);
  expect(reattached?.[givenAnswerFact]).toMatchObject({ kind: "body" });
  expect(lookup).not.toHaveBeenCalled();
});
