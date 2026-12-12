import { IconButton } from "../../designs/console/system/components/Button";
import { Icon, type IconRole } from "../../designs/console/system/components/Icon";
import { ListDivider } from "../../designs/console/system/components/ListDivider";
import { PanelTabs } from "../../designs/console/system/components/PanelTabs";
import { h, render } from "preact";
import { StatusMark } from "../../designs/console/system/components/StatusMark";
import { signal } from "@preact/signals-core";
import { mount } from "../../designs/console";
import { DESIGNS } from "../../designs/registry";
import { type Prefs } from "../../ui-core/src";
import { pendingReply, summary } from "../../data/test/harness";
import { fixtureModel } from "../../ui-core/test/fixture";

const { model } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
  capabilities: ["history.window", "artifact.list.page", "attachment.list.page", "thread.settings"], configure: db => {
  const at = "2026-11-07T10:19:00Z";
  const cwd = "/fixture/search";
  const shell = "cargo test history::search";
  const queued = "Include an empty-query regression case.";
  const ask = "Should archived Threads appear in results?";
  db.threads.child = summary("child", { title: "Review query path", cwd, parent_thread_id: "lead", state: "waiting", activity: "waiting", updated_at: at, excerpt: ask });
  db.threads.done = summary("done", { title: "Check storage migration", cwd, parent_thread_id: "lead", state: "failed", activity: "failed", updated_at: at, excerpt: "Migration check failed" });
  db.threads.lead.cwd = cwd;
  db.details.lead.cwd = cwd;
  db.replies = [{ ...pendingReply("ask-archive", "child", { kind: "name", name: "human" }, ask), created_at: at }];
  const exec = "exec-1";
  db.shells.lead = [{ execution_id: exec, run_id: "run-1", state: "running", foreground: true, started_at: at, command_excerpt: shell, description: "Run search tests", cwd }];
  db.work.lead = [
    { kind: "shell", id: exec, execution_id: exec, run_id: "run-1", thread_id: "lead", state: "running", started_at: at },
    { kind: "message", id: "queued", message_id: "queued", thread_id: "lead", state: "held", excerpt: queued, created_at: at },
  ];
  db.bodies.queued = queued;
  db.messages.queued = { message_id: "queued", thread_id: "lead", delivery_status: "held", held_by: { kind: "foreground_shell", execution_id: exec } };
  db.outputs[exec] = "running search tests";
  const base = { cwd, enabled: true, latest: null };
  const pages = {
    "service.list": [{ ...base, service_id: "index", name: "Search index worker", command: "example-index --serve", enabled: false }],
    "schedule.list": [{ ...base, schedule_id: "nightly", description: "Nightly search check", command: shell, cron: "0 2 * * *" }],
    "context.list": [{ name: "Search notes", command: "cat search-notes.md", timeout_ms: 500 }],
    "attachment.list": [{ attachment_id: "attachment", source_node_id: "request", thread_id: "lead", path: `${cwd}/query-samples.txt`, kind: "file", delivery_status: "applied", selected: true, managed: false }],
    "artifact.list": [{ artifact_id: "notes", thread_id: "lead", created_at: at, updated_at: at, latest: { version: 1, title: "Search review notes", uri: `${cwd}/search-notes.md`, mime: "text/markdown", created_at: at } }],
  };
  const answer = db.answer.bind(db);
  db.answer = call => Object.hasOwn(pages, call.command)
    ? { ok: true, result: { thread_id: "lead", items: pages[call.command as keyof typeof pages], next_cursor: null } }
    : answer(call);
  Object.assign(window, { mock420: { ask, queued, shell, children: [db.threads.child, db.threads.done], pages } });
  const turn = "search-review";
  const request = "Improve history search and verify the changes.";
  db.history.lead = [
    { ...db.history.lead[0], node_id: "request", items: [{ kind: "text", item_identity: "request-text", text: request, text_complete: true }] },
    { node_id: "plan", kind: "assistant_response", provenance: { turn_id: turn }, items: [
      { kind: "text", item_identity: "plan-text", text: "I will inspect the query path, then run the focused search tests.", text_complete: true },
    ] },
    { node_id: "test", kind: "assistant_response", provenance: { turn_id: turn },
      items: [{ kind: "tool_call", item_identity: "test-call", execution_ids: [exec] }],
      executions: [{ execution_id: exec, kind: "shell", state: "running", command_excerpt: shell }] },
    { node_id: "progress", kind: "assistant_response", provenance: { turn_id: turn }, items: [
      { kind: "text", item_identity: "progress-text", text: "The query path is mapped. I am checking ranking with the focused search tests.", text_complete: true },
    ] },
  ];
} });
const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
mount(document.getElementById("app")!, {
  model, designs: DESIGNS, prefs,
  setPrefs: change => { prefs.value = { ...prefs.value, ...change }; },
  submitToken: async () => false,
});

// Mount real semantic marks off-screen, for the screenshot-only overlay.
const marks = document.createElement("div");
marks.hidden = true;
marks.id = "mock420-marks";
render(h("div", null,
  h(StatusMark, { status: "running", label: "Running", word: false }),
  h(StatusMark, { status: "awaiting", label: "Awaiting you", word: false }),
  h(StatusMark, { status: "waiting", label: "Held", feedback: true, word: false }),
  h(StatusMark, { status: "error", label: "Failed", word: false }),
  ...(["artifact.text", "panel.attachment", "settings.applicationPanel", "panel.information", "work.command", "list.openDetail"] as const).map(role =>
    h("span", { "data-mock-icon": role }, h(Icon, { role: role as IconRole }))),
), marks);
document.body.append(marks);

Object.assign(window, {
  mock420RowAction: (host: HTMLElement, glyph: IconRole, label: string) => render(h(IconButton, { glyph, label }), host),
  mock420Group: (host: HTMLElement, label: string, count?: number) => render(h(ListDivider, { label, count }), host), mock420Tabs: (host: HTMLElement, selected: string, placement: "dock" | "sheet", sheetHeading?: HTMLElement) => {
  render(h(PanelTabs, {
    label: "Thread panel", selected, placement,
    items: [
      { id: "decisions", label: "Decisions", icon: "panel.reply_needed", count: 1 },
      { id: "activity", label: "Activity", icon: "panel.work" },
      { id: "thread", label: "Thread", icon: "panel.information" },
    ],
    onSelect: () => {},
    onSheetActiveLabel: label => { if (sheetHeading) sheetHeading.textContent = label ? `Thread panel · ${label}` : "Thread panel"; },
  }), host);
} });
