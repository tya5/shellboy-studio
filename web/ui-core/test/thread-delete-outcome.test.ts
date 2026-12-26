import { describe, expect, it, vi } from "vitest";
import { ThreadDeleteOutcome } from "../src/thread-delete-outcome";

const words = "unconfirmed words";

describe("ThreadDeleteOutcome (Studio 653, #666)", () => {
  it("takes an answer only for the record it was asked about", () => {
    const outcome = new ThreadDeleteOutcome(vi.fn());
    outcome.hold(["a"], words);
    const asked = outcome.unconfirmed.peek()!;
    outcome.hold(["b"], words);
    outcome.answer(asked, [], true);
    expect(outcome.unconfirmed.peek()?.ids).toEqual(["a", "b"]);
  });

  it("ends a record whose Threads Core still has and keeps its words; all gone also takes the words", () => {
    const outcome = new ThreadDeleteOutcome(vi.fn());
    outcome.claim()(words);
    outcome.hold(["a", "b"], words);
    outcome.answer(outcome.unconfirmed.peek()!, [], true);
    expect(outcome.unconfirmed.peek()).toBeUndefined();
    expect(outcome.failure.peek()).toBe(words);
    outcome.hold(["a", "b"], words);
    outcome.answer(outcome.unconfirmed.peek()!, ["a", "b"], true);
    expect(outcome.failure.peek()).toBeUndefined();
  });

  it("keeps what is not proved gone when the answer is partial", () => {
    const outcome = new ThreadDeleteOutcome(vi.fn());
    outcome.hold(["a", "b"], words);
    outcome.answer(outcome.unconfirmed.peek()!, ["a"], false);
    expect(outcome.unconfirmed.peek()?.ids).toEqual(["b"]);
  });

  it("drops the words and the record for another data directory, and an old report writes nothing", () => {
    const outcome = new ThreadDeleteOutcome(vi.fn());
    const report = outcome.claim();
    outcome.hold(["a"], words);
    outcome.reset();
    report("late refusal");
    expect(outcome.failure.peek()).toBeUndefined();
    expect(outcome.unconfirmed.peek()).toBeUndefined();
  });
});
