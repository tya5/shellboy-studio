// @vitest-environment happy-dom
// Studio issue 587 part B, decision 8020594345 point 3: the Thread a Conversation route without a Thread opens at
// start. No answer, and the History's loading blocks instead of "No conversation selected", until the pin set of
// the current filter is accepted or failed (an owner without `thread.tags` has an accepted, empty one) and All is
// accepted; a later answer never replaces the Thread that is open.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { flush, summary, type CallFrame, type FakeOwnerDb, type FakeTransport } from "../../../data/test/harness";
import type { DesignContext } from "../../../ui-core/src";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { render } from "../../../test/mounted-render";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

type Band = "main" | "archive" | "pinned";
const band = (call: CallFrame): Band | undefined => {
  const args = call.args as { parent?: string; thread_ids?: string[]; count_only?: boolean; awaiting?: string; archived?: string; tags?: string[] };
  if (call.command !== "thread.list" || args.parent || args.thread_ids || args.count_only || args.awaiting) return undefined;
  return args.tags?.includes("pin") ? "pinned" : args.archived === "only" ? "archive" : "main";
};
const created = (i: number) => new Date(Date.UTC(2026, 0, 1) - i * 60_000).toISOString();

async function start(capabilities: string[], threads: (db: FakeOwnerDb) => void) {
  const f = await fixtureModel({ route: "conversation", capabilities, ownerResponds: call => band(call) === undefined, configure(db) {
    db.threads = {};
    threads(db);
  } });
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App context={context} />, host); await flush(); });
  const t = f.model.t.value;
  /** Answer the first unanswered read of a band as the owner would. */
  const answer = async (which: Band) => {
    const call = f.t.calls().find(call => band(call) === which && !f.db.answered.has(call.id));
    expect(call, which).toBeDefined();
    f.db.answered.add(call!.id);
    const out = f.db.answer(call!);
    if (out.ok) f.t.ok(call!.id, out.result);
    await act(async () => { await flush(); });
  };
  const main = () => ({
    loading: !!host.querySelector(".conversation-history-fallback [role=status]"),
    empty: host.textContent!.includes(t("convo.noThread")),
    selected: f.model.selectedId.value,
  });
  /** Refuse the first unanswered read of a band. */
  const refuse = async (which: Band) => {
    const call = f.t.calls().find(call => band(call) === which && !f.db.answered.has(call.id));
    expect(call, which).toBeDefined();
    f.db.answered.add(call!.id);
    f.t.ownerError(call!.id, "io_failed", "read failed");
    await act(async () => { await flush(); });
  };
  const close = async () => { await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); }); host.remove(); };
  return { ...f, host, answer, refuse, main, close, t: f.t as FakeTransport };
}

it("opens All's first Thread on an owner without thread.tags, and shows loading blocks until All answers", async () => {
  const f = await start(["history.window"], db => {
    db.threads.newest = summary("newest", { created_at: created(0) });
    db.threads.older = summary("older", { created_at: created(1) });
  });
  try {
    // Every enrolled Studio, and an owner without the capability, has no pins: the pin set counts as accepted.
    expect(f.data.pinSetAccepted.value).toBe(true);
    expect(f.main()).toEqual({ loading: true, empty: false, selected: undefined });
    await f.answer("main");
    expect(f.main()).toMatchObject({ loading: false, empty: false, selected: "newest" });
  } finally { await f.close(); }
});

it("waits for the pin set when All and Archive answer first, then opens the pin; a later answer keeps it open", async () => {
  const f = await start(["history.window", "thread.tags"], db => {
    db.threads.root = summary("root", { created_at: created(0) });
    db.threads.pinned = summary("pinned", { created_at: created(1), tags: ["pin"] });
    db.threads.gone = summary("gone", { created_at: created(2), archived_at: created(2) });
  });
  try {
    await f.answer("main");
    await f.answer("archive");
    // All and Archive are shown; the pin set is neither accepted nor failed: no answer yet.
    expect(f.main()).toEqual({ loading: true, empty: false, selected: undefined });
    await f.answer("pinned");
    expect(f.main()).toMatchObject({ loading: false, empty: false, selected: "pinned" });
    // A newer pin would be the first answer now; the open Thread stays.
    f.db.threads.root = { ...f.db.threads.root!, tags: ["pin"] };
    await act(async () => { f.t.push({ t: "changed", list: true, config_changed: false, thread_ids: ["root"] }); await flush(); });
    // The change rereads every band; the pin moves when the last of them answers (Studio issue 614).
    await f.answer("pinned");
    await f.answer("main");
    await f.answer("archive");
    expect(f.data.pinnedThreadIds.value).toEqual(["root", "pinned"]);
    expect(f.main().selected).toBe("pinned");
  } finally { await f.close(); }
});

it("lets All answer when the pin read failed, and the pin line's Retry reads the pin set again", async () => {
  const f = await start(["history.window", "thread.tags"], db => {
    db.threads.root = summary("root", { created_at: created(0) });
    db.threads.pinned = summary("pinned", { created_at: created(1), tags: ["pin"] });
  });
  const retry = () => [...f.host.querySelectorAll<HTMLButtonElement>(".side-search .notice button")].find(button => button.textContent === f.model.t.value("action.retry"));
  try {
    await f.answer("main");
    await f.answer("archive");
    expect(f.main()).toMatchObject({ loading: true, selected: undefined });
    await f.refuse("pinned");
    expect(f.main()).toMatchObject({ loading: false, selected: "root" });
    expect(retry()).toBeDefined();
    await act(async () => { retry()!.click(); await flush(); });
    await f.answer("pinned");
    expect([f.data.pinnedError.value, f.data.pinnedThreadIds.value, retry()]).toEqual([undefined, ["pinned"], undefined]);
    expect(f.main().selected).toBe("root");
  } finally { await f.close(); }
});
