// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { createKeysClient } from "../../../app/keys-client";
import { details, pendingReply, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { loadPrefs, type DesignContext } from "../../../ui-core/src";
import type { KeysRecord } from "../../../ui-core/src/kept-keys";
import type { ChoiceWrite } from "../../../ui-core/src/studio-choice";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { App } from "../screens/App";

const digest = "a".repeat(64);
const revision = "b".repeat(64);
const source = JSON.stringify({ version: 1, bindings: [{ command: "view.apps", scope: "everywhere", keys: ["g", "a"] }], without: [] });
const standard = { kind: "standard", revision: "standard" };
const chosen = (record: KeysRecord) => ({ kind: "kept", revision, record });

async function mounted() {
  let disk: ReturnType<typeof chosen> | typeof standard = standard;
  let pending: { request: ChoiceWrite<KeysRecord>; release: (response: Response) => void; lose: (error: Error) => void } | undefined;
  const proposals = new Map<string, (response: Response) => void>();
  const http = createKeysClient(async (url, init) => {
    const path = String(url);
    if (path.startsWith("/keys-files/")) return new Promise(resolve => { proposals.set(path.split("/").at(-1)!, resolve); });
    if (init?.method === "POST") return new Promise((resolve, reject) => { pending = { request: JSON.parse(String(init.body)), release: resolve, lose: reject }; });
    return Response.json(disk);
  });
  let keepReceipt: ReturnType<typeof http.write> | undefined;
  const client = { ...http, write: (...args: Parameters<typeof http.write>) => {
    const answer = http.write(...args);
    if (args[1].kind === "keep") keepReceipt = answer;
    return answer;
  } };
  const f = await fixtureModel({ route: "conversation", threadId: "t", ownerResponds: () => true, keys: client, configure(db) {
    db.threads = { t: summary("t") }; db.details.t = details("t");
    db.history.t = ["amber", "blue"].map((slug, ordinal) => ({ kind: "assistant", node_id: slug, selection: { ordinal },
      items: [{ kind: "text", item_identity: "text", text: `[${slug}](shellboy-keys:${slug}?rev=${digest})`, text_complete: true }] }));
  } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }]));
  const context: DesignContext = { model: f.model, prefs, designs: [], submitToken: async () => false, updatePrefs: () => {} };
  const t = f.model.t.value;
  const button = (name: string) => [...root.querySelectorAll("button")].find(item => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === name && !item.closest("[inert]"));
  const label = (name: string) => `${t("shortcuts.try")}: ${name}`;
  const when = async (predicate: () => boolean, action: () => void) => {
    const ready = domPublication(root, predicate);
    try { act(action); await ready.promise; } finally { ready.dispose(); }
  };
  const proposal = (slug: string) => proposals.get(slug)!(new Response(source, { headers: { ETag: `"${digest}"` } }));
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await when(() => !!button(label("blue")), () => render(<App context={context} />, root));
  return { f, root, t, press, button, label, when, proposal, get pending() { return pending; },
    save(lost = false) {
      const { request, release, lose } = pending!;
      disk = request.kind === "keep" ? chosen(request.record) : standard;
      if (lost) lose(new Error("connection dropped after saving"));
      else release(Response.json(disk));
      pending = undefined;
    },
    conversation() { f.model.navigate({ view: "conversation", threadId: "t" }); },
    get keepReceipt() { return keepReceipt!; },
    settings() { f.model.navigate({ view: "settings", section: "shortcuts" }); },
    close() { act(() => render(null, root)); root.remove(); f.model.dispose(); },
  };
}

it("runs the latest admitted Try and honors a Keep answer after Back", async () => {
  const m = await mounted();
  try {
    act(() => { m.button(m.label("amber"))!.click(); m.button(m.label("blue"))!.click(); });
    await m.when(() => !!m.button(m.t("shortcuts.keep")) && [...m.root.querySelectorAll("h1,h2,h3")].some(h => h.textContent === "blue"), () => m.proposal("blue"));
    await act(async () => { m.proposal("amber"); });
    expect([...m.root.querySelectorAll("h1,h2,h3")].some(h => h.textContent === "blue")).toBe(true);
    act(() => m.button(m.t("shortcuts.keep"))!.click());
    expect(m.pending?.request).toEqual({ kind: "keep", revision: "standard", record: { version: 1, slug: "blue", digest, source, label: "blue", thread_id: "t" } });
    await m.when(() => !!m.button(m.label("blue")), () => m.button(m.t("choice.return"))!.click());
    await m.when(() => !!m.button(m.t("choice.reset")), m.settings);
    await m.when(() => [...m.root.querySelectorAll("a")].some(a => a.textContent === "blue"), () => m.save());
    await m.when(() => [...m.root.querySelectorAll("h1,h2")].some(h => h.textContent === m.t("view.apps")), () => { m.press("g"); m.press("a"); });
  } finally { m.close(); }
});

