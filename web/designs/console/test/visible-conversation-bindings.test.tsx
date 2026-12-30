// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { oneColumn, reduceArrangement } from "../../../ui-core/src/arrangement";
import { ArrangementRecord } from "../../../ui-core/src/arrangement-record";
import { MAX_WATCHED_THREADS } from "../../../data/src/store";
import type { Handle } from "../../../data/src";
import { animationClock } from "../../../test-support/animation-clock";
import { Conversation } from "../screens/Conversation";
import { refusalWords } from "../../../ui-core/src/refusal-words";


it("admits each visible selection, retries just the busy slot, and retires hidden and replaced conversations", async () => {
  const initial = reduceArrangement(oneColumn(["lead"], "lead"), "lead", { kind: "right", id: "broken" })!;
  const records = new Map<string, string>();
  const record = new ArrangementRecord(() => ({ getItem: key => records.get(key) ?? null,
    setItem: (key, value) => { records.set(key, value); }, removeItem: key => { records.delete(key); } }));
  record.write("/temp/owner-a", initial);
  const saved = new Map(records);
  const leases: Handle[] = [];
  const writes: string[] = [];
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", arrangementRecord: record,
    onNavigate: hash => writes.push(hash), ownerResponds: () => true,
    configureData(store) {
      for (let i = 0; i < MAX_WATCHED_THREADS - 1; i++) {
        const out = store.observeThread(store.threadContext(`held-watch-${i}`));
        if (!out.ok) throw new Error("Could not fill the admission budget");
        leases.push(out.value);
      }
    },
  });
  model.setConversationSize({ width: 1000, height: 700 });
  const host = document.body.appendChild(document.createElement("div"));
  const section = (id: string) => host.querySelector(`[data-conversation-thread="${id}"]`);
  const composer = (id: string) => section(id)?.querySelector("[data-conversation-composer]");
  const retry = () => [...(section("broken")?.querySelectorAll("button") ?? [])].find(button => button.textContent === model.t.peek()("action.retry"));
  const visible = async (published: () => boolean, action?: () => void) => {
    const outcome = domPublication(host, published);
    try { if (action) act(action); await outcome.promise; }
    finally { outcome.dispose(); }
  };
  const args = (call: { args?: unknown }) => (call.args as { thread_id?: string } | undefined)?.thread_id;
  const Slots = () => <Conversation panelPlacement="dock" model={model} surface={model.surface.value} panelView={{ kind: "absent" }} />;
  try {
    await visible(() => !!composer("lead") && !!retry(), () => render(<Slots />, host));
    expect(composer("broken")).toBeFalsy();
    const lead = composer("lead");
    const leadBinding = model.bindingFor("lead");
    const brokenDetail = t.request("thread.get", call => args(call) === "broken");
    const retiredLead = t.request("history.pending_cohort", call => args(call) === "lead");
    const retainedBroken = t.request("history.pending_cohort", call => args(call) === "broken");
    leases.pop()!.close();
    act(() => retry()!.click());
    const call = await brokenDetail;
    expect(args(call)).toBe("broken");
    await visible(() => !!composer("broken"), () => t.ok(call.id, db.details.broken));
    expect(writes).toEqual([]);
    expect(composer("lead")).toBe(lead);
    expect(model.bindingFor("lead")).toBe(leadBinding);

    const lost = (thread_ids: string[]) => t.pushRaw(JSON.stringify({ t: "pending_hold_lost", thread_ids }));
    act(() => lost(["lead"]));
    const a = await retiredLead;
    const b = await retainedBroken;
    const broken = composer("broken");
    const brokenBinding = model.bindingFor("broken");
    const send = t.send.bind(t);
    let finishWatch!: () => void;
    const watch = new Promise<void>(resolve => { finishWatch = resolve; });
    const wire = vi.spyOn(t, "send").mockImplementation(frame => {
      const sent = send(frame);
      if (sent && frame.t === "watch" && !frame.thread_ids.includes("lead") && frame.thread_ids.includes("broken")) finishWatch();
      return sent;
    });
    try {
      await visible(() => !section("lead") && !!composer("broken"), () => model.conversationTabAct({ kind: "close", id: "lead" }));
      await watch;
    } finally { wire.mockRestore(); }
    expect(t.wasCanceled(a.id)).toBe(true);
    expect(t.wasCanceled(b.id)).toBe(false);
    expect(composer("broken")).toBe(broken);
    expect(model.bindingFor("broken")).toBe(brokenBinding);
    const nextBroken = t.request("history.pending_cohort", call => args(call) === "broken");
    act(() => {
      lost(["lead", "broken"]);
      t.ok(b.id, { read_sequence: 0, pending: { items: [], total: 0, total_exact: true } });
    });
    const live = await nextBroken;
    expect(args(live)).toBe("broken");
    expect(t.calls("history.pending_cohort").filter(call => args(call) === "lead").at(-1)?.id).toBe(a.id);

    // Return to the original record, then switch stores with both selections visible.
    const announce = (data_dir: string, instance_id: string) => t.push({ t: "hello", data_dir, enrolled_owner: null, bridge_version: "0.0.1",
      owner: { state: "connected", info: { protocol_version: 5, instance_id, capabilities: ["history.window"] } } });
    const switchRead = t.request("thread.get", call => args(call) === "broken");
    act(() => announce("/temp/intermediate", "middle"));
    await visible(() => !!composer("broken"), () => model.applyRoute({ view: "conversation", threadId: "broken" }));
    t.ok((await switchRead).id, db.details.broken);
    for (const [key, value] of saved) records.set(key, value);
    await visible(() => !!composer("lead") && !!composer("broken"), () => announce("/temp/owner-a", "return"));
    const leadAtSwitch = t.request("history.pending_cohort", call => args(call) === "lead");
    const brokenAtSwitch = t.request("history.pending_cohort", call => args(call) === "broken");
    act(() => lost(["lead", "broken"]));
    const [holdA, holdB] = await Promise.all([leadAtSwitch, brokenAtSwitch]);
    const freshDetail = t.request("thread.get", call => args(call) === "broken");
    act(() => announce("/temp/other", "other"));
    const fresh = await freshDetail;
    await visible(() => !section("lead") && !!composer("broken"), () => t.ok(fresh.id, db.details.broken));
    expect(t.wasCanceled(holdA.id)).toBe(true);
    expect(t.wasCanceled(holdB.id)).toBe(true);
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose();
    for (const lease of leases) lease.close();
  }
});

