// @vitest-environment happy-dom
// A schedule pressed on a Home ends with its detail in the sheet where no panel is docked (Studio issue 720).
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { details, summary, type CallFrame } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import { render } from "../../../test/mounted-render";
import type { DesignContext } from "../../../ui-core/src";
import type { HomeCandidate, HomeChoice } from "../../../ui-core/src/home-choice";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { App } from "../screens/App";
import { ArrangementRecord } from "../../../ui-core/src/arrangement-record";
import { oneColumn } from "../../../ui-core/src/arrangement";

const digest = "a".repeat(64);
const profile = { version: 1, title: "Morning check", sources: ["schedule"] } as const;
const source = JSON.stringify(profile);
const candidate = { slug: "morning", digest, source, profile } satisfies HomeCandidate;
const kept = { kind: "kept", revision: "b".repeat(64), profile,
  record: { version: 1, slug: "morning", digest, source, schedule_thread_id: "t" } } satisfies HomeChoice;
let close: (() => void) | undefined;
afterEach(() => { close?.(); close = undefined; });

async function setup(placement: "header" | "band", from: "kept" | "trial", refusedFromStart = false) {
  let held: CallFrame[] | undefined = refusedFromStart ? [] : undefined;
  // Conversation tabs: a refused open shows its own Retry.
  const records = new Map<string, string>();
  const arrangementRecord = refusedFromStart ? new ArrangementRecord(() => ({ getItem: key => records.get(key) ?? null,
    setItem: (key, value) => { records.set(key, value); }, removeItem: key => { records.delete(key); } })) : undefined;
  arrangementRecord?.write("/temp/owner-a", oneColumn(["t", "u"], "t"));
  const f = await fixtureModel({ arrangementRecord, route: from === "kept" ? "home" : "conversation", ...(from === "trial" && { threadId: "t" }), nowMs: () => Date.parse("2026-12-30T03:00:00Z"),
    home: { read: async () => ({ kind: "read", value: kept }), tryOffer: async () => ({ kind: "read", value: candidate }), write: vi.fn() },
    ownerResponds: call => {
      if (!held || call.command !== "thread.get") return true;
      held.push(call);
      return false;
    },
    configure(db) {
      db.threads = { t: summary("t"), u: summary("u") };
      db.details.t = details("t"); db.details.u = details("u");
      db.history.t = [{ kind: "assistant", node_id: "answer", selection: { ordinal: 0 },
        items: [{ kind: "text", item_identity: "text", text: `[Morning check](shellboy-home:morning?rev=${digest})`, text_complete: true }] }];
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "schedule.list" ? { ok: true, result: { thread_id: "t", items: [{ schedule_id: "roster", enabled: true, cron: "0 18 * * *",
        next_at: "2026-12-30T09:00:00Z", cwd: "/tmp", command: "python3 roster.py", description: "Check the roster", latest: null }] } } : answer(call);
    } });
  if (from === "kept") await f.model.homeSelection!.read();
  const host = document.body.appendChild(document.createElement("div"));
  host.dataset.sheetTestFrame = "";
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = `[data-sheet-test-frame] .shell { --conversation-panel-mode: compact; ${placement === "header" ? "--thread-sidebar-mode: drawer;" : ""} }`;
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])),
    updatePrefs: () => {}, designs: [], submitToken: async () => false };
  const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find(b => b.textContent!.includes(name) && !b.closest("[inert]"));
  const shown = async (predicate: () => boolean) => {
    const publication = domPublication(host, predicate);
    try { await publication.promise; } finally { publication.dispose(); }
  };
  const press = async (name: string) => { await shown(() => !!button(name)); act(() => button(name)!.click()); };
  const sheet = () => host.querySelector<HTMLElement>("[data-phone-panel]");
  close = () => { act(() => render(null, host)); host.remove(); style.remove(); f.model.dispose(); f.data.stop(); };
  await act(async () => { render(<App context={context} />, host); });
  if (from === "trial") await press("Try Home");
  return { ...f, host, button, shown, press, sheet, hold() { held = []; return held; }, held: () => held! };
}

const elsewhere = { away: { view: "inbox" }, other: { view: "conversation", threadId: "u" } } as const;
it.each(["away", "other"] as const)("opens no sheet later when the person leaves while the Thread opens (%s)", async to => {
  const f = await setup("header", "kept");
  await f.shown(() => !!f.button("Check the roster"));
  const held = f.hold();
  await f.press("Check the roster");
  await f.shown(() => f.model.route.value.view === "conversation");
  expect(held).not.toHaveLength(0);
  // Back at the same Thread before anything is drawn: another navigation, which asked for no sheet.
  act(() => { f.model.navigate(elsewhere[to]); f.model.navigate({ view: "conversation", threadId: "t" }); });
  const opened = signalArrival(() => f.model.binding.value?.handle.detail.value.value);
  const answer = (call: CallFrame) => f.t.ok(call.id, details((call.args as { thread_id: string }).thread_id));
  // Preact draws the opened Conversation and runs its effects before act returns.
  await act(async () => {
    held.forEach(answer);
    held.push = call => { queueMicrotask(() => answer(call)); return 0; };
    await opened.promise;
  });
  expect(f.button("Check the roster")).toBeUndefined();
  expect(f.sheet()).toBeNull();
});

it("keeps the request through a refused open: Retry there shows the pressed schedule", async () => {
  const f = await setup("header", "kept", true);
  const held = f.held();
  const refuse = (call: CallFrame) => f.t.ownerError(call.id, "storage", "The Thread could not be read");
  held.splice(0).forEach(refuse);
  held.push = call => { queueMicrotask(() => refuse(call)); return 0; };
  await f.press("Check the roster");
  await f.shown(() => !!f.button("Retry"));
  expect(f.sheet()).toBeNull();
  held.push = call => { queueMicrotask(() => f.t.ok(call.id, details((call.args as { thread_id: string }).thread_id))); return 0; };
  await f.press("Retry");
  await f.shown(() => !!f.sheet()?.textContent!.includes("python3 roster.py"));
});

it.each([["header", "kept"], ["band", "kept"], ["header", "trial"], ["band", "trial"]] as const)("shows the pressed schedule in the sheet (%s, %s)", async (placement, from) => {
  const f = await setup(placement, from);
  await f.press("Check the roster");
  await f.shown(() => !!f.sheet()?.textContent!.includes("python3 roster.py"));
  expect(f.sheet()!.closest("dialog, [role=dialog]")).not.toBeNull();
  expect(f.model.route.value).toMatchObject({ view: "conversation", threadId: "t" });
  act(() => { f.sheet()!.closest("dialog, [role=dialog]")!.dispatchEvent(new Event("cancel", { cancelable: true })); });
  await f.shown(() => !f.sheet());
  expect(f.model.route.value).toMatchObject({ view: "conversation", threadId: "t" });
  expect(!!f.button("Back to conversation")).toBe(from === "trial");
});
