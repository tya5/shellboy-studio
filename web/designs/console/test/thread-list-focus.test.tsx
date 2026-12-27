import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { loadPrefs } from "../../../ui-core/src/prefs";
import type { ThreadDeletePreview } from "../../../data/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

type Screen = "sidebar";
type Rig = Awaited<ReturnType<typeof fixtureModel>> & { host: HTMLElement; list: HTMLElement; screen: Screen };
type PreviewResult = { ok: true; value: ThreadDeletePreview };

/** The open sheet's text, and one fact's value by its name (Studio 640 sheet parts). */
const sheetText = () => document.querySelector("dialog[open]")?.textContent ?? "";
const fact = (label: string) => [...document.querySelectorAll('dialog[open] [data-sheet-part="facts"] dt')].find(dt => dt.textContent === label)?.nextElementSibling?.textContent;

function preview(threadCount: number, idsHash: string): PreviewResult {
  return { ok: true, value: {
    deletable_now: true,
    preview_marker: { thread_count: threadCount, ids_hash: idsHash },
    selection: { thread_count: threadCount, descendant_thread_count: threadCount, surviving_descendant_thread_count: threadCount },
    blockers: { live_run_count: 0, stopping_run_count: 0, truncated: false },
    preview_marker_unavailable_reason: undefined,
  } };
}

async function mount(screen: Screen, capabilities?: string[], configure?: (db: Awaited<ReturnType<typeof fixtureModel>>["db"]) => void, desktop = false): Promise<Rig> {
  const rig = await fixtureModel({ route: "conversation", threadId: "lead", capabilities, configure, desktop });
  const host = document.createElement("div");
  document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }]));
  await act(async () => {
    render(<App context={{ model: rig.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false }} />, host);
    await settle(rig.t, rig.db);
  });
  const list = host.querySelector<HTMLElement>(".side-list");
  if (!list) throw new Error(`Missing real ${screen} thread list`);
  return { ...rig, host, list, screen };
}

function rowLinks(rig: Rig): HTMLAnchorElement[] {
  const idPrefix = "thread-link-sidebar-";
  return [...rig.list.querySelectorAll<HTMLAnchorElement>("a[id]")].filter((link) => link.id.startsWith(idPrefix));
}

const threadIdOf = (link: HTMLAnchorElement) => decodeURIComponent(link.getAttribute("href")!.split("/").at(-1)!);

async function openDelete(rig: Rig, link: HTMLAnchorElement): Promise<HTMLDialogElement> {
  const row = link.closest<HTMLElement>("[data-thread-row]");
  if (!row) throw new Error("Expected an actual rendered thread row");
  await act(async () => {
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 20, clientY: 20 }));
    await Promise.resolve();
  });
  const deleteItem = document.body.querySelector<HTMLElement>(".menu-item.menu-item-destructive");
  if (!deleteItem) throw new Error("Expected the real row menu's destructive Delete item");
  await act(async () => { deleteItem.click(); });
  const dialog = rig.host.querySelector<HTMLDialogElement>('dialog[role="alertdialog"][open]');
  if (!dialog) throw new Error("Delete confirmation did not mount");
  return dialog;
}

async function resolveListWithout(rig: Rig, threadId: string): Promise<void> {
  await act(async () => {
    delete rig.db.threads[threadId];
    rig.t.push({ t: "changed", config_changed: false, thread_ids: [threadId], list: true });
    await settle(rig.t, rig.db);
  });
}

async function unmount(rig: Rig, outside?: HTMLElement): Promise<void> {
  await act(async () => { render(null, rig.host); });
  rig.model.dispose();
  rig.data.stop();
  rig.host.remove();
  outside?.remove();
}

