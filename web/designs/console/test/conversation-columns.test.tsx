// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { details, pendingReply, summary } from "../../../data/test/harness";
import { liveFrameBatch } from "../../../ui-core/src/live-frame-batch";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

it("opens right from a Thread menu, resizes, folds and restores, then merges without navigating", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], realPending: true, ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`), configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
      db.replies = [pendingReply("lunch-question", "child", { kind: "name", name: "human" }, "Confirm the lunch order")];
      db.details.lead = details("lead", { title: "Attendance" });
      db.details.child = details("child", { title: "Lunch order" });
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const composer = (id: string) => root.querySelector<HTMLTextAreaElement>(`[data-conversation-thread="${id}"] [data-conversation-composer]`);
  const line = () => root.querySelector<HTMLElement>('[role=separator][data-edge=column]');
  const trigger = (id = "child") => root.querySelector(`a[href="#/conversation/${id}"]`)?.closest('[data-thread-row]')?.querySelector<HTMLElement>('button[aria-haspopup=menu]');
  const item = (label: string) => [...root.querySelectorAll<HTMLElement>('[role=menuitem]')].find(row => row.textContent?.trim() === label);
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  try {
    f.model.setConversationSize({ width: 1001, height: 700 });
    await when(() => !!composer("lead") && !!trigger(), () => render(<App context={context} />, root));
    const unchanged = composer("lead");
    await when(() => !!item("Open to the right"), () => { click(trigger()!); });
    await when(() => !!composer("child") && !!line(), () => { click(item("Open to the right")!); });
    expect(composer("lead")).toBe(unchanged);
    await when(() => !!composer("child")?.contains(document.activeElement));
    expect(writes).toEqual(["push #/conversation/child"]);
    const note = "Reserve five more lunches.";
    const request = f.t.request("message.send", () => true);
    const lead = composer("lead")!;
    await when(() => lead.value === note, () => {
      lead.value = note;
      lead.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => { lead.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    const send = await request;
    const pane = (id: string) => root.querySelector(`[data-conversation-thread="${id}"]`);
    await when(() => !!pane("lead")?.textContent?.includes(note), () => {
      f.t.ok(send.id, { thread_id: "lead", message_id: "lunch-update" });
    });
    expect(pane("child")?.textContent).not.toContain(note);

    const live = "Updating the attendance list.";
    await when(() => pane("lead")?.textContent?.includes(live) === true, () => f.t.push({ t: "live", thread_id: "lead", attempt_id: "attendance-live", gap: false,
      deltas: [{ offset: 0, text: live, reasoning: false }] }));
    const question = () => root.querySelector<HTMLElement>('[data-panel-row-id="lunch-question"] [data-panel-row-trigger]');
    await when(() => !!question(), () => { click(root.querySelector<HTMLElement>('[data-panel-tab="decisions"]')!); });
    const field = () => root.querySelector<HTMLTextAreaElement>('[data-panel-detail] textarea');
    await when(() => !!field(), () => { click(question()!); });
    const answer = () => [...root.querySelectorAll<HTMLButtonElement>('[data-panel-detail] button')].find(button =>
      (button.getAttribute("aria-label") ?? button.textContent?.trim()) === f.model.t.peek()("inbox.answerResume"));
    await when(() => !!answer() && answer()?.getAttribute("aria-disabled") !== "true", () => {
      field()!.value = "Please go ahead.";
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const reply = f.t.request("message.reply", () => true);
    act(() => { click(answer()!); });
    const call = await reply;
    await when(() => !field() || field()?.value === "", () => {
      f.db.replies = [];
      f.db.messages["lunch-question"] = { message_id: "lunch-question", thread_id: "child", delivery_status: "applied", named_recipient: "human", expect_reply: true, reply: { state: "replied", node_id: "lunch-answer" } };
      f.t.ok(call.id, { message_id: "lunch-answer", reply_to: "lunch-question" });
    });
    expect(pane("lead")?.textContent).toContain(live);
    const shown = Number(line()!.getAttribute("aria-valuenow"));
    await when(() => Number(line()?.getAttribute("aria-valuenow")) > shown, () => {
      line()!.focus();
      line()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    await when(() => !composer("lead") && !!composer("child") && !line(), () => f.model.setConversationSize({ width: 820, height: 700 }));
    const retained = composer("child");
    await when(() => !!composer("lead") && !!line(), () => f.model.setConversationSize({ width: 1001, height: 700 }));
    expect(composer("child")).toBe(retained);
    await when(() => !!item("Open to the right"), () => { click(trigger("lead")!); });
    await when(() => !line(), () => f.model.setConversationSize({ width: 820, height: 700 }));
    await when(() => !item("Open to the right"), () => { click(item("Open to the right")!); });
    expect(writes).toEqual(["push #/conversation/child"]);
    await when(() => !!line(), () => f.model.setConversationSize({ width: 1001, height: 700 }));
    await when(() => !!item("Return to one column"), () => { click(root.querySelector<HTMLElement>('[data-conversation-header] button[aria-haspopup=menu]')!); });
    expect(root.querySelector('[role=menuitem]')?.textContent?.trim()).toBe("Return to one column");
    await when(() => !line() && !composer("lead") && !!root.querySelector('[data-conversation-tab="lead"]'), () => { click(item("Return to one column")!); });
    expect(composer("child")).toBeTruthy();
    expect(writes).toEqual(["push #/conversation/child"]);
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); }
});

it("shows the newest text in both visible panes after the frame when one attempt ends first", async () => {
  let frame: (() => void) | undefined;
  const schedule = liveFrameBatch(run => { frame = run; return () => { frame = undefined; }; });
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, schedule, configure(db) {
    db.threads = { lead: summary("lead"), child: summary("child") };
    db.details.lead = details("lead");
    db.details.child = details("child");
  } });
  f.model.setConversationSize({ width: 1001, height: 700 });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: () => {}, submitToken: async () => false };
  const pane = (id: string) => root.querySelector(`[data-conversation-thread="${id}"]`);
  const ready = domPublication(root, () => !!pane("lead")?.querySelector("[data-conversation-composer]"));
  const mounted = domPublication(root, () => ["lead", "child"].every(id => !!pane(id)?.querySelector("[data-conversation-composer]")));
  const a = "Updating the attendance list.";
  const b = "Checking the lunch order.";
  try {
    act(() => render(<App context={context} />, root));
    await ready.promise;
    act(() => { expect(f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
    await mounted.promise;
    act(() => {
      f.t.push({ t: "live", thread_id: "lead", attempt_id: "attendance", gap: false, deltas: [{ offset: 0, text: a, reasoning: false }] });
      f.t.push({ t: "live", thread_id: "child", attempt_id: "lunch", gap: false, deltas: [{ offset: 0, text: b, reasoning: false }] });
    });
    expect(pane("lead")?.textContent).not.toContain(a);
    expect(pane("child")?.textContent).not.toContain(b);
    act(() => f.t.push({ t: "attempt_end", thread_id: "lead", attempt_id: "attendance", outcome: "adopted", seq: 1 }));
    const draw = frame;
    if (!draw) throw new Error("The other pane still has text queued for the frame");
    const newest = domPublication(root, () => pane("lead")?.textContent?.includes(a) === true && pane("child")?.textContent?.includes(b) === true);
    try { act(draw); await newest.promise; } finally { newest.dispose(); }
  } finally { ready.dispose(); mounted.dispose(); act(() => render(null, root)); root.remove(); f.model.dispose(); }
});

it("rechecks the captured direction and keeps an anchor that only moved", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`) });
  const { model } = f;
  try {
    const ready = f.t.calls("thread.get").find(call => (call.args as { thread_id: string }).thread_id === "lead")
      ?? f.t.request("thread.get", call => (call.args as { thread_id: string }).thread_id === "lead");
    await ready;
    model.setConversationSize({ width: 1683, height: 1202 });
    expect(model.conversationTabAct({ kind: "right", id: "child" })).toBe(true);
    const captured = model.captureConversationPlacement("agenda", "below")!;
    expect(captured).toBeTypeOf("function");
    model.setConversationSize({ width: 1683, height: 800 });
    expect(captured()).toBe(false);
    model.setConversationSize({ width: 1683, height: 1202 });
    const move = model.captureConversationPlacement("lead", "place");
    expect(move?.()).toBe(true);
    expect(captured()).toBe(true);
    expect(model.visibleThreadIds.peek()).toEqual(["lead", "agenda"]);
    expect(model.conversationProjection.peek()?.panes.map(pane => pane.tabs)).toEqual([["child", "lead"], ["agenda"]]);
    expect(writes).toEqual(["push #/conversation/child", "push #/conversation/lead", "push #/conversation/agenda"]);
    expect(model.conversationTabAct({ kind: "close", id: "lead" })).toBe(true);
    expect(writes).toEqual(["push #/conversation/child", "push #/conversation/lead", "push #/conversation/agenda"]);
  } finally { model.dispose(); }
});


