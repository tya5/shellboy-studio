// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
// Studio #650 (decision 8070732316): typed text survives a reload of its tab, best effort; only a plain-text send is
// restored as a send. A reload here is what the browser does: the page's memory is gone, a new page starts on the same
// tab storage and connects to the same owner.
import "@preact/signals";
import { type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
import { Conversation } from "../screens/Conversation";
import { pendingReply, type CallFrame, type FakeOwnerDb } from "../../../data/test/harness";
import { SessionCopy } from "../../../data/src/session-copy";
import { HumanInbox } from "../../../data/src/human-inbox";
import { ArrangementRecord } from "../../../ui-core/src/arrangement-record";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { MemoryStorage } from "../../../test-support/memory-storage";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
const encodedPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
const png = () => new File([Uint8Array.from(atob(encodedPng), ch => ch.charCodeAt(0))], "staged.png", { type: "image/png" });
type Page = Awaited<ReturnType<typeof page>>;
let pages = 0;

const closers: (() => void)[] = [];
afterEach(() => { for (const close of closers.splice(0)) close(); });

/** One page of the tab: its own memory, the tab's storage, mounted on the conversation of `lead`. */
async function page(storage: MemoryStorage, options: { dataDir?: string; realPending?: boolean; configure?: (db: FakeOwnerDb) => void } = {}) {
  // Each page makes its own operation IDs, as crypto.randomUUID does in a browser.
  const prefix = `page${++pages}`;
  let serial = 0;
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true, copy: new SessionCopy(() => storage), newId: () => `${prefix}-${++serial}`, ...options });
  const host = document.body.appendChild(document.createElement("div"));
  let open = true;
  const close = () => { if (!open) return; open = false; act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); };
  closers.push(close);
  await act(async () => { render(<FixtureConversation model={f.model} panelCollapsed />, host); await settle(f.t, f.db); });
  const box = () => host.querySelector<HTMLTextAreaElement>("[data-conversation-composer]")!;
  const type = (text: string) => act(() => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); });
  /** Enter in the composer; done when the owner receives the request it starts. */
  const enter = async (command = "message.send") => {
    const sent = f.t.request(command, () => true);
    let call!: CallFrame;
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); call = await sent; });
    return call;
  };
  /** The page's send record of the lead Thread reaches `state`. */
  const reaches = (state: string, action: () => void) => act(async () => {
    const arrived = signalArrival(() => f.model.ownSendIn("lead")?.state === state ? true : undefined);
    action();
    await arrived.promise;
  });
  /** What the person sees: the field and the whole conversation's text. */
  const shown = () => ({ box: box().value, text: host.textContent ?? "" });
  const buttons = () => [...host.querySelectorAll("button")].map(button => button.textContent?.trim() || button.getAttribute("aria-label"));
  return { ...f, host, box, type, enter, reaches, shown, buttons, close };
}

/** The browser reloads the tab: this page ends, a new one starts on the same storage. */
async function reload(before: Page, storage: MemoryStorage, options: Parameters<typeof page>[1] = {}) {
  before.close();
  return page(storage, options);
}

const sends = (f: Page) => f.t.calls("message.send");
const receiptQuestions = (f: Page, id: string) => f.t.calls("operation.get").filter(call => (call.args as { operation_id?: string }).operation_id === id);

