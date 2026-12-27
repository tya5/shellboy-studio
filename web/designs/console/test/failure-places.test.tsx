// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, onTestFinished } from "vitest";
import { details, summary } from "../../../data/test/harness";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const button = (root: ParentNode, name: string | RegExp) => [...root.querySelectorAll("button")].find(node => {
  const label = buttonAccessibleName(node);
  return typeof name === "string" ? label === name : name.test(label);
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
      db.threads = { lead: summary("lead", { title: "Verify action placement", activity: "tools" }) };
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
  const list = () => host.querySelector<HTMLDialogElement>('#thread-sidebar')!;
  await observe(() => button(host, "Open thread list"));
  click(button(host, "Open thread list"));
  click(await observe(() => button(list(), "Thread row menu")));
  const request = t.request("thread.archive", call => JSON.stringify(call.args).includes('"lead"'));
  click(await observe(() => menu("Archive")));
  const call = await request;
  click(button(list(), "Close thread list"));
  const refusal = "Archive didn't go through.";
  await observe(() => button(host, /Open thread list: Archive didn't go through/), () => act(() => t.ownerError(call.id, "input_limit")));
  expect(host.querySelector('[data-band-notice]')?.textContent).not.toContain(refusal);
  click(button(host, /Open thread list: Archive didn't go through/));
  expect(list().textContent).toContain(refusal);
  expect(button(list(), "Dismiss")).toBeDefined();
});

it("keeps a refused shell Stop in Work, clears on success, and hands undismissed or late answers to the band", async () => {
  const { host, t } = await mount();
  const sheet = () => host.querySelector<HTMLDialogElement>('dialog[open][role="dialog"]') ?? undefined;
  const band = () => host.querySelector('[data-band-notice]')?.textContent;
  const refusal = "Stop the shell didn't go through.";
  const open = async () => { click(await observe(() => button(host, "Expand right panel"))); await observe(sheet); };
  const send = async () => {
    click(await observe(() => sheet() && button(sheet()!, "Shell actions")));
    click(await observe(() => menu("Stop this shell")));
    const confirmation = () => document.querySelector('[role="alertdialog"]') ?? undefined;
    const request = t.request("shell.stop", () => true);
    click(await observe(() => confirmation() && button(confirmation()!, "Stop shell")));
    return request;
  };
  const refuse = (id: number) => act(() => t.ownerError(id, "target_unavailable"));
  const shown = () => sheet()?.textContent?.includes(refusal) ? true : undefined;
  await open();
  const first = await send();
  expect(first.args).toEqual({ execution_id: "exec" });
  await observe(shown, () => refuse(first.id));
  expect(band()).not.toContain(refusal);
  const retry = await send();
  expect(shown()).toBe(true);
  await observe(() => shown() ? undefined : true, () => act(() => t.ok(retry.id, { accepted: true })));
  const again = await send();
  await observe(shown, () => refuse(again.id));
  click(button(sheet()!, "Close"));
  await observe(() => band()?.includes(refusal) ? true : undefined);
  await open();
  expect(shown()).toBeUndefined();
  const late = await send();
  click(button(sheet()!, "Close"));
  await open();
  const previous = band();
  const newBand = await observe(() => band() !== previous ? band() : undefined,
    () => act(() => t.ownerError(late.id, "invalid_state")));
  expect(newBand).toContain(refusal);
  expect(shown()).toBeUndefined();
  expect(t.calls("shell.stop")).toHaveLength(4);
});