it("stacks an overflow column into a row in a tall slot", async () => {
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
  try {
    model.setConversationSize({ width: 1262, height: 1080 });
    expect(model.conversationTabAct({ kind: "right", id: "child" })).toBe(true);
    expect(model.conversationTabAct({ kind: "right", id: "agenda" })).toBe(true);
    expect(model.visibleThreadIds.peek()).toEqual(["lead", "child", "agenda"]);
    model.setConversationSize({ width: 1050, height: 900 });
    expect(model.visibleThreadIds.peek()).toEqual(["lead", "child", "agenda"]);
    expect(model.conversationProjection.peek()?.panes.map(pane => pane.tabs)).toEqual([["lead"], ["child"], ["agenda"]]);
  } finally { model.dispose(); }
});

it("moves the current Thread below another tab without writing its unchanged address", async () => {
  const writes: string[] = [];
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`) });
  try {
    model.setConversationSize({ width: 900, height: 1001 });
    expect(model.conversationTabAct({ kind: "place", id: "child" })).toBe(true);
    expect(model.conversationTabAct({ kind: "below", id: "child" })).toBe(true);
    expect(model.visibleThreadIds.peek()).toEqual(["lead", "child"]);
    expect(model.route.peek()).toMatchObject({ threadId: "child" });
    expect(writes).toEqual(["push #/conversation/child"]);
  } finally { model.dispose(); }
});

it("opens Below from the row menu and changes height by key without navigating", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`), configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
      db.details.lead = details("lead"); db.details.child = details("child");
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: () => {}, submitToken: async () => false };
  const when = async (predicate: () => boolean, action: () => void) => {
    const outcome = domPublication(root, predicate);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector);
  const composer = (id: string) => find<HTMLTextAreaElement>(`[data-conversation-thread="${id}"] [data-conversation-composer]`);
  const trigger = () => find('a[href="#/conversation/child"]')?.closest('[data-thread-row]')?.querySelector<HTMLElement>('button[aria-haspopup=menu]');
  const labels = () => Array.from(root.querySelectorAll('[role=menuitem]')).map(item => item.textContent?.trim());
  const line = () => find('[role=separator][aria-orientation=horizontal]');
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  try {
    f.model.setConversationSize({ width: 900, height: 1001 });
    await when(() => !!composer("lead") && !!trigger(), () => render(<App context={context} />, root));
    await when(() => labels().includes("Open below"), () => { click(trigger()!); });
    expect(labels().indexOf("Open below")).toBe(labels().indexOf("Open to the right") + 1);
    const open = Array.from(root.querySelectorAll<HTMLElement>('[role=menuitem]'))[labels().indexOf("Open below")]!;
    await when(() => !!composer("child") && document.activeElement === composer("child") && !!line(), () => { click(open); });
    expect(line()?.getAttribute("aria-label")).toBe("Resize conversation panes vertically");
    const before = Number(line()?.getAttribute("aria-valuenow"));
    await when(() => Number(line()?.getAttribute("aria-valuenow")) === before + 32, () => {
      line()!.focus();
      line()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }));
    });
    expect(document.activeElement).toBe(line());
    expect(writes).toEqual(["push #/conversation/child"]);
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); }
});

