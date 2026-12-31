import { translator as refusalTranslator } from "../src/i18n";
import { signalArrival } from "../../test-support/signal-arrival";
import { peekOwnerScope, scopeInfo } from "../src/owner-connection";
import { fixtureReadSession } from "../../data/test/read-session";
import { describe, expect, it } from "vitest";
import { Cancel, Operations, ShellboyData } from "../../data/src";
import { RetainedBudget } from "../../data/src/retained-budget";

import { AppsModel } from "../src/apps";

import { FakeTransport, details, flush, respondAsOwner, settle, summary } from "../../data/test/harness";
import { appDocument, arrangementIds } from "../src/arrangement";
import { errorReportText, formatRoute, MAX_APP_CALLS, MAX_APP_ERRORS, parseRoute, readAppMessage } from "../src";
import { fixtureModel } from "./fixture";

describe("where a started App goes", () => {
  it("goes to the pane it was pressed in, and makes no tab once that pane has gone", async () => {
    const { t, db, model } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], ownerResponds: () => true,
      configure(db) { db.threads.b = summary("b"); db.details.b = details("b"); } });
    model.setConversationSize({ width: 1200, height: 800 });
    await settle(t, db);
    expect(model.conversationTabAct({ kind: "right", id: "b" })).toBe(true);
    const start = async (name: string, thread: string, meanwhile: () => void) => {
      const placement = model.captureAppPlacement(thread);
      const opening = t.request("apps.open", () => true);
      model.apps.showLaunch(name, "", false, placement.place, placement.holds);
      const asked = await opening;
      meanwhile();
      t.ok(asked.id, { name, title: name, url: `/a/${name}/index.html`, session: name, params: {}, labels: [] });
      await settle(t, db);
    };
    // Pressed in the Thread's pane while the other pane is current: shown there, and nothing else moves.
    const [left, right] = model.arrangement.value!.columns.map(column => column.panes[0]!.key);
    await start("board", "lead", () => {});
    const panes = () => model.arrangement.value!.columns.flatMap(column => column.panes);
    expect(panes().find(pane => pane.key === left)!.selected).toBe(appDocument("board", ""));
    expect(model.arrangement.value!.current).toBe(right);
    expect(model.route.value).toEqual({ view: "conversation", threadId: "b" });
    // Pressed in a pane that is closed before the answer: no tab, and the page the answer made is ended.
    const ended = t.request("apps.call", call => (call.args as { op: string }).op === "file.retire");
    await start("second", "b", () => { model.conversationTabAct({ kind: "close", id: "b" }); });
    expect((await ended).args).toMatchObject({ name: "second" });
    expect(arrangementIds(model.arrangement.value).some(id => id.includes("second"))).toBe(false);
    model.dispose();
  });

  it("shows an App pressed in the Inbox at its address, although its Thread stands in a pane that is not current", async () => {
    const { t, db, model } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], ownerResponds: () => true,
      configure(db) { db.threads.b = summary("b"); db.details.b = details("b"); } });
    model.setConversationSize({ width: 1200, height: 800 });
    await settle(t, db);
    model.conversationTabAct({ kind: "right", id: "b" });
    model.applyRoute({ view: "inbox" });
    const placement = model.captureAppPlacement("lead");
    model.apps.showLaunch("board", "", false, placement.place, placement.holds);
    await settle(t, db);
    expect(model.route.value).toEqual({ view: "conversation", appName: "board", appQuery: "" });
    const shown = model.conversationProjection.value!.panes.map(pane => pane.selected.selected);
    expect(shown).toEqual(["lead", appDocument("board", "")]);
    model.dispose();
  });

  it("opens an App whose address the page was loaded at, before anything was connected", async () => {
    const { t, db, model } = await fixtureModel({ ownerResponds: () => true, unopened: true });
    model.applyRoute(parseRoute("#/apps/board"));
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "epoch-1", capabilities: ["history.window"] } } });
    await settle(t, db);
    expect(model.route.value).toEqual({ view: "conversation", appName: "board", appQuery: "" });
    expect(arrangementIds(model.arrangement.value)).toEqual([appDocument("board", "")]);
    expect(model.apps.tabs.value).toHaveLength(1);
    model.dispose();
  });
});

describe("routes", () => {
  it("keeps the open app in the hash, as a document of the conversation area", () => {
    for (const r of [{ view: "apps" }, { view: "conversation", appName: "board" }, { view: "conversation", appName: "board", appQuery: "key=one_2" }] as const) expect(parseRoute(formatRoute(r))).toEqual(r);
  });

  it("takes Thread ids only in a conversation address", () => {
    expect(parseRoute(`#/conversation/${encodeURIComponent("app:board?")}`)).toEqual({ view: "conversation" });
  });
});

