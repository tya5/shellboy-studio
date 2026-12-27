// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, onTestFinished, vi } from "vitest";
import { details, summary } from "../../../data/test/harness";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { translator } from "../../../ui-core/src/i18n";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const tr = translator("en");
const leadTitle = "Verify action placement";
const otherTitle = "Review before publishing";
const alert = (root: ParentNode, fragment: string) => [...root.querySelectorAll('[role="alert"]')].find(node => node.textContent?.includes(fragment));
const listDialog = (host: HTMLElement) => host.querySelector<HTMLDialogElement>(`dialog[open][aria-label="${tr("threads.title")}"]`) ?? undefined;
const namedDialog = (host: HTMLElement, name: string, role = "dialog") => [...host.querySelectorAll<HTMLDialogElement>(`dialog[open][role="${role}"]`)].find(dialog => {
  const heading = document.getElementById(dialog.getAttribute("aria-labelledby") ?? "");
  return heading?.textContent?.includes(name);
});
const bandAlert = (host: HTMLElement, fragment: string) => [...host.querySelectorAll('footer [role="alert"]')].find(node => node.textContent?.includes(fragment));
const targetsLead = (args: unknown) => (args as { thread_ids?: string[] }).thread_ids?.includes("lead") === true;
const button = (root: ParentNode, name: string | ((label: string) => boolean)) => [...root.querySelectorAll("button")].find(node => {
  const label = buttonAccessibleName(node);
  return typeof name === "string" ? label === name : name(label);
});
const menu = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(node => buttonAccessibleName(node) === name);
const click = (node: HTMLElement | undefined) => act(() => { expect(node).toBeDefined(); node!.click(); });
async function observe<T>(read: () => T | undefined, actNow: () => void = () => {}) {
  const observer = domPublication(document.body, () => read() !== undefined);
  try { actNow(); await observer.promise; return read()!; } finally { observer.dispose(); }
}