it("restores only the current backend's draft and Arrangement after a same-path team reload", async () => {
  const storage = new MemoryStorage();
  const address = { route: "conversation" as const, threadId: "lead", dataDir: "/data", ownerResponds: () => true };
  const a = "a".repeat(64), b = "b".repeat(64);
  const mount = async (ownerMark?: string) => {
    const f = await fixtureModel({ ...address, ownerMark, copy: new SessionCopy(() => storage),
      arrangementRecord: new ArrangementRecord(() => storage), configure(db) { db.threads.child = { ...db.threads.child!, title: "Split child" }; } });
    const el = document.body.appendChild(document.createElement("div"));
    const composer = () => el.querySelector<HTMLTextAreaElement>("[data-conversation-composer]");
    const ready = domPublication(el, () => !!composer());
    const close = () => { act(() => render(null, el)); el.remove(); f.model.dispose(); };
    closers.push(close);
    try { act(() => render(<FixtureConversation model={f.model} panelCollapsed />, el)); await ready.promise; }
    finally { ready.dispose(); }
    return { ...f, el, composer: () => composer()!, close, type(text: string) {
      act(() => { composer()!.value = text; composer()!.dispatchEvent(new Event("input", { bubbles: true })); });
    } };
  };
  const personal = await mount();
  personal.type("Legacy path-only text"); personal.close();
  const first = await mount(a);
  expect(first.composer().value).toBe("");
  first.type("Only A's draft");
  act(() => {
    expect(first.model.conversationTabAct({ kind: "place", id: "child" })).toBe(true);
    expect(first.model.conversationTabAct({ kind: "select", id: "lead" })).toBe(true);
  });
  first.close();
  const second = await mount(b);
  expect(second.composer().value).toBe("");
  expect(second.el.textContent).not.toContain("Split child");
  second.type("Only B's draft"); second.close();
  const same = await mount(a);
  expect(same.composer().value).toBe("Only A's draft");
  const tab = domPublication(same.el, () => same.el.textContent?.includes("Split child") === true);
  try { await tab.promise; } finally { tab.dispose(); }
  same.close();
  expect((await mount()).composer().value).toBe("Legacy path-only text");
});

it("brings back the text of each Thread's composer, and nothing is sent by the reload", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("Typed for lead");
  first.model.pageDrafts.text({ thread: "child" }, "Typed for child");
  const second = await reload(first, storage);
  expect(second.box().value).toBe("Typed for lead");
  expect(second.model.pageDrafts.get({ thread: "child" }).text).toBe("Typed for child");
  expect(sends(second)).toHaveLength(0);
  // Clearing the text ends its copy.
  second.type("");
  const third = await reload(second, storage);
  expect(third.box().value).toBe("");
  expect(third.model.pageDrafts.get({ thread: "child" }).text).toBe("Typed for child");
});

it("brings back an open plain-text send Unconfirmed under its original ID beside newer text; only the person sends it again", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("Open send A");
  const call = await first.enter();
  expect(call.args).toMatchObject({ thread_id: "lead", text: "Open send A" });
  // Typing stays open during a plain send (#618): newer text B beside the open send A.
  first.type("Newer text B");
  const second = await reload(first, storage);
  await act(async () => { await settle(second.t, second.db); });
  expect(second.box().value).toBe("Newer text B");
  expect(second.model.ownSendIn("lead")).toMatchObject({ state: "unconfirmed", text: "Open send A", operationId: call.operation_id });
  expect(second.shown().text).toContain("Open send A");
  expect(second.buttons()).toContain("Check outcome");
  // Its receipt is asked with its original ID; Studio never sends it by itself.
  expect(receiptQuestions(second, call.operation_id!)).toHaveLength(1);
  expect(sends(second)).toHaveLength(0);
  // Send again is the person's: the same ID and the same arguments.
  const sent = second.t.request("message.send", () => true);
  const again = second.model.resend(second.model.ownSends.peek().find((row): row is import("../../../ui-core/src/model").OwnSend => row.state === "unconfirmed"), second.model.binding.peek());
  const resent = await sent;
  expect(resent.operation_id).toBe(call.operation_id);
  expect(resent.args).toEqual(call.args);
  second.t.ok(resent.id, { message_id: "saved-a", thread_id: "lead" });
  expect(await again).toBe(true);
  // Accepted: the record and its copy are gone; the newer draft stays.
  const third = await reload(second, storage);
  await act(async () => { await settle(third.t, third.db); });
  expect(third.model.ownSendIn("lead")).toBeUndefined();
  expect(third.box().value).toBe("Newer text B");
});