describe("screen-owned thread-list focus", () => {
  it.each(["sidebar"] as const)("focuses the next real %s row after a focused row is deleted", async (screen) => {
    const rig = await mount(screen);
    try {
      const [target, next] = rowLinks(rig);
      expect(target).toBeDefined();
      expect(next).toBeDefined();
      const marker = { thread_count: 1, ids_hash: `${screen}-exact` };
      rig.model.ops.threadDeletePreview = vi.fn(async () => preview(marker.thread_count, marker.ids_hash)) as never;
      rig.model.ops.threadDelete = vi.fn(async () => ({ ok: true, value: {} })) as never;
      await act(async () => { target!.closest<HTMLElement>('[role="treeitem"]')!.focus(); });
      expect(document.activeElement).toBe(target!.closest('[role="treeitem"]'));
      const dialog = await openDelete(rig, target!);
      const confirm = dialog.querySelector<HTMLButtonElement>(".work-sheet-confirmation:not([aria-disabled])");
      if (!confirm) throw new Error("Confirm missing after preview: " + dialog.textContent);
      await act(async () => { confirm.click(); await Promise.resolve(); });
      expect(dialog.open).toBe(false);
      expect(document.activeElement).toBe(target!.closest('[role="treeitem"]'));
      expect(rig.model.ops.threadDelete).toHaveBeenCalledTimes(1);
      expect(rig.model.ops.threadDelete).toHaveBeenCalledWith(threadIdOf(target!), marker);
      const deletedId = threadIdOf(target!);
      await resolveListWithout(rig, deletedId);
      // A parented child remains hidden until its visible parent explicitly accepts it.
      const expected = next?.isConnected ? next : rowLinks(rig).find(link => threadIdOf(link) !== deletedId);
      expect(expected).toBeDefined();
      expect(document.activeElement).toBe(expected!.closest('[role="treeitem"]'));
    } finally { await unmount(rig); }
  });

  it.each(["sidebar"] as const)("Cancel returns to real row B when focus started outside the %s list", async (screen) => {
    const rig = await mount(screen);
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const [, rowB] = rowLinks(rig);
      expect(rowB).toBeDefined();
      rig.model.ops.threadDeletePreview = vi.fn(async () => preview(1, "cancel-row-b")) as never;
      outside.focus();
      const dialog = await openDelete(rig, rowB!);
      const cancel = dialog.querySelector<HTMLButtonElement>(".work-sheet-actions button")!;
      await act(async () => { cancel.click(); await Promise.resolve(); });
      expect(dialog.isConnected).toBe(false);
      expect(document.activeElement).toBe(rowB!.closest('[role="treeitem"]'));
    } finally { await unmount(rig, outside); }
  });

  it.each(["sidebar"] as const)("Cancel resolves removed row B to its current position in the %s list", async (screen) => {
    const rig = await mount(screen);
    try {
      const [, rowB, rowC] = rowLinks(rig);
      expect(rowB).toBeDefined();
      expect(rowC).toBeDefined();
      rig.model.ops.threadDeletePreview = vi.fn(async () => preview(1, "cancel-removed-b")) as never;
      const outside = document.createElement("button");
      document.body.append(outside);
      outside.focus();
      const dialog = await openDelete(rig, rowB!);
      const removedId = threadIdOf(rowB!);
      await resolveListWithout(rig, removedId);
      expect(rig.list.contains(rowB!)).toBe(false);
      const cancel = dialog.querySelector<HTMLButtonElement>(".work-sheet-actions button")!;
      await act(async () => { cancel.click(); await Promise.resolve(); });
      expect(dialog.isConnected).toBe(false);
      expect(document.activeElement).toBe(rowC!.closest('[role="treeitem"]'));
      outside.remove();
    } finally { await unmount(rig); }
  });

  it.each(["sidebar"] as const)("clears the %s list focus claim after focus leaves the list", async (screen) => {
    const rig = await mount(screen);
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const [target] = rowLinks(rig);
      expect(target).toBeDefined();
      await act(async () => { target!.closest<HTMLElement>('[role="treeitem"]')!.focus(); });
      expect(document.activeElement).toBe(target!.closest('[role="treeitem"]'));
      const toolbarControl = rig.host.querySelector<HTMLButtonElement>(".side-controls button[title]")!;
      toolbarControl.focus();
      expect(document.activeElement).toBe(toolbarControl);
      toolbarControl.remove();
      const afterOutsideRemoval = document.activeElement;
      const deletedId = threadIdOf(target!);
      await resolveListWithout(rig, deletedId);
      expect(document.activeElement).toBe(afterOutsideRemoval);
      expect(rig.list.contains(document.activeElement)).toBe(false);
    } finally { await unmount(rig, outside); }
  });

  it("discards a closed slow preview before opening a different row", async () => {
    const rig = await mount("sidebar");
    const pending = new Map<string, (result: PreviewResult) => void>();
    try {
      const [rowA, rowB] = rowLinks(rig);
      expect(rowA).toBeDefined();
      expect(rowB).toBeDefined();
      rig.model.ops.threadDeletePreview = vi.fn(({ threadId }: import("../../../data/src").ThreadContext) => new Promise((resolve) => pending.set(threadId, resolve))) as never;
      rig.model.ops.threadDelete = vi.fn(async () => ({ ok: true, value: {} })) as never;
      const idA = threadIdOf(rowA!);
      const idB = threadIdOf(rowB!);

      const dialogA = await openDelete(rig, rowA!);
      expect(pending.has(idA)).toBe(true);
      expect(dialogA.querySelector("[data-sheet-part]")).toBeNull();
      expect(dialogA.querySelector(".work-sheet-confirmation")?.getAttribute("aria-disabled")).toBe("true");
      await act(async () => { dialogA.querySelector<HTMLButtonElement>(".work-sheet-actions button")!.click(); });
      expect(dialogA.isConnected).toBe(false);
      expect(document.activeElement).toBe(rowA!.closest('[role="treeitem"]'));

      const dialogB = await openDelete(rig, rowB!);
      expect(pending.has(idB)).toBe(true);
      await act(async () => { pending.get(idB)?.(preview(22, "marker-B")); await Promise.resolve(); });
      expect(dialogB.textContent).toContain("22");
      expect(dialogB.textContent).not.toContain("111");
      await act(async () => { pending.get(idA)?.(preview(111, "marker-A")); await Promise.resolve(); });
      expect(dialogB.textContent).toContain("22");
      expect(dialogB.textContent).not.toContain("111");

      const confirm = dialogB.querySelector<HTMLButtonElement>(".work-sheet-confirmation:not([aria-disabled])");
      if (!confirm) throw new Error("Confirm B missing after preview: " + dialogB.textContent);
      await act(async () => { confirm.click(); await Promise.resolve(); });
      expect(rig.model.ops.threadDelete).toHaveBeenCalledTimes(1);
      expect(rig.model.ops.threadDelete).toHaveBeenCalledWith(idB, { thread_count: 22, ids_hash: "marker-B" });
    } finally { await unmount(rig); }
  });
  it.each(["restart", "delete preview"])("keeps a closed Trim failure through %s", async order => {
    const rig = await mount("sidebar", undefined, undefined, true);
    const { t, model, db } = rig;
    try {
      const prune = (dry: boolean) => t.request("thread.prune", call => !!(call.args as { dry_run?: boolean }).dry_run === dry);
      const previewCall = prune(true);
      await act(async () => { model.openThreadTrim("lead", "i1", "epoch-1"); });
      expect(t.calls("thread.prune")).toHaveLength(1);
      const read = await previewCall;
      db.answered.add(read.id);
      await act(async () => { t.ok(read.id, { thread_id:"lead",before_node_id:null,dry_run:true,gc_job_id:null,
        preview_marker:"a".repeat(64),releasable_payload_bytes:10,protected_source_nodes_kept:0,spill_retrieval_lost:false,
        replacements:{summaries:1,spills:0},shared_replacements_kept:{summaries:0,spills:0},source_node_ids:["original"],
        source_nodes:1,source_time_span:{first:"2026-01-01",last:"2026-01-02"} }); await settle(t,db); });
      const trim = rig.host.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]')!;
      const confirm = trim.querySelector<HTMLButtonElement>("[data-sheet-actions] .work-sheet-confirmation:not([hidden])")!;
      const close = [...trim.querySelectorAll<HTMLButtonElement>("[data-sheet-head] button")].find(b => b.getAttribute("aria-label") === model.t.peek()("common.close"))!;
      const announce = t.onCall;
      t.onCall = call => {
        announce?.(call);
        if (call.command === "thread.prune") t.announce(call.id, "i1:trim");
      };
      const commit = prune(false);
      await act(async () => { confirm.click(); });
      expect(t.calls("thread.prune")).toHaveLength(2);
      const sent = await commit;
      await act(async () => { close.click(); });
      expect(trim.open).toBe(false);
      const slot = rig.host.querySelector("footer.status [data-band-notice]")!;
      if (order === "delete preview") {
        model.ops.threadDeletePreview = vi.fn(() => new Promise(() => {})) as never;
        const dialog = await openDelete(rig, rowLinks(rig)[0]!);
        expect(model.ops.threadDeletePreview).toHaveBeenCalledTimes(1);
        expect(dialog.querySelector("[data-sheet-body]")?.textContent).toBe("");
        const painted = domPublication(slot, () => slot.textContent?.includes("Work is still in progress.") === true);
        try { await act(async () => { t.ownerError(sent.id, "invalid_state", "Trim refused after Close"); }); await painted.promise; }
        finally { painted.dispose(); }
        expect(slot.textContent).toContain("Work is still in progress.");
      } else {
        await act(async () => { t.drop(); });
        const failure = model.bandFeedback.peek().feedback.peek();
        expect(failure).toMatch(/Trim.*(?:confirm|connection)/i);
        db.answered.add(read.id); db.answered.add(sent.id);
        await act(async () => {
          t.open();
          t.push({ t:"hello", enrolled_owner:null, bridge_version:"0.0.1", desktop:true, core_management:true,
            data_dir:"/temp/owner-a", owner:{ state:"connected", info:{protocol_version:5,instance_id:"i2",operation_epoch:"epoch-2",capabilities:["history.window","events.named_request_fence"]} } });
          await settle(t,db);
        });
        expect(rig.data.ownerConnection.peek()?.identity).toBe("replaced");
        expect(slot.textContent).toContain(failure);
      }
      expect(t.calls("thread.prune").filter(call => !(call.args as {dry_run?:boolean}).dry_run)).toHaveLength(1);
    } finally { await unmount(rig); }
  });

  it("shows a Delete preview refusal in its sheet, without touching the band", async () => {
    const rig = await mount("sidebar");
    try {
      const band = rig.model.bandFeedback.peek();
      band.claim().settle("Earlier action failed");
      rig.model.ops.threadDeletePreview = vi.fn(async () => ({ ok:false, error:{ message:"Preview refused" } })) as never;
      const dialog = await openDelete(rig, rowLinks(rig)[0]!);
      expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Couldn't read this.");
      expect(dialog.textContent).not.toContain("Loading");
      expect(band.feedback.peek()).toBe("Earlier action failed");
    } finally { await unmount(rig); }
  });
  it("words the single Delete input-limit blocker in the open sheet", async () => {
    const rig = await mount("sidebar");
    try {
      const request = rig.t.request("thread.delete_preview", () => true);
      const dialog = await openDelete(rig, rowLinks(rig)[0]!);
      const call = await request;
      const words = rig.model.t.value("thread.blocker.inputLimit");
      const outcome = () => dialog.querySelector('[data-sheet-outcome="refused"]')?.textContent;
      const painted = domPublication(dialog, () => outcome() === words);
      try {
        await act(async () => { rig.t.ok(call.id, {
          ...preview(1, "unused").value, thread_id: (call.args as { thread_id: string }).thread_id,
          deletable_now: false, preview_marker: undefined, preview_marker_unavailable_reason: "input_limit",
        }); });
        await painted.promise;
        expect(outcome()).toBe(words);
      } finally { painted.dispose(); }
    } finally { await unmount(rig); }
  });
  it("rejects a held single Delete preview after accepted owner replacement", async () => {
    const rig = await mount("sidebar");
    try {
      let resolve!: (result: PreviewResult) => void;
      rig.model.ops.threadDeletePreview = vi.fn(() => new Promise<PreviewResult>(done => { resolve = done; })) as never;
      rig.model.ops.threadDelete = vi.fn(async () => ({ ok: true, value: {} })) as never;
      const dialog = await openDelete(rig, rowLinks(rig)[0]!);
      expect(dialog.querySelector("[data-sheet-part]")).toBeNull();
      await act(async () => {
        rig.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "replacement", capabilities: [] } } });
        resolve(preview(111, "old-owner"));
      });
      expect(dialog.isConnected).toBe(false);
      expect(rig.host.querySelector('[data-sheet-part]')).toBeNull();
      expect(rig.model.ops.threadDelete).not.toHaveBeenCalled();
    } finally { await unmount(rig); }
  });

});