describe("retired named routes", () => {
  it("rejects traversal, separators, invalid encodings and excess segments", () => {
    for (const hash of ["#/apps/board/..", "#/apps/board/a%2Fb", "#/apps/board/%", "#/apps/board/a/b"]) {
      expect(parseRoute(hash)).toEqual({ view: "apps", appRouteInvalid: true });
    }
  });
});

describe("messages from an app's page", () => {
  it("accepts only the known shapes, and bounds the text", () => {
    expect(readAppMessage({ shellboy: true, type: "ready" })).toEqual({ type: "ready" });
    expect(readAppMessage({ shellboy: true, type: "error", kind: "script", message: "x", where: "a.js:1" })).toEqual({ type: "error", kind: "script", message: "x", where: "a.js:1" });
    for (const bad of [null, "x", {}, { shellboy: true }, { shellboy: true, type: "error" }, { shellboy: true, type: "run" }, { type: "ready" }]) expect(readAppMessage(bad)).toBeUndefined();
    const long = readAppMessage({ shellboy: true, type: "error", message: "m".repeat(5000) });
    expect(long?.type === "error" && long.message.length).toBe(2000);
  });
  it("the report names the app and its artifact", () => {
    const text = errorReportText({ name: "board", title: "Board" }, [{ kind: "load", message: "gone.js", where: undefined }]);
    expect(text).toContain("artifact board");
    expect(text).toContain("load: gone.js");
  });
  it("includes only whole error entries within the report limit", () => {
    const first = "first: " + "a".repeat(2000);
    const next = "next: " + "b".repeat(2000);
    const last = "last: " + "c".repeat(2000);
    const deferred = "save for the next report: " + "d".repeat(2000);
    const entries = [first, next, last, deferred].map(message => ({ kind: "script", message, where: undefined }));
    const text = errorReportText({ name: "board", title: "Board" }, entries);
    for (const message of [first, next, last]) expect(text).toContain(message);
    expect(text).not.toContain("save for the next report:");
  });
});

describe("the API relay", () => {
  const opened = async () => {
    const made = await fixtureModel({ route: "apps" });
    void made.model.apps.open("board");
    await settle(made.t, made.db);
    return made;
  };
  it("forwards a call for the tab's app and returns the gateway's reply", async () => {
    const { t, db, model } = await opened();
    const reply = model.apps.call("board", "data.read", { path: "a" });
    await settle(t, db);
    expect(await reply).toEqual({ ok: true, result: { echoed: "data.read" } });
    expect(t.calls("apps.call")[0]!.args).toEqual({ name: "board", session: "s1", op: "data.read", args: { path: "a" } });
  });
  it("hint waits don't take the slots ordinary reads need", async () => {
    const { t, db, model } = await opened();
    const plain = db.answer;
    db.answer = (c) => (c.command === "apps.call" ? plain(c) : plain(c));
    const before = t.calls().length;
    for (let i = 0; i < 6; i++) void model.apps.call("board", "data.wait", {});
    expect(t.calls().length).toBe(before + 6);
    await settle(t, db);
  });
  it("bounds an app's outstanding calls, and closing the tab cancels them", async () => {
    const { t, model } = await opened();
    const calls = Array.from({ length: MAX_APP_CALLS + 1 }, () => model.apps.call("board", "data.wait", {}));
    expect(await calls[MAX_APP_CALLS]).toMatchObject({ ok: false, error: { code: "busy" } });
    model.apps.close("board");
    expect(t.cancels().length).toBe(MAX_APP_CALLS);
    expect(await calls[0]).toMatchObject({ ok: false, error: { code: "cancelled" } });
  });
  it("keeps an app's file session out of error text", () => {
    const m = readAppMessage({ shellboy: true, type: "error", message: `Couldn't load http://h:1/a/${"a".repeat(32)}/gone.js`, where: `http://h:1/a/${"b".repeat(32)}/x.js:3` });
    expect(m).toMatchObject({ message: "Couldn't load gone.js", where: "x.js:3" });
  });
  it("accepts only known shapes from a page", () => {
    expect(readAppMessage({ shellboy: true, type: "call", id: 1, op: "x", args: { a: 1 } })).toEqual({ type: "call", id: 1, op: "x", args: { a: 1 } });
    for (const bad of [{ shellboy: true, type: "call" }, { shellboy: true, type: "call", id: "1", op: "x" }]) expect(readAppMessage(bad)).toBeUndefined();
  });
});

