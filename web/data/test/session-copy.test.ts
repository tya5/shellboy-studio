import { expect, it } from "vitest";
import { CopyMirror, enrolledCopyScope, SessionCopy } from "../src/session-copy";
import { MemoryStorage } from "../../test-support/memory-storage";

// Studio #650: the reload copy is best effort. Storage that refuses never refuses the person; a refused write removes the
// old copy when it can, so an older text comes back only when both fail.
it("removes the old copy when a write is refused, and keeps the older text only when the removal fails too", () => {
  const storage = new MemoryStorage(), mirror = new CopyMirror(new SessionCopy(() => storage));
  mirror.activate("scope");
  mirror.sync("scope", new Map([["a", { text: "first" }]]));
  storage.refuse = { set: true };
  mirror.sync("scope", new Map([["a", { text: "second" }]]));
  expect(new SessionCopy(() => storage).read("scope")).toEqual(new Map());
  storage.refuse = {};
  mirror.sync("scope", new Map([["a", { text: "third" }]]));
  storage.refuse = { set: true, remove: true };
  mirror.sync("scope", new Map([["a", { text: "fourth" }]]));
  expect(new SessionCopy(() => storage).read("scope")).toEqual(new Map([["a", { text: "third" }]]));
  // The next change is written once the storage takes it again.
  storage.refuse = {};
  mirror.sync("scope", new Map([["a", { text: "fourth" }]]));
  expect(new SessionCopy(() => storage).read("scope")).toEqual(new Map([["a", { text: "fourth" }]]));
});

it("writes nothing for a scope it did not activate, so leaving a scope never touches its copy", () => {
  const storage = new MemoryStorage(), copy = new SessionCopy(() => storage), mirror = new CopyMirror(copy);
  mirror.sync("one", new Map([["a", { text: "never" }]]));
  expect(storage.length).toBe(0);
  mirror.activate("one");
  mirror.sync("one", new Map([["a", { text: "kept" }]]));
  // The page moved on: page memory of the new scope is empty until its copy is read.
  mirror.sync("two", new Map());
  expect(copy.read("one")).toEqual(new Map([["a", { text: "kept" }]]));
  expect(mirror.activate("two")).toEqual(new Map());
  mirror.sync("two", new Map([["b", { text: "other" }]]));
  expect(mirror.activate("one")).toEqual(new Map([["a", { text: "kept" }]]));
});

it("drops an entry that cannot be read alone, and leaves keys that are not its own", () => {
  const storage = new MemoryStorage(), copy = new SessionCopy(() => storage);
  copy.write("scope", "good", { text: "kept" });
  storage.items.set(JSON.stringify(["shellboy-studio.reload", "scope", "bad"]), "{not json");
  storage.items.set("shellboy-studio.prefs", "{}");
  expect(copy.read("scope")).toEqual(new Map([["good", { text: "kept" }]]));
  expect([...storage.items.keys()]).toEqual([JSON.stringify(["shellboy-studio.reload", "scope", "good"]), "shellboy-studio.prefs"]);
  // Sign-out: every copy goes, and a page memory change before the page navigates away writes none again.
  copy.end();
  expect([...storage.items.keys()]).toEqual(["shellboy-studio.prefs"]);
  expect(copy.write("scope", "good", { text: "typed after sign-out" })).toBe(false);
  expect([...storage.items.keys()]).toEqual(["shellboy-studio.prefs"]);
});

it("a storage the page cannot reach reads nothing and writes nothing", () => {
  const copy = new SessionCopy(() => { throw new DOMException("Access is denied.", "SecurityError"); });
  const mirror = new CopyMirror(copy);
  expect(mirror.activate("scope")).toEqual(new Map());
  expect(() => mirror.sync("scope", new Map([["a", { text: "typed" }]]))).not.toThrow();
  expect(() => copy.end()).not.toThrow();
});


it("retires only the enrolled copies for the named endpoint and retains its confirmed grant", () => {
  const storage = new MemoryStorage(), copy = new SessionCopy(() => storage);
  const endpoint = "https://remote.example";
  const old = enrolledCopyScope(endpoint, "a"), older = enrolledCopyScope(endpoint, "b");
  const active = enrolledCopyScope(endpoint, "c"), other = enrolledCopyScope(`${endpoint}/other`, "a");
  for (const scope of [old, older, active, other, endpoint]) copy.write(scope, "q", { text: scope });
  storage.setItem("unrelated", "keep");
  copy.retireGrants(endpoint, "c");
  expect(copy.read(old).size).toBe(0);
  expect(copy.read(older).size).toBe(0);
  expect(copy.read(active).get("q")).toEqual({ text: active });
  copy.retireGrants(endpoint);
  expect(copy.read(active).size).toBe(0);
  expect(copy.read(other).get("q")).toEqual({ text: other });
  expect(copy.read(endpoint).get("q")).toEqual({ text: endpoint });
  expect(storage.getItem("unrelated")).toBe("keep");
});