it("clears a legacy open refusal when a different store can show the conversation", async () => {
  const leases: Handle[] = [];
  const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    configureData(store) {
      for (let i = 0; i < MAX_WATCHED_THREADS - 1; i++) {
        const out = store.observeThread(store.threadContext(`held-watch-${i}`));
        if (out.ok) leases.push(out.value);
      }
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const Current = () => <Conversation panelPlacement="dock" model={model} surface={model.surface.value} panelView={{ kind: "absent" }} />;
  const composer = () => host.querySelector("[data-conversation-composer]");
  try {
    act(() => render(<Current />, host));
    act(() => model.openThread("broken"));
    const refused = model.surface.peek();
    if (refused.kind !== "admitted" || !refused.error) throw new Error("Expected a legacy refusal over the admitted conversation");
    const refusal = refusalWords(model.t.peek(), "read", refused.error);
    expect(host.textContent).toContain(refusal);
    for (const lease of leases.splice(0)) lease.close();
    const switched = domPublication(host, () => !!composer() && !host.textContent!.includes(refusal));
    try {
      act(() => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-b",
        owner: { state: "connected", info: { protocol_version: 5, instance_id: "other", capabilities: ["history.window"] } } }));
      await switched.promise;
    } finally { switched.dispose(); }
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose();
    for (const lease of leases) lease.close();
  }
});

it("keeps an open fold in the same store and closes it for the same Thread in a different store", async () => {
  const { model, t } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
  const host = document.body.appendChild(document.createElement("div"));
  const Current = () => <Conversation panelPlacement="dock" model={model} surface={model.surface.value} panelView={{ kind: "absent" }} />;
  const work = () => host.querySelector<HTMLDetailsElement>("[data-work-group]");
  const visible = async (published: () => boolean, action: () => void) => {
    const outcome = domPublication(host, published);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const hello = (data_dir: string, instance_id: string) => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir,
    owner: { state: "connected", info: { protocol_version: 5, instance_id, capabilities: ["history.window"] } } });
  try {
    await visible(() => !!work(), () => render(<Current />, host));
    const group = work()!;
    act(() => { group.open = true; group.dispatchEvent(new Event("toggle")); });
    expect(work()?.open).toBe(true);
    await act(async () => hello("/temp/owner-a", "restart"));
    expect(work()).toBe(group);
    expect(work()?.open).toBe(true);
    await visible(() => !!work() && !work()!.open, () => hello("/temp/owner-b", "other"));
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); }
});

