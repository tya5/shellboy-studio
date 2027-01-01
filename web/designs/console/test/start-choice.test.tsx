// @vitest-environment happy-dom
// Choosing the App that opens at startup: its menu entry and the card in Settings (Studio issue 764).
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { createStartClient } from "../../../app/start-client";
import { details, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { parseRoute, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const standard = { kind: "standard", revision: "standard" };
const keptAs = (artifact_id: string, title: string, mark: string) => ({ kind: "kept", revision: mark.repeat(64), record: { version: 1, artifact_id, title } });
const UNREADABLE = "unreadable";
const board = keptAs("board", "Board", "a"), second = keptAs("second", "Second", "b");

/** A page with the App Board open beside its Thread, over a start choice the test holds. */
async function mounted(disk: unknown, threads = true) {
  const kept = { disk }, writes: unknown[] = [];
  let settle: ((response: Response | undefined) => void) | undefined;
  const start = createStartClient(async (_, init) => {
    if (init?.method !== "POST") return kept.disk === UNREADABLE ? new Response(null, { status: 503 }) : Response.json(kept.disk);
    writes.push(JSON.parse(String(init.body)));
    const response = await new Promise<Response | undefined>(resolve => { settle = resolve; });
    if (!response) throw new TypeError("lost");
    return response;
  });
  const f = await fixtureModel({ route: "conversation", ...(threads && { threadId: "lead" }), start, ownerResponds: () => true, configure(db) {
    db.threads = threads ? { lead: summary("lead", { title: "Attendance" }) } : {};
    db.details.lead = details("lead", { title: "Attendance" });
  } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(document.body, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  const menu = () => [...document.querySelectorAll<HTMLElement>('[role=menu] :is([role=menuitem],[role=menuitemcheckbox],[role=separator],hr)')];
  const entry = () => menu().find(row => row.textContent?.trim() === "Open at startup");
  const rowMenu = () => [...document.querySelectorAll<HTMLElement>(".document-tab-list-row")].find(row => row.textContent?.includes("Board"))?.querySelector<HTMLElement>("button[aria-haspopup=menu]");
  const closed = () => !menu().length;
  const open = async () => {
    if (!closed()) await when(closed, () => click(rowMenu()!));
    if (!rowMenu()) await when(() => !!rowMenu(), () => click(root.querySelector<HTMLElement>(".document-tab-list")!));
    await when(() => menu().some(row => row.textContent?.trim() === "Close tab"), () => click(rowMenu()!));
  };
  f.model.setConversationSize({ width: 1200, height: 800 });
  render(<App context={context} />, root);
  return { f, root, kept, writes, when, click, menu, open, entry,
    go: (hash: string, predicate: () => boolean) => when(predicate, () => f.model.applyRoute(parseRoute(hash))),
    frame: () => !!root.querySelector(".app-frames iframe:not(.off)"),
    card: () => [...root.querySelectorAll<HTMLElement>("[data-section]")].find(section => section.textContent?.includes("First screen")),
    says: (text: string) => root.textContent!.includes(text),
    button: (label: string) => [...root.querySelectorAll<HTMLElement>("button")].find(button => button.textContent?.trim() === label),
    answer(response: Response | undefined, next: unknown = kept.disk) { kept.disk = next; settle!(response); },
    close() { act(() => render(null, root)); root.remove(); f.model.dispose(); } };
}
const checked = (node: HTMLElement | undefined) => node?.getAttribute("aria-checked");

it("marks the App once its choice is kept, names it in Settings, and takes the choice back from either place", async () => {
  const m = await mounted(standard);
  try {
    await m.go("#/apps/board?", m.frame);
    await m.open();
    expect(checked(m.entry())).toBe("false");
    act(() => { m.click(m.entry()!); });
    expect(m.writes).toEqual([{ kind: "keep", revision: "standard", record: board.record }]);
    await m.open();
    expect(checked(m.entry())).toBe("false"); // The mark follows what is kept, not the press.
    await m.when(() => checked(m.entry()) === "true", () => m.answer(Response.json(board), board));
    act(() => { m.click(m.entry()!); });
    expect(m.writes.at(-1)).toEqual({ kind: "reset", revision: board.revision });
    await m.when(() => m.says("The first screen was changed elsewhere."),
      () => m.answer(Response.json({ kind: "refused", reason: "stale", current: second }, { status: 409 }), second));

    await m.go("#/settings", () => !!m.card()?.textContent?.includes("Second"));
    act(() => { m.click(m.button("Restore default")!); });
    expect(m.writes.at(-1)).toEqual({ kind: "reset", revision: second.revision });
    await m.when(() => !!m.card()?.textContent?.includes("Default") && !m.button("Restore default"), () => m.answer(Response.json(standard), standard));
  } finally { m.close(); }
});

it("keeps the last confirmed choice after a lost answer, and says it is not confirmed", async () => {
  const m = await mounted(second);
  try {
    await m.go("#/apps/board?", m.frame);
    await m.open();
    act(() => { m.click(m.entry()!); });
    await m.when(() => m.says("Change not confirmed"), () => m.answer(undefined, UNREADABLE));
    await m.open();
    expect(checked(m.entry())).toBe("false");
    expect(m.writes).toHaveLength(1);
    await m.go("#/settings", () => !!m.card()?.textContent?.includes("Second") && m.says("Retry"));
  } finally { m.close(); }
});

it("offers the default for a record that cannot be read", async () => {
  const m = await mounted({ kind: "broken", revision: "c".repeat(64), reason: "malformed" });
  try {
    await m.go("#/settings", () => !!m.button("Restore default"));
    act(() => { m.click(m.button("Restore default")!); });
    expect(m.writes).toEqual([{ kind: "reset", revision: "c".repeat(64) }]);
    await m.when(() => !!m.card()?.textContent?.includes("Default") && !m.button("Restore default"), () => m.answer(Response.json(standard), standard));
  } finally { m.close(); }
});

it("sets the entry apart under no stray line, and leaves it out of an App opened with launch values", async () => {
  const m = await mounted(standard, false);
  const shape = () => m.menu().map(row => row.textContent?.trim() || "—");
  try {
    await m.go("#/apps/board?", m.frame);
    await m.open();
    const rows = shape();
    expect(rows[0]).not.toBe("—");
    expect(rows[rows.indexOf("Open at startup") - 1]).toBe("—");
    await m.go("#/apps/board?note=one", () => m.says("Board: one"));
    act(() => { m.f.model.closeDocument("app:board?"); });
    await m.open();
    expect(shape()).not.toContain("Open at startup");
  } finally { m.close(); }
});