it("draws a passive line when Right-only panes stack at 801 px and keeps the focused composer", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`), configure(db) {
      db.threads = { lead: summary("lead"), child: summary("child") };
      db.details.lead = details("lead"); db.details.child = details("child");
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: () => {}, submitToken: async () => true };
  const when = async (predicate: () => boolean, action: () => void) => {
    const outcome = domPublication(root, predicate);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const composer = (id: string) => root.querySelector<HTMLTextAreaElement>(`[data-conversation-thread="${id}"] [data-conversation-composer]`);
  const trigger = () => root.querySelector('a[href="#/conversation/child"]')?.closest('[data-thread-row]')?.querySelector<HTMLElement>('button[aria-haspopup=menu]');
  const right = () => Array.from(root.querySelectorAll<HTMLElement>('[role=menuitem]')).find(item => item.textContent?.trim() === "Open to the right");
  const vertical = () => root.querySelector('.conversation-columns > [role=separator][aria-orientation=vertical]');
  const passive = () => root.querySelector<HTMLElement>('.conversation-columns > .conversation-passive-line');
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  try {
    f.model.setConversationSize({ width: 841, height: 801 });
    await when(() => !!composer("lead") && !!trigger(), () => render(<App context={context} />, root));
    await when(() => !!right(), () => { click(trigger()!); });
    await when(() => !!vertical() && !!composer("child") && composer("child") === document.activeElement, () => { click(right()!); });
    const field = composer("child")!;
    act(() => { field.value = "Keep this draft"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    field.setSelectionRange(2, 6);
    const retained = () => {
      const shown = composer("child")!;
      expect(document.activeElement).toBe(shown);
      expect([shown.value, shown.selectionStart, shown.selectionEnd]).toEqual(["Keep this draft", 2, 6]);
    };
    await when(() => !!passive() && !vertical(), () => f.model.setConversationSize({ width: 840, height: 801 }));
    expect(composer("lead")).toBeTruthy();
    expect(passive()?.getAttribute("aria-hidden")).toBe("true");
    expect(passive()?.hasAttribute("tabindex")).toBe(false);
    expect(root.querySelector('[role=separator][aria-orientation=horizontal]')).toBeNull();
    retained();
    await when(() => !!vertical() && !passive(), () => f.model.setConversationSize({ width: 841, height: 801 }));
    retained();
    expect(writes).toEqual(["push #/conversation/child"]);
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); }
});

it("moves tabs through the open-tabs menu and cancels an active pen drag without selecting its origin", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`), configure(db) {
      for (const [id, title] of [["lead", "Attendance"], ["child", "Lunch"], ["agenda", "Agenda"]] as const) {
        db.threads[id] = summary(id, { title });
        db.details[id] = details(id, { title });
      }
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: true, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: () => {}, submitToken: async () => false };
  const when = async (predicate: () => boolean, action: () => void) => {
    const outcome = domPublication(root, predicate);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const find = (selector: string) => root.querySelector<HTMLElement>(selector);
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  const title = f.model.t.peek();
  const item = (label: string) => Array.from(root.querySelectorAll<HTMLElement>('[role=menuitem]')).find(el => el.textContent?.trim() === label);
  const pane = (id: string) => find(`[data-conversation-thread="${id}"]`);
  const tab = (id: string) => find(`[data-conversation-tab="${id}"]`);
  const order = (id: string) => [...(pane(id)?.querySelectorAll('[role=tab]') ?? [])].map(el => el.textContent).join(',');
  const trigger = (id: string) => find(`a[href="#/conversation/${id}"]`)?.closest('[data-thread-row]')?.querySelector<HTMLElement>('button[aria-haspopup=menu]');
  async function place(id: string, label: string) {
    await when(() => !!item(label), () => click(trigger(id)!));
    await when(() => !!pane(id), () => click(item(label)!));
  }
  async function move(from: string, name: string, label: string, visible: () => boolean) {
    const rowMenu = () => [...root.querySelectorAll<HTMLElement>('.document-tab-list-row')].find(row => row.querySelector('.document-tab-option-label')?.textContent === name)?.querySelector<HTMLElement>('button[aria-haspopup=menu]');
    await when(() => !!rowMenu(), () => click(pane(from)!.querySelector<HTMLElement>('.document-tab-list')!));
    await when(() => !!item(label), () => click(rowMenu()!));
    await when(visible, () => { item(label)!.focus(); item(label)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  }
  try {
    f.model.setConversationSize({ width: 1263, height: 850 });
    await when(() => !!pane('lead') && !!trigger('child') && !!trigger('agenda'), () => render(<App context={context} />, root));
    await place('child', title('convo.openInTab'));
    await place('agenda', title('convo.openRight'));
    await move('child', 'Lunch', title('convo.moveTabLeft'), () => order('child') === 'Lunch,Attendance');
    await move('child', 'Lunch', title('convo.moveTabNext'), () => order('child') === 'Agenda,Lunch');
    expect(tab('child')?.getAttribute('aria-selected')).toBe('true');
    const columns = find('.conversation-columns')!;
    const capture = columns.setPointerCapture;
    const hit = document.elementFromPoint;
    columns.setPointerCapture = () => {};
    document.elementFromPoint = () => null;
    const staleClick = () => click(tab('agenda')!);
    const pointer = (kind: string, x: number, buttons: number) => tab('agenda')!.dispatchEvent(new PointerEvent(kind,
      { bubbles: true, pointerId: 7, isPrimary: true, pointerType: 'pen', button: 0, buttons, clientX: x, clientY: 64 }));
    try {
      for (const cancel of [() => pointer('pointercancel', 50, 0), () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))]) {
        await when(() => !!find('.conversation-tab-copy'), () => { pointer('pointerdown', 10, 1); pointer('pointermove', 50, 1); });
        await when(() => !find('.conversation-tab-copy'), () => { cancel(); pointer('pointerup', 50, 0); staleClick(); });
        expect(order('child')).toBe('Agenda,Lunch');
        expect(tab('child')?.getAttribute('aria-selected')).toBe('true');
      }
    } finally { columns.setPointerCapture = capture; document.elementFromPoint = hit; }
    expect(writes).toEqual(['push #/conversation/child', 'push #/conversation/agenda', 'push #/conversation/child']);
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); }
});

