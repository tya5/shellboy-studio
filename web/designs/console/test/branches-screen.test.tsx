// @vitest-environment happy-dom
// Branches (#138), mounted through the real App on the synthetic three-line family: no flicker across re-reads
// (same row elements, focus, selection, open actions and scroll; no loading row), appended messages and lanes
// that leave earlier rows in place, and the New branch and Rewind flows with the exact owner calls.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { options } from "preact";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeCursor, respondAsOwner, settle } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { AppModel, DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { branchesFamily, type BranchesFixture } from "./fixtures/branches-family";

let host: HTMLElement | undefined;
let models: AppModel[] = [];
beforeEach(() => {
  // Happy DOM does no layout: every observed row reports itself on screen, as a tall viewport would.
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ isIntersecting: true, target } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
  for (const m of models) m.dispose();
  models = [];
  vi.unstubAllGlobals();
});

const text = (el: Element | null | undefined) => el?.textContent ?? "";

async function open(options: { capabilities?: string[]; lang?: "en" | "ja"; refuseRetryTip?: boolean; positionedReads?: boolean; configureFamily?: (family: BranchesFixture) => void } = {}) {
  let family!: BranchesFixture;
  const made = await fixtureModel({ route: "branches", capabilities: options.capabilities, configure(db) {
    family = branchesFamily(db);
    options.configureFamily?.(family);
    if (options.positionedReads) {
      // Reads by ID carry the change position, as Core's do, so the listed rows are held current: a content change
      // of a root then replaces its row where it is, without reading All again (Studio issue 587).
      const answer = db.answer.bind(db);
      db.answer = call => {
        const out = answer(call);
        return out.ok && call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids
          ? { ...out, result: { ...(out.result as object), change_cursor: activeCursor(0) } } : out;
      };
    }
    if (!options.refuseRetryTip) return;
    const answer = db.answer.bind(db);
    db.answer = call => {
      const args = call.args as { thread_id?: string; expect_node_id?: string };
      return call.command === "history.window" && args.thread_id === "retry" && args.expect_node_id
        ? { ok: false, code: "invalid_input" } : answer(call);
    };
  } });
  models.push(made.model);
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: options.lang ?? "en", weights: { cached: 0.1, output: 5 } });
  if (options.lang) made.model.lang.value = options.lang;
  const context: DesignContext = { model: made.model, designs: DESIGNS, prefs, updatePrefs(change) { prefs.value = { ...prefs.value, ...change(prefs.value) }; }, submitToken: async () => true };
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => { made.model.navigate({ view: "branches", threadId: "rel" }); await settle(made.t, made.db); });
  const beforeMount = made.t.calls("thread.branches").length;
  act(() => render(<App context={context} />, host!));
  const el = host;
  const flush = async () => { await act(async () => { await settle(made.t, made.db); }); await act(async () => { await settle(made.t, made.db); }); };
  await flush();
  const rows = () => [...el.querySelectorAll<HTMLLIElement>(".branch-lanes > li")];
  const row = (key: string) => el.querySelector<HTMLLIElement>(`.branch-lanes > li[data-key="${CSS.escape(key)}"]`);
  const point = (fragment: string) => [...el.querySelectorAll<HTMLButtonElement>(".lanes-point")].find((b) => text(b).includes(fragment));
  const button = (name: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b).includes(name));
  const refresh = async () => { await act(async () => { const reading = made.model.branches.read("rel"); await settle(made.t, made.db); await reading; }); await flush(); };
  return { ...made, el, family, flush, rows, row, point, button, refresh, beforeMount };
}

