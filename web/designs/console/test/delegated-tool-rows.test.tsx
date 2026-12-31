// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
// Studio #571: a delegated agent's tool (Core #729 `display`, no Shellboy execution) renders in the shared
// step view: one row per call, the call's own text, completed with no exit code once its result is saved,
// and the saved result read through history.read into the same output box a shell uses.
import "@preact/signals";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { FakeOwnerDb } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { Conversation } from "../screens/Conversation";

const descriptor = (id: string, name?: string) => name
  ? { call_id: id, call_id_state: "available", name, name_state: "available" }
  : { call_id: id, call_id_state: "available", name_state: "not_applicable" };
const call = (node: string, id: string, name: string, display: Record<string, string>) => ({ node_id: node, kind: "assistant_response",
  items: [{ kind: "tool_call", item_identity: `${id}-call`, execution_ids: [], descriptor: descriptor(id, name), detail_availability: "unavailable", display }] });
const result = (node: string, id: string) => ({ node_id: node, kind: "tool_result",
  items: [{ kind: "tool_result", item_identity: `${id}-result`, execution_ids: [], descriptor: descriptor(id), detail_availability: "unavailable" }] });

const show = async <T,>(host: HTMLElement, read: () => T | undefined, action?: () => void) => {
  const shown = domPublication(host, () => read() !== undefined);
  try { if (action) act(action); await shown.promise; return read()!; }
  finally { shown.dispose(); }
};
const disclose = (row: HTMLDetailsElement) => { row.open = true; row.dispatchEvent(new Event("toggle")); };
async function openRow(host: HTMLElement, model: Parameters<typeof FixtureConversation>[0]["model"]) {
  const work = await show(host, () => host.querySelector<HTMLDetailsElement>("[data-work-group]") ?? undefined,
    () => render(<FixtureConversation model={model} />, host));
  const row = await show(host, () => host.querySelector('[data-tool-call-id="c1"]') ?? undefined, () => disclose(work));
  act(() => disclose(row.querySelector("details")!));
  return row;
}

it("shows a delegated tool as one shared step with its saved output and no exit code", async () => {
  const { model, t } = await fixtureModel({ ownerResponds: () => true, configure(db) {
    db.history.lead = [
      call("a1", "c1", "Bash", { description: "Find detail policy uses", argument_excerpt: "rg -n detail web" }), result("r1", "c1"),
      call("a2", "c2", "Read", { argument_excerpt: "/synthetic/src/history/items.rs" }), result("r2", "c2"),
      call("a3", "c3", "shell", { description: "Review the packing list", argument_excerpt: "cat packing.txt" }),
    ] as never;
    db.bodies["r1"] = "web/a.ts:1: detailPolicy\nweb/b.ts:2: detailPolicy\nweb/c.ts:3: detailPolicy";
  } });
  const host = document.createElement("div"); document.body.append(host);
  try {
    const bash = await openRow(host, model);
    await show(host, () => bash.querySelector("pre.log.boxed") ?? undefined);
    // One row per call: the saved result joined its call instead of adding a second row.
    expect(host.querySelectorAll('[data-tool-call-id="c1"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-tool-call-id="c2"]')).toHaveLength(1);
    expect(bash.querySelector("summary")?.textContent).toContain("Find detail policy uses");
    expect(bash.querySelector(".shell-step-command code")?.textContent).toBe("rg -n detail web");
    // Completed in the row heading from its saved result; no shell status, exit code or duration below.
    expect(bash.querySelector('summary [data-status="completed"]')).not.toBeNull();
    expect(bash.querySelector(".shell-step-facts")?.textContent).toBe("");
    expect(bash.textContent).not.toContain(model.t.peek()("details.exit"));
    expect(bash.querySelector("pre.log.boxed")?.textContent).toContain("web/c.ts:3: detailPolicy");
    expect(bash.querySelector('button[aria-label="Open execution details"]')).toBeNull();
    // The output comes from the saved result node, never from a shell read.
    expect(t.calls("history.read").map(c => (c.args as { node_id: string }).node_id)).toContain("r1");
    expect(t.calls("shell.read")).toEqual([]);
    // Without a description the title is the tool name, and the main argument is its command line.
    const read = host.querySelector('[data-tool-call-id="c2"]')!;
    expect(read.querySelector("summary")?.textContent).toContain("Read");
    expect(read.textContent).not.toContain("Execution content was not provided");
    const shell = await show(host, () => host.querySelector('[data-tool-call-id="c3"] .work-element-row__line') ?? undefined);
    expect(shell.textContent).toContain("Review the packing list");
    expect(shell.querySelector('[data-icon-role="work.terminal"] svg')).not.toBeNull();
  } finally { render(null, host); host.remove(); model.dispose(); }
});

