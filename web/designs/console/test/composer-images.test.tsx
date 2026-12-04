// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Conversation } from "../screens/Conversation";
import { ConversationComposer } from "../screens/ConversationComposer";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";

const encodedPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
const png = (name: string) => new File([Uint8Array.from(atob(encodedPng), ch => ch.charCodeAt(0))], name, { type: "image/png" });
const button = (host: HTMLElement, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const pick = (host: HTMLElement, files: File[]) => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
};
const enter = (host: HTMLElement, text: string) => {
  const box = host.querySelector("textarea")!;
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true }));
};

type Fixture = Awaited<ReturnType<typeof fixtureModel>>;
function transfers({ t, db }: Fixture, options?: { failure: "refused" | "lost" }) {
  let serial = 0;
  let held: number | undefined;
  const commits: string[] = [];
  const original = db.answer.bind(db);
  db.answer = call => {
    if (call.command === "draft.submit") return { ok: true, result: { thread_id: "lead", message_id: "new-image-message" } };
    if (call.command !== "draft.image") return original(call);
    const { instance_id, action } = call.args as { instance_id: string; action: { type: string; encoded_bytes?: number; offset?: number; base64?: string; upload_id?: string } };
    expect(instance_id).toBe("i1");
    if (action.type === "begin") {
      expect(action.encoded_bytes).toBe(atob(encodedPng).length);
      return { ok: true, result: { type: "begun", upload_id: `transfer-${++serial}` } };
    }
    if (action.type === "append") {
      expect(action.base64).toBe(encodedPng);
      expect(action.offset).toBe(0);
      return { ok: true, result: { type: "appended", received_bytes: atob(encodedPng).length } };
    }
    expect(action.type).toBe("commit");
    commits.push(action.upload_id!);
    if (options && commits.length === 2) { held = call.id; return { ok: false, code: "held" }; }
    return { ok: true, result: { type: "committed", attachment: { id: `managed-${serial}`, path: `/core/managed/clipboard/managed-${serial}.png` } } };
  };
  return { commits, release() {
    if (held === undefined) throw new Error("Commit was not held");
    db.answered.add(held);
    t.push({ t: "result", id: held, error: options?.failure === "lost" ? { code: "owner_error", message: "Commit reply lost", owner_error: { code: "io_failed", message: "Commit reply lost" } } : { code: "invalid_argument", message: "Core refused this image" } });
  } };
}