it("turns a trial off immediately when Reset is pressed during Keep and a prefix", async () => {
  const m = await mounted();
  try {
    act(() => m.button(m.label("blue"))!.click());
    await m.when(() => !!m.button(m.t("shortcuts.keep")), () => m.proposal("blue"));
    await m.when(() => [...m.root.querySelectorAll("h1,h2")].some(h => h.textContent === m.t("view.apps")), () => { m.press("g"); m.press("a"); });
    await m.when(() => !!m.button(m.t("shortcuts.keep")), m.conversation);
    act(() => m.button(m.t("shortcuts.keep"))!.click());
    expect(m.pending?.request).toMatchObject({ kind: "keep", record: { label: "blue" } });
    await m.when(() => !!m.button(m.t("choice.reset")), m.settings);
    act(() => { m.press("g"); });
    await m.when(() => m.root.textContent?.includes(m.t("choice.resetRefused")) === true, () => m.button(m.t("choice.reset"))!.click());
    await act(async () => { m.save(); expect(await m.keepReceipt).toMatchObject({ kind: "saved", choice: { record: { label: "blue" } } }); });
    act(() => { m.press("a"); m.press("g"); m.press("a"); });
    expect(m.button(m.t("choice.reset"))).toBeDefined();
    expect(m.root.textContent).not.toContain(m.t("shortcuts.custom"));
    expect(m.root.textContent).toContain(m.t("choice.resetRefused"));
    act(() => m.button(m.t("choice.reset"))!.click());
    expect(m.pending?.request).toEqual({ kind: "reset", revision });
    await act(async () => { m.save(); });
  } finally { m.close(); }
});


it("retains an unconfirmed Keep until the person asks to read the exact saved record", async () => {
  const m = await mounted();
  try {
    act(() => m.button(m.label("blue"))!.click());
    await m.when(() => !!m.button(m.t("shortcuts.keep")), () => m.proposal("blue"));
    act(() => m.button(m.t("shortcuts.keep"))!.click());
    await m.when(() => m.root.textContent?.includes(m.t("choice.unconfirmed")) === true, () => m.save(true));
    await m.when(() => !!m.button(m.label("blue")), () => m.button(m.t("action.retry"))!.click());
    await m.when(() => [...m.root.querySelectorAll("a")].some(a => a.textContent === "blue"), m.settings);
  } finally { m.close(); }
});

it("does not admit a held offer after leaving its conversation", async () => {
  const m = await mounted();
  try {
    act(() => m.button(m.label("blue"))!.click());
    await m.when(() => !!m.button(m.t("choice.reset")), m.settings);
    await act(async () => { m.proposal("blue"); });
    act(() => { m.press("g"); m.press("a"); });
    expect(m.button(m.t("choice.reset"))).toBeDefined();
    expect(m.root.textContent).not.toContain(m.t("shortcuts.custom"));
  } finally { m.close(); }
});


it.each([true, false])("opens the addressed waiting question and cycles only the confirmed Inbox (waiting: %s)", async waiting => {
  const first = "Choose a release name", second = "Choose a launch date";
  const keys = createKeysClient(async () => Response.json(chosen({ version: 1, slug: "questions", digest, source: JSON.stringify({
    version: 1, bindings: [{ command: "request.open-next", scope: "everywhere", keys: ["j"] }], without: [],
  }) })));
  const addresses: string[] = [];
  const f = await fixtureModel({ route: "settings", section: "shortcuts", keys, realPending: true, ownerResponds: () => true,
    onNavigate: address => addresses.push(address), configure(db) {
      db.replies = waiting ? [pendingReply("first", "lead", { kind: "name", name: "human" }, first),
        pendingReply("second", "lead", { kind: "name", name: "human" }, second)] : [];
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }]));
  const context: DesignContext = { model: f.model, prefs, designs: [], submitToken: async () => false, updatePrefs: () => {} };
  const t = f.model.t.value;
  const press = () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true })); };
  const when = async (predicate: () => boolean, action: () => void) => {
    const ready = domPublication(root, predicate);
    try { act(action); await ready.promise; } finally { ready.dispose(); }
  };
  const row = () => [...root.querySelectorAll("dt")].find(el => el.textContent === t("commands.nextRequest"))?.parentElement;
  const detail = () => root.querySelector(".qdetail");
  try {
    await when(() => row()?.textContent?.includes(t(waiting ? "shortcuts.custom" : "shortcuts.unavailable")) === true,
      () => render(<App context={context} />, root));
    await when(() => !!root.querySelector("textarea"), () => f.model.navigate({ view: "conversation", threadId: "lead" }));
    if (!waiting) {
      act(press);
      expect(root.querySelector("textarea")).not.toBeNull();
      expect(addresses.at(-1)).not.toContain("inbox");
      return;
    }
    await when(() => detail()?.textContent?.includes(first) === true, press);
    expect(addresses.at(-1)).toBe("#/inbox/request/first");
    const draft = () => detail()!.querySelector("textarea")!;
    act(() => {
      draft().value = "Proposed name";
      draft().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await when(() => detail()?.textContent?.includes(second) === true, press);
    expect(document.activeElement?.textContent).toContain(second);
    expect(draft().value).toBe("");
    await when(() => detail()?.textContent?.includes(first) === true, press);
    expect(document.activeElement?.textContent).toContain(first);
    expect(draft().value).toBe("Proposed name");
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); }
});