// Core's row excerpt is cut at 80 characters, so the detail never offers it as the command: it reads the full
// command from Core's display outline of the saved call node on open, and copies only that.
const full = "rg -n --glob '!node_modules' detailPolicy web/ui-core/src web/designs/console/screens web/data/src | head -40";
const excerpt = full.slice(0, 80);
const outline = (command: { text: string; truncated: boolean }) => ({ outline: { node: { kind: "ordinary" }, fields: [], links: [], limited: false, blocks: [
  { range: { start: 0, end: 12 }, role: "prose" },
  { range: { start: 12, end: 200 }, role: "tool_call", tool: { call_id: "c1", ordinal: 0, group_id: null, execution_id: null, command, description: null, status: null, exit_code: null } },
] }, extent: { start: 0, end: 200 }, page: { start: 0, end: 200 }, total_chars: 200, reasoning: [], output_limited: false, received_recovery_wait: false });

async function openCall(display?: ReturnType<typeof outline>, hold = false) {
  const clipboard = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText: clipboard } });
  const fixture = await fixtureModel({ ownerResponds: call => !hold || !(call.command === "history.read" && (call.args as { node_id?: string; display?: unknown }).node_id === "a1" && (call.args as { display?: unknown }).display !== undefined), configure(db: FakeOwnerDb) {
    db.history.lead = [call("a1", "c1", "Bash", { argument_excerpt: excerpt }), result("r1", "c1")] as never;
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "history.read" && (call.args as { node_id?: string }).node_id === "a1" && display
      ? { ok: true, result: { node_id: "a1", kind: "assistant_response", text: "", display } } : answer(call);
  } });
  const { model, t } = fixture;
  const held = hold ? t.request("history.read", call => (call.args as { node_id?: string; display?: unknown }).node_id === "a1" && (call.args as { display?: unknown }).display !== undefined) : undefined;
  const host = document.createElement("div"); document.body.append(host);
  const row = await openRow(host, model);
  if (!hold) await show(host, () => row.querySelector(".shell-step-command code") ?? undefined);
  const copyButton = () => [...row.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === model.t.peek()("output.copyCommand"));
  const copy = copyButton();
  const close = () => { render(null, host); host.remove(); model.dispose(); vi.unstubAllGlobals(); };
  return { db: fixture.db, host, model, t, row, copy, copyButton, clipboard, close, held };
}

it("shows and copies the full command from the saved call for an 80-character excerpt", async () => {
  const { model, t, row, copy, clipboard, close } = await openCall(outline({ text: full, truncated: false }));
  try {
    expect(excerpt).toHaveLength(80);
    expect(t.calls("history.read").some(c => (c.args as { node_id: string; display?: unknown }).node_id === "a1" && (c.args as { display?: unknown }).display !== undefined)).toBe(true);
    expect(row.querySelector(".shell-step-command code")?.textContent).toBe(full);
    expect(row.textContent).not.toContain(model.t.peek()("output.commandExcerpt"));
    await act(async () => { copy!.click(); await Promise.resolve(); });
    expect(clipboard).toHaveBeenCalledExactlyOnceWith(full);
  } finally { close(); }
});

it.each([
  ["Core cut the outline's command", outline({ text: full.slice(0, 90), truncated: true })],
  ["the read has no display outline", undefined],
])("marks the excerpt and offers no Copy when %s", async (_case, display) => {
  const { model, row, copy, clipboard, close } = await openCall(display);
  try {
    expect(row.querySelector(".shell-step-command code")?.textContent).toBe(excerpt);
    expect(row.textContent).toContain(model.t.peek()("output.commandExcerpt"));
    expect(copy).toBeUndefined();
    expect(clipboard).not.toHaveBeenCalled();
  } finally { close(); }
});

it("keeps the command slot pending in place until the read settles, then fills it with no excerpt first", async () => {
  const { model, t, row, copyButton, close, held } = await openCall(outline({ text: full, truncated: false }), true);
  try {
    const call = await held!;
    const tr = model.t.peek();
    const slot = row.querySelector(".shell-step-command")!;
    expect(slot.textContent).toBe(tr("details.commandLoading"));
    expect(row.textContent).not.toContain(excerpt);
    expect(row.textContent).not.toContain(tr("output.commandExcerpt"));
    expect(copyButton()).toBeUndefined();
    await show(row as HTMLElement, () => slot.querySelector("code")?.textContent === full || undefined,
      () => t.ok(call.id, { node_id: "a1", kind: "assistant_response", text: "", display: outline({ text: full, truncated: false }) }));
    expect(row.querySelector(".shell-step-command")).toBe(slot);
    expect(slot.querySelector("code")?.textContent).toBe(full);
    expect(copyButton()).toBeDefined();
    expect(row.textContent).not.toContain(tr("output.commandExcerpt"));
  } finally { close(); }
});

it("keeps an open delegated command visible when another call arrives", async () => {
  const { db, host, t, row, close } = await openCall(outline({ text: full, truncated: false }));
  try {
    expect(row.querySelector(".shell-step-command code")?.textContent).toBe(full);
    db.history.lead!.push(call("a2", "c2", "Bash", { argument_excerpt: "pwd" }) as never);
    db.historyRevisions.lead = 2;
    await show(host, () => host.querySelector('[data-tool-call-id="c2"]') ?? undefined,
      () => t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }));
    expect(host.querySelector('[data-tool-call-id="c1"] details[open] .shell-step-command code')?.textContent).toBe(full);
  } finally { close(); }
});