it("publishes a step, branch and received Ask with its sender in the noncurrent host", async () => {
  const split = reduceArrangement(oneColumn(["lead"], "lead"), "lead", { kind: "right", id: "broken" })!;
  let saved: string | null = null;
  const record = new ArrangementRecord(() => ({ getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; } }));
  record.write("/temp/owner-a", split);
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} unobserve() {} disconnect() {}
  });
  const clock = animationClock();
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", arrangementRecord: record,
    ownerResponds: () => true, configure(db) {
      db.threads.broken = { ...db.threads.broken!, state: "running", activity: "running" };
      db.details.broken = { ...db.details.lead!, thread_id: "broken" };
      db.details["named-peer"] = { ...db.details.lead!, thread_id: "named-peer", title: "The reviewing Thread" };
    },
  });
  model.setConversationSize({ width: 1000, height: 700 });
  const host = document.body.appendChild(document.createElement("div"));
  const section = (id: string) => host.querySelector(`[data-conversation-thread="${id}"]`);
  const Slots = () => <Conversation panelPlacement="dock" model={model} surface={model.surface.value} panelView={{ kind: "absent" }} />;
  const visible = async (published: () => boolean, action: () => void) => {
    const outcome = domPublication(host, published);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const includes = (id: string, text: string) => section(id)?.textContent?.includes(text) === true;
  const mark = () => section("broken")?.querySelector('a.bmark[href="#/branches/broken/new-ask"]');
  const ask = () => section("broken")?.querySelector('[data-message-relation="request"]');
  try {
    await visible(() => includes("lead", "Improve history search") && includes("broken", "Check the embedding endpoint"), () => render(<Slots />, host, clock.scheduler));
    expect(model.selectedId.peek()).toBe("lead");

    const rendered = () => includes("broken", "Please review this independently") && includes("broken", "The reviewing Thread")
      && includes("broken", "Inspect B live");
    await visible(rendered, () => {
      db.history.broken!.push({ node_id: "new-ask", kind: "user", excerpt: "Please review this independently", provenance: {
        sender: { kind: "model", thread_id: "named-peer" }, message: { expect_reply: true },
      } });
      db.work.broken = [{ kind: "shell", id: "work-b", execution_id: "b-tool", thread_id: "broken", run_id: "run-b",
        state: "running", description: "Inspect B live", started_at: "2026-11-07T10:19:00Z" }];
      db.historyRevisions.broken = 2;
      t.push({ t: "changed", thread_ids: ["broken"], list: false, config_changed: false });
    });
    const marks = t.request("thread.branches", call => (call.args as { thread_id?: string; range?: unknown }).thread_id === "broken" && !!(call.args as { range?: unknown }).range);
    const receipt = t.request("message.get", call => (call.args as { message_id?: string }).message_id === "new-ask");
    act(() => {
      const box = section("broken")!.querySelector<HTMLElement>(".scroll")!;
      Object.defineProperty(box, "clientHeight", { configurable: true, value: 240 });
      Object.defineProperty(box, "scrollHeight", { configurable: true, value: 240 });
      const rows = [...box.querySelectorAll<HTMLElement>("[data-viewport-key]")];
      rows.forEach((row, index) => vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 36, 600, 36)));
      for (const callback of callbacks) callback(rows.map(target => ({ target, contentRect: target.getBoundingClientRect(),
        borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] })), {} as ResizeObserver);
      box.dispatchEvent(new Event("scroll"));
      clock.deliver();
    });
    const [branchRead, receiptRead] = await Promise.all([marks, receipt]);
    const received = model.t.peek()("convo.relation.ignored");
    await visible(() => !!mark() && ask()?.textContent?.includes(received) === true, () => {
      t.okRaw(branchRead.id, { thread_id: "broken", revision: 2, status: "current", marks: [{ ordinal: 1, node_id: "new-ask", role: "fork", alternatives_count: 2 }] });
      t.ok(receiptRead.id, { message_id: "new-ask", thread_id: "broken", delivery_status: "applied", expect_reply: true, reply: { state: "ignored" } });
    });
    const step = () => section("broken")!.querySelector("[data-run-elapsed]");
    const unchanged = () => {
      expect(includes("lead", "Improve history search")).toBe(true);
      expect(includes("lead", "Inspect B live")).toBe(false);
      expect(includes("lead", "The reviewing Thread")).toBe(false);
      expect(section("lead")!.querySelector("a.bmark, [data-message-relation=request]")).toBeNull();
    };
    unchanged();
    expect(step()).toBeTruthy();
    act(() => model.applyRoute({ view: "conversation", threadId: "broken" }));
    expect(includes("broken", "Inspect B live")).toBe(true);
    expect(step()).toBeTruthy();
    expect(includes("broken", "The reviewing Thread")).toBe(true);
    expect(mark()).toBeTruthy();
    expect(ask()?.textContent).toContain(received);
    unchanged();
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
});