it.each(['a retained deleted tab', 'a fold during the drag'])("drops after the visible neighbour with %s", async scenario => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, configure(db) {
    for (const id of ['lead', 'child', 'agenda']) {
      db.threads[id] = summary(id, { title: id });
      db.details[id] = details(id, { title: id });
    }
  } });
  const root = document.body.appendChild(document.createElement('div'));
  const prefs = signal<Prefs>({ design: 'console', theme: 'light', lang: 'en', panelCollapsed: true, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: () => {}, submitToken: async () => false };
  const find = (selector: string) => root.querySelector<HTMLElement>(selector);
  const pane = (id: string) => find(`[data-conversation-thread="${id}"]`);
  const tab = (id: string) => find(`[data-conversation-tab="${id}"]`);
  const when = async (predicate: () => boolean, action: () => void) => {
    const outcome = domPublication(root, predicate);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  const place = async (id: string, label: string) => {
    const trigger = find(`a[href="#/conversation/${id}"]`)!.closest('[data-thread-row]')!.querySelector<HTMLElement>('button[aria-haspopup=menu]')!;
    const item = () => [...root.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => el.textContent?.trim() === label);
    await when(() => !!item(), () => click(trigger));
    await when(() => !!pane(id), () => click(item()!));
  };
  const hit = document.elementFromPoint;
  const style = globalThis.getComputedStyle;
  const pointer = (node: EventTarget, type: string, x: number, buttons: number) => node.dispatchEvent(new PointerEvent(type,
    { bubbles: true, pointerId: 19, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x, clientY: 60 }));
  try {
    f.model.setConversationSize({ width: 1000, height: 700 });
    await when(() => !!pane('lead') && !!find('a[href="#/conversation/child"]') && !!find('a[href="#/conversation/agenda"]'), () => render(<App context={context} />, root));
    const t = f.model.t.peek();
    await place('child', t('convo.openInTab'));
    await place('agenda', t('convo.openRight'));
    if (scenario === 'a retained deleted tab') {
      await when(() => tab('agenda')?.getAttribute('aria-disabled') === 'true', () => f.model.onThreadSetDeleted(['agenda']));
    }
    const columns = find('.conversation-columns')!;
    columns.setPointerCapture = () => {};
    document.elementFromPoint = () => null;
    await when(() => !!find('.conversation-tab-copy'), () => {
      pointer(tab('child')!, 'pointerdown', 50, 1);
      pointer(columns, 'pointermove', 70, 1);
    });
    if (scenario === 'a fold during the drag') {
      await when(() => !pane('child') && !!pane('agenda')?.contains(tab('child')), () => f.model.setConversationSize({ width: 820, height: 700 }));
      expect(tab('child')?.closest('[data-drag-origin]')).toBeTruthy();
    }
    // happy-dom does not lay out faces; supply the browser's tab-strip measurements.
    const target = pane('agenda')!;
    const lane = target.querySelector<HTMLElement>('[data-document-tab-lane]')!;
    [...lane.children].forEach((face, i) => { face.getBoundingClientRect = () => new DOMRect(100 + i * 112, 48, 112, 32); });
    lane.getBoundingClientRect = () => new DOMRect(100, 48, 540, 32);
    lane.parentElement!.getBoundingClientRect = lane.getBoundingClientRect;
    globalThis.getComputedStyle = (element, pseudo) => pseudo === '::before' ? { left: '2px', right: '2px', top: '4px' } as CSSStyleDeclaration : style(element, pseudo);
    document.elementFromPoint = () => lane;
    const order = () => [...(pane('child')?.querySelectorAll<HTMLElement>('[data-conversation-tab]') ?? [])].map(el => el.dataset.conversationTab).join(',');
    await when(() => order() === (scenario === 'a fold during the drag' ? 'lead,agenda,child' : 'agenda,child'), () => {
      pointer(columns, 'pointerup', 100 + lane.children.length * 112 + 10, 0);
    });
    expect(tab('child')?.getAttribute('aria-selected')).toBe('true');
    expect(find('.conversation-tab-copy')).toBeNull();
  } finally {
    globalThis.getComputedStyle = style;
    document.elementFromPoint = hit;
    act(() => render(null, root)); root.remove(); f.model.dispose();
  }
});

