import { expect, it, vi } from "vitest";
import { HomeSelection } from "../src/home-selection";
import type { HomeChoice, HomeClient, HomeWrite } from "../src/home-choice";

const record = { version: 1, slug: "daily", digest: "a".repeat(64), source: "{}" } as const;
const keep = { kind: "keep", revision: "standard", record } satisfies HomeWrite;
const kept = { kind: "kept", revision: "b".repeat(64), record, profile: { version: 1, title: "Daily", sources: ["usage"] } } satisfies HomeChoice;
const standard = { kind: "standard", revision: "standard" } satisfies HomeChoice;

it.each([true, false])("confirms a lost Keep only when the observed choice is the exact record (%s)", async exact => {
  const choice = exact ? kept : { ...kept, record: { ...record, slug: "other" } };
  const write = vi.fn<HomeClient["write"]>().mockResolvedValue({ kind: "observed", read: { kind: "read", value: choice } });
  const owner = new HomeSelection({ read: vi.fn(), tryOffer: vi.fn(), write });
  const saved = vi.fn();
  await owner.write(keep, saved);
  expect(owner.choice.value).toEqual(choice);
  expect(saved).toHaveBeenCalledTimes(Number(exact));
  expect(write).toHaveBeenCalledExactlyOnceWith(keep);
});

it("reads before the next Keep after losing both replies and refuses a newly observed revision", async () => {
  const write = vi.fn<HomeClient["write"]>().mockResolvedValueOnce({ kind: "observed", read: { kind: "refused", reason: "unavailable" } });
  const read = vi.fn<HomeClient["read"]>().mockResolvedValueOnce({ kind: "read", value: standard }).mockResolvedValueOnce({ kind: "read", value: kept });
  const owner = new HomeSelection({ read, write, tryOffer: vi.fn() });
  await owner.read();
  const saved = vi.fn();
  await owner.write(keep, saved);
  await owner.write(keep, saved);
  expect(owner.action.value?.feedback).toBe("home.choiceChanged");
  expect(owner.choice.value).toEqual(kept);
  expect(write).toHaveBeenCalledTimes(1);
  expect(saved).not.toHaveBeenCalled();
});

it("keeps the observed replacement on a stale Reset and only removes it on another press", async () => {
  const write = vi.fn<HomeClient["write"]>().mockResolvedValueOnce({ kind: "refused", reason: "stale", current: kept })
    .mockResolvedValueOnce({ kind: "saved", choice: standard });
  const owner = new HomeSelection({ read: vi.fn(), write, tryOffer: vi.fn() });
  const saved = vi.fn();
  await owner.write({ kind: "reset", revision: "old" }, saved);
  expect(owner.choice.value).toEqual(kept);
  expect(saved).not.toHaveBeenCalled();
  await owner.write({ kind: "reset", revision: kept.revision }, saved);
  expect(owner.choice.value).toEqual(standard);
  expect(saved).toHaveBeenCalledOnce();
});


it("owns the full press while rereading and refuses only its origin if that read fails", async () => {
  const unavailable = { kind: "refused", reason: "unavailable" } as const;
  let release!: (v: typeof unavailable) => void;
  const held = new Promise<typeof unavailable>(resolve => { release = resolve; });
  const write = vi.fn<HomeClient["write"]>().mockResolvedValueOnce({ kind: "observed", read: unavailable });
  const owner = new HomeSelection({ write, read: () => held, tryOffer: vi.fn() });
  await owner.write(keep);
  const origin = {};
  const press = owner.write(keep, undefined, origin);
  expect(owner.action.value).toEqual({ kind: "keep", origin, busy: true });
  await owner.write(keep, undefined, {});
  release(unavailable);
  await press;
  expect(owner.action.value).toEqual({ kind: "keep", origin, busy: false, feedback: "home.writeRefused" });
  expect(write).toHaveBeenCalledOnce();
});