it("returns to the old place after hiding but opens at the end after closing and placing a tab again", async () => {
  const rows = Array.from({ length: 260 }, (_, i) => ({ node_id: `row-${i}`, kind: "user", excerpt: `Reading place ${i}` }));
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    configure(db) { db.history.lead = rows; },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const Current = () => <Conversation panelPlacement="dock" model={model} surface={model.surface.value} panelView={{ kind: "absent" }} />;
  const visible = async (text: string, action: () => void) => {
    const outcome = domPublication(host, () => host.textContent?.includes(text) === true);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const remember = (ordinal: number) => {
    const win = model.bindingFor("lead")!.longReader.peek()!;
    win.view(160, 100, false, { ordinal, totalHeight: 16000 });
  };
  const history = () => t.request("history.window", call => (call.args as { thread_id?: string }).thread_id === "lead");
  try {
    await visible("Reading place 259", () => render(<Current />, host));
    await visible("Check the embedding endpoint", () => { remember(168); model.conversationTabAct({ kind: "place", id: "broken" }); });
    act(() => t.push({ t: "changed", config_changed: false, list: false, thread_ids: ["lead"] }));
    const savedPlace = history();
    act(() => { model.conversationTabAct({ kind: "select", id: "lead" }); });
    const restore = await savedPlace;
    expect(restore.args).toMatchObject({ expect_node_id: "row-168" });
    const restored = db.answer(restore);
    if (!restored.ok) throw new Error("Expected the saved place to be available");
    await visible("Reading place 168", () => t.ok(restore.id, restored.result));
    await visible("Check the embedding endpoint", () => { remember(170); model.conversationTabAct({ kind: "close", id: "lead" }); });
    act(() => t.push({ t: "changed", config_changed: false, list: false, thread_ids: ["lead"] }));
    const freshPlace = history();
    act(() => { model.conversationTabAct({ kind: "place", id: "lead" }); });
    const fresh = await freshPlace;
    expect(fresh.args).not.toHaveProperty("expect_node_id");
    const result = db.answer(fresh);
    if (!result.ok) throw new Error("Expected the end of History to be available");
    await visible("Reading place 259", () => t.ok(fresh.id, result.result));
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); }
});