describe("AppsModel over the fake transport", () => {
  it("reads an explicitly scoped Thread's apps when the view opens, and asks the gateway for one ticket per open", async () => {
    const quiet = await fixtureModel({ route: "inbox" });
    expect(quiet.t.calls("apps.list")).toHaveLength(0);
    const { t, db, model } = await fixtureModel({ route: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await settle(t, db);
    expect(t.calls("apps.list")).toHaveLength(1);
    expect(t.calls("apps.list")[0]!.args).toEqual({ thread: model.selectedId.value });
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["board", "second"]);
    model.applyRoute({ view: "conversation", appName: "board", appQuery: "" });
    await settle(t, db);
    model.applyRoute({ view: "inbox" });
    model.applyRoute({ view: "conversation", appName: "board", appQuery: "" });
    await settle(t, db);
    expect(t.calls("apps.open")).toHaveLength(1);
    expect(model.apps.tabs.value).toHaveLength(1);
    expect(model.apps.tabs.value[0]).toMatchObject({ url: "/a/s1/index.html", session: "s1", thread: "lead", threadState: "ok" });
  });
  it("Refresh shows a new app without a restart", async () => {
    const { t, db, model } = await fixtureModel({ route: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await settle(t, db);
    const plain = db.answer;
    db.answer = (c) => (c.command === "apps.list" ? { ok: true, result: { apps: [{ name: "fresh", thread: "lead", title: "Fresh" }] } } : plain(c));
    void model.apps.refresh();
    await settle(t, db);
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["fresh"]);
  });
  it("never shows the previous Thread's apps under another Thread", async () => {
    const { t, db, model } = await fixtureModel({ route: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await settle(t, db);
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["board", "second"]);
    const held = t.request("apps.list", call => (call.args as { thread?: string }).thread === "elsewhere");
    const publications: { thread: string | undefined; apps: string[] }[] = [];
    const unsubscribe = model.apps.list.subscribe(list => publications.push({ thread: list.thread, apps: list.apps.map(app => app.name) }));
    try {
      model.applyRoute({ view: "apps", threadId: "elsewhere" });
      const read = await held;
      expect(model.apps.list.value).toMatchObject({ thread: "elsewhere", apps: [], loading: true });
      expect(publications.some(list => list.thread === "elsewhere" && list.apps.some(name => name === "board" || name === "second"))).toBe(false);
      const refused = signalArrival(() => {
        const list = model.apps.list.value;
        return list.thread === "elsewhere" ? list.error : undefined;
      });
      try {
        t.ownerError(read.id, "owner_failed");
        expect(await refused.promise).toMatchObject({ kind: "owner", code: "owner_failed" });
      } finally { refused.dispose(); }
    } finally { unsubscribe(); }
    expect(model.apps.list.value.apps).toEqual([]);
    expect(model.apps.list.value.error).toBeDefined();
  });
  it("reaches apps beyond the first page through Core's cursor", async () => {
    const { t, db, model } = await fixtureModel({ route: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await settle(t, db);
    const plain = db.answer;
    db.answer = (c) => {
      if (c.command !== "apps.list") return plain(c);
      const cursor = (c.args as { cursor?: string }).cursor;
      return cursor === undefined
        ? { ok: true, result: { apps: [{ name: "a1", thread: "lead", title: "A1" }], next_cursor: "page2" } }
        : { ok: true, result: { apps: [{ name: "a2", thread: "lead", title: "A2" }] } };
    };
    void model.apps.refresh();
    await settle(t, db);
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["a1"]);
    expect(model.apps.list.value.next).toBeDefined();
    void model.apps.more();
    await settle(t, db);
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["a1", "a2"]);
    expect(model.apps.list.value.next).toBeUndefined();
  });
  it("drops a global rebuild response after the catalog scope is replaced", async () => {
    const { t, db, model } = await fixtureModel({ route: "apps" });
    // Hold only catalog replies; the sidebar also requalifies on a list-only hint.
    t.onCall = call => { if (call.command === "apps.list") db.answered.add(call.id); };
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await settle(t, db);
    const globalRebuild = t.calls("apps.list").at(-1)!;
    model.applyRoute({ view: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await settle(t, db);
    const threadRead = t.calls("apps.list").at(-1)!;
    expect(threadRead.args).toEqual({ thread: "lead" });
    t.ok(globalRebuild.id, { apps: [{ name: "obsolete-global" }] });
    await settle(t, db);
    expect(model.apps.list.value).toMatchObject({ thread: "lead", apps: [], loading: true });
    t.ok(threadRead.id, { apps: [{ name: "thread-app", thread: "lead" }] });
    await settle(t, db);
    expect(model.apps.list.value.apps.map((app) => app.name)).toEqual(["thread-app"]);
    model.dispose();
  });
  it("keeps an invalidation through a failed Show more and removes the archived card", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = (c) => {
      if (c.command !== "apps.list") return plain(c);
      const cursor = (c.args as { cursor?: string }).cursor;
      if (cursor === undefined) return { ok: true, result: { apps: [{ name: "archived" }], next_cursor: "opaque-page" } };
      return { ok: false, code: "owner_failed" };
    };
    model.applyRoute({ view: "apps" });
    await flush();
    const initial = t.calls("apps.list").at(-1)!;
    t.ok(initial.id, { apps: [{ name: "archived" }], next_cursor: "opaque-page" });
    await flush();
    void model.apps.more();
    await flush();
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await flush();
    expect(t.calls("apps.list")).toHaveLength(2);
    const pending = t.calls("apps.list").at(-1)!;
    t.ownerError(pending.id, "owner_failed");
    await flush();
    expect(model.apps.list.value.error).toBeDefined();
    const followup = t.calls("apps.list").at(-1)!;
    expect(followup.args).toEqual({});
    t.ok(followup.id, { apps: [{ name: "surviving-later" }] });
    await flush();
    expect(model.apps.list.value.apps.map((app) => app.name)).toEqual(["surviving-later"]);
    expect(model.apps.list.value.error).toBeUndefined();
    model.dispose();
  });
  it.each(["more", "refresh"] as const)("honors %s clicked during a hint read", async action => {
    const { t, model, db } = await fixtureModel({ route: "inbox" });
    respondAsOwner(t, db, call => call.command !== "apps.list");
    model.applyRoute({ view: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await flush();
    t.ok(t.calls("apps.list").at(-1)!.id, { apps: [{ name: "before", thread: "lead" }], next_cursor: "old" });
    await flush();
    const notification = t.request("apps.list", call => (call.args as { thread?: string }).thread === "lead");
    t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
    const hint = await notification;
    expect(model.apps.list.value.readBlock).toBeUndefined();
    const request = action === "more" ? model.apps.more() : model.apps.refresh();
    t.ok(hint.id, { apps: [{ name: "replaced", thread: "lead" }], next_cursor: "fresh" });
    await flush();
    const explicit = t.calls("apps.list").at(-1)!;
    expect(explicit.id).not.toBe(hint.id);
    expect(explicit.args).toEqual(action === "more" ? { thread: "lead", cursor: "fresh" } : { thread: "lead" });
    t.ok(explicit.id, { apps: [{ name: "result", thread: "lead" }] });
    await request;
    expect(model.apps.list.value.apps.map(app => app.name)).toEqual(action === "more" ? ["replaced", "result"] : ["result"]);
    model.dispose();
  });
  it("publishes a one-page Refresh before rebuilding for a queued hint", async () => {
    const { t, model, db } = await fixtureModel({ route: "inbox" });
    respondAsOwner(t, db, call => call.command !== "apps.list");
    try {
      model.applyRoute({ view: "conversation", threadId: "lead" });
      model.applyRoute({ view: "apps", threadId: "lead" });
      await flush();
      const latest = () => t.calls("apps.list").at(-1)!;
      t.ok(latest().id, { apps: [{ name: "before", thread: "lead" }], next_cursor: "old" });
      await flush();
      const more = model.apps.more();
      await flush();
      t.ok(latest().id, { apps: [{ name: "second", thread: "lead" }] });
      await more;
      expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["before", "second"]);

      const refresh = model.apps.refresh();
      await flush();
      const explicit = latest();
      const queued = t.request("apps.list", call => (call.args as { thread?: string }).thread === "lead");
      t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
      await flush();
      t.ok(explicit.id, { apps: [{ name: "explicit", thread: "lead" }], next_cursor: "ignored" });
      await flush();
      await refresh;
      expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["explicit"]);
      const replacement = await queued;
      expect(replacement.id).not.toBe(explicit.id);
      expect(replacement.args).toEqual({ thread: "lead" });
      t.ok(replacement.id, { apps: [{ name: "fresh", thread: "lead" }], next_cursor: "fresh-next" });
      await flush();
      expect(latest().id).toBe(replacement.id);
      expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["fresh"]);
      expect(model.apps.list.value.next).toBe("fresh-next");
    } finally { model.dispose(); }
  });
  it("disables both catalog controls during a Thread Refresh with a continuation", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    model.applyRoute({ view: "conversation", threadId: "lead" });
    model.applyRoute({ view: "apps", threadId: "lead" });
    await flush();
    const initial = t.calls("apps.list").at(-1)!;
    t.ok(initial.id, { apps: [{ name: "thread-card", thread: "lead" }], next_cursor: "thread-cursor" });
    await flush();
    expect(model.apps.list.value.readBlock).toBeUndefined();

    void model.apps.refresh();
    await flush();
    const refresh = t.calls("apps.list").at(-1)!;
    expect(model.apps.list.value.loading).toBe(true);
    expect(model.apps.list.value.readBlock).toBe("busy");
    const callCount = t.calls("apps.list").length;
    await model.apps.more();
    expect(t.calls("apps.list")).toHaveLength(callCount);
    expect(refresh.args).toEqual({ thread: "lead" });
    t.ok(refresh.id, { apps: [{ name: "refreshed-card", thread: "lead" }], next_cursor: "refreshed-cursor" });
    await flush();
    expect(model.apps.list.value.next).toBe("refreshed-cursor");
    expect(model.apps.list.value.readBlock).toBeUndefined();
    model.dispose();
  });
  it("keeps an admitted Show more page when a hint arrives during reconciliation", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    model.applyRoute({ view: "apps" });
    await flush();
    const initial = t.calls("apps.list").at(-1)!;
    t.ok(initial.id, { apps: [{ name: "a2" }, { name: "a1" }], next_cursor: "opaque-first" });
    await flush();

    void model.apps.more();
    await flush();
    const firstPage = t.calls("apps.list").at(-1)!;
    expect(firstPage.args).toEqual({ cursor: "opaque-first" });
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await flush();
    expect(t.calls("apps.list")).toHaveLength(2);
    t.ok(firstPage.id, { apps: [{ name: "a1" }, { name: "a0" }], next_cursor: "opaque-later" });
    await flush();
    expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["a2", "a1", "a0"]);
    const rebuildFirst = t.calls("apps.list").at(-1)!;
    expect(rebuildFirst.args).toEqual({});
    t.ok(rebuildFirst.id, { apps: [{ name: "new" }, { name: "a2" }], next_cursor: "opaque-changed" });
    await flush();
    const rebuildSecond = t.calls("apps.list").at(-1)!;
    expect(rebuildSecond.args).toEqual({ cursor: "opaque-changed" });
    t.ok(rebuildSecond.id, { apps: [{ name: "a1" }, { name: "a0" }], next_cursor: "opaque-later" });
    await flush();
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["new", "a2", "a1", "a0"]);
    expect(model.apps.list.value.next).toBe("opaque-later");
    expect(model.apps.list.value.readBlock).toBeUndefined();
    model.dispose();
  });
  it("Show more with no hint starts at the published cursor without restarting", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    model.applyRoute({ view: "apps" });
    await flush();
    const first = t.calls("apps.list").at(-1)!;
    t.ok(first.id, { apps: [{ name: "a" }], next_cursor: "opaque-next" });
    await flush();
    void model.apps.more();
    await flush();
    const next = t.calls("apps.list").at(-1)!;
    expect(next.args).toEqual({ cursor: "opaque-next" });
    expect(t.calls("apps.list")).toHaveLength(2);
    t.ok(next.id, { apps: [{ name: "b" }] });
    await flush();
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["a", "b"]);
    model.dispose();
  });
  it("coalesces repeated owner hints into one follow-up catalog read", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    model.applyRoute({ view: "apps" });
    await flush();
    const current = t.calls("apps.list").at(-1)!;
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await flush();
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await flush();
    expect(t.calls("apps.list")).toHaveLength(1);
    t.ok(current.id, { apps: [{ name: "first" }] });
    await flush();
    const followup = t.calls("apps.list").at(-1)!;
    expect(t.calls("apps.list")).toHaveLength(2);
    expect(followup.args).toEqual({});
    t.ok(followup.id, { apps: [{ name: "first" }] });
    await flush();
    expect(t.calls("apps.list")).toHaveLength(2);
    expect(model.apps.list.value.apps.map((a) => a.name)).toEqual(["first"]);
    model.dispose();
  });
  it("does not retry a refused parameter launch on an owner list hint", async () => {
    const { t, db, model } = await fixtureModel({ route: "apps" });
    const plain = db.answer;
    db.answer = (c) => c.command === "apps.open" ? { ok: false, code: "temporary_failure" }
      : plain(c);
    model.applyRoute({ view: "conversation", appName: "board", appQuery: "note=named" });
    await settle(t, db);
    expect(t.calls("apps.open")).toHaveLength(1);
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await settle(t, db);
    expect(t.calls("apps.open")).toHaveLength(1);
    model.dispose();
  });
  it("reuses a retained global page on return, but not after a list hint while away", async () => {
    const { t, db, model } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    let name = "original";
    db.answer = c => c.command === "apps.list" ? { ok: true, result: { apps: [{ name }] } } : plain(c);
    model.applyRoute({ view: "apps" });
    await settle(t, db);
    expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["original"]);
    model.applyRoute({ view: "inbox" });
    name = "replacement";
    model.applyRoute({ view: "apps" });
    await settle(t, db);
    expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["original"]);
    model.applyRoute({ view: "inbox" });
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    model.applyRoute({ view: "apps" });
    await settle(t, db);
    expect(model.apps.list.value.apps.map(app => app.name)).toEqual(["replacement"]);
    model.dispose();
  });
  it("a refused open reports it and opens no tab", async () => {
    const { t, db, model } = await fixtureModel({ route: "apps" });
    const plain = db.answer;
    db.answer = (c) => (c.command === "apps.open" ? { ok: false, code: "not_an_app" } : plain(c));
    const refused = model.apps.open("half");
    await settle(t, db);
    expect(model.apps.tabs.value).toHaveLength(0);
    expect(await refused).toMatchObject({ kind: "refused" });
  });
  it("an archived or deleted bound Thread keeps the tab", async () => {
    const { t, db, model } = await fixtureModel({ route: "apps" });
    const plain = db.answer;
    db.answer = (c) => (c.command === "thread.get" ? { ok: true, result: { thread_id: "lead", title: "x", archived_at: "2026-11-01T00:00:00+00:00" } } : plain(c));
    void model.apps.open("board");
    await settle(t, db);
    expect(model.apps.tabs.value[0]!.threadState).toBe("archived");
    model.apps.close("board");
    db.answer = (c) => (c.command === "thread.get" ? { ok: false, code: "thread_not_found" } : plain(c));
    void model.apps.open("board");
    await settle(t, db);
    expect(model.apps.tabs.value[0]!.threadState).toBe("missing");
  });
  it("keeps a bounded number of errors per tab", async () => {
    const { t, db, model } = await fixtureModel({ route: "apps" });
    void model.apps.open("board");
    await settle(t, db);
    for (let i = 0; i < MAX_APP_ERRORS + 5; i++) model.apps.report("board", { kind: "script", message: String(i), where: undefined });
    const errors = model.apps.tabs.value[0]!.errors;
    expect(errors).toHaveLength(MAX_APP_ERRORS);
    expect(errors.at(-1)!.message).toBe(String(MAX_APP_ERRORS + 4));
  });
});

