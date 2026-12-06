// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { OverlayHost } from "../system/components/OverlayHost";
import { ThreadTrim } from "../screens/ThreadTrim";

it.each(["reply", "refusal"] as const)("settles a delayed exact Trim Ask: %s", async mode => {
  const deferred = new Set(["thread.prune", "docs.source.list", "message.ask", "message.get", "history.read"]);
  const f = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true,
    ownerResponds: call => !deferred.has(call.command) });
  const host = document.body.appendChild(document.createElement("div"));
  const label = f.model.t.value;
  const sheet = () => document.body.querySelector<HTMLDialogElement>("dialog[open]")!;
  const button = (text: string) => [...sheet().querySelectorAll("button")].find(b => b.textContent?.trim() === text);
  const click = (text: string) => act(async () => {
    const target = button(text);
    expect(target?.disabled).toBe(false);
    target!.click();
  });
  const request = (command: string, matches: (args: Record<string, unknown>) => boolean) =>
    f.t.request(command, call => call.selected_instance === "i1" && matches(call.args as Record<string, unknown>));
  const facts = (marker: string) => ({ thread_id: "lead", before_node_id: null, dry_run: true, preview_marker: marker,
    gc_job_id: null, source_nodes: 2, source_node_ids: ["original-a", "original-b"], source_time_span: { first: "2026-11-01T00:00:00Z", last: "2026-11-02T00:00:00Z" }, releasable_payload_bytes: 512,
    replacements: { summaries: 1, spills: 1 }, shared_replacements_kept: { summaries: 0, spills: 0 },
    protected_source_nodes_kept: 1, spill_retrieval_lost: true });
  const settle = async (call: { id: number }, value: unknown) => act(async () => f.t.ok(call.id, value));
  const first = request("thread.prune", a => a.thread_id === "lead" && a.dry_run === true);
  const marker = "b".repeat(64);
  try {
    await act(async () => render(<OverlayHost><ThreadTrim model={f.model} threadId="lead" instance="i1"
      onClose={() => {}} getReturnFocusTarget={() => null} /></OverlayHost>, host));
    const held = await first;
    await act(async () => f.t.push({ t: "changed", list: true, thread_ids: [], config_changed: false }));
    await settle(held, facts("c".repeat(64)));
    expect(button(label("thread.trimConfirm"))).toBeUndefined();
    const newPreview = request("thread.prune", a => a.thread_id === "lead" && a.dry_run === true);
    await click(label("thread.trimRefresh"));
    await settle(await newPreview, facts("a".repeat(64)));
    expect(sheet().textContent).toContain("2026-11-01T00:00:00Z");
    expect(sheet().textContent).toContain(label("thread.trimShared", { summaries: 0, spills: 0 }));
    expect(button(label("thread.trimExport"))?.getAttribute("aria-disabled")).toBe("true");
    expect(sheet().textContent).toContain(label("thread.trimSpill", { n: 1 }));
    const sources = request("docs.source.list", () => true);
    await click(label("thread.trimExtract"));
    await settle(await sources, { items: [{ name: "knowledge", path: "/home/me/dev/shellboy/knowledge" },
      { name: "unrelated", path: "/home/me/dev/shellboy-other" }] });
    expect(sheet().querySelector('option[value="knowledge"]')).not.toBeNull();
    expect(sheet().querySelector('option[value="unrelated"]')).toBeNull();
    await act(async () => {
      const select = sheet().querySelector("select")!;
      select.value = "knowledge";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const ask = request("message.ask", a => a.thread_id === "lead" && typeof a.text === "string"
      && ["original-a", "original-b", "/home/me/dev/shellboy/knowledge"].every(s => String(a.text).includes(s)));
    const receipt = request("message.get", a => a.message_id === "ask-1");
    await click(label("thread.trimAsk"));
    const sent = await ask;
    await act(async () => { f.t.announce(sent.id, "i1:trim-ask"); f.t.ok(sent.id, { thread_id: "lead", message_id: "ask-1" }); });
    const message = { thread_id: "lead", message_id: "ask-1", delivery_status: "delivered", expect_reply: true };
    await settle(await receipt, { ...message, reply: { state: "pending" } });
    expect(sheet().textContent).toContain(label("thread.trimAskWaiting"));
    expect(button(label("thread.trimConfirm"))).toBeUndefined();
    const delayed = request("message.get", a => a.message_id === "ask-1");
    await act(async () => f.t.push({ t: "changed", list: true, thread_ids: [], config_changed: false }));
    const body = request("history.read", a => a.node_id === "answer-1" && a.limit_bytes === 16384);
    await settle(await delayed, { ...message, reply: { state: "replied", node_id: "answer-1" } });
    const result = mode === "reply" ? "Saved the migration notes." : "Reply read refused.";
    const publication = domPublication(sheet(), () => !!sheet().textContent?.includes(result));
    try {
      const read = await body;
      await act(async () => {
        if (mode === "reply") f.t.ok(read.id, { node_id: "answer-1", kind: "assistant_response", text: result });
        else f.t.ownerError(read.id, "denied", result);
      });
      await publication.promise;
      expect(mode === "reply" ? sheet().querySelector("blockquote")?.textContent : sheet().querySelector('[role="alert"]')?.textContent).toBe(result);
    } finally { publication.dispose(); }
    expect(button(label("thread.trimConfirm"))).toBeUndefined();
    const fresh = request("thread.prune", a => a.thread_id === "lead" && a.dry_run === true);
    await click(label("thread.trimRefresh"));
    await settle(await fresh, facts(marker));
    const commit = request("thread.prune", a => a.thread_id === "lead" && a.dry_run !== true && a.preview_marker === marker);
    await click(label("thread.trimConfirm"));
    const confirmed = await commit;
    const queued = domPublication(sheet(), () => !!sheet().textContent?.includes(label("thread.trimQueued")));
    try {
      await act(async () => {
        f.t.announce(confirmed.id, "i1:trim-commit");
        f.t.ok(confirmed.id, { ...facts(marker), dry_run: false, gc_job_id: "gc-1" });
      });
      await queued.promise;
      expect(sheet().textContent).toContain(label("thread.trimQueued"));
    } finally { queued.dispose(); }
  } finally {
    await act(async () => render(null, host));
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
