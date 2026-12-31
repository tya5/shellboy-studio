// @vitest-environment happy-dom
// Studio issue 632: a branch mark stays until an answer for its row changes or removes it. A scroll, a re-measure,
// a new accepted cut or a lost link asks again, or asks nothing, and takes no mark away meanwhile.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { animationClock } from "../../../test-support/animation-clock";
import { respondAsOwner, type FakeTransport } from "../../../data/test/harness";
import type { HistoryItem } from "../../../data/src/protocol";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const message = (node_id: string, body: string): HistoryItem => ({
  node_id, kind: "assistant_response", excerpt: body, execution_count: 0,
  items: [{ item_identity: node_id, kind: "text", text: body, text_complete: true }],
  provenance: { created_at: "2026-11-07T10:19:00.000000+00:00", sender: { kind: "assistant" } },
});

type Mark = { ordinal: number; node_id: string; role: string; alternatives_count: number };
const FORK_AT_1: Mark = { ordinal: 1, node_id: "n101", role: "fork", alternatives_count: 2 };
const CHILD_AT_3: Mark = { ordinal: 3, node_id: "n103", role: "child", alternatives_count: 1 };

/** A Conversation of five messages whose first page of marks is answered: a fork at n101 and a child at n103, each on its own row. */
async function markedConversation(capabilities?: string[]) {
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal("ResizeObserver", class { constructor(callback: ResizeObserverCallback) { callbacks.push(callback); } observe() {} unobserve() {} disconnect() {} });
  const clock = animationClock();
  const { model, t, data, db } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities, configure: db => {
    db.history.lead = ["n100", "n101", "n102", "n103", "n104"].map(id => message(id, `Body ${id}`));
  } });
  respondAsOwner(t, db, call => call.command !== "thread.branches");
  const marksRead = () => t.request("thread.branches", call => !!(call.args as { range?: unknown }).range);
  const first = marksRead();
  const value = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, designs: DESIGNS, prefs: value, updatePrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, host!, clock.scheduler));
  const el = host;
  const scrollport = el.querySelector<HTMLElement>(".scroll")!;
  let height = 600;
  Object.defineProperty(scrollport, "clientHeight", { configurable: true, get: () => height });
  let offset = 0;
  Object.defineProperty(scrollport, "scrollTop", { configurable: true, get: () => offset, set: (next: number) => { offset = next; } });
  Object.defineProperty(scrollport, "scrollHeight", { configurable: true, get: () => 36 * 6 });
  const node = (id: string) => scrollport.querySelector(`[data-node="${id}"]`);
  const mark = (row: string, anchor: string) => node(row)?.querySelector(`a.bmark[href="#/branches/lead/${anchor}"]`);
  /** Lay the rows out 36 px each and report them, as the browser does after a layout. */
  const layout = (heightOf: (index: number) => number = () => 36) => {
    const slots = [...scrollport.querySelectorAll<HTMLElement>("[data-viewport-key]")];
    let top = 0;
    for (const [index, target] of slots.entries()) {
      const rect = new DOMRect(0, top - scrollport.scrollTop, 600, heightOf(index));
      top += rect.height;
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue(rect);
    }
    for (const callback of callbacks) callback(slots.map(target => ({ target, contentRect: target.getBoundingClientRect(), borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] })), {} as ResizeObserver);
    clock.deliver();
  };
  const answer = (id: number, marks: Mark[]) => t.okRaw(id, { thread_id: "lead", revision: 1, status: "current", marks });
  const published = domPublication(el, () => !!mark("n101", "n101") && !!mark("n103", "n103"));
  try {
    await act(async () => {
      layout();
      answer((await first).id, [FORK_AT_1, CHILD_AT_3]);
    });
    await published.promise;
  } finally { published.dispose(); }
  const both = () => !!mark("n101", "n101") && !!mark("n103", "n103");
  return { model, data, db, t: t as FakeTransport, el, scrollport, node, mark, both, layout, answer, marksRead, clock,
    setHeight(next: number) { height = next; }, done() { model.dispose(); data.stop(); } };
}