it.each(["20 senders", "shared pane demand", "same-store restart", "same-instance reconnect", "older scroll"])("resolves mounted sender demand: %s", async mode => {
  const message = (id: string, from = id) => ({ node_id: `node-${id}`, kind: "user", excerpt: `Message ${id}`,
    provenance: { sender: { kind: "model", thread_id: from } } });
  const ids = Array.from({ length: mode === "same-store restart" ? 16 : 20 }, (_, index) => `sender-${index}`);
  const title = (id: string) => `Name of ${id}!`;
  let saved: string | null = null;
  const record = new ArrangementRecord(() => ({ getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; } }));
  if (mode === "shared pane demand") record.write("/temp/owner-a", reduceArrangement(oneColumn(["lead"], "lead"), "lead", { kind: "right", id: "broken" })!);
  const readId = (call: { args?: unknown }) => (call.args as { thread_id?: string }).thread_id;
  let holdFreshCut = false;
  const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", arrangementRecord: record,
    ownerResponds: call => !(call.command === "history.window" && readId(call) === "lead" && (holdFreshCut || mode === "older scroll" && (call.args as { ordinal?: number }).ordinal === 0)),
    configure(db) {
      db.history.lead = mode === "shared pane demand" ? [message("in-a", "shared")]
        : mode === "same-instance reconnect" ? [message("known"), message("unresolved")]
        : mode === "older scroll" ? Array.from({ length: 120 }, (_, i) => i === 19 ? message("earlier") : ({ node_id: `ordinary-${i}`, kind: "user", excerpt: `Ordinary message ${i}` }))
        : ids.map(id => message(id));
      db.history.broken = [message("in-b", "shared")];
      for (const id of [...ids, "shared", "known", "fresh", "earlier"]) db.details[id] = { ...db.details.lead!, thread_id: id, title: title(id) };
    },
  });
  if (mode === "shared pane demand") model.setConversationSize({ width: 1000, height: 700 });
  const host = document.body.appendChild(document.createElement("div"));
  const Slots = () => <Conversation panelPlacement="dock" model={model} surface={model.surface.value} panelView={{ kind: "absent" }} />;
  const has = (thread: string, text: string) => host.querySelector(`[data-conversation-thread="${thread}"]`)?.textContent?.includes(text) === true;
  const visible = async (published: () => boolean, action: () => void) => {
    const outcome = domPublication(host, published);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const draw = () => render(<Slots />, host);
  const leadNamed = (id: string) => has("lead", title(id));
  const reads = (id: string) => t.calls("thread.get").filter(call => readId(call) === id);
  const info = (instance_id: string) => ({ protocol_version: 5, instance_id, capabilities: ["history.window"] });
  try {
    if (mode === "shared pane demand") {
      const read = t.request("thread.get", call => readId(call) === "shared");
      await visible(() => has("lead", "Message in-a") && has("broken", "Message in-b"), draw);
      const call = await read;
      expect(reads("shared")).toHaveLength(1);
      await visible(() => leadNamed("shared") && has("broken", title("shared")), () => t.ok(call.id, db.details.shared));
      expect(reads("shared")).toHaveLength(1);
    } else if (mode === "same-store restart") {
      await visible(() => ids.every(leadNamed), draw);
      holdFreshCut = true;
      const refresh = t.request("history.window", call => readId(call) === "lead");
      act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: info("i2") } }));
      expect(ids.every(leadNamed)).toBe(true);
      const cut = await refresh;
      db.history.lead!.push(message("fresh"));
      db.historyRevisions.lead = 2;
      const answer = db.answer(cut);
      if (!answer.ok) throw new Error("Expected a fresh History cut");
      await visible(() => leadNamed("fresh"), () => t.ok(cut.id, answer.result));
      for (const id of ids) expect(reads(id)).toHaveLength(1);
    } else if (mode === "same-instance reconnect") {
      await visible(() => leadNamed("known"), draw);
      expect(reads("unresolved")).toHaveLength(1);
      const retry = t.request("thread.get", call => readId(call) === "unresolved");
      act(() => {
        t.drop(); t.open();
        t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a",
          owner: { state: "connected", info: info("i1") } });
      });
      const call = await retry;
      await visible(() => leadNamed("unresolved"), () => t.ok(call.id, { ...db.details.lead!, thread_id: "unresolved", title: title("unresolved") }));
      expect(reads("unresolved")).toHaveLength(2);
      expect(reads("known")).toHaveLength(1);
    } else if (mode === "older scroll") {
      vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
      const height = (node: Element) => node.hasAttribute("data-viewport-key") ? 40 : parseFloat((node as HTMLElement).style.height) || 0;
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(160);
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
        return Array.from(this.querySelector(".conversation-items")?.children ?? []).reduce((sum, child) => sum + height(child), 0);
      });
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const scroll = this.closest<HTMLElement>(".scroll")?.scrollTop ?? 0;
        let top = this.matches(".vspace, [data-viewport-key]") ? -scroll : 0;
        if (this.hasAttribute("data-viewport-key")) for (let prev = this.previousElementSibling; prev; prev = prev.previousElementSibling) top += height(prev);
        return new DOMRect(0, top, 600, this.matches(".scroll") ? 160 : this.matches(".conversation-height-token") ? 40 : height(this));
      });
      await visible(() => has("lead", "Ordinary message 119"), draw);
      expect(reads("earlier")).toHaveLength(0);
      const older = t.request("history.window", call => readId(call) === "lead" && (call.args as { ordinal?: number }).ordinal === 0);
      act(() => {
        const box = host.querySelector<HTMLElement>(".scroll")!;
        box.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -160 }));
        box.scrollTop = 330;
        box.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      expect(host.querySelector(".jump-newest button")).not.toBeNull();
      act(() => host.querySelector<HTMLButtonElement>(".history-older button")!.click());
      const cut = await older;
      const answer = db.answer(cut);
      if (!answer.ok) throw new Error("Expected the older page");
      const name = t.request("thread.get", call => readId(call) === "earlier");
      act(() => t.ok(cut.id, answer.result));
      const lookup = await name;
      await visible(() => leadNamed("earlier"), () => {
        t.ok(lookup.id, db.details.earlier);
        const box = host.querySelector<HTMLElement>(".scroll")!;
        box.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -800 }));
        box.scrollTop = 550;
        box.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      expect(reads("earlier")).toHaveLength(1);
    } else {
      await visible(() => ids.every(leadNamed), draw);
      const ordered = t.calls("thread.get").map(readId).filter(id => id?.startsWith("sender-"));
      expect(ordered).toEqual([...ids].reverse());
    }
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