it.each(["refused", "lost"] as const)("keeps the page draft scoped during a held Commit that is %s", async failure => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true });
  const { model, data, t, db } = f;
  const core = transfers(f, { failure });
  const host = document.createElement("div");
  document.body.append(host);
  const drain = () => act(async () => {
    for (const call of t.calls("draft.image")) {
      if (db.answered.has(call.id)) continue;
      db.answered.add(call.id);
      const result = db.answer(call);
      if (result.ok) t.ok(call.id, result.result);
      else if (result.code !== "held") t.ownerError(call.id, result.code, result.message ?? result.code);
    }
    if (!t.calls("draft.image").some(call => !db.answered.has(call.id))) await Promise.resolve();
  });
  try {
    act(() => render(<ConversationComposer model={model} allowImages />, host));
    act(() => { pick(host, [png("first.png"), png("second.png"), png("third.png"), png("remove.png"), new File(["text"], "bad.png", { type: "text/plain" })]); enter(host, "画像を見て"); });
    expect(button(host, "Remove bad.png")).toBeNull();
    expect(host.querySelector('img[alt="first.png"]')).not.toBeNull();
    act(() => { const remove = button(host, "Remove remove.png"); remove.focus(); remove.click(); });
    expect(document.activeElement).toBe(button(host, "Remove third.png"));
    expect(host.textContent).not.toContain("first.png");
    act(() => button(host, "Send").click());
    await vi.waitFor(async () => { await drain(); expect(core.commits).toHaveLength(2); });
    expect([...host.querySelectorAll('[role="status"]')].some(el => el.textContent === "Uploading…")).toBe(true);
    act(() => model.applyRoute({ view: "conversation", threadId: "child" }));
    await act(async () => { await settle(t, db); });
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(host.querySelector('img[alt="third.png"]')).toBeNull();
    await act(async () => { core.release(); });
    expect(t.calls("draft.submit")).toHaveLength(0);
    act(() => model.applyRoute({ view: "conversation", threadId: "lead" }));
    await act(async () => { await settle(t, db); });
    expect(host.querySelector("textarea")!.value).toBe("画像を見て");
    expect(host.textContent).toContain("Attached");
    expect(host.textContent).toContain("Not processed");
    expect(host.textContent).toContain(failure === "lost" ? "Unconfirmed" : "Core refused this image");
    expect(button(host, "Remove first.png")).toBeNull();
    if (failure === "lost") {
      expect(button(host, "Send").disabled).toBe(true);
      expect(button(host, "Remove second.png")).toBeNull();
      expect(core.commits).toEqual(["transfer-1", "transfer-2"]);
    } else {
      act(() => button(host, "Send").click());
      await vi.waitFor(async () => { await drain(); expect(t.calls("draft.submit")).toHaveLength(1); });
      expect(core.commits).toEqual(["transfer-1", "transfer-2", "transfer-3", "transfer-4"]);
      expect(t.calls("draft.submit")[0]).toMatchObject({ selected_instance: "i1", args: { thread_id: "lead", deliver: "next", draft: {
        text: "画像を見て\ufffc\ufffc\ufffc", attachments: [{ id: "managed-1", position: 15 }, { id: "managed-3", position: 18 }, { id: "managed-4", position: 21 }],
      } } });
    }
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("shows a newly submitted image from the next Core attachment page without opening Activity", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true, capabilities: ["history.window", "attachment.list.page"], configure(db) { db.history.lead = []; } });
  const { model, data, t, db } = f;
  transfers(f);
  const host = document.createElement("div");
  document.body.append(host);
  const node = "new-image-message";
  const saved = () => host.querySelector<HTMLImageElement>('img[alt="Conversation image"]');
  const drain = () => act(async () => { await settle(t, db); });
  try {
    await act(async () => { render(<Conversation model={model} panelCollapsed />, host); await settle(t, db); });
    expect(t.calls("attachment.list")).toHaveLength(0);
    act(() => { pick(host, [png("image.png")]); enter(host, "Sent with image"); });
    act(() => button(host, "Send").click());
    await vi.waitFor(async () => { await drain(); expect(t.calls("draft.submit")).toHaveLength(1); });
    const submit = t.calls("draft.submit")[0]!;
    db.answered.add(submit.id);
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command !== "attachment.list") return answer(call);
      const attachment = { source_node_id: node, attachment_id: "new-image", delivery_status: "applied", thread_id: "lead", path: "/core/managed/clipboard/managed-1.png", kind: "image", selected: true, managed: true };
      return { ok: true, result: (call.args as { cursor?: string }).cursor
        ? { items: [attachment], limit: 50, filters: { thread_id: "lead" } }
        : { items: Array.from({ length: 50 }, (_, i) => ({ ...attachment, attachment_id: `old-${i}`, source_node_id: `old-node-${i}` })), next_cursor: "second-page", limit: 50, filters: { thread_id: "lead" } } };
    };
    await act(async () => {
      t.ok(submit.id, { thread_id: "lead", message_id: node });
      db.history.lead!.push({ kind: "user", node_id: node, items: [{ kind: "text", item_identity: "new-text", text: "Sent with image", text_complete: true }] });
      db.historyRevisions.lead = 2;
      t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
      await settle(t, db);
    });
    await vi.waitFor(async () => { await drain(); expect(saved()).not.toBeNull(); });
    expect(t.calls("attachment.list").map(call => call.args)).toEqual([{ thread_id: "lead", limit: 50 }, { thread_id: "lead", limit: 50, cursor: "second-page" }]);
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(saved()!.getAttribute("src")).toBe("/composer-image-preview/i1/lead/new-image");
    const row = saved()!.closest(`[data-node="${node}"]`)!;
    expect(row.textContent).toContain("Sent with image");
    act(() => { saved()!.dispatchEvent(new Event("error")); });
    expect(row.querySelector('[role="img"][aria-label="Conversation image"]')?.textContent).toBe("Image unavailable");
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
