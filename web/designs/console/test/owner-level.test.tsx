// @vitest-environment happy-dom
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";

// Studio issue 600: the owner level comes only from the bridge's hello. One mounted sequence from a socket that has
// not opened, with the page's own binding (followEnrolledOwner, as main.ts): Loading, a failed connection -> the
// list's own note, the first hello -> the final form, a reconnect with the same hello -> the same disclosure and rows.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { flush } from "../../../data/test/harness";
import { signalArrival } from "../../../test-support/signal-arrival";
import type { DesignContext } from "../../../ui-core/src";
import { followEnrolledOwner, OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { accessibleDescription, buttonAccessibleName } from "./fixtures/accessible-name";

const endpoint = "https://enrolled.example";

it.each([
  ["no enrolled Studio", null, "offline"],
  ["an offline enrolled Studio", endpoint, "offline"],
  ["a pending enrolled Studio", endpoint, "pending"],
] as const)("keeps one form from the first hello on, with %s", async (_, enrolled, list) => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, unopened: true });
  // An offline enrolled Studio answers no read; a pending one never answers.
  const watchCount = signal(0);
  const sent: string[] = [], watches: ((reply: unknown) => void)[] = [];
  const owners = new OwnerSwitch(f.data.retainedBudget, watchBaseline(endpoint, async path => {
    sent.push(path);
    if (path === "changes") return new Promise(resolve => { watches.push(resolve); watchCount.value = watches.length; });
    return list === "pending" ? new Promise(() => {}) : undefined;
  }), new WatchClock());
  const stop = followEnrolledOwner(f.data, owners);
  const context: DesignContext = { model: f.model, owners, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const host = document.body.appendChild(document.createElement("div"));
  const t = f.model.t.value;
  const side = () => host.querySelector("aside")!;
  const levels = () => [...side().querySelectorAll<HTMLButtonElement>('section[data-level="1"] > header > button[aria-expanded]')]
    .filter(level => level.closest("section")!.getAttribute("aria-label") !== t("sidebar.needsYou"));
  const bands = () => side().querySelectorAll(".tgroup").length;
  const rows = () => [...side().querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const notes = () => [...side().querySelectorAll('.sidebar-owner-section > .side-note[role="status"]')].map(e => e.textContent);
  const loading = () => [...side().querySelectorAll('.sidebar-owner-section > .loadrows[role="status"]')].map(e => e.getAttribute("aria-label"));
  const hello = (instance: string) => ({ t: "hello" as const, bridge_version: "0.0.1", data_dir: "/temp/owner-a", enrolled_owner: enrolled,
    owner: { state: "connected" as const, info: { protocol_version: 5, instance_id: instance, capabilities: ["history.window"] } } });
  try {
    await act(async () => { render(<App context={context} />, host); await flush(); });
    // The socket has not opened: a hello is expected.
    expect(loading()).toEqual([t("common.loading")]);
    expect([notes(), levels(), bands()]).toEqual([[], [], 0]);
    // The bridge refuses the socket twice (signed out): its note, not Loading, and still no level or band.
    await act(async () => { f.t.handlers!.onClose(); f.t.handlers!.onClose(); await flush(); });
    expect(notes()).toEqual([t("owners.signIn")]);
    expect([loading(), levels(), bands()]).toEqual([[], [], 0]);
    // The first hello brings the final form at once.
    await act(async () => { f.t.open(); f.t.push(hello("i1")); await flush(); });
    expect([notes(), loading()]).toEqual([[], []]);
    expect(bands()).toBeGreaterThan(0);
    expect(rows().length).toBeGreaterThan(0);
    // The name is the visible owner name; the state is aria-expanded and the action word its description.
    expect(levels().map(level => [buttonAccessibleName(level), level.getAttribute("aria-expanded"), accessibleDescription(level)]))
      .toEqual(enrolled ? [[t("owners.local"), "true", t("sidebar.collapse")], ["enrolled.example", "false", t("sidebar.expand")]] : []);
    const owner = owners.remote.peek(), shownLevels = levels(), shownRows = rows();
    // A reconnect with the same hello changes nothing: the same owner, disclosure and row elements.
    act(() => { f.t.drop(); });
    await act(async () => { f.t.open(); f.t.push(hello("i2")); await flush(); });
    expect(owners.remote.peek()).toBe(owner);
    expect(levels()).toEqual(shownLevels);
    expect(levels().map(level => level.getAttribute("aria-expanded"))).toEqual(enrolled ? ["true", "false"] : []);
    expect(rows()).toEqual(shownRows);
    if (enrolled) {
      // The enrolled Studio's row keeps an empty state slot until one of its reads finds it unreachable (Studio 608).
      const slot = () => shownLevels[1]!.querySelector<HTMLElement>(".owner-state");
      const mark = () => slot()?.querySelector("[role=img]")?.getAttribute("aria-label") ?? undefined;
      expect([slot()?.dataset.ownerState, mark()]).toEqual(["", undefined]);
      expect(shownLevels[0]!.querySelector(".owner-state")).toBeNull();
      const name = shownLevels[1]!.querySelector(".tgroup-name");
      // Opening the enrolled Studio shows its own state inside; the levels stay where they were.
      await act(async () => { shownLevels[1]!.click(); await flush(); });
      expect(levels()).toEqual(shownLevels);
      expect(shownLevels[1]!.getAttribute("aria-expanded")).toBe("true");
      expect(shownLevels[1]!.querySelector(".tgroup-name")).toBe(name);
      if (list === "offline") {
        // The enrolled Studio's list read is refused: its row shows the unreachable mark, the name does not move.
        const refused = signalArrival(() => owners.session.value?.data.threadList.value.error ? true : undefined);
        try { await refused.promise; } finally { refused.dispose(); }
        await act(async () => {});
      }
      expect(mark()).toBe(list === "offline" ? t("owners.unavailable") : undefined);
      expect(shownLevels[1]!.textContent).not.toContain(t("owners.unavailable"));
      if (list === "offline") {
        // The watch answers while the list's read stays failed (Studio 608, decision 8025204529): the level's mark is
        // the Studio's last answer and goes; the list keeps its own note, and nothing reads the list again by itself.
        // The first answer is the watch's baseline, which reads the list once by its ordinary way (it fails again).
        const changes = (cursor: string) => ({ owner: endpoint, state: "ready", page: { cursor, reset: false, reconcile: false, thread_ids: [] } });
        const listText = () => shownLevels[1]!.closest("section")!.textContent!.replace(shownLevels[1]!.textContent!, "");
        const reads = sent.filter(path => path === "thread-list").length, note = listText();
        expect(note).not.toBe("");
        for (const [answer, cursor] of [[1, "c2"], [2, "c3"]] as const) {
          const continued = signalArrival(() => watchCount.value >= answer + 1 ? true : undefined);
          await act(async () => { watches[answer - 1]!(changes(cursor)); });
          await continued.promise;
          await act(async () => {});
          expect(mark()).toBeUndefined();
          expect(listText()).toBe(note);
        }
        expect(sent.filter(path => path === "thread-list").length).toBe(reads);
      }
    }
  } finally {
    stop();
    await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); });
    host.remove();
  }
});