it("does not move the gap underneath a drag in a scrolled strip", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, configure(db) {
    for (const id of ["lead","child","agenda","four","five","six"]) {
      db.threads[id] = summary(id, { title: id });
      db.details[id] = details(id, { title: id });
    }
  } });
  const root = document.body.appendChild(document.createElement('div'));
  const prefs = signal<Prefs>({ design: 'console', theme: 'light', lang: 'en', panelCollapsed: true, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: () => {}, submitToken: async () => false };
  const find = (selector: string) => root.querySelector<HTMLElement>(selector);
  const pane = (id: string) => find(`[data-conversation-thread="${id}"]`);
  const tab = (id: string) => find(`[data-conversation-tab="${id}"]`);
  const when = async (predicate: () => boolean, action: () => void) => {
    const outcome = domPublication(root, predicate);
    try { act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const hit = document.elementFromPoint;
  const style = globalThis.getComputedStyle;
  const pointer = (node: EventTarget, type: string, x: number, buttons: number) => node.dispatchEvent(new PointerEvent(type,
    { bubbles: true, pointerId: 19, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x, clientY: 60 }));
  try {
    f.model.setConversationSize({width:490,height:700});
    await when(()=> !!pane('lead'),()=>render(<App context={context}/>,root));
    for(const id of ['child','agenda','four','five','six']) await when(()=>!!pane(id),()=>{f.model.conversationTabAct({kind:'place',id});});
    await when(()=>!!pane('lead')?.querySelector('[data-conversation-composer]') && !!tab('six'),()=>{f.model.conversationTabAct({kind:'select',id:'lead'});});
    const columns=find('.conversation-columns')!;
    columns.setPointerCapture=()=>{};
    const lane=find('[data-document-tab-lane]')!;
    lane.getBoundingClientRect = () => new DOMRect(100,48,448,32);
    lane.parentElement!.getBoundingClientRect=lane.getBoundingClientRect;
    [...lane.children].forEach((face,i)=>{face.getBoundingClientRect=()=>new DOMRect(100+i*112-lane.scrollLeft,48,112,32);});
    globalThis.getComputedStyle = (element, pseudo) => pseudo === '::before' ? { left: '2px', right: '2px', top: '4px' } as CSSStyleDeclaration : style(element, pseudo);
    document.elementFromPoint=()=>lane;
    lane.scrollLeft=224;
    expect(tab('six')!.parentElement!.getBoundingClientRect().left).toBe(436);
    await when(()=>!!find('.conversation-tab-insertion'),()=>{
      pointer(tab('six')!, 'pointerdown',455,1);
      pointer(columns, 'pointermove',324,1);
    });
    expect.soft(lane.scrollLeft).toBe(224);
    const order = () => [...lane.querySelectorAll<HTMLElement>('[data-conversation-tab]')].map(node => node.dataset.conversationTab).join(',');
    await when(() => order() === 'lead,child,agenda,four,six,five', () => { pointer(columns,'pointerup',324,0); });
  } finally {globalThis.getComputedStyle=style;document.elementFromPoint=hit; act(()=>render(null,root));root.remove();f.model.dispose();}
});