it("settles a restored unresolved send in its own Notice without taking the empty composer", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("Restored attempt");
  const sent = await first.enter();
  const second = await reload(first, storage);
  const row = second.host.querySelector('[data-send-state="unconfirmed"]')!;
  expect(row?.textContent).toContain("Restored attempt");
  expect(row.querySelector('.notice button.btn-warn')?.textContent).toBe("Check outcome");
  expect([...row.querySelectorAll('.notice button.btn-warn')].map(b => b.textContent)).toContain(second.model.t.value("composer.replayUnconfirmed"));
  const receipt = second.t.request("operation.get", frame => (frame.args as { operation_id?: string }).operation_id === sent.operation_id);
  let checked!: Promise<unknown>;
  await act(async () => { checked = second.model.checkSendReceipt(); });
  const call = await receipt;
  await act(async () => {
    second.t.ok(call.id, { operation_id: sent.operation_id, instance_id: "i1", created_at: "date", current_instance: true, state: "failed",
      replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false,
      outcome: { error: { code: "temporary_failure", message: "Restored receipt refused" } } });
    await checked;
  });
  expect(second.box().value).toBe("");
  const notice = second.host.querySelector('[data-send-state="refused"] .notice')!;
  expect(notice?.textContent).toContain("This wasn't done.");
  for (const key of ["composer.retry", "composer.editSend", "composer.discard"] as const)
    expect([...notice.querySelectorAll("button")].map(b => b.textContent?.trim())).toContain(second.model.t.value(key));
  expect(sends(second)).toHaveLength(0);
});

it("ends a send that Core accepted before the reload but the page never read, by its receipt; a newer draft stays", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("Accepted unread");
  const call = await first.enter();
  first.type("Still mine");
  // Core took it before the reload; the page that sent it never read the reply.
  const accepted = (db: FakeOwnerDb) => {
    const base = db.answer.bind(db);
    db.answer = frame => frame.command === "operation.get" && (frame.args as { operation_id?: string }).operation_id === call.operation_id
      ? { ok: true, result: { operation_id: call.operation_id, instance_id: "i1", created_at: "date", current_instance: true, state: "completed",
        replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false,
        outcome: { result: { thread_id: "lead", message_id: "saved", delivery_status: "accepted" } } } }
      : base(frame);
  };
  const second = await reload(first, storage, { configure: accepted });
  await act(async () => { await settle(second.t, second.db); });
  expect(receiptQuestions(second, call.operation_id!)).toHaveLength(1);
  expect(second.model.ownSendIn("lead")).toBeUndefined();
  expect(second.box().value).toBe("Still mine");
  expect(sends(second)).toHaveLength(0);
  const third = await reload(second, storage);
  expect(third.model.ownSendIn("lead")).toBeUndefined();
  expect(third.box().value).toBe("Still mine");
});

it("shows a refused send again as the page showed it: Not sent beside a newer draft, or its text and reason in an empty composer", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("Refused beside B");
  const refused = await first.enter();
  first.type("Newer B");
  await first.reaches("refused", () => first.t.ownerError(refused.id, "temporary_failure", "Core is busy"));
  expect(first.model.ownSendIn("lead")).toMatchObject({ state: "refused", text: "Refused beside B" });
  const second = await reload(first, storage);
  await act(async () => { await settle(second.t, second.db); });
  expect(second.box().value).toBe("Newer B");
  expect(second.shown().text).toContain("Send didn't go through.");
  // Its retry takes a new ID, as before the reload.
  const refusedId = second.model.ownSendIn("lead")!.operationId;
  const retried = second.t.request("message.send", () => true);
  const row = second.model.ownSendIn("lead");
  if (!row || row.state !== "refused") throw new Error("Expected a retained refusal");
  void second.model.resend(row, second.model.binding.peek());
  const retry = await retried;
  expect(retry.operation_id).not.toBe(refusedId);
  expect(retry.args).toMatchObject({ thread_id: "lead", text: "Refused beside B" });

  const storage2 = new MemoryStorage();
  const third = await page(storage2);
  third.type("Refused into an empty composer");
  const returnedCall = await third.enter();
  await third.reaches("refused", () => third.t.ownerError(returnedCall.id, "temporary_failure", "Core is busy"));
  expect(third.box().value).toBe("");
  const fourth = await reload(third, storage2);
  await act(async () => { await settle(fourth.t, fourth.db); });
  expect(fourth.box().value).toBe("Refused into an empty composer");
  expect(fourth.shown().text).toContain("Send didn't go through.");
});

