// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { OverlayHost } from "../system/components/OverlayHost";
import { ThreadTrim } from "../screens/ThreadTrim";
import { SchedulerContext } from "../system/scheduler-context";
import { idleScheduler } from "../../../test-support/manual-scheduler";

it("holds focus during Trim and returns it to Cancel only when Trim owned it", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true,
    ownerResponds: call => call.command !== "thread.prune" });
  const host = document.body.appendChild(document.createElement("div"));
  const t = f.model.t.value;
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
    .find(b => !b.hidden && b.textContent?.trim() === text)!;
  const marker = "b".repeat(64);
  const request = (confirm: boolean) => f.t.request("thread.prune", call => {
    const args = call.args as Record<string, unknown>;
    return call.selected_instance === "i1" && args.thread_id === "lead"
      && (confirm ? args.preview_marker === marker : args.dry_run === true);
  });
  const facts = { thread_id: "lead", before_node_id: null, dry_run: true, preview_marker: marker,
    gc_job_id: null, source_nodes: 1, source_node_ids: ["original"],
    source_time_span: { first: "2026-11-01T00:00:00Z", last: "2026-11-01T00:00:00Z" }, releasable_payload_bytes: 512,
    replacements: { summaries: 1, spills: 1 }, shared_replacements_kept: { summaries: 0, spills: 0 },
    protected_source_nodes_kept: 1, spill_retrieval_lost: true };
  try {
    const preview = request(false);
    await act(async () => render(<SchedulerContext.Provider value={idleScheduler}><OverlayHost><ThreadTrim model={f.model}
      threadId="lead" instance="i1" onClose={() => {}} getReturnFocusTarget={() => null} />
    </OverlayHost></SchedulerContext.Provider>, host));
    const accepted = await preview;
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!;
    const visible = domPublication(dialog, () => !!dialog.querySelector('button.btn-stop-confirm:not([hidden])'));
    try {
      await act(async () => f.t.ok(accepted.id, facts));
      await visible.promise;
    } finally { visible.dispose(); }
    const cancel = button(t("thread.deleteCancel"));
    expect(document.activeElement).toBe(cancel);
    const confirm = button(t("thread.trimConfirm"));
    confirm.focus();
    const sent = request(true);
    await act(async () => confirm.click());
    const call = await sent;
    expect(button(t("thread.trimConfirm"))).toBe(confirm);
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirm);
    let onFocus!: () => void;
    const retired = new Promise<void>(resolve => { onFocus = resolve; });
    cancel.addEventListener("focus", onFocus, { once: true });
    try {
      await act(async () => {
        f.t.announce(call.id, "i1:trim");
        f.t.ok(call.id, { ...facts, dry_run: false, gc_job_id: "gc-1" });
      });
      await retired;
      expect(confirm.hidden).toBe(true);
      expect(document.activeElement).toBe(cancel);
    } finally { cancel.removeEventListener("focus", onFocus); }
  } finally {
    await act(async () => render(null, host));
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