describe("sidebar exact-set delete", () => {
  const marker = { thread_count: 2, ids_hash: "a".repeat(64) };
  async function setup(activeLead = false) {
    let blocker = false;
    let refusal: "preview_stale" | "invalid_state" | "thread_not_found" | undefined;
    let previewFailures = 0;
    let wrongSet = false;
    const rig = await mount("sidebar", undefined, db => {
      if (activeLead) db.threads.lead = { ...db.threads.lead!, activity: "tools" };
      const answer = db.answer.bind(db);
      db.answer = call => {
        if (call.command === "thread.delete_preview") {
          const id = (call.args as { thread_id: string }).thread_id;
          return db.threads[id] ? { ok: true, result: { thread_id: id, preview_marker: { ...marker, thread_count: 1 }, deletable_now: true, selection: { thread_count: 1 },
            blockers: { live_run_count: 0, stopping_run_count: 0, truncated: false } } } : { ok: false, code: "thread_not_found" };
        }
        if (call.command === "thread.delete_set_preview") {
          if (previewFailures > 0) { previewFailures--; return { ok: false, code: "internal" }; }
          if ((call.args as { thread_ids: string[] }).thread_ids.some(id => !db.threads[id])) return { ok: false, code: "thread_not_found" };
          const ids = wrongSet ? ["broken", "child"] : (call.args as { thread_ids: string[] }).thread_ids;
          return { ok: true, result: { thread_ids: ids, preview_marker: { ...marker, thread_count: ids.length }, deletable_now: !blocker, targets: ids.map(id => {
            const blocked = blocker && id === "lead";
            return { thread_id: id, live_run_count: 0, stopping_run_count: +blocked, runs: blocked ? [{ id: "synthetic-run", state: "stopping" }] : [], runs_more: false,
              scheduled_execution_count: 0, scheduled_execution_ids: [], scheduled_executions_more: false };
          }) } };
        }
        if (call.command === "thread.delete_set") {
          expect(call.args).toEqual({ thread_ids: ["broken", "lead"], preview_marker: marker });
          if (refusal) return { ok: false, code: refusal };
          delete db.threads.broken;
          delete db.threads.lead;
          return { ok: true, result: { accepted: true } };
        }
        return answer(call);
      };
    });
    const button = (text: string) => [...rig.host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === text || b.textContent === text);
    const click = async (element: HTMLElement) => { await act(async () => { element.click(); }); await act(async () => { await settle(rig.t, rig.db); }); };
    const select = (title: string) => rig.list.querySelector<HTMLInputElement>(`input[aria-label="Select ${title}"]`)!;
    const open = async () => {
      await click(rig.host.querySelector<HTMLButtonElement>('button[aria-label="Thread list actions"]')!);
      await click([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Select Threads")!);
      await click(select("Improve history search"));
      await click(select("Check embedding endpoint"));
      await click(button("Delete")!);
      expect(rig.t.calls("thread.delete_set_preview").map(c => c.args)).toEqual([{ thread_ids: ["broken", "lead"] }]);
    };
    const hint = async (id: string) => { await act(async () => {
      rig.t.push({ t: "changed", config_changed: false, thread_ids: [id], list: true });
      await settle(rig.t, rig.db);
    }); };
    const confirmable = () => { const b = button("Delete selected Threads"); return !!b && !b.disabled && !b.hasAttribute("aria-disabled"); };
    return { rig, open, button, click, hint, select, confirmable, block: () => { blocker = true; }, wrongSet: () => { wrongSet = true; }, refuse: (code: typeof refusal) => { refusal = code; }, failPreview: () => { previewFailures++; } };
  }

  it("does not mutate on preview or Cancel, then sends one exact commit on explicit confirmation", async () => {
    const { rig, open, button, click, hint } = await setup();
    try {
      await open();
      expect(sheetText()).toContain("Unselected descendants remain");
      expect(sheetText()).toContain("Improve history search");
      expect(rig.t.calls("thread.delete_set")).toHaveLength(0);
      await click(button("Cancel")!);
      expect(rig.db.threads).toHaveProperty("lead");
      expect(rig.db.threads).toHaveProperty("broken");
      expect(rig.t.calls("thread.delete_set")).toHaveLength(0);
      await click(button("Delete")!);
      await click(button("Delete selected Threads")!);
      expect(rig.t.calls("thread.delete_set").map(call => call.args)).toEqual([{ thread_ids: ["broken", "lead"], preview_marker: marker }]);
      expect(rig.host.querySelector("dialog[open][role=alertdialog]")).toBeNull();
      expect(rig.t.calls("thread.delete")).toHaveLength(0);
      expect(rig.db.threads).not.toHaveProperty("lead");
      expect(rig.db.threads).not.toHaveProperty("broken");
      expect(rig.db.threads).toHaveProperty("child");
      expect(rig.list.textContent).toContain("Improve history search");
      await hint("lead");
      expect(rig.list.textContent).not.toContain("Improve history search");
    } finally { await unmount(rig); }
  });

  it("keeps a late list Stop failure at the list foot even while a bulk Delete is open", async () => {
    const { rig, open, button, click } = await setup(true);
    try {
      rig.model.ops.threadGet = vi.fn(async () => ({ ok: true, value: { thread_id: "lead", run_id: "held-run" } })) as never;
      let finishStop!: () => void;
      const stop = vi.fn(() => new Promise(resolve => { finishStop = () => resolve({ ok: false, error: { message: "late Stop failure" } }); }));
      rig.model.ops.runStop = stop as never;
      const lead = rowLinks(rig).find(link => threadIdOf(link) === "lead")!;
      await click(lead.closest('[data-thread-row]')!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!);
      const stopItem = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Stop")!;
      expect(stopItem.disabled).toBe(false);
      await click(stopItem);
      expect(stop).toHaveBeenCalledWith("held-run");
      await open();
      await click(button("Delete selected Threads")!);
      await act(async () => finishStop());
      const t = rig.model.t.value;
      const message = t("refusal.action.run.stop");
      const list = rig.host.querySelector(`[aria-label="${t("threads.title")}"]`)!;
      expect([...list.querySelectorAll('[role="alert"]')].some(node => node.textContent?.includes(message))).toBe(true);
      expect([...rig.host.querySelectorAll('footer [role="alert"]')].some(node => node.textContent?.includes(message))).toBe(false);
    } finally { await unmount(rig); }
  });

  // The sheet closed before Core answered: the failure stands once, at the Thread list's foot, and the bottom line keeps
  // only the connection (Studio 653).
  it("shows a sent Delete refusal exactly once at the Thread list's foot after Close", async () => {
    const { rig, open, button } = await setup();
    const message = "A Run is running or stopping. Delete after it ends.";
    const foot = () => rig.host.querySelector("#thread-sidebar .side-feedback");
    try {
      await open();
      const write = rig.t.request("thread.delete_set", () => true);
      await act(async () => { button("Delete selected Threads")!.click(); });
      const sent = await write;
      expect(rig.t.calls("thread.delete_set")).toHaveLength(1);
      const close = button("Close")!;
      expect(close.getAttribute("aria-disabled")).toBeNull();
      expect(button("Cancel")).toBeUndefined();
      await act(async () => { close.click(); });
      expect(rig.host.querySelector("dialog[open][role=alertdialog]")).toBeNull();
      expect(rig.host.textContent).not.toContain(message);
      const painted = domPublication(rig.host, () => foot()?.textContent?.includes(message) === true);
      try {
        await act(async () => { rig.t.ownerError(sent.id, "invalid_state", "Late selected Delete refusal"); });
        await painted.promise;
      } finally { painted.dispose(); }
      expect([...rig.host.querySelectorAll('[role="alert"]')].filter(node => node.textContent?.includes(message)))
        .toEqual([foot()!.querySelector('[role="alert"]')]);
      expect(rig.host.querySelector("footer.status [data-band-notice]")?.getAttribute("data-band-notice")).not.toBe("error");
      expect(rig.db.threads).toHaveProperty("lead");
      await act(async () => { foot()!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!.click(); });
      expect(foot()).toBeNull();
    } finally { await unmount(rig); }
  });

  // #666: an unconfirmed delete is one record; Core is asked by the delete preview of its IDs when it is reachable again.
  it.each([["kept", false], ["deleted", true]] as const)("asks once on reconnect about an unconfirmed Delete whose Threads Core %s", async (_, applied) => {
    const { rig, open, button } = await setup();
    const words = `${rig.model.t.value("refusal.action.thread.delete")} ${rig.model.t.value("refusal.threadDelete.unconfirmed")}`;
    const foot = () => rig.host.querySelector("#thread-sidebar .side-feedback");
    try {
      await open();
      const write = rig.t.request("thread.delete_set", () => true);
      await act(async () => { button("Delete selected Threads")!.click(); });
      // The reply is lost with the connection; the fixture never applies this write itself.
      rig.db.answered.add((await write).id);
      await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("dialog[open] button")].find(b => b.textContent === "Close" || b.getAttribute("aria-label") === "Close")!.click(); });
      expect(rig.host.querySelector("dialog[open][role=alertdialog]")).toBeNull();
      expect(rig.model.threadActions.value.selection.value.selected.size).toBe(2);
      await act(async () => { rig.t.drop(); await Promise.resolve(); });
      expect(foot()?.querySelector(".notice-text")?.textContent).toBe(words);
      expect(rig.model.threadDelete.unconfirmed.value?.ids).toEqual(["broken", "lead"]);
      if (applied) { delete rig.db.threads.broken; delete rig.db.threads.lead; }
      const previews = rig.t.calls("thread.delete_set_preview").length;
      const answered = signalArrival(() => rig.model.threadDelete.unconfirmed.value === undefined || undefined);
      await act(async () => {
        rig.t.open();
        rig.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "epoch-1", capabilities: ["history.window", "events.named_request_fence"] } } });
        await settle(rig.t, rig.db);
      });
      try { await answered.promise; } finally { answered.dispose(); }
      expect(rig.t.calls("thread.delete_set_preview").slice(previews).map(c => c.args)).toEqual([{ thread_ids: ["broken", "lead"] }]);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(1);
      // Kept: nothing was deleted, and the words stay until the person acts. Deleted: the normal success.
      expect(foot()?.querySelector(".notice-text")?.textContent ?? "").toBe(applied ? "" : words);
      expect(rig.model.threadActions.value.selection.value.selected.size).toBe(applied ? 0 : 2);
    } finally { await unmount(rig); }
  });

  it.each(["preview_stale", "invalid_state"] as const)("keeps both Threads and requests a new preview after %s", async code => {
    const { rig, open, button, click, refuse, confirmable } = await setup();
    try {
      await open();
      refuse(code);
      await click(button("Delete selected Threads")!);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(1);
      expect(rig.t.calls("thread.delete")).toHaveLength(0);
      expect(rig.db.threads).toHaveProperty("lead");
      expect(rig.db.threads).toHaveProperty("broken");
      expect(rig.t.calls("thread.delete_set_preview")).toHaveLength(2);
      expect(confirmable()).toBe(true);
    } finally { await unmount(rig); }
  });

  // #666 step 5: a set refused as not found is read once per ID; the gone Thread leaves and the rest get a new preview.
  it("drops a Thread Core answers not found after a refused press and previews the rest", async () => {
    const { rig, open, button, click, refuse, confirmable } = await setup();
    try {
      await open();
      delete rig.db.threads.broken;
      refuse("thread_not_found");
      await click(button("Delete selected Threads")!);
      expect(rig.t.calls("thread.delete_preview").map(c => (c.args as { thread_id: string }).thread_id).sort()).toEqual(["broken", "lead"]);
      expect([...rig.model.threadActions.value.selection.value.selected.keys()]).toEqual(["lead"]);
      expect(rig.t.calls("thread.delete_set_preview").at(-1)?.args).toEqual({ thread_ids: ["lead"] });
      await act(async () => { await settle(rig.t, rig.db); });
      expect(confirmable()).toBe(true);
    } finally { await unmount(rig); }
  });

  // #666 steps 2-4: an answer that proves nothing keeps the record; opening Delete for its Threads locks the sheet and asks again.
  it("locks a reopened Delete for an unconfirmed set until Core answers its preview", async () => {
    const { rig, open, button, click, confirmable, failPreview } = await setup();
    const words = rig.model.t.value("refusal.threadDelete.unconfirmed");
    try {
      await open();
      const write = rig.t.request("thread.delete_set", () => true);
      await act(async () => { button("Delete selected Threads")!.click(); });
      rig.db.answered.add((await write).id);
      await act(async () => { rig.t.drop(); await Promise.resolve(); });
      expect(document.querySelector("dialog[open] [data-sheet-outcome=refused]")?.textContent).toContain(words);
      expect(confirmable()).toBe(false);
      failPreview();
      await act(async () => {
        rig.t.open();
        rig.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "epoch-1", capabilities: ["history.window", "events.named_request_fence"] } } });
        await settle(rig.t, rig.db);
      });
      expect(rig.model.threadDelete.unconfirmed.value?.ids).toEqual(["broken", "lead"]);
      expect(confirmable()).toBe(false);
      const previews = rig.t.calls("thread.delete_set_preview").length;
      // Closing and opening Delete again asks once; Core answers that both Threads are there.
      await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("dialog[open] button")].find(b => b.textContent === "Close" || b.getAttribute("aria-label") === "Close")!.click(); });
      await click(button("Delete")!);
      expect(rig.model.threadDelete.unconfirmed.value).toBeUndefined();
      expect(rig.t.calls("thread.delete_set_preview").length).toBeGreaterThan(previews);
      expect(document.querySelector("dialog[open] [data-sheet-outcome=refused]")).toBeNull();
      expect(confirmable()).toBe(true);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(1);
    } finally { await unmount(rig); }
  });

  it("re-previews a changed target and prevents confirmation when one Thread has a stopping Run", async () => {
    const { rig, open, hint, block, confirmable } = await setup();
    try {
      await open();
      await hint("child");
      expect(rig.t.calls("thread.delete_set_preview")).toHaveLength(1);
      block();
      await hint("lead");
      expect(rig.t.calls("thread.delete_set_preview")).toHaveLength(2);
      // The blocking Run counts in the set's Stopping Runs fact, and the refusal stands above the footer (Studio 640).
      expect(fact("Stopping Runs")).toBe("1");
      expect(rig.host.querySelector("dialog[open] [data-sheet-outcome=refused]")?.textContent).toContain(rig.model.t.value("thread.deleteBlocked"));
      expect(confirmable()).toBe(false);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(0);
    } finally { await unmount(rig); }
  });

  it("discards the old scope and requires explicit confirmation after selection changes", async () => {
    const { rig, open, click, button, select, confirmable } = await setup();
    try {
      await open();
      await click(button("Cancel")!);
      expect(rig.host.querySelector("dialog[open][role=alertdialog]")).toBeNull();
      await click(select("Improve history search"));
      await click(button("Delete")!);
      expect(rig.t.calls("thread.delete_set_preview").map(c => c.args)).toEqual([
        { thread_ids: ["broken", "lead"] }, { thread_ids: ["broken"] },
      ]);
      expect(sheetText()).not.toContain("Improve history search");
      expect(confirmable()).toBe(true);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(0);
    } finally { await unmount(rig); }
  });

  it("rejects a response that substitutes an unselected descendant", async () => {
    const { rig, open, wrongSet, confirmable } = await setup();
    try {
      wrongSet();
      await open();
      expect(sheetText()).toContain("Couldn't read the answer.");
      expect(confirmable()).toBe(false);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(0);
    } finally { await unmount(rig); }
  });
  // Holds the sent set Delete: the owner has not answered it until `release`.
  const holdDelete = async (rig: Rig, press: () => void) => {
    await act(async () => { press(); });
    const sent = rig.t.calls("thread.delete_set").at(-1)!;
    rig.db.answered.add(sent.id);
    await act(async () => { await settle(rig.t, rig.db); });
    return async () => { rig.db.answered.delete(sent.id); await act(async () => { await settle(rig.t, rig.db); }); };
  };


  it("keeps the shown list while the sent Delete runs, and the confirmation itself runs (Studio 640)", async () => {
    const { rig, open, button } = await setup();
    try {
      await open();
      const list = rig.host.querySelector('dialog[open] [data-sheet-part="facts"]');
      expect(list).not.toBeNull();
      const release = await holdDelete(rig, () => button("Delete selected Threads")!.click());
      const confirm = rig.host.querySelector<HTMLButtonElement>("dialog[open] .work-sheet-confirmation")!;
      expect(confirm.getAttribute("aria-busy")).toBe("true");
      const described = (confirm.getAttribute("aria-describedby") ?? "").split(" ").map(id => document.getElementById(id)?.textContent).join(" ");
      expect(described).toContain(rig.model.t.value("activity.actionPending"));
      expect(rig.host.querySelector("dialog[open] [role=status]")).toBeNull();
      expect(rig.host.querySelector('dialog[open] [data-sheet-part="facts"]')).toBe(list);
      await release();
      expect(rig.host.querySelector("dialog[open][role=alertdialog]")).toBeNull();
    } finally { await unmount(rig); }
  });

  it("an accepted Delete from a closed review leaves a newer review open over the remaining Thread (Studio 640)", async () => {
    const { rig, open, button, click, select, confirmable } = await setup();
    try {
      await open();
      const release = await holdDelete(rig, () => button("Delete selected Threads")!.click());
      const close = rig.host.querySelector<HTMLButtonElement>("dialog[open] [data-sheet-head] button")!;
      expect(close.getAttribute("aria-label")).toBe("Close");
      await click(close);
      expect(rig.host.querySelector("dialog[open][role=alertdialog]")).toBeNull();
      await click(select("Wait for the nightly build"));
      await click(button("Delete")!);
      expect(rig.t.calls("thread.delete_set_preview").at(-1)!.args).toEqual({ thread_ids: ["broken", "hold", "lead"] });
      // The earlier opening's Delete still runs, so this opening cannot confirm yet (WorkSheet README).
      expect(confirmable()).toBe(false);
      // The re-read of the remaining Thread is held until the test answers it.
      const ops = rig.model.ops;
      const read = ops.threadDeleteSetPreview.bind(ops);
      let answerReread: (() => Promise<void>) | undefined;
      ops.threadDeleteSetPreview = ((ids: string[]) => ids.join() !== "hold" ? read(ids)
        : new Promise(done => { answerReread = async () => done(await read(ids)); })) as never;
      await release();
      const sheet = rig.host.querySelector("dialog[open][role=alertdialog]");
      expect(sheet).not.toBeNull();
      expect(answerReread).toBeDefined();
      // Before that preview answers, the deleted Threads' rows are gone, the remaining row stays, and nothing can be confirmed.
      const codes = () => [...sheet!.querySelectorAll('[data-sheet-part="facts"] code')].map(code => code.textContent);
      expect(codes()).toEqual(["hold"]);
      expect(confirmable()).toBe(false);
      await act(async () => { const answered = answerReread!(); await settle(rig.t, rig.db); await answered; });
      expect(rig.t.calls("thread.delete_set_preview").at(-1)!.args).toEqual({ thread_ids: ["hold"] });
      expect(codes()).toEqual(["hold"]);
      expect(confirmable()).toBe(true);
      expect(rig.t.calls("thread.delete_set")).toHaveLength(1);
    } finally { await unmount(rig); }
  });
});