it("keeps only the text of a send with an image, as a draft without attachments, and creates or sends nothing", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("With a picture");
  act(() => first.model.pageDrafts.pick(first.model.composerTarget()!, [png()]));
  // The upload is under way when the tab reloads: the page cannot know whether the send arrived.
  await first.enter("draft.image");
  const second = await reload(first, storage);
  await act(async () => { await settle(second.t, second.db); });
  expect(second.box().value).toBe("With a picture");
  expect(second.model.pageDrafts.get({ thread: "lead" }).images).toEqual([]);
  expect(second.model.ownSendIn("lead")).toBeUndefined();
  expect([...second.t.calls("draft.image"), ...second.t.calls("draft.submit"), ...sends(second)]).toEqual([]);
});

it("does not show another directory's text, and brings it back when that directory is active again in the same page", async () => {
  const storage = new MemoryStorage();
  const f = await page(storage);
  f.type("Text of directory A");
  const owner = (instance: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id: instance, operation_epoch: `${instance}.0`, capabilities: ["history.window"] } });
  const move = (dir: string, instance: string) => act(async () => {
    f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", local_attachments: true, data_dir: dir, owner: owner(instance) });
    await settle(f.t, f.db);
  });
  await move("/temp/owner-b", "b1");
  expect(f.model.pageDrafts.get({ thread: "lead" }).text).toBe("");
  f.model.pageDrafts.text({ thread: "lead" }, "Text of directory B");
  await move("/temp/owner-a", "a2");
  expect(f.model.pageDrafts.get({ thread: "lead" }).text).toBe("Text of directory A");
  await move("/temp/owner-b", "b2");
  expect(f.model.pageDrafts.get({ thread: "lead" }).text).toBe("Text of directory B");
  // After a reload, only the directory the page connects to is shown.
  const second = await reload(f, storage, { dataDir: "/temp/owner-b" });
  expect(second.box().value).toBe("Text of directory B");
});

it("a duplicated tab starts with the copy and is independent from then on", async () => {
  const storage = new MemoryStorage();
  const first = await page(storage);
  first.type("Before duplication");
  const duplicate = storage.duplicate();
  const second = await page(duplicate);
  expect(second.box().value).toBe("Before duplication");
  second.type("Only in the duplicate");
  first.type("Only in the first tab");
  const firstAgain = await reload(first, storage);
  const secondAgain = await reload(second, duplicate);
  expect(firstAgain.box().value).toBe("Only in the first tab");
  expect(secondAgain.box().value).toBe("Only in the duplicate");
});

it("typing and Send never wait for the storage and are never refused by it", async () => {
  const storage = new MemoryStorage();
  storage.refuse = { set: true, remove: true };
  const f = await page(storage);
  f.type("Storage refuses");
  expect(f.box().value).toBe("Storage refuses");
  expect((await f.enter()).args).toMatchObject({ text: "Storage refuses" });
  expect(storage.length).toBe(0);
});

it("brings back a half-written Inbox answer, text or typed fields, under the same bound as a typed one", async () => {
  const storage = new MemoryStorage();
  // Both questions are still pending: a complete list without a question would end its draft.
  const questions = (db: FakeOwnerDb) => { db.replies = ["question-a", "question-b"].map(id => pendingReply(id, "lead", { kind: "name", name: "human" }, `Asked ${id}`)); };
  const first = await page(storage, { realPending: true, configure: questions });
  const inbox = first.model.pending as HumanInbox;
  expect(inbox.editDraft("question-a", { text: "Half an answer" })).toBe(true);
  expect(inbox.editDraft("question-b", { fields: new Map<string, unknown>([["when", { localDateTime: "2026-12-26T10:00", kind: "gap" }], ["ok", true]]) })).toBe(true);
  const second = await reload(first, storage, { realPending: true, configure: questions });
  const drafts = (second.model.pending as HumanInbox).drafts.peek();
  expect(drafts.get("question-a")).toEqual({ text: "Half an answer" });
  expect(drafts.get("question-b")).toEqual({ fields: new Map<string, unknown>([["when", { localDateTime: "2026-12-26T10:00", kind: "gap" }], ["ok", true]]) });
  // An answer the person clears ends its copy.
  (second.model.pending as HumanInbox).editDraft("question-a", undefined);
  const third = await reload(second, storage, { realPending: true, configure: questions });
  expect([...(third.model.pending as HumanInbox).drafts.peek().keys()]).toEqual(["question-b"]);
});