describe("Branches screen", () => {
  it("shows the header sentence, the line cards with Compare, the lanes and the comparison", async () => {
    const { el, rows } = await open();
    expect(text(el.querySelector(".page-header"))).toContain("Release notes split into 3 lines of work.");
    const cards = [...el.querySelectorAll(".branch-line")];
    expect(cards.map((c) => text(c.querySelector(".lanes-name")))).toEqual(["Release notes", "Streaming output", "Streaming + retry"]);
    expect(text(cards[1])).toContain("Split from Release notes after #6");
    expect(cards.map((c) => c.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked)).toEqual([true, true, false]);
    expect(rows().map((r) => r.dataset.key)).toEqual(["rel|start", "rel|run|1", "rel|split|r6", "rel|run|6", "rel|tip", "stream|start", "stream|run|7", "stream|split|s10", "stream|run|10", "stream|tip", "retry|start", "retry|tip"]);
    expect(text(rows()[1])).toContain("4 more messages (#2–#5)");
    expect(text(rows()[2])).toContain("Streaming output");
    expect(text(rows()[2])).toContain("splits off here");
    expect(text(rows()[4])).toContain("This Thread");
    expect(text(rows()[4])).toContain("Notes are done and linted.");
    expect(text(el.querySelector(".branch-shared"))).toContain("Both share #1–#6, up to “Compare provider behavior before writing”.");
    const sides = [...el.querySelectorAll(".branch-side")];
    expect(sides).toHaveLength(2);
    expect(text(sides[1])).not.toContain("#12");
    expect(sides[1]!.querySelectorAll(".msg")).toHaveLength(6);
    expect(sides[1]!.querySelector(".msg-acts")).toBeNull();
    expect(text(sides[1])).toContain("Merged behind --stream.");
    expect(sides.map((s) => s.querySelector("a.branch-open")!.getAttribute("href"))).toEqual(["#/conversation/rel", "#/conversation/stream"]);
    expect(el.querySelector(".loadrows")).toBeNull();
  });

  it("groups typed Work across Show more and hides untyped graph and Compare excerpts", async () => {
    const raw = { node_id: "raw", kind: "event", excerpt: "private-looking raw event JSON", items: [] };
    const tool = { node_id: "tool", kind: "assistant_response", excerpt: "Read the checklist", items: [{
      kind: "tool_call", item_identity: "call", execution_ids: [], detail_availability: "unavailable",
      descriptor: { call_id: "call", call_id_state: "available", name: "read_file", name_state: "available" },
      display: { description: "Read the checklist" },
    }] };
    const notice = { node_id: "notice", kind: "event", excerpt: "raw notice JSON", items: [], provenance: { notification: { kind: "turn_started" } } };
    const { el, t, flush, row } = await open({ configureFamily(family) {
      family.paths.rel!.splice(6, Infinity, ...Array.from({length: 48}, (_, n) => ({...raw, node_id: `ignored-${n}`})), tool, notice);
      const split = family.paths.stream!.find(n => n.node_id === "s10")!;
      const toolResult = {...raw, node_id: split.node_id, kind: "tool_result"};
      family.paths.stream!.splice(6, Infinity, raw, toolResult);
      family.paths.retry![9] = toolResult;
    } });
    const before = t.calls("history.read").length + t.calls("shell.get").length;
    const side = el.querySelector(".branch-side")!;
    expect(text(row("stream|start"))).toContain("Record");
    expect(text(row("stream|split|s10"))).toContain("Tool output");
    expect(text(el.querySelector(".branches-where"))).not.toContain(raw.excerpt);
    const more = [...side.querySelectorAll("button")].find(b => text(b) === "Show more")!;
    await act(async () => { more.click(); await flush(); });
    const groups = side.querySelectorAll("details[data-work-group]");
    expect(groups).toHaveLength(1);
    expect(groups[0]!.querySelectorAll("[data-tool-call-id], [data-internal-records]")).toHaveLength(2);
    await act(async () => {
      const group = groups[0] as HTMLDetailsElement;
      group.open = true;
      group.dispatchEvent(new Event("toggle"));
    });
    expect(text(groups[0])).toContain("Read the checklist");
    expect(text(side)).not.toContain("raw notice JSON");
    expect(t.calls("history.read").length + t.calls("shell.get").length).toBe(before);
  });

  it("shows the empty wording only after the last hidden-event page", async () => {
    const { el, flush } = await open({ configureFamily(family) {
      family.paths.rel!.splice(6, Infinity, ...Array.from({ length: 50 }, (_, n) => ({
        node_id: `event-${n}`, kind: "event", excerpt: "not a message", items: [],
      })));
    } });
    const side = el.querySelector(".branch-side")!;
    const more = [...side.querySelectorAll("button")].find(b => text(b) === "Show more")!;
    expect(text(side)).not.toContain("No messages after the split yet");
    await act(async () => { more.click(); await flush(); });
    expect(text(side)).toContain("No messages after the split yet");
    expect(more.isConnected).toBe(false);
  });

  it("marks a visible row failed on a persistent tip refusal without rereading the family", async () => {
    const { model, row, t, flush, beforeMount } = await open({ refuseRetryTip: true });
    await flush();
    const reads = t.calls("history.window").map(call => call.args as { thread_id?: string; expect_node_id?: string; node_id?: string });
    expect(reads.filter(a => a.thread_id === "retry" && a.expect_node_id)).toHaveLength(1);
    expect(reads.filter(a => a.thread_id === "retry" && a.node_id === "s10")).toHaveLength(1);
    expect(t.calls("thread.branches")).toHaveLength(beforeMount);
    expect(model.branches.failedFor({ kind: "head", threadId: "retry", start: 10, split: "s10" })).toBe(true);
    expect(row("retry|start")).not.toBeNull();
    expect(row("retry|start")!.querySelector(".lanes-pending")).toBeNull();
  });

  it("keeps the shared excerpt anchored and hides Show more at the four-page cap", async () => {
    const { el, model } = await open();
    const compare = model.branchCompare;
    const before = compare.state.peek();
    const first = before.sides[0]!;
    const anchor = first.pages[0]![0]!;
    const extra = Array.from({ length: 3 }, (_, page) => [
      { ...anchor, node_id: `page-${page}`, excerpt: `Later page ${page}`, selection: { ordinal: 3 + page } },
      ...first.pages[0]!.slice(1).map(node => ({ ...node, node_id: `${node.node_id}-page-${page}` })),
    ]);
    compare.state.value = {
      ...before,
      sides: before.sides.map((side, index) => index === 0 ? { ...side, pages: [first.pages[0]!, ...extra], next: 200 } : side),
    };
    await act(async () => { await Promise.resolve(); });
    expect(text(el.querySelector(".branch-shared"))).toContain("Compare provider behavior before writing");
    expect(text(el.querySelector(".branch-shared"))).not.toContain("Later page");
    expect([...el.querySelectorAll<HTMLButtonElement>(".branch-side button")].some(button => text(button).includes("Show more"))).toBe(false);
  });

  it("every split draws a connector from the parent's diamond to each child's column, left or right", async () => {
    const { el, row } = await open();
    const curves = (key: string) => [...row(key)!.querySelectorAll<SVGElement>(".lanes-curve")].map((c) => ({ dir: c.dataset.dir, from: Number(c.style.getPropertyValue("--from")), span: Number(c.style.getPropertyValue("--span")), d: c.querySelector("path")!.getAttribute("d") }));
    // Release notes (column 0) to Streaming output (column 1): rightwards.
    expect(curves("rel|split|r6")).toEqual([{ dir: "right", from: 0, span: 1, d: "M0 0C0 70 100 35 100 100" }]);
    // Streaming output (column 1) to Streaming + retry, which reuses column 0 once Release notes ended: leftwards.
    expect(curves("stream|split|s10")).toEqual([{ dir: "left", from: 0, span: 1, d: "M100 0C100 70 0 35 0 100" }]);
    for (const split of el.querySelectorAll<HTMLElement>(".branch-lanes > li[data-kind=split]")) {
      expect(split.querySelectorAll(".lanes-curve").length, split.dataset.key).toBeGreaterThan(0);
      for (const c of curves(split.dataset.key!)) expect(c.span, split.dataset.key).toBeGreaterThan(0);
    }
    // The child's line continues straight down from the split row to its own first row.
    const through = (key: string) => [...row(key)!.querySelectorAll<HTMLElement>(".lanes-full:not(.lanes-dashed)")].map((l) => l.style.getPropertyValue("--c"));
    expect(through("stream|run|10")).toEqual(["0"]);
    expect(through("stream|tip")).toEqual(["0"]);
    expect(row("retry|start")!.querySelector<HTMLElement>(".lanes-above")!.style.getPropertyValue("--c")).toBe("0");
  });

  it("a refresh with the same data keeps every row element, focus, the selection, its open actions and the scroll position, with no loading row", async () => {
    const { el, rows, point, refresh, t, db, flush } = await open();
    await act(async () => { point("Compare provider behavior")!.click(); });
    const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    act(() => { field.focus(); field.value = "Make it a changelog"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const scroller = el.querySelector<HTMLElement>(".branches-main")!;
    scroller.scrollTop = 120;
    const before = rows();
    const points = [...el.querySelectorAll(".lanes-point")];
    const reads = t.calls("history.window").length;
    let loadingSeen = false;
    const watch = new MutationObserver(() => { if (el.querySelector(".loadrows, .lanes-pending, [aria-busy=true]")) loadingSeen = true; });
    watch.observe(el, { subtree: true, childList: true, attributes: true });
    let held: ReturnType<typeof t.calls>[number] | undefined;
    t.onCall = call => {
      if (call.command === "history.window" && (call.args as { node_id?: string }).node_id === "r6") {
        held = call;
        db.answered.add(call.id);
      }
    };
    await refresh();
    expect(held).toBeDefined();
    expect(document.activeElement).toBe(field);
    expect(el.querySelector(".lanes-actions input")).toBe(field);
    const reply = db.answer(held!);
    expect(reply.ok).toBe(true);
    if (reply.ok) t.ok(held!.id, reply.result);
    t.onCall = undefined;
    await flush();
    await refresh();
    watch.disconnect();
    expect(t.calls("thread.branches").length).toBeGreaterThanOrEqual(3);
    expect(rows()).toHaveLength(before.length);
    rows().forEach((r, i) => expect(r).toBe(before[i]));
    [...el.querySelectorAll(".lanes-point")].forEach((p, i) => expect(p).toBe(points[i]));
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Make it a changelog");
    expect(el.querySelector(".lanes-actions input")).toBe(field);
    expect(el.querySelector<HTMLElement>(".branch-lanes > li[data-selected]")?.dataset.key).toBe("rel|split|r6");
    expect(scroller.scrollTop).toBe(120);
    expect(loadingSeen).toBe(false);
    // The open point and displayed positional heads are checked; other immutable text stays cached.
    const checks = t.calls("history.window").slice(reads).map(call => call.args as { node_id?: string });
    expect(checks.filter(args => args.node_id)).toEqual(Array.from({ length: 2 }, () => ({
      thread_id: "rel", node_id: "r6", before: 0, after: 0, excerpt_chars: 160,
    })));
  });

  it("a new message appends: earlier rows stay mounted, only the lane's last stretch and tip change", async () => {
    const { family, rows, row, refresh } = await open();
    const before = new Map(rows().map((r) => [r.dataset.key!, r]));
    const tip = row("stream|tip")!;
    family.append("stream", { node_id: "s13", kind: "user", excerpt: "Ship the flag as default." });
    await refresh();
    for (const r of rows()) if (before.has(r.dataset.key!)) expect(r).toBe(before.get(r.dataset.key!));
    expect(row("stream|tip")).toBe(tip);
    expect(text(tip)).toContain("Ship the flag as default.");
    expect(text(tip)).toContain("#13 on Streaming output");
    expect(text(row("stream|run|10"))).toContain("2 more messages (#11–#12)");
    expect(rows().map((r) => r.dataset.key)).toEqual([...before.keys()]);
  });

  it("keeps a focused row in an expanded run across an ordinary append", async () => {
    const { row, point, refresh, flush, family, el } = await open();
    await act(async () => { row("rel|run|6")!.querySelector<HTMLButtonElement>(".lanes-run")!.click(); });
    await flush();
    const before = row("rel|n|r9");
    const focused = point("Add the upgrade notes")!;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    family.append("rel", { node_id: "r15", kind: "user", excerpt: "Ordinary append" });
    await refresh();
    expect(row("rel|n|r9")).toBe(before);
    expect(point("Add the upgrade notes")).toBe(focused);
    expect(document.activeElement).toBe(focused);
    expect(row("rel|run|6")).toBeNull();
    expect(text(row("rel|tip"))).toContain("Ordinary append");
    expect(el.querySelector(".loadrows")).toBeNull();
  });

  it("closes an opened message removed by a rewind and longer append in one refresh", async () => {
    const { el, row, point, refresh, flush, family, model } = await open();
    const unaffected = row("stream|tip");
    await act(async () => { row("rel|run|6")!.querySelector<HTMLButtonElement>(".lanes-run")!.click(); });
    await flush();
    await act(async () => { point("Add the upgrade notes")!.click(); });
    expect(el.querySelector(".lanes-actions")).not.toBeNull();
    family.paths.rel!.splice(7, 7, ...Array.from({ length: 8 }, (_, i) => ({ node_id: `new-${i}`, kind: "user", excerpt: `Replacement ${i}` })));
    family.revisions.rel = 20;
    await refresh();
    expect(model.branches.target.value).toBeUndefined();
    expect(el.querySelector(".lanes-actions, .branch-pinned, .loadrows")).toBeNull();
    expect(point("Add the upgrade notes")).toBeUndefined();
    expect(text(row("rel|tip"))).toContain("Replacement 7");
    expect(row("stream|tip")).toBe(unaffected);
  });

  it("re-keys actions and withdraws the rewind preview when a surviving point's path revision changes", async () => {
    const { el, row, point, button, refresh, flush, family, model, t } = await open();
    const split = row("rel|split|r6");
    await act(async () => { point("Compare provider behavior")!.click(); });
    const input = el.querySelector(".lanes-actions input");
    family.revisions.rel = 19;
    await refresh();
    expect(el.querySelector(".lanes-actions input")).not.toBe(input);
    await act(async () => { button("Rewind Release notes to here")!.click(); });
    await flush();
    expect(model.branches.rewind.value.kind).toBe("ready");
    // Core's revision changes even when the family tip and length are unchanged.
    family.revisions.rel = 20;
    await refresh();
    expect(model.branches.targetRevision.value).toBe(20);
    expect(model.branches.rewind.value.kind).toBe("idle");
    expect(t.calls("thread.rewind")).toHaveLength(1);
    expect(row("rel|split|r6")).toBe(split);
    expect(el.querySelector(".lanes-actions input")).not.toBeNull();
    expect(el.querySelector(".lanes-actions input")).not.toBe(input);
    expect(el.querySelector(".loadrows, [data-leaving]")).toBeNull();
  });

  it("keeps a surviving open row but removes its stale opened suffix after rewind and growth", async () => {
    const { el, row, point, refresh, flush, family, model } = await open();
    await act(async () => { row("rel|run|6")!.querySelector<HTMLButtonElement>(".lanes-run")!.click(); });
    await flush();
    const surviving = row("rel|n|r7");
    expect(surviving).not.toBeNull();
    expect(row("rel|n|r9")).not.toBeNull();
    await act(async () => { point("Keep the stable renderer")!.click(); });
    const input = el.querySelector(".lanes-actions input");
    expect(input).not.toBeNull();
    family.paths.rel!.splice(7, 7, ...Array.from({ length: 8 }, (_, i) => ({ node_id: `new-${i}`, kind: "user", excerpt: `Replacement ${i}` })));
    family.revisions.rel = 20;
    await refresh();
    expect(model.branches.targetRevision.value).toBe(20);
    expect(row("rel|n|r7")).toBe(surviving);
    expect(surviving!.hasAttribute("data-selected")).toBe(true);
    expect(el.querySelector(".lanes-actions input")).not.toBeNull();
    expect(el.querySelector(".lanes-actions input")).not.toBe(input);
    expect(row("rel|n|r9")).toBeNull();
    expect(point("Replacement 0")).toBeDefined();
    expect(point("Add the upgrade notes")).toBeUndefined();
    expect(model.branches.lanes.node("r9")?.excerpt).toBe("Add the upgrade notes.");
    expect(text(row("rel|tip"))).toContain("Replacement 7");
    expect(el.querySelector(".loadrows")).toBeNull();
  });

  it("discards a round when an append lands between the disclosure and point reads", async () => {
    const { el, row, point, button, flush, refresh, model, db, family, t } = await open();
    await act(async () => { row("rel|run|6")!.querySelector<HTMLButtonElement>(".lanes-run")!.click(); });
    await flush();
    await act(async () => { point("Compare provider behavior")!.click(); });
    await act(async () => { button("Rewind Release notes to here")!.click(); });
    await flush();
    const before = row("rel|n|r9");
    const focused = point("Add the upgrade notes")!;
    focused.focus();
    const originalAction = el.querySelector(".lanes-actions input");
    const answer = db.answer.bind(db);
    const start = t.calls("thread.branches").length;
    const firstWindow = t.calls("history.window").length;
    let changed = false;
    db.answer = call => {
      const args = call.args as { thread_id?: string; ordinal?: number; node_id?: string };
      if (!changed && call.command === "history.window" && args.thread_id === "rel" && args.node_id === "r6") {
        expect(t.calls("history.window").slice(firstWindow).some(x => (x.args as typeof args).ordinal === 6 && (x.args as typeof args).thread_id === "rel")).toBe(true);
        expect(row("rel|n|r9")).toBe(before);
        expect(model.branches.targetRevision.value).toBe(14);
        expect(el.querySelector(".lanes-actions input")).toBe(originalAction);
        expect(model.branches.rewind.value.kind).toBe("ready");
        family.append("rel", { node_id: "r15", kind: "user", excerpt: "Mid-round append" });
        changed = true;
      }
      return answer(call);
    };
    await refresh();
    expect(changed).toBe(true);
    expect(t.calls("thread.branches").length - start).toBe(2);
    expect(row("rel|n|r9")).toBe(before);
    expect(document.activeElement).toBe(focused);
    expect(model.branches.targetRevision.value).toBe(15);
    expect(model.branches.rewind.value.kind).toBe("idle");
    expect(el.querySelector(".lanes-actions input")).not.toBeNull();
    expect(el.querySelector(".lanes-actions input")).not.toBe(originalAction);
    expect(text(row("rel|tip"))).toContain("Mid-round append");
  });

  it("discards the old family when the tip changes at the same path length before the first window", async () => {
    const { el, row, point, flush, refresh, model, db, family, t } = await open();
    await act(async () => { row("rel|run|6")!.querySelector<HTMLButtonElement>(".lanes-run")!.click(); });
    await flush();
    await act(async () => { point("Compare provider behavior")!.click(); });
    const retained = row("rel|n|r9");
    const previousAction = el.querySelector(".lanes-actions input");
    const path = family.paths.rel!;
    const length = path.length;
    const oldTip = path.at(-1)!.node_id;
    const reads = t.calls("thread.branches").length;
    const windows = t.calls("history.window").length;
    const answer = db.answer.bind(db);
    let replaced = false;
    db.answer = call => {
      const args = call.args as { thread_id?: string; expect_node_id?: string };
      if (call.command === "history.window" && args.thread_id === "rel" && args.expect_node_id === oldTip && !replaced) {
        expect(t.calls("history.window").length - windows).toBe(1);
        family.revisions.rel = (family.revisions.rel ?? length) + 1;
        path.pop();
        family.append("rel", { node_id: "same-length-tip", kind: "user", excerpt: "Same-length replacement" });
        expect(path).toHaveLength(length);
        replaced = true;
      }
      if (call.command === "thread.branches" && replaced) {
        expect(row("rel|n|r9")).toBe(retained);
        expect(el.querySelector(".lanes-actions input")).toBe(previousAction);
      }
      return answer(call);
    };
    await refresh();
    expect(replaced).toBe(true);
    expect(t.calls("thread.branches").length - reads).toBe(2);
    expect(row("rel|n|r9")).toBe(retained);
    expect(text(row("rel|tip"))).toContain("Same-length replacement");
    expect(el.querySelector(".lanes-actions input")).not.toBeNull();
    expect(el.querySelector(".lanes-actions input")).not.toBe(previousAction);
  });

  it("retains the graph while its replacement History is held and cancels the cut on leaving", async () => {
    const { model, t, db, point, flush, el, row } = await open();
    await act(async () => { point("Compare provider behavior")!.click(); });
    await flush();
    const target = model.branches.target.value!;
    const action = el.querySelector(".lanes-actions input");
    expect(action).not.toBeNull();
    const answer = db.answer.bind(db);
    const oldTip = row("rel|tip")?.textContent;
    db.answer = call => {
      const out = answer(call);
      if (call.command !== "thread.branches" || !out.ok) return out;
      const result = out.result as { items: Array<{ thread_id: string }> };
      return { ...out, result: { ...result, items: result.items.filter(row => row.thread_id === "rel") } };
    };
    let held: number | undefined;
    t.onCall = call => {
      const args = call.args as { thread_id?: string; node_id?: string; expect_node_id?: string };
      if (call.command === "history.window" && args.thread_id === target.threadId && (args.expect_node_id || args.node_id === target.nodeId)) {
        held = call.id;
        db.answered.add(call.id);
      }
    };
    await act(async () => { t.push({ t: "changed", thread_ids: ["rel"], list: false, config_changed: false }); });
    await flush();
    expect(held).toBeDefined();
    expect(el.querySelector(".bmark")).toBeNull();
    expect(row("rel|tip")?.textContent).toBe(oldTip);
    expect(el.querySelector(".lanes-actions input")).toBe(action);
    const pending = held;
    t.onCall = undefined;
    await act(async () => model.navigate({ view: "conversation", threadId: "rel" }));
    await flush();
    expect(t.cancels()).toContain(pending);
    expect(el.querySelector(".bmark")).toBeNull();
  });

  it("retires a held expansion without displacing the replacement graph", async () => {
    const { model, t, db, family, row, point, flush } = await open();
    await act(async () => point("Compare provider behavior")!.click());
    await flush();
    const path = family.paths.rel!;
    let expansion: ReturnType<typeof t.calls>[number] | undefined;
    let replacement: ReturnType<typeof t.calls>[number] | undefined;
    t.onCall = call => {
      const args = call.args as { thread_id?: string; ordinal?: number; expect_node_id?: string };
      if (call.command !== "history.window" || args.thread_id !== "rel") return;
      if (args.ordinal === 5 && args.expect_node_id === "r6") expansion = call;
      else if (args.expect_node_id === "new-tip") replacement = call;
      else return;
      db.answered.add(call.id);
    };
    await act(async () => row("rel|run|6")!.querySelector<HTMLButtonElement>("button.lanes-run")!.click());
    expect(expansion).toBeDefined();
    const stale = db.answer(expansion!);
    family.revisions.rel = (family.revisions.rel ?? path.length) + 1;
    path.pop();
    family.append("rel", { node_id: "new-tip", kind: "user", excerpt: "Replacement path" });
    await act(async () => t.push({ t: "changed", thread_ids: ["rel"], list: false, config_changed: false }));
    await flush();
    expect(replacement).toBeDefined();
    expect(t.cancels()).toContain(expansion!.id);
    const blocked = row("rel|run|6")!.querySelector<HTMLButtonElement>("button.lanes-run")!;
    expect(blocked.getAttribute("aria-disabled")).toBe("true");
    const reads = t.calls("history.window").length;
    await act(async () => blocked.click());
    expect(t.calls("history.window")).toHaveLength(reads);
    if (stale.ok) t.ok(expansion!.id, stale.result);
    expect(t.cancels()).not.toContain(replacement!.id);
    const fresh = db.answer(replacement!);
    expect(fresh.ok).toBe(true);
    if (fresh.ok) t.ok(replacement!.id, fresh.result);
    t.onCall = undefined;
    await flush();
    expect(text(row("rel|tip"))).toContain("Replacement path");
    expect(row("rel|run|6")?.querySelector<HTMLButtonElement>("button.lanes-run")?.disabled).toBe(false);
    expect(model.branches.state.value.error).toBeUndefined();
  });

  it("keeps the displayed family and coordinates when final cut admission is refused", async () => {
    const { model, family, t, db, row, point, flush } = await open();
    await act(async () => row("rel|run|6")!.querySelector<HTMLButtonElement>("button.lanes-run")!.click());
    await flush();
    await act(async () => point("Compare provider behavior")!.click());
    await flush();
    const budget = model.data.retainedBudget;
    const prior = text(row("rel|tip"));
    const oldCoordinate = row("rel|n|r9");
    expect(oldCoordinate).not.toBeNull();
    const path = family.paths.rel!;
    family.revisions.rel = (family.revisions.rel ?? path.length) + 1;
    path.pop();
    path[8] = { ...path[8]!, node_id: "replacement-coordinate" };
    family.append("rel", { node_id: "budget-tip", kind: "user", excerpt: "Not admitted" });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const result = answer(call);
      if (call.command !== "thread.branches" || !result.ok) return result;
      const page = result.result as { items: Array<{ thread_id: string; title: string }> };
      return { ...result, result: { ...page, items: page.items.map(item => item.thread_id === "rel" ? { ...item, title: "Larger candidate ".repeat(200) } : item) } };
    };
    let pressured = false;
    let stopWatching: (() => void) | undefined;
    t.onCall = call => {
      if (call.command !== "history.window" || (call.args as { node_id?: string }).node_id !== "r6") return;
      const beforeLastSlice = budget.usage.peek().pinned;
      // Apply pressure only after the last slice has been charged, so staging succeeds.
      stopWatching = budget.usage.subscribe(({ pinned }) => {
        if (pressured || pinned <= beforeLastSlice) return;
        pressured = true;
        budget.setLimit(0);
      });
    };
    try {
      await act(async () => t.push({ t: "changed", thread_ids: ["rel"], list: false, config_changed: false }));
      await flush();
      expect(pressured).toBe(true);
      expect(model.branches.state.value.error?.diagnosticText).toContain("Branch graph");
      expect(text(row("rel|tip"))).toBe(prior);
      expect(row("rel|n|r9")).toBe(oldCoordinate);
      expect(row("rel|n|replacement-coordinate")).toBeNull();
    } finally { stopWatching?.(); }
  });

  it("accepts a rewind preview reply while the same target path is renewing", async () => {
    const { el, point, button, t, db, refresh, flush } = await open();
    await act(async () => point("Compare provider behavior")!.click());
    let preview: ReturnType<typeof t.calls>[number] | undefined;
    let graph: ReturnType<typeof t.calls>[number] | undefined;
    t.onCall = call => {
      if (call.command === "thread.rewind") preview = call;
      else if (call.command === "history.window" && (call.args as { node_id?: string }).node_id === "r6") graph = call;
      else return;
      db.answered.add(call.id);
    };
    await act(async () => button("Rewind Release notes to here")!.click());
    await refresh();
    expect(graph).toBeDefined();
    expect(preview).toBeDefined();
    const release = (call: NonNullable<typeof preview>) => {
      const reply = db.answer(call);
      expect(reply.ok).toBe(true);
      if (reply.ok) t.ok(call.id, reply.result);
    };
    release(preview!);
    await flush();
    expect(text(el.querySelector(".lanes-actions"))).toContain("Rewind Release notes to #6?");
    release(graph!);
    await flush();
    expect(button("Rewind Release notes")?.disabled).toBe(false);
    expect(t.calls("thread.rewind")).toHaveLength(1);
  });

  it("reopens the same graph from the retained cut before History returns", async () => {
    const { model, t, db, row, flush } = await open();
    const prior = text(row("rel|tip"));
    await act(async () => model.navigate({ view: "conversation", threadId: "rel" }));
    await flush();
    let held: number | undefined;
    t.onCall = call => {
      const args = call.args as { expect_node_id?: string };
      if (call.command === "history.window" && args.expect_node_id) { held = call.id; db.answered.add(call.id); }
    };
    await act(async () => model.navigate({ view: "branches", threadId: "rel" }));
    await flush();
    expect(held).toBeDefined();
    expect(text(row("rel|tip"))).toBe(prior);
  });

  it("disables Show during same-path renewal, then admits one guarded expansion", async () => {
    const { row, point, t, db, refresh, flush } = await open();
    await act(async () => point("Compare provider behavior")!.click());
    const show = () => row("rel|run|6")!.querySelector<HTMLButtonElement>("button.lanes-run")!;
    expect(show().disabled).toBe(false);
    let held: ReturnType<typeof t.calls>[number] | undefined;
    t.onCall = call => {
      if (!held && call.command === "history.window") { held = call; db.answered.add(call.id); }
    };
    await refresh();
    expect(held).toBeDefined();
    const before = t.calls("history.window").length;
    expect(show().getAttribute("aria-disabled")).toBe("true");
    await act(async () => show().click());
    expect(t.calls("history.window")).toHaveLength(before);
    const reply = db.answer(held!);
    expect(reply.ok).toBe(true);
    if (reply.ok) t.ok(held!.id, reply.result);
    await flush();
    expect(show().disabled).toBe(false);
    const renewed = t.calls("history.window").length;
    await act(async () => show().click());
    await flush();
    expect(t.calls("history.window").slice(renewed).map(call => call.args)).toEqual([
      { thread_id: "rel", ordinal: 5, expect_node_id: "r6", before: 0, after: 7, excerpt_chars: 160 },
    ]);
    expect(row("rel|run|6")).toBeNull();
  });

  it("Show opens a run with one guarded read; loading shows only on that run", async () => {
    const { el, row, point, flush, t } = await open();
    const run = row("rel|run|6")!;
    const reads = t.calls("history.window").length;
    await act(async () => { run.querySelector<HTMLButtonElement>("button.lanes-run")!.click(); });
    expect(run.querySelector("button.lanes-run")!.getAttribute("aria-busy")).toBe("true");
    expect(el.querySelectorAll("[aria-busy=true]")).toHaveLength(1);
    await flush();
    const opened = t.calls("history.window").slice(reads);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.args).toEqual({ thread_id: "rel", ordinal: 5, expect_node_id: "r6", before: 0, after: 7, excerpt_chars: 160 });
    expect(point("Kept it. 12 fixes drafted under Fixed.")).toBeDefined();
    expect(row("rel|run|6")).toBeNull();
    expect(row("rel|n|r8")).not.toBeNull();
  });

  it("keeps an initially Busy fork's request for an explicit Retry", async () => {
    const { el, point, button, flush, t, db } = await open();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const editor = () => el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    const request = "  Try a ring buffer  ";
    act(() => { editor().value = request; editor().dispatchEvent(new Event("input", { bubbles: true })); });
    const prior = t.onCall;
    let refuse = true;
    t.onCall = call => {
      prior?.(call);
      if (refuse && call.command === "thread.fork") {
        refuse = false;
        db.answered.add(call.id);
        queueMicrotask(() => t.push({ t: "result", id: call.id, error: { code: "busy", message: "Busy" } }));
      }
    };
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    expect(editor().value).toBe("");
    expect(el.textContent).toContain("Branch not sent");
    expect(t.calls("message.send")).toHaveLength(0);
    await act(async () => { button("Retry")!.click(); });
    await flush();
    await act(async () => { button("Send")!.click(); });
    await flush();
    expect(t.calls("message.send").at(-1)?.args).toEqual({ thread_id: "fork-1", text: request.trim() });
  });

  it.each(["restart", "unmount"] as const)("keeps the refused request in its attempt after %s", async scenario => {
    const { el, point, button, flush, t, db } = await open();
    const select = () => point("Retries drop the chunks")!.click();
    const other = () => point("Compare provider behavior")!.click();
    await act(async () => { select(); });
    const editor = () => el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    act(() => { editor().value = "Keep this request"; editor().dispatchEvent(new Event("input", { bubbles: true })); });
    const prior = t.onCall;
    t.onCall = call => {
      if (call.command === "thread.fork") db.answered.add(call.id);
      else prior?.(call);
    };
    await act(async () => { button("New branch from here")!.click(); });
    if (scenario === "restart") {
      const first = t.calls("thread.fork").at(-1)!;
      await act(async () => { t.push({ t: "result", id: first.id, error: { code: "busy", message: "Busy" } }); });
      await flush();
      await act(async () => { button("Retry")!.click(); });
      expect(t.calls("thread.fork").at(-1)!.operation_id).not.toBe(first.operation_id);
    } else await act(async () => { other(); });
    const refused = t.calls("thread.fork").at(-1)!;
    await act(async () => { t.push({t:"result",id:refused.id,error:{code:"busy",message:"Busy"}}); });
    if (scenario === "restart") await act(async () => { other(); });
    await act(async () => { select(); });
    expect(editor().value).toBe("");
    expect(el.textContent).toContain("Keep this request");
    t.onCall = prior;
    await act(async () => { button("Retry")!.click(); });
    await flush();
    await act(async () => { button("Send")!.click(); });
    await flush();
    expect(t.calls("message.send").at(-1)?.args).toEqual({thread_id:"fork-1",text:"Keep this request"});
  });

  it.each(["send", "discard"] as const)("keeps the Busy fork follow-up until explicit %s", async choice => {
    const { el, point, button, flush, t, db } = await open();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    act(() => { field.value = "Only the attempt owns this text"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const prior = t.onCall;
    let first = true;
    t.onCall = call => {
      prior?.(call);
      if (first && call.command === "message.send") {
        first = false;
        db.answered.add(call.id);
        queueMicrotask(() => t.push({ t: "result", id: call.id, error: { code: "busy", message: "Busy" } }));
      }
    };
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    await act(async () => { button("Send")!.click(); });
    await flush();
    const retry = [...el.querySelectorAll("button")].find(b => text(b).trim() === "Send")!;
    expect(retry.disabled).toBe(false);
    expect(el.textContent).toContain("Only the attempt owns this text");
    if (choice === "send") {
      await act(async () => { retry.click(); }); await flush();
      expect(t.calls("thread.fork")).toHaveLength(1);
      expect(t.calls("message.send").at(-1)!.args).toEqual({ thread_id: "fork-1", text: "Only the attempt owns this text" });
      expect(button("Discard")).toBeUndefined();
    } else {
      await act(async () => { button("Discard")!.click(); });
      expect(el.querySelector<HTMLInputElement>(".lanes-actions input")!.value).toBe("");
      await act(async () => { button("New branch from here")!.click(); }); await flush();
      expect(t.calls("message.send")).toHaveLength(1);
    }
  });

  it("New branch from here sends thread.fork for the selected row's lane and node, then the request; the new lane is appended", async () => {
    const { el, rows, point, button, flush, t } = await open();
    const before = rows();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    expect(text(el.querySelector(".lanes-actions"))).toContain("A new branch keeps #1–#10");
    const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    act(() => { field.value = "Try a ring buffer"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    const fork = t.calls("thread.fork");
    expect(fork).toHaveLength(1);
    expect(fork[0]!.args).toEqual({ thread_id: "stream", node_id: "s10" });
    expect(fork[0]!.operation_id).toMatch(/^epoch-1:/);
    expect(t.calls("message.send")).toEqual([]);
    await act(async () => { button("Send")!.click(); });
    await flush();
    const send = t.calls("message.send");
    expect(send).toHaveLength(1);
    expect(send[0]!.args).toEqual({ thread_id: "fork-1", text: "Try a ring buffer" });
    expect(text(el.querySelector(".lanes-actions"))).toContain("Made the new branch New branch 1.");
    expect(el.querySelector<HTMLAnchorElement>(".lanes-actions a.nav-link")!.getAttribute("href")).toBe("#/conversation/fork-1");
    expect(t.calls("thread.rewind")).toHaveLength(0);
    // The family re-read adds the new lane; every earlier row element stays.
    const after = rows();
    expect(after.length).toBeGreaterThan(before.length);
    for (const r of before) expect(after).toContain(r);
    expect(el.querySelectorAll(".branch-line")).toHaveLength(4);
  });

  it("creates a fresh empty fork at the same point after a request was accepted", async () => {
    const { el, point, button, flush, t } = await open();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    act(() => { field.value = "Try a ring buffer"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    expect(el.querySelector('[href="#/conversation/fork-1"]')).not.toBeNull();
    await act(async () => { button("Send")!.click(); });
    await flush();
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    expect(el.querySelector('.lanes-actions [href="#/conversation/fork-2"]')).not.toBeNull();
    expect(t.calls("message.send").map(call => call.args)).toEqual([{ thread_id: "fork-1", text: "Try a ring buffer" }]);
  });

  it("completes a whitespace-only fork without offering a follow-up Send", async () => {
    const { el, point, button, flush, t } = await open();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    await act(async () => { field.value = "   "; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    expect(el.querySelector('[href="#/conversation/fork-1"]')).not.toBeNull();
    expect(button("Send")).toBeUndefined();
    expect(t.calls("message.send")).toEqual([]);
  });

  it.each(["applied", "refused", "inconclusive", "discard"] as const)("row 2: known branch receipt %s", async result => {
    const { el, point, button, flush, t, db } = await open();
    const click = async (name: string) => { await act(async () => { button(name)!.click(); }); await flush(); };
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const editor = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    const request = "Original branch request";
    act(() => { editor.value = request; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    const prior = t.onCall;
    t.onCall = call => {
      if (call.command === "thread.fork" || call.command === "operation.get") db.answered.add(call.id);
      else prior?.(call);
    };
    await click("New branch from here");
    const fork = t.calls("thread.fork").at(-1)!;
    const id = fork.operation_id!;
    await act(async () => {
      t.ownerError(fork.id, "lost_reply", "Lost reply", { request_may_have_been_applied: true });
    });
    await flush();
    expect(el.textContent).toContain(request);
    if (result === "discard") await click("Discard");
    else {
      await click("Check outcome");
      const read = t.calls("operation.get").at(-1)!;
      expect(read.args).toEqual({ operation_id: id });
      await act(async () => {
        if (result === "inconclusive") t.push({ t: "result", id: read.id, error: { code: "busy", message: "Busy" } });
        else t.okRaw(read.id, {
          operation_id: id, instance_id: "a", current_instance: true, created_at: "date",
          state: result === "refused" ? "failed" : "completed", replay_policy: "return_saved_outcome",
          result_expired: false, result_uncertain: false, targets: {},
          outcome: result === "refused" ? { error: { code: "invalid_state", message: "Refused" } }
            : { result: { thread_id: "recovered-child", title: "Recovered child" } },
        });
      });
      await flush();
      if (result === "refused") {
        expect(el.textContent).toContain("Branch not sent");
        expect(el.textContent).toContain(request);
        expect(button("Retry")?.disabled).toBe(false);
      }
      if (result === "applied") expect(button("Send")?.disabled).toBe(false);
      if (result === "inconclusive") expect(button("Check outcome")?.disabled).toBe(false);
    }
    expect(t.calls("thread.fork")).toHaveLength(1);
    expect(t.calls("message.send")).toEqual([]);
    if (result === "discard") {
      expect(el.textContent).not.toContain(request);
      expect(button("Check outcome")).toBeUndefined();
      expect(button("Discard")).toBeUndefined();
    }
  });

  it("hides a held Send during a Core outage and restores it on reconnect", async () => {
    const { el, point, button, t, db } = await open();
    respondAsOwner(t, db);
    const request = "Keep this request across the outage";
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const editor = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    act(() => { editor.value = request; editor.dispatchEvent(new Event("input", { bubbles: true })); });
    const send = () => [...el.querySelectorAll<HTMLButtonElement>("button")].find(b => text(b).trim() === "Send");
    const ready = domPublication(el, () => !!send());
    try {
      await act(async () => { button("New branch from here")!.click(); });
      await ready.promise;
    } finally { ready.dispose(); }
    const down = domPublication(el, () => !send());
    try {
      await act(async () => t.drop());
      expect(send()).toBeUndefined();
      await down.promise;
    } finally { down.dispose(); }
    expect(el.textContent).toContain(request);
    expect(button("Discard")).toBeDefined();
    const up = domPublication(el, () => !!send());
    try {
      await act(async () => {
        t.open();
        t.push({ t: "hello", bridge_version: "0.0.1", enrolled_owner: null, data_dir: "/temp/owner-a",
          owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", operation_epoch: "epoch-2", capabilities: ["history.window"] } } });
      });
      await up.promise;
    } finally { up.dispose(); }
    expect(send()?.disabled).toBe(false);
    expect(el.textContent).toContain(request);
    expect(t.calls("thread.fork")).toHaveLength(1);
    expect(t.calls("message.send")).toEqual([]);
    expect(t.calls("operation.get")).toEqual([]);
  });

  it.each(["fork", "fork follow-up: Open", "fork follow-up: Discard", "rewind", "rewind with another point selected", "rewind follow-up: Open", "moved", "no saved outcome"] as const)("Check after Core restart: %s", async scenario => {
    const { el, point, button, t, db, model } = await open();
    const click = (name: string) => act(async () => { button(name)!.click(); });
    respondAsOwner(t, db);
    const rewind = scenario.startsWith("rewind");
    const dismiss = scenario.endsWith(": Open") ? "open" : scenario.endsWith(": Discard") ? "discard" : undefined;
    const holdsRequest = dismiss || scenario === "moved";
    await act(async () => { point(rewind ? "Compare provider behavior" : "Retries drop the chunks")!.click(); });
    const followUp = "Keep my unsent follow-up";
    if (holdsRequest && rewind) {
      // Seed an existing rewind draft; the screen only shows its field when there is one.
      act(() => model.branches.setRequestDraft("rewind", { threadId: "rel", nodeId: "r6" }, followUp));
    } else if (holdsRequest) {
      const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
      act(() => { field.value = followUp; field.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    if (rewind) {
      const preview = domPublication(el, () => button("Rewind Release notes")?.textContent === "Rewind Release notes");
      try { await click("Rewind Release notes to here"); await preview.promise; } finally { preview.dispose(); }
    }
    const command = rewind ? "thread.rewind" : "thread.fork";
    const pending = t.request(command, call => !(call.args as { dry_run?: boolean }).dry_run);
    await click(rewind ? "Rewind Release notes" : "New branch from here");
    const write = await pending;
    const id = write.operation_id ?? t.announcedIds.get(write.id)!;
    const held = domPublication(el, () => !!button("Check outcome"));
    try { await act(async () => t.drop()); await held.promise; } finally { held.dispose(); }
    if (holdsRequest) expect(el.textContent).toContain(followUp);
    const offPoint = rewind && scenario !== "rewind";
    const nextPoint = offPoint ? "Draft the v0.15 release notes" : "Compare provider behavior";
    const ready = domPublication(el, () => !!point(nextPoint));
    await act(async () => {
      t.open();
      t.push({ t: "hello", bridge_version: "0.0.1", enrolled_owner: null,
        data_dir: scenario === "moved" ? "/temp/owner-b" : "/temp/owner-a",
        owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", operation_epoch: "epoch-2", capabilities: ["history.window"] } } });
    });
    try { await ready.promise; } finally { ready.dispose(); }
    expect(t.calls("operation.get")).toEqual([]);
    if (scenario === "moved") {
      expect(button("Check outcome")).toBeUndefined();
      expect(button("Discard")).toBeUndefined();
      expect(button("Send")).toBeUndefined();
      expect(el.textContent).not.toContain(followUp);
      expect(t.calls("message.send")).toEqual([]);
      return;
    }
    await act(async () => { point(nextPoint)!.click(); });
    const receipt = t.request("operation.get", () => true);
    await click("Check outcome");
    expect(t.calls("operation.get")).toHaveLength(1);
    const read = await receipt;
    expect(read.args).toEqual({ operation_id: id });
    const destination = () => el.querySelector(rewind ? '[href="#/conversation/removed-part"]' : '[href="#/conversation/recovered-child"]');
    // The body stays through the return (Studio issue 651), so wait for the receipt check itself to settle.
    const done = domPublication(el, () => !model.branches.heldActions().some(row => row.running) && (!!button("Check outcome") || !!destination()
      || (offPoint && !el.textContent!.includes("Destination: rel"))));
    try {
      await act(async () => {
        if (scenario === "no saved outcome") t.ownerError(read.id, "not_found", "No receipt");
        else t.okRaw(read.id, { operation_id: id, instance_id: "i1", current_instance: false,
          created_at: "date", state: "completed", replay_policy: "return_saved_outcome", result_expired: false, result_uncertain: false, targets: {},
          outcome: { result: rewind ? { thread_id: "rel", node_id: "r6", title: "Release notes", removed: { nodes: 2 }, branch_thread_id: "removed-part" } : { thread_id: "recovered-child", title: "Recovered child" } } });
      });
      await done.promise;
    } finally { done.dispose(); }
    if (scenario === "no saved outcome") {
      expect(button("Check outcome")?.disabled).toBe(false);
      expect(button("Discard")).toBeDefined();
      expect([...el.querySelectorAll("button")].some(b => text(b).trim() === "Retry")).toBe(false);
      expect(destination()).toBeNull();
    } else {
      expect(button("Check outcome")).toBeUndefined();
      if (rewind) {
        expect(el.textContent).toContain("Rewound Release notes. 2 messages left it");
        expect(destination()?.textContent).toBe("Open the removed part");
      } else expect(destination()?.textContent).toBe("Open in Conversation");
      if (dismiss) {
        expect(button("Send")).toBeUndefined();
        expect(el.textContent).not.toContain(followUp);
        if (dismiss === "open") {
          const link = destination() as HTMLAnchorElement;
          // This mounted App fixture does not install the entry point's hash router.
          link.addEventListener("click", event => event.preventDefault(), { once: true });
          await act(async () => link.click());
        } else await click("Discard");
        expect(destination()).toBeNull();
        expect(el.textContent).toContain(followUp);
        expect(button("Send")?.disabled).toBe(false);
        expect(t.calls("message.send")).toEqual([]);
        await click("Discard");
        expect(el.textContent).not.toContain(followUp);
      }
      if (scenario === "rewind with another point selected") {
        await click("Discard");
        expect(destination()).toBeNull();
      }
    }
    expect(t.calls(command).filter(call => !(call.args as { dry_run?: boolean }).dry_run)).toHaveLength(1);
    expect(write.operation_id).toMatch(/^epoch-1:/);
  });

  it("rows 3 and 4: fresh fork uses a new draft without taking another attempt's text", async () => {
    const { el, point, button, flush, t, db } = await open();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    const type = (request: string) => {
      const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
      act(() => { field.value = request; field.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    const prior = t.onCall;
    t.onCall = call => {
      if (call.command === "thread.fork") db.answered.add(call.id);
      else prior?.(call);
    };
    type("First held request");
    await act(async () => { button("New branch from here")!.click(); });
    await act(async () => {
      t.ownerError(t.calls("thread.fork").at(-1)!.id, "lost_reply", "Lost reply", { request_may_have_been_applied: true });
    });
    await flush();
    type("Second independent request");
    t.onCall = prior;
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    expect(el.textContent).toContain("First held request");
    expect(el.textContent).toContain("Second independent request");
    expect(t.calls("message.send")).toEqual([]);
    await act(async () => { button("Discard")!.click(); });
    await act(async () => { button("Send")!.click(); });
    await flush();
    expect(t.calls("thread.fork")).toHaveLength(2);
    expect(t.calls("message.send").map(call => call.args)).toEqual([{ thread_id: "fork-1", text: "Second independent request" }]);
  });

  it("keeps an edited point draft when an older fork is refused", async () => {
    const { el, point, button, flush, t, db } = await open();
    const select = () => point("Retries drop the chunks")!.click();
    const field = () => el.querySelector<HTMLInputElement>(".lanes-actions input")!;
    const type = (value: string) => { field().value = value; field().dispatchEvent(new Event("input", { bubbles: true })); };
    await act(async () => { select(); });
    await act(async () => { type("Older text"); });
    const prior = t.onCall;
    t.onCall = call => {
      if (call.command === "thread.fork" || call.command === "operation.get") db.answered.add(call.id);
      else prior?.(call);
    };
    await act(async () => { button("New branch from here")!.click(); });
    const fork = t.calls("thread.fork").at(-1)!;
    await act(async () => { t.ownerError(fork.id, "lost_reply", "Lost reply", { request_may_have_been_applied: true }); });
    await flush();
    await act(async () => { type("Newer draft"); button("Check outcome")!.click(); });
    const check = t.calls("operation.get").at(-1)!;
    await act(async () => { t.okRaw(check.id, {
      operation_id:fork.operation_id!, instance_id:"a", current_instance:true, created_at:"date", state:"failed",
      replay_policy:"return_saved_outcome", result_uncertain:false, result_expired:false, targets:{}, outcome:{error:{code:"invalid_state",message:"Refused"}},
    }); });
    await flush();
    expect(field().value).toBe("Newer draft");
    expect(el.textContent).toContain("Branch not sent");
    expect(el.textContent).toContain("Older text");
    t.onCall = prior;
    await act(async () => { button("New branch from here")!.click(); });
    await flush();
    expect(t.calls("message.send")).toEqual([]);
    await act(async () => { [...el.querySelectorAll<HTMLButtonElement>("button")].find(b => text(b).trim() === "Send")!.click(); });
    await flush();
    expect(t.calls("message.send").map(c => c.args)).toEqual([{thread_id:"fork-1",text:"Newer draft"}]);
    await act(async () => { type("Temporary edit"); });
    await act(async () => { type(""); });
    expect(field().value).toBe("");
    expect(el.textContent).toContain("Older text");
  });

  it("distinguishes held Sends with identical text by their confirmed destinations", async () => {
    const { el, point, button, flush, t } = await open();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    for (let n = 1; n <= 2; n++) {
      const field = el.querySelector<HTMLInputElement>(".lanes-actions input")!;
      await act(async () => { field.value = "Identical request"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { button("New branch from here")!.click(); });
      await flush();
    }
    const sendTo = (id: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find(b => b.getAttribute('aria-label')?.includes(id) && text(b).trim() === 'Send');
    expect(sendTo("fork-1")?.disabled).toBe(false);
    expect(sendTo("fork-2")?.disabled).toBe(false);
    await act(async () => { sendTo("fork-2")!.click(); });
    await flush();
    await act(async () => { sendTo("fork-1")!.click(); });
    await flush();
    expect(t.calls("message.send").map(c => c.args)).toEqual([
      { thread_id:"fork-2", text:"Identical request" }, { thread_id:"fork-1", text:"Identical request" },
    ]);
  });

  it("Rewind to here marks the rows that would leave and shows the dry-run facts; only the second press rewinds", async () => {
    const { el, row, point, button, flush, t } = await open();
    await act(async () => { point("Compare provider behavior")!.click(); });
    expect(t.calls("thread.rewind")).toHaveLength(0);
    await act(async () => { button("Rewind Release notes to here")!.click(); });
    await flush();
    const preview = t.calls("thread.rewind");
    expect(preview).toHaveLength(1);
    expect(preview[0]!.args).toEqual({ thread_id: "rel", node_id: "r6", dry_run: true });
    expect(preview[0]!.operation_id).toBeUndefined();
    const panel = text(el.querySelector(".lanes-actions"));
    expect(panel).toContain("Rewind Release notes to #6?");
    expect(panel).toContain("8 messages (4 turns) leave Release notes");
    expect(panel).toContain("./scripts/lint-notes");
    expect(panel).toContain("Files and shell effects aren't undone");
    expect([...el.querySelectorAll<HTMLElement>(".branch-lanes > li[data-leaving]")].map((r) => r.dataset.key)).toEqual(["rel|run|6", "rel|tip"]);
    expect(text(row("rel|run|6"))).toContain("Leaves Release notes if you rewind to #6");
    expect(row("stream|start")!.dataset.leaving).toBeUndefined();
    await act(async () => { button("Rewind Release notes")!.click(); });
    await flush();
    const real = t.calls("thread.rewind");
    expect(real).toHaveLength(2);
    expect(real[1]!.args).toEqual({ thread_id: "rel", node_id: "r6" });
    expect(real[1]!.operation_id).toMatch(/^epoch-1:/);
    expect(text(el.querySelector(".lanes-actions"))).toContain("Rewound Release notes. 8 messages left it and stay in a new branch.");
    expect(el.querySelector<HTMLAnchorElement>(".lanes-actions a.nav-link")!.getAttribute("href")).toBe("#/conversation/rel-rewound");
    expect(el.querySelector(".branch-lanes > li[data-leaving]")).toBeNull();
  });

  it("Cancel withdraws the preview and choosing another message withdraws it too", async () => {
    const { el, point, button, flush, model } = await open();
    await act(async () => { point("Compare provider behavior")!.click(); });
    await act(async () => { button("Rewind Release notes to here")!.click(); });
    await flush();
    await act(async () => { button("Cancel")!.click(); });
    expect(el.querySelector(".branch-lanes > li[data-leaving]")).toBeNull();
    await act(async () => { button("Rewind Release notes to here")!.click(); });
    await flush();
    await act(async () => { point("Retries drop the chunks")!.click(); });
    expect(model.branches.rewind.value.kind).toBe("idle");
    expect(el.querySelector(".branch-lanes > li[data-leaving]")).toBeNull();
    expect(el.querySelector<HTMLElement>(".branch-lanes > li[data-selected]")?.dataset.key).toBe("stream|split|s10");
  });

  it("without history.window it reads no excerpts and shows the owner's own requests", async () => {
    const { el, row, t } = await open({ capabilities: [] });
    expect(t.calls("history.window")).toHaveLength(0);
    expect(text(row("rel|split|r6"))).toContain("Request Compare provider behavior before writing.");
    expect(text(row("rel|tip"))).toContain("Last request Lint the notes and fix the headings.");
    expect(el.querySelector("button.lanes-run")).toBeNull();
    expect(el.querySelector(".lanes-pending")).toBeNull();
  });

  it("a message chosen from a Conversation link opens its actions above the graph", async () => {
    const { el, model, flush } = await open();
    await act(async () => { model.applyRoute({ view: "branches", threadId: "rel", nodeId: "r3" }); });
    await flush();
    const pinned = el.querySelector(".branch-pinned");
    expect(text(pinned)).toContain("#3 on Release notes");
    expect(text(pinned)).toContain("Group them by area.");
    expect(text(pinned)).toContain("New branch from here");
  });

  it("routes a shared point to its new parent after the family updates while Branches is hidden", async () => {
    const { model, family, db, t, row, button, flush } = await open();
    expect(row("rel|split|r6")).not.toBeNull();
    await act(async () => model.navigate({ view: "conversation", threadId: "rel" }));
    await flush();
    family.paths.alt = [...family.paths.rel!.slice(0, 6), { node_id: "alt-tip", kind: "user", excerpt: "New parent tip" }];
    family.extra.push({ thread_id: "alt", parent: "rel", at: "r5", title: "New parent" });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const out = answer(call);
      if (call.command !== "thread.branches" || !out.ok) return out;
      const page = out.result as { items: Array<{ thread_id: string; divergence: Record<string, unknown> }> };
      return { ...out, result: { ...page, items: page.items.map(item => item.thread_id === "stream"
        ? { ...item, parent_thread_id: "alt", divergence: { ...item.divergence, parent_selection_revision: family.paths.alt!.length } } : item) } };
    };
    await act(async () => t.push({ t: "changed", list: false, thread_ids: ["rel", "stream", "alt"], config_changed: false }));
    await flush();
    await act(async () => model.navigate({ view: "branches", threadId: "rel", nodeId: "r6" }));
    await flush();
    expect(row("alt|split|r6")?.hasAttribute("data-selected")).toBe(true);
    expect(row("rel|split|r6")).toBeNull();
    const rewind = button("Rewind New parent to here");
    expect(rewind).toBeDefined();
    await act(async () => rewind!.click());
    await flush();
    expect(t.calls("thread.rewind").map(call => call.args)).toEqual([{ thread_id: "alt", node_id: "r6", dry_run: true }]);
  });

  it("keeps the chosen point over a deep link on owner replacement, as on an ordinary refresh (Studio issue 651)", async () => {
    const { el, model, t, point, flush, refresh } = await open();
    await act(async () => model.applyRoute({ view: "branches", threadId: "rel", nodeId: "r3" }));
    await flush();
    expect(text(el.querySelector(".branch-pinned"))).toContain("Group them by area.");
    await act(async () => point("Compare provider behavior")!.click());
    await refresh();
    expect(el.querySelector(".branch-pinned")).toBeNull();
    await act(async () => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "replacement", capabilities: ["history.window"] } } }));
    await flush();
    expect(el.querySelector(".branch-pinned")).toBeNull();
    expect(point("Compare provider behavior")?.closest("[data-selected]")).not.toBeNull();
  });

  it("keeps the phone family view until two lanes are selected and returns to it on Back", async () => {
    const { el, model } = await open();
    const bar = el.querySelector(".branches-bar")!;
    const compare = bar.querySelector<HTMLButtonElement>("button")!;
    const view = () => el.querySelector(".branches")?.getAttribute("data-phone-view");
    const lane = [...el.querySelectorAll(".branch-line")].find(card => text(card.querySelector(".lanes-name")) === "Streaming output")!;
    const selected = lane.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    expect(selected.checked).toBe(true);
    await act(async () => { selected.click(); });
    expect(selected.checked).toBe(false);
    expect(compare.getAttribute("aria-disabled")).toBe("true");
    const instruction = bar.querySelector(".branches-bar-text")!;
    expect(compare.getAttribute("aria-describedby")).toBe(instruction.id);
    expect(text(instruction)).toBe(model.t.value("branches.compareCount"));
    await act(async () => { compare.focus(); compare.click(); });
    expect(document.activeElement).toBe(compare);
    expect(view()).toBe("family");

    await act(async () => { selected.click(); });
    expect(selected.checked).toBe(true);
    expect(compare.hasAttribute("aria-disabled")).toBe(false);
    expect(compare.hasAttribute("aria-describedby")).toBe(false);
    await act(async () => { compare.click(); });
    expect(view()).toBe("compare");
    await act(async () => { el.querySelector<HTMLButtonElement>(".branches-back button")!.click(); });
    expect(view()).toBe("family");
  });

  it("speaks Japanese", async () => {
    const { el } = await open({ lang: "ja" });
    expect(text(el)).toContain("どこで分かれた？");
    expect(text(el)).toContain("どう違う？");
    expect(text(el.querySelector(".page-header"))).toContain("Release notes は 3 本の流れに分かれています。");
  });

  it("renders on a commit of a line's Thread, not of another Thread (Studio issue 612)", async () => {
    const { el, t, db, flush } = await open({ capabilities: ["history.window", "events.thread_summary"], positionedReads: true });
    let seq = 0;
    // The committed row arrives with the change (events.thread_summary), as Core sends it.
    const renders = async (id: string, title: string) => {
      let count = 0;
      const previous = options.diffed;
      options.diffed = vnode => { if (typeof vnode.type === "function" && vnode.type.name === "Branches") count++; previous?.(vnode); };
      try {
        db.threads[id] = { ...db.threads[id]!, title };
        seq++;
        await act(async () => { t.push({ t: "changed", list: false, config_changed: false, thread_ids: [id],
          summaries: { from: activeCursor(seq - 1), to: activeCursor(seq), changes: [{ thread_id: id, seq, summary: { ...db.threads[id]!, active: true } }] } }); });
        await flush();
      } finally { options.diffed = previous; }
      return count;
    };
    expect(await renders("broken", "Another Thread renamed")).toBe(0);
    expect(text(el)).toContain("Another Thread renamed");
    expect(await renders("stream", "Streaming output renamed")).toBeGreaterThan(0);
    expect(text(el.querySelector(".branch-lanes"))).toContain("Streaming output renamed");
  });
});
