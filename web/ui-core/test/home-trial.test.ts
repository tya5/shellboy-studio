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
  const restore = vi.fn();
  const trial = new HomeTrial({ tryOffer: fetch, read: vi.fn(), write: vi.fn() }, () => host.value);
  return { trial, host, restore, begin: (key = "one") => trial.try(binding, key, offer, restore), respond: () => respond };
}

it("only publishes the latest explicit Try and restores reading only on Return", async () => {
  const f = fixture();
  try {
    const original = f.begin(), old = f.respond();
    const current = f.begin("two"), released = f.respond();
    old(read); await original;
    expect(f.trial.shown.value).toBeUndefined();
    released({ kind: "read", value: { ...candidate, profile: { ...candidate.profile, title: "Latest morning" } } }); await current;
    expect(f.trial.shown.value?.candidate.profile.title).toBe("Latest morning");
    f.trial.returnToHistory();
    expect(f.restore).toHaveBeenCalledOnce();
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
  } finally { f.trial.close(); }
});

it("retains a shown trial over same-instance loss but retires it on replacement", async () => {
  const f = fixture();
  try {
    const reading = f.begin(); f.respond()(read); await reading;
    f.host.value = { ...owner, connected: false, instance: undefined };
    expect(f.trial.shown.value?.candidate.profile.title).toBe("Morning");
    f.host.value = { ...owner, instance: "two" };
    expect(f.restore).not.toHaveBeenCalled();
    f.host.value = owner;
    expect(f.trial.shown.value).toBeUndefined();
  } finally { f.trial.close(); }
});