it("keeps every mark while a scroll asks for other ranges", async () => {
  const page = await markedConversation();
  try {
    const before = page.t.calls("thread.branches").length;
    // Scroll so the first rows leave the viewport: other ranges are asked, and no mark goes while they are asked.
    page.setHeight(72);
    await act(async () => {
      page.scrollport.scrollTop = 108;
      page.scrollport.dispatchEvent(new Event("scroll"));
      page.layout();
    });
    expect(page.t.calls("thread.branches").length).toBeGreaterThan(before);
    expect(page.both()).toBe(true);
  } finally { page.done(); }
});

it("keeps every mark while a re-measure asks for another range; its answer changes only the rows it covers", async () => {
  const page = await markedConversation();
  try {
    const next = page.marksRead();
    // A redraw measures the first three rows empty: the range of the rows still measured is asked.
    await act(async () => { page.layout(index => index < 3 ? 0 : 36); });
    const read = await next;
    expect((read.args as { range: unknown }).range).toEqual({ first_ordinal: 3, last_ordinal: 4 });
    expect(page.both()).toBe(true);
    // The answer covers n102 to n104 and says n103 has no mark now: that mark goes; n101's, outside the range, stays.
    const removed = domPublication(page.el, () => !page.mark("n103", "n103"));
    try {
      await act(async () => { page.answer(read.id, []); });
      await act(async () => page.clock.deliver());
      await removed.promise;
    } finally { removed.dispose(); }
    expect(page.mark("n101", "n101")).toBeTruthy();
  } finally { page.done(); }
});

it("keeps every mark when the link closes", async () => {
  const page = await markedConversation();
  try {
    await act(async () => { page.t.drop(); });
    await act(async () => page.clock.deliver());
    expect(page.both()).toBe(true);
  } finally { page.done(); }
});

it("keeps every mark when a new message arrives, until the marks answer for the new cut", async () => {
  const page = await markedConversation();
  try {
    const next = page.marksRead();
    page.db.history.lead = [...page.db.history.lead!, message("n105", "Body n105")];
    const arrived = domPublication(page.el, () => !!page.node("n105"));
    try {
      await act(async () => { page.t.push({ t: "changed", thread_ids: ["lead"], config_changed: false, list: true }); });
      await act(async () => page.clock.deliver());
      await arrived.promise;
    } finally { arrived.dispose(); }
    expect(page.both()).toBe(true);
    await act(async () => { page.layout(); });
    const read = await next;
    expect(page.both()).toBe(true);
    await act(async () => { page.answer(read.id, [FORK_AT_1, CHILD_AT_3]); });
    expect(page.both()).toBe(true);
  } finally { page.done(); }
});

it("reads the marks again for a committed change, never for a frame of a live reply (issue 750)", async () => {
  const page = await markedConversation(["history.window", "live.text"]);
  try {
    // The viewport's marks read for this Conversation: thread.branches for "lead" with a range.
    const isViewportRead = (call: { args?: unknown }) => {
      const args = call.args as { thread_id?: string; range?: unknown };
      return args.thread_id === "lead" && !!args.range;
    };
    const viewportReads = () => page.t.calls("thread.branches").filter(isViewportRead).length;
    const before = viewportReads();
    let offset = 0;
    for (const words of ["The reply ", "grows ", "word ", "by ", "word."]) {
      await act(async () => {
        page.t.push({ t: "live", thread_id: "lead", attempt_id: "a1", gap: false, deltas: [{ offset, reasoning: false, text: words }] });
        page.clock.deliver();
        page.layout();
      });
      offset += words.length;
    }
    expect(page.el.textContent).toContain("The reply grows word by word.");
    expect(viewportReads()).toBe(before);
    expect(page.both()).toBe(true);
    // A committed change of this Thread may have made or removed a branch: that reads the marks again, and its answer
    // is what the rows show.
    const next = page.t.request("thread.branches", isViewportRead);
    await act(async () => { page.t.push({ t: "changed", thread_ids: ["lead"], config_changed: false, list: false }); });
    await act(async () => { page.clock.deliver(); page.layout(); });
    const read = await next;
    expect(viewportReads()).toBe(before + 1);
    const changed = domPublication(page.el, () => !!page.mark("n102", "n102") && !page.mark("n103", "n103"));
    try {
      await act(async () => { page.answer(read.id, [FORK_AT_1, { ordinal: 2, node_id: "n102", role: "fork", alternatives_count: 3 }]); });
      await act(async () => page.clock.deliver());
      await changed.promise;
    } finally { changed.dispose(); }
    expect(page.mark("n101", "n101")).toBeTruthy();
  } finally { page.done(); }
});
