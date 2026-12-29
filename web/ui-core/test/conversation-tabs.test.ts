import { expect, test } from "vitest";
import { ConversationTabRecord, projectConversationTab, reduceConversationTabs as apply, revealConversationAddress } from "../src/conversation-tabs";

import { translator } from "../src/i18n";

const open = () => apply(apply(undefined, "a", { kind: "place", id: "b" }), "b", { kind: "place", id: "c" })!;

test("only explicit placement starts tabs, and it appends or selects without duplicating", () => {
  expect(apply(undefined, "a", { kind: "reveal", id: "b" })).toBeUndefined();
  expect(apply(undefined, undefined, { kind: "place", id: "b" })).toBeUndefined();
  expect(apply(undefined, "a", { kind: "place", id: "a" })).toBeUndefined();
  expect(open()).toEqual({ ids: ["a", "b", "c"], selected: "c" });
  expect(apply(open(), "c", { kind: "place", id: "a" })).toEqual({ ids: ["a", "b", "c"], selected: "a" });
});

test("address replay selects or replaces, bare keeps selected, other routes park", () => {
  const tabs = open();
  expect(revealConversationAddress(tabs, { view: "conversation" })).toEqual({ tabs, route: { view: "conversation", threadId: "c" } });
  expect(revealConversationAddress(tabs, { view: "settings" })).toEqual({ tabs, route: { view: "settings" } });
  expect(revealConversationAddress(tabs, { view: "enrolled", threadId: "a" }).tabs).toBe(tabs);
  expect(revealConversationAddress(tabs, { view: "conversation", threadId: "other" }).tabs).toEqual({ ids: ["a", "b", "other"], selected: "other" });
  expect(revealConversationAddress(tabs, { view: "conversation", threadId: "a" }).tabs).toEqual({ ids: ["a", "b", "c"], selected: "a" });
});

test("close leaves other selection alone, then chooses next else previous", () => {
  const tabs = open();
  expect(apply(tabs, "c", { kind: "close", id: "a" })).toEqual({ ids: ["b", "c"], selected: "c" });
  expect(apply(tabs, "c", { kind: "close", id: "c" })).toEqual({ ids: ["a", "b"], selected: "b" });
  expect(apply({ ...tabs, selected: "b" }, "b", { kind: "close", id: "b" })).toEqual({ ids: ["a", "c"], selected: "c" });
});

const storage = () => {
  let value: string | null = null;
  return { getItem: () => value, setItem: (_: string, text: string) => { value = text; }, removeItem: () => { value = null; } };
};

test("only a matching confirmed directory restores a multi-tab record; closing to one removes it", () => {
  const disk = storage(), record = new ConversationTabRecord(() => disk);
  record.write("/one", open());
  expect(record.read("/two")).toBeUndefined();
  expect(record.read("/one")).toEqual(open());
  record.write("/one", { ids: ["b"], selected: "b" });
  expect(disk.getItem()).toBeNull();
});

test.each(["{", "null", "[]", '{}', ...[
  { ids: "ab" }, { version: 2 }, { ids: ["a"] }, { ids: ["a", "a"] }, { ids: ["a", 1] },
  { ids: ["a", " "] }, { ids: ["a", "\ud800"] }, { ids: ["a", "\udc00"] }, { selected: "missing" }, { selected: null },
].map(bad => JSON.stringify({ version: 1, directory: "/one", ids: ["a", "b"], selected: "a", ...bad }))])("rejects invalid record %s", raw => {
  const disk = storage(); disk.setItem("", raw);
  expect(new ConversationTabRecord(() => disk).read("/one")).toBeUndefined();
});

test("denied storage does not block address replay or the in-memory arrangement", () => {
  const inaccessible = new ConversationTabRecord(() => { throw new Error("denied"); });
  expect(inaccessible.read("/one")).toBeUndefined();
  const tabs = open();
  expect(() => inaccessible.write("/one", tabs)).not.toThrow();
  expect(revealConversationAddress(tabs, { view: "conversation" }).route.threadId).toBe("c");
});


test("a missing row is not deleted; a confirmed deletion is in the displayed name", () => {
  const t = translator("en");
  expect(projectConversationTab("missing", undefined, false, t, "en")).toMatchObject({ name: "missing", deleted: false, mark: undefined });
  expect(projectConversationTab("missing", undefined, true, t, "en")).toMatchObject({ name: "Deleted: missing", deleted: true, mark: undefined });
});
