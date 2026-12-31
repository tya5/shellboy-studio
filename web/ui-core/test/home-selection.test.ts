import { signal } from "@preact/signals-core";
import { expect, it, vi } from "vitest";
import { HomeSelection } from "../src/home-selection";
import type { HomeChoice, HomeClient, HomeRead, HomeWrite, HomeWriteResult } from "../src/home-choice";

const record = { version: 1, slug: "daily", digest: "a".repeat(64), source: "{}" } as const;
const keep = { kind: "keep", directory: "/data/a", revision: "standard", record } satisfies HomeWrite;
const kept = { kind: "kept", revision: "b".repeat(64), record, profile: { version: 1, title: "Daily", sources: ["usage"] } } satisfies HomeChoice;
const standard = { kind: "standard", revision: "standard" } satisfies HomeChoice;

it.each([true, false])("confirms a lost Keep only when the observed choice is the exact record (%s)", async exact => {
  const choice = exact ? kept : { ...kept, record: { ...record, slug: "other" } };
  const write = vi.fn<HomeClient["write"]>().mockResolvedValue({ kind: "observed", read: { kind: "read", value: choice } });
  const owner = new HomeSelection({ read: vi.fn(), tryOffer: vi.fn(), write }, signal("/data/a"));
  const saved = vi.fn();
  await owner.write(keep, saved);
  expect(owner.choice.value).toEqual(choice);
  expect(saved).toHaveBeenCalledTimes(Number(exact));
  expect(write).toHaveBeenCalledExactlyOnceWith(keep);
});

it("reads before the next Keep after losing both replies and refuses a newly observed revision", async () => {
  const write = vi.fn<HomeClient["write"]>().mockResolvedValueOnce({ kind: "observed", read: { kind: "refused", reason: "unavailable" } });
  const read = vi.fn<HomeClient["read"]>().mockResolvedValueOnce({ kind: "read", value: standard }).mockResolvedValueOnce({ kind: "read", value: kept });
  const owner = new HomeSelection({ read, write, tryOffer: vi.fn() }, signal("/data/a"));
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
  const owner = new HomeSelection({ read: vi.fn(), write, tryOffer: vi.fn() }, signal("/data/a"));
  const saved = vi.fn();
  await owner.write({ kind: "reset", directory: "/data/a", revision: "old" }, saved);
  expect(owner.choice.value).toEqual(kept);
  expect(saved).not.toHaveBeenCalled();
  await owner.write({ kind: "reset", directory: "/data/a", revision: kept.revision }, saved);
  expect(owner.choice.value).toEqual(standard);
  expect(saved).toHaveBeenCalledOnce();
});

const broken = { kind: "broken", revision: "unreadable" } satisfies HomeChoice;
const other = { ...kept, revision: "c".repeat(64), record: { ...record, slug: "other" } } satisfies HomeChoice;
const reset = { kind: "reset", directory: "/data/a", revision: kept.revision } satisfies HomeWrite;

it.each([
  [reset, standard, undefined], [reset, broken, "home.changedElsewhere"], [reset, other, "home.choiceChanged"],
  [keep, standard, "home.changedElsewhere"], [keep, broken, "home.changedElsewhere"], [keep, other, "home.choiceChanged"],
] as const)("says what a refused write found: %o, %o", async (write, current, feedback) => {
  const send = vi.fn<HomeClient["write"]>().mockResolvedValue({ kind: "refused", reason: "stale", current });
  const owner = new HomeSelection({ read: vi.fn(), tryOffer: vi.fn(), write: send }, signal("/data/a"));
  await owner.write(write);
  expect(owner.action.value).toMatchObject({ busy: false, feedback });
  expect(owner.choice.value).toEqual(current);
  expect(send).toHaveBeenCalledOnce();
});

it.each([[standard, undefined], [broken, "home.unconfirmed"], [other, "home.unconfirmed"]] as const)(
  "says what the read after a lost Reset found: %o", async (value, feedback) => {
    const send = vi.fn<HomeClient["write"]>().mockResolvedValue({ kind: "observed", read: { kind: "read", value } });
    const owner = new HomeSelection({ read: vi.fn(), tryOffer: vi.fn(), write: send }, signal("/data/a"));
    await owner.write(reset);
    expect(owner.action.value).toMatchObject({ busy: false, feedback });
    expect(owner.choice.value).toEqual(value);
    expect(send).toHaveBeenCalledOnce();
  });

it("ends a write waiting on its read when the hello names another directory", async () => {
  const directory = signal("/data/a");
  let answer!: (read: HomeRead<HomeChoice>) => void;
  const read = vi.fn<HomeClient["read"]>().mockResolvedValueOnce({ kind: "refused", reason: "unavailable" })
    .mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const write = vi.fn<HomeClient["write"]>();
  const owner = new HomeSelection({ read, write, tryOffer: vi.fn() }, directory);
  await owner.read();
  const saved = vi.fn(), pressed = owner.write(keep, saved);
  directory.value = "/data/b";
  answer({ kind: "read", value: standard });
  await pressed;
  expect(write).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
  expect(owner.choice.value).toBeUndefined();
  expect(owner.action.value).toBeUndefined();
});

it.each([
  { kind: "refused", reason: "other_directory" }, { kind: "observed", read: { kind: "refused", reason: "other_directory" } },
] satisfies HomeWriteResult[])("changes nothing when another directory's bridge answers a write: %o", async result => {
  const owner = new HomeSelection({ read: vi.fn<HomeClient["read"]>().mockResolvedValue({ kind: "read", value: kept }), tryOffer: vi.fn(),
    write: vi.fn<HomeClient["write"]>().mockResolvedValue(result) }, signal("/data/a"));
  await owner.read();
  const saved = vi.fn();
  await owner.write(reset, saved);
  expect(owner.choice.value).toEqual(kept);
  expect(owner.failed.value).toBe(false);
  expect(owner.action.value).toMatchObject({ busy: false, feedback: undefined });
  expect(saved).not.toHaveBeenCalled();
});
