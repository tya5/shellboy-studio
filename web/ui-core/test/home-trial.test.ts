import { signal } from "@preact/signals-core";
import { expect, it, vi } from "vitest";
import type { ConversationBinding } from "../src/conversation-binding";
import { HomeTrial } from "../src/home-trial";
import type { HomeCandidate, HomeClient, HomeRead } from "../src/home-choice";

const binding = { threadId: "lead" } as ConversationBinding;
const candidate: HomeCandidate = { slug: "morning", digest: "1".repeat(64), source: "{}", profile: { version: 1, title: "Morning", sources: ["usage"] } };
const offer = { slug: candidate.slug, digest: candidate.digest, label: "Morning" };
const owner = { binding, directory: "/a", instance: "one", connected: true };
const read = { kind: "read" as const, value: candidate };

function fixture() {
  let respond!: (result: HomeRead<HomeCandidate>) => void;
  const fetch = vi.fn<HomeClient["tryOffer"]>().mockImplementation(() => new Promise(resolve => { respond = resolve; }));
  const host = signal<{ binding?: ConversationBinding; directory?: string; instance?: string; connected: boolean }>(owner);
  const push = vi.fn(() => "trial-entry");
  const back = vi.fn<(marker: string) => boolean>(() => false);
  const restore = vi.fn();
  const trial = new HomeTrial({ tryOffer: fetch, read: vi.fn(), write: vi.fn() }, { push, back }, () => host.value);
  return { trial, host, push, back, restore, begin: (key = "one") => trial.try(binding, key, offer, restore), respond: () => respond };
}

it("only publishes the latest explicit Try and never replays a marker", async () => {
  const f = fixture();
  try {
    const original = f.begin(), old = f.respond();
    const current = f.begin("two"), released = f.respond();
    old(read); await original;
    expect(f.trial.shown.value).toBeUndefined();
    released(read); await current;
    const marker = f.trial.shown.value!.marker;
    expect(marker).toBe("trial-entry");
    f.trial.location(undefined);
    expect(f.restore).toHaveBeenCalledOnce();
    f.trial.location(marker);
    expect(f.trial.shown.value).toBeUndefined();
  } finally { f.trial.close(); }
});

it.each(["loss", "other pane", "new owner"] as const)("does not publish a late Try after %s", async event => {
  const f = fixture();
  try {
    const reading = f.begin();
    f.host.value = event === "loss" ? { ...owner, connected: false, instance: undefined }
      : event === "other pane" ? { ...owner, binding: undefined } : { ...owner, instance: "two" };
    f.respond()(read); await reading;
    expect(f.trial.shown.value).toBeUndefined();
    expect(f.push).not.toHaveBeenCalled();
  } finally { f.trial.close(); }
});

it("retains a shown trial over same-instance loss but retires it on replacement", async () => {
  const f = fixture();
  try {
    const reading = f.begin(); f.respond()(read); await reading;
    f.host.value = { ...owner, connected: false, instance: undefined };
    expect(f.trial.shown.value?.candidate.profile.title).toBe("Morning");
    const exit = new Promise<string>(resolve => f.back.mockImplementationOnce((marker: string) => { resolve(marker); return true; }));
    f.host.value = { ...owner, instance: "two" };
    expect(await exit).toBe("trial-entry");
    expect(f.trial.shown.value).toBeUndefined();
  } finally { f.trial.close(); }
});