async function mount() {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", lang: "en", ownerResponds: () => true,
    capabilities: ["history.window", "thread.tags"], configure(db) {
      db.threads = { lead: summary("lead", { title: leadTitle, activity: "tools" }), other: summary("other", { title: otherTitle }) };
      db.details.lead = details("lead", { run_id: "run-1", turn_id: "turn-1" });
      db.work.lead = [{ kind: "turn", id: "turn-1", thread_id: "lead", run_id: "run-1", state: "running" },
        { kind: "shell", id: "work-shell", thread_id: "lead", run_id: "run-1", execution_id: "exec", state: "running", command_excerpt: "cargo check" }];
      db.shells.lead = [{ thread_id: "lead", execution_id: "exec", run_id: "run-1", state: "running", command_excerpt: "cargo check", foreground: true }];
    } });
  const host = document.body.appendChild(document.createElement("div"));
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = ".shell{--thread-sidebar-mode:drawer}";
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  onTestFinished(() => { act(() => render(null, host)); host.remove(); style.remove(); f.model.dispose(); f.data.stop(); });
  act(() => render(<App context={{ model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, host));
  return { ...f, host };
}

it("marks the closed Thread list after a refused Archive, then shows the same refusal when opened", async () => {
  const { host, t } = await mount();
  const list = () => listDialog(host);
  const open = tr("threads.open");
  click(await observe(() => button(host, open)));
  const rowMenu = (scope: ParentNode) => [...scope.querySelectorAll('[role="treeitem"]')].find(row => row.textContent?.includes(leadTitle));
  click(await observe(() => { const row = list() && rowMenu(list()!); return row && button(row, tr("thread.rowMenu")); }));
  const request = t.request("thread.archive", call => targetsLead(call.args));
  click(await observe(() => menu(tr("action.archive"))));
  const call = await request;
  click(button(list()!, tr("threads.close")));
  const refusal = tr("refusal.row.thread.archive.input_limit");
  const markedOpener = await observe(() => button(host, label => label.startsWith(open) && label.includes(refusal)),
    () => act(() => t.ownerError(call.id, "input_limit")));
  expect(bandAlert(host, refusal)).toBeUndefined();
  click(markedOpener);
  expect(alert(list()!, refusal)).toBeDefined();
  expect(button(list()!, tr("conn.noticeDismiss"))).toBeDefined();
});

it("keeps a refused shell Stop in Work, clears on success, and hands undismissed or late answers to the band", async () => {
  const { host, t } = await mount();
  const sheet = () => namedDialog(host, tr("panel.title"));
  const refusal = tr("refusal.row.shell.stop.target_unavailable");
  const open = async () => { click(await observe(() => button(host, tr("panel.expand")))); await observe(sheet); };
  const send = async () => {
    click(await observe(() => sheet() && button(sheet()!, tr("action.shellMenu"))));
    click(await observe(() => menu(tr("action.shellStop"))));
    const confirmation = () => namedDialog(host, tr("sheet.title.stopShell"), "alertdialog");
    const request = t.request("shell.stop", call => (call.args as { execution_id?: string }).execution_id === "exec");
    click(await observe(() => confirmation() && button(confirmation()!, tr("sheet.title.stopShell"))));
    return request;
  };
  const refuse = (id: number) => act(() => t.ownerError(id, "target_unavailable"));
  const shown = () => sheet() && alert(sheet()!, refusal);
  await open();
  const first = await send();
  await observe(shown, () => refuse(first.id));
  expect(bandAlert(host, refusal)).toBeUndefined();
  const retry = await send();
  expect(shown()).toBeDefined();
  await observe(() => shown() ? undefined : true, () => act(() => t.ok(retry.id, { accepted: true })));
  const again = await send();
  await observe(shown, () => refuse(again.id));
  click(button(sheet()!, tr("common.close")));
  await observe(() => bandAlert(host, refusal));
  await open();
  expect(shown()).toBeUndefined();
  const late = await send();
  click(button(sheet()!, tr("common.close")));
  await open();
  const lateWords = tr("refusal.code.invalid_state");
  await observe(() => bandAlert(host, lateWords), () => act(() => t.ownerError(late.id, "invalid_state")));
  expect(alert(sheet()!, lateWords)).toBeUndefined();
});

it("keeps a refused shell detail menu action in the open Work sheet", async () => {
  const { host, t } = await mount();
  const sheet = () => namedDialog(host, tr("panel.title"));
  const refusal = tr("refusal.row.shell.stop.target_unavailable");
  click(await observe(() => button(host, tr("panel.expand"))));
  click(await observe(() => sheet() && button(sheet()!, label => label.startsWith("cargo check"))));
  const detail = () => sheet()?.querySelector<HTMLElement>('section[aria-label="Execution details"]');
  click(await observe(() => detail() && button(detail()!, tr("action.shellMenu"))));
  const request = t.request("shell.background", call => (call.args as { execution_id?: string }).execution_id === "exec");
  click(await observe(() => menu(tr("action.shellBackground"))));
  const { id } = await request;
  await observe(() => sheet() && alert(sheet()!, refusal), () => act(() => t.ownerError(id, "target_unavailable")));
  expect(bandAlert(host, refusal)).toBeUndefined();
  expect(alert(detail()!, refusal)).toBeUndefined();
});

it("keeps a newer band refusal when a pending action is cancelled", async () => {
  const { data, t, host } = await mount();
  const create = data.operations.threadCreate.bind(data.operations);
  let cancel!: () => void;
  const pending = new Promise<Awaited<ReturnType<typeof create>>>(resolve => {
    cancel = () => resolve({ ok: false, error: { kind: "cancelled", diagnosticText: "cancelled" } });
  });
  const operation = vi.spyOn(data.operations, "threadCreate").mockImplementationOnce(() => pending);
  onTestFinished(() => { operation.mockRestore(); });
  const newThread = async () => {
    click(await observe(() => button(host, tr("threads.open"))));
    click(await observe(() => listDialog(host) && button(listDialog(host)!, tr("threads.new"))));
  };
  await newThread();
  const next = t.request("thread.create", call => !(call.args as { parent_thread_id?: string }).parent_thread_id);
  await newThread();
  const refused = await next;
  const reason = tr("refusal.code.invalid_state");
  await observe(() => bandAlert(host, reason), () => act(() => t.ownerError(refused.id, "invalid_state")));
  await act(async () => { cancel(); await pending; });
  expect(bandAlert(host, reason)).toBeDefined();
});

it.each(["closed", "reopened from list", "reopened from header"] as const)("settles Edit tags in one place: %s", async scenario => {
  const { host, t } = await mount();
  const list = () => listDialog(host);
  const editor = () => namedDialog(host, tr("sheet.title.tags"));
  const rowMenu = tr("thread.rowMenu");
  const editTags = tr("sidebar.editTags");
  const editFromList = async () => {
    click(await observe(() => button(host, tr("threads.open"))));
    const row = await observe(() => [...list()?.querySelectorAll('[role="treeitem"]') ?? []].find(item => item.textContent?.includes(leadTitle)));
    click(button(row, rowMenu));
    click(await observe(() => menu(editTags)));
  };
  await editFromList();
  const input = await observe(() => editor()?.querySelector<HTMLInputElement>(`input[aria-label="${tr("org.tag.add")}"]`) ?? undefined);
  act(() => { input.value = "urgent"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  click(button(editor()!, tr("org.tag.addButton")));
  const request = t.request("thread.tag", call => targetsLead(call.args));
  click(button(editor()!, tr("sheet.apply")));
  const call = await request;
  click(button(editor()!, tr("common.close")));
  if (scenario === "reopened from header") {
    const header = await observe(() => [...host.querySelectorAll("header")].find(el => !el.closest("dialog") && button(el, rowMenu)));
    click(button(header, rowMenu));
    click(await observe(() => menu(editTags)));
  } else if (scenario === "reopened from list") await editFromList();
  const missing = scenario === "reopened from list";
  const refusal = missing ? tr("org.tag.missing", { targets: "lead" }) : tr("refusal.action.thread.tag");
  const markedList = (words: string) => button(host, label => label.startsWith(tr("threads.open")) && label.includes(words));
  const editorWords = missing ? refusal : tr("refusal.code.invalid_state");
  const answer = () => act(() => missing ? t.ok(call.id, { changed: [], unchanged: [], not_found: ["lead"], add: ["urgent"], remove: [] }) : t.ownerError(call.id, "invalid_state"));
  if (scenario === "closed") {
    await observe(() => markedList(refusal), answer);
    expect(editor()).toBeUndefined();
  } else {
    await observe(editor);
    await observe(() => editor() && alert(editor()!, editorWords), answer);
    expect(markedList(editorWords)).toBeUndefined();
    expect([...host.querySelectorAll('[role="alert"]')].filter(node => !editor()?.contains(node) && node.textContent?.includes(editorWords))).toHaveLength(0);
  }
  expect(bandAlert(host, scenario === "closed" ? refusal : editorWords)).toBeUndefined();
});

it("reports the missing part of a bulk Archive after selection closes", async () => {
  const { host, t } = await mount();
  const list = () => listDialog(host);
  click(await observe(() => button(host, tr("threads.open"))));
  click(await observe(() => list() && button(list()!, tr("sidebar.threadActions"))));
  click(await observe(() => menu(tr("thread.deleteSetSelect"))));
  for (const title of [leadTitle, otherTitle]) {
    click(await observe(() => list()?.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${tr("org.selectOne", { title })}"]`) ?? undefined));
  }
  const request = t.request("thread.archive", call => targetsLead(call.args) && (call.args as { thread_ids?: string[] }).thread_ids?.includes("other") === true);
  click(button(list()!, tr("action.archive")));
  const call = await request;
  click(button(list()!, tr("common.close")));
  const missing = tr("org.notFound", { n: 1 });
  await observe(() => alert(list()!, missing), () => act(() => t.ok(call.id, { archived: ["lead"], already: [], not_found: ["other"] })));
  expect(bandAlert(host, missing)).toBeUndefined();
});