describe("owner-qualified Apps admission", () => {
  function owner() {
    const t = new FakeTransport();
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, connect: () => t, retainedBudget: new RetainedBudget(), deferWatch: () => {} });
    const apps = new AppsModel(new Operations(data.link, () => "id", undefined, undefined, fixtureReadSession), data, () => refusalTranslator("en"));
    const select = (instance_id: string) => t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", owner: { state: "connected", info: { instance_id, protocol_version: 5, capabilities: [] } } });
    data.start();
    t.open();
    select("first");
    return { data, t, apps, select };
  }

  it("keeps Send pending when a new error arrives and settles only the reported errors", async () => {
    const { apps, data, t } = owner();
    try {
      const opening = t.request("apps.open", () => true);
      const opened = apps.open("board");
      const thread = t.request("thread.get", () => true);
      t.ok((await opening).id, { name: "board", title: "Board", url: "/a/board/index.html", session: "board", params: {}, labels: [], thread: "lead" });
      t.ok((await thread).id, { thread_id: "lead", title: "Lead" });
      expect(await opened).toMatchObject({ kind: "accepted" });
      const error = (message: string) => ({ kind: "script", message, where: undefined });
      apps.report("board", error("first error"));
      const admitted = t.request("message.send", () => true);
      const sending = apps.sendErrors("board");
      const call = await admitted;
      apps.report("board", error("second error"));
      expect(apps.tabs.value[0]?.send.kind).toBe("sending");
      expect(call.args).toMatchObject({ thread_id: "lead", text: expect.stringContaining("first error") });
      expect((call.args as { text: string }).text).not.toContain("second error");
      t.ok(call.id, { message_id: "app-report", thread_id: "lead" });
      await sending;
      expect(apps.tabs.value[0]?.errors.map(e => e.message)).toEqual(["second error"]);
      expect(apps.tabs.value[0]?.send.kind).toBe("idle");
    } finally { apps.close("board"); data.stop(); }
  });

  it("ignores a report receipt from the launch that a reload replaced", async () => {
    const { apps, data, t } = owner();
    const launch = async (url: string, open: () => ReturnType<typeof apps.open>) => {
      const opening = t.request("apps.open", () => true);
      const thread = t.request("thread.get", () => true);
      const result = open();
      t.ok((await opening).id, { name: "board", title: "Board", url, session: url.split("/")[2], params: {}, labels: [], thread: "lead" });
      t.ok((await thread).id, { thread_id: "lead", title: "Lead" });
      const accepted = await result;
      if (accepted.kind !== "accepted") throw new Error("Expected an open App");
      return accepted.tab;
    };
    try {
      const tab = await launch("/a/first/index.html", () => apps.open("board"));
      apps.report("board", { kind: "script", message: "old error", where: undefined });
      const admitted = t.request("message.send", () => true);
      const sending = apps.sendErrors("board");
      const call = await admitted;
      await launch("/a/reopened/index.html", () => apps.reload(tab.id));
      apps.report("board", { kind: "script", message: "new launch error", where: undefined });
      t.ok(call.id, { message_id: "old-report", thread_id: "lead" });
      await sending;
      expect(apps.tabs.value[0]?.errors.map(e => e.message)).toEqual(["new launch error"]);
      expect(apps.tabs.value[0]?.send.kind).toBe("idle");
    } finally { apps.close("board"); data.stop(); }
  });

  it("reloads by stable ID and keeps one tab for the same App and values over a restarted Core", async () => {
    const { apps, data, t, select } = owner();
    const params = { note: "one" };
    const request = () => t.request("apps.open", call => (call.args as { name?: string } | undefined)?.name === "board");
    const accept = (id: number, url: string) => t.ok(id, { name: "board", title: "Board", url, session: url.split("/")[2], params, labels: ["one"] });
    const first = request();
    const original = apps.open("board", "note=one");
    expect(await apps.open("board", "note=%6Fne")).toEqual({ kind: "retired" });
    accept((await first).id, "/a/first/index.html");
    const opened = await original;
    if (opened.kind !== "accepted") throw new Error("Expected an open tab");
    const next = request();
    const reloading = apps.reload(opened.tab.id);
    apps.report("board", { kind: "script", message: "During reload", where: undefined }, "note=one");
    const focused = await apps.open("board", "note=%6Fne");
    expect(focused).toMatchObject({ kind: "accepted", tab: { id: opened.tab.id, url: "/a/first/index.html", session: "first" } });
    accept((await next).id, "/a/reload/index.html");
    expect(await reloading).toMatchObject({ kind: "accepted", tab: { id: opened.tab.id, url: "/a/reload/index.html", session: "reload" } });
    select("second");
    expect(await apps.open("board", "note=one")).toMatchObject({ kind: "accepted", tab: { id: opened.tab.id, url: "/a/reload/index.html", session: "reload" } });
    data.stop();
  });
  it("validates focus without minting or rewriting an existing tab", async () => {
    const { apps, data, t } = owner();
    const selected = peekOwnerScope(data);
    if (!scopeInfo(selected)) throw new Error("Expected selected Core");
    const launch = async (folderKey: string, focusOnly: boolean, reply: Record<string, unknown>) => {
      const request = t.request("apps.open", call => (call.args as { folder_key?: string }).folder_key === folderKey);
      const result = apps.openResolvedLink(selected, { name: "board", folderKey }, { note: "one" }, new Cancel());
      const receipt = await request;
      const args = receipt.args as { name: string; params: Record<string, string>; focus_only?: boolean };
      expect(args.name).toBe("board");
      expect(args.params.note).toBe("one");
      expect(args.focus_only === true).toBe(focusOnly);
      expect(receipt.selected_instance).toBe("first");
      t.ok(receipt.id, { name: "board", folder_key: folderKey, ...reply });
      const settled = await result;
      if (settled.kind !== "accepted") throw new Error("Expected accepted app");
      return settled.tab;
    };
    const params = { note: "one" };
    const tab = await launch("old", false, { url: "/a/old", session: "old", params, labels: ["one"] });
    expect(await launch("old", true, {})).toBe(tab);
    const focused = await launch("new", true, {});
    expect(focused.id).toBe(tab.id);
    expect(focused.url).toBe(tab.url);
    expect(apps.tabs.value[0]).toBe(tab);
    data.stop();
  });
  it("settles the original viewer read across a refused reload", async () => {
    const { apps, data, t } = owner();
    const requestOpen = () => t.request("apps.open", call => {
      const args = call.args as { name: string; params: { path: string } };
      return args.name === "board" && args.params.path === "notes.txt";
    });
    try {
      const launch = requestOpen();
      const opening = apps.open("board", "path=notes.txt");
      t.ok((await launch).id, { name: "board", url: "/a/viewer/index.html", session: "grant-a", params: { path: "notes.txt" }, labels: ["notes.txt"] });
      const opened = await opening;
      if (opened.kind !== "accepted") throw new Error("Expected accepted viewer");
      const read = t.request("apps.call", call => {
        const args = call.args as { name: string; op: string; session: string; args: { path: string } };
        return call.selected_instance === "first" && args.name === "board" && args.op === "file.read"
          && args.session === "grant-a" && args.args.path === "notes.txt";
      });
      const outcome = apps.call("board", "file.read", { path: "notes.txt" }, "path=notes.txt");
      const held = await read;
      const rejected = requestOpen();
      const reloading = apps.reload(opened.tab.id);
      t.ownerError((await rejected).id, "invalid_params", "No longer valid");
      expect((await reloading).kind).toBe("refused");
      expect(apps.tabs.value[0]?.session).toBe("grant-a");
      expect(t.sent.some(call => call.t === "call" && call.command === "apps.call" && (call.args as { op: string }).op === "file.retire")).toBe(false);
      t.ok(held.id, { ok: true, result: { base64: "bm90ZXM=", next_cursor: null } });
      expect(await outcome).toEqual({ ok: true, result: { base64: "bm90ZXM=", next_cursor: null } });
    } finally { data.stop(); }
  });
  it("ends the session of an open that a restarted Core overtook, and opens nothing", async () => {
    const { apps, data, t, select } = owner();
    try {
      const asked = t.request("apps.open", () => true), opening = apps.open("board"), { id } = await asked;
      select("second");
      const ended = t.request("apps.call", call => (call.args as { op: string }).op === "file.retire");
      t.ok(id, { name: "board", url: "/a/late/index.html", session: "late", params: {}, labels: [] });
      expect(await opening).toEqual({ kind: "retired" });
      expect(await ended).toMatchObject({ selected_instance: "second", args: { name: "board", session: "late" } });
    } finally { data.stop(); }
  });
  it("settles two different parameter sets independently", async () => {
    const { apps, data, t } = owner();
    const request = (note: string) => t.request("apps.open", call => (call.args as { name?: string } | undefined)?.name === "board" && (call.args as { params?: Record<string, string> } | undefined)?.params?.note === note);
    const first = request("one");
    const second = request("two");
    const a = apps.open("board", "note=one");
    const b = apps.open("board", "note=two");
    for (const [receipt, note] of [[await second, "two"], [await first, "one"]] as const) {
      t.ok(receipt.id, { name: "board", title: "Board", url: `/a/${note}/index.html`, session: note, params: { note }, labels: [note] });
    }
    const one = await a, two = await b;
    if (one.kind !== "accepted" || two.kind !== "accepted") throw new Error("Expected two open tabs");
    expect(one.tab.params.note).toBe("one");
    expect(two.tab.params.note).toBe("two");
    const bad = request("one"), good = request("two");
    const rejected = apps.reload(one.tab.id), accepted = apps.reload(two.tab.id);
    t.ownerError((await bad).id, "invalid_params", "No longer valid", { parameter: "note" });
    t.ok((await good).id, { name: "board", url: "/a/new-two/index.html", session: "new-two", params: { note: "two" }, labels: ["two"] });
    expect(await rejected).toEqual({ kind: "refused", refusal: { message: "Couldn't open the app.", field: "note" } });
    expect(await accepted).toMatchObject({ kind: "accepted", tab: { url: "/a/new-two/index.html", session: "new-two" } });
    expect(apps.tabs.value.find(tab => tab.query === "note=one")?.launchRefusal?.field).toBe("note");
    expect(apps.tabs.value.find(tab => tab.query === "note=two")?.launchRefusal).toBeUndefined();
    data.stop();
  });
});
