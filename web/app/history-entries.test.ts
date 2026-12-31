import { expect, it } from "vitest";
import { BrowserHistory } from "../test-support/browser-history";
import { HistoryEntries } from "./history-entries";

const page = (hash: string) => {
  const browser: BrowserHistory = new BrowserHistory(hash, () => entries.arrive());
  let entries = new HistoryEntries(browser, hash => browser.replace(hash));
  entries.arrive(true);
  return { browser, get entries() { return entries; }, reload() { entries = new HistoryEntries(browser, hash => browser.replace(hash)); entries.arrive(true); } };
};
const app = { view: "conversation", appName: "board" } as const;

it("goes back to the screen before an entry, and says so when there is none, also after a reload", () => {
  const p = page("#/apps/board");
  expect(p.entries.back()).toBe(false);
  p.reload();
  expect(p.entries.back()).toBe(false);
  // The page that takes a start's place is a start; one opened from it is not, reloaded or replaced.
  p.entries.write({ view: "apps" }, "#/apps", "replace");
  expect(p.entries.back()).toBe(false);
  p.entries.write(app, "#/apps/board", "push");
  p.entries.write(app, "#/apps/second", "replace");
  p.reload();
  expect(p.entries.back()).toBe(true);
  p.browser.deliver();
  expect(p.browser.hash).toBe("#/apps");
  p.browser.follow("#/apps/board");
  p.reload();
  expect(p.entries.back()).toBe(true);
});

it("leaves one screen for two quick presses", () => {
  const p = page("#/conversation/lead");
  p.entries.write(app, "#/apps/board", "push");
  p.entries.back();
  p.entries.back();
  expect(p.browser.asked).toBe(1);
  p.browser.deliver();
  expect(p.browser.hash).toBe("#/conversation/lead");
  expect(p.browser.outside).toBe(false);
});

it("has no screen before an entry the browser refused to mark, and marks the next once it keeps state again", () => {
  const p = page("#/apps/board");
  p.browser.refuses = true;
  p.browser.follow("#/apps/second");
  expect(p.entries.back()).toBe(false);
  p.entries.write({ view: "apps" }, "#/apps", "replace");
  p.browser.refuses = false;
  p.browser.follow("#/apps/board");
  expect(p.entries.back()).toBe(true);
  p.browser.deliver();
  expect(p.browser.hash).toBe("#/apps");
});
