// @vitest-environment happy-dom
// Studio #613 (decision 8020536758): an open draft send ends by what Core saved, whichever instance answers; its draft waits
// until then and is never lost by it.
import "@preact/signals";
import { type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
import { Conversation } from "../screens/Conversation";
import { respondAsOwner } from "../../../data/test/harness";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
const encodedPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
const png = () => new File([Uint8Array.from(atob(encodedPng), ch => ch.charCodeAt(0))], "staged.png", { type: "image/png" });
type Fixture = Awaited<ReturnType<typeof fixtureModel>>;
type Kind = "files" | "path";
type Restart = "socket" | "owner frame";
const TEXT = "Sent over the restart";
const RECEIPT_THREAD = "lead";

let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; });

const connected = (instance: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id: instance, operation_epoch: `${instance}.0`, capabilities: ["history.window"] } });
const hello = (instance: string) => ({ t: "hello" as const, enrolled_owner: null, bridge_version: "0.0.1", desktop: true, data_dir: "/temp/owner-a", owner: connected(instance) });

async function mount(kind: Kind) {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true, operationEpoch: "i1.0", configure(db) { db.history.lead = []; } });
  const { db } = f;
  let serial = 0;
  // What Core answers to the receipt questions, in order; a question with no answer queued finds no receipt.
  const receipts: ((id: string) => ReturnType<typeof db.answer>)[] = [];
  const original = db.answer.bind(db);
  db.answer = call => {
    if (call.command === "operation.get") {
      const id = (call.args as { operation_id: string }).operation_id;
      return receipts.shift()?.(id) ?? { ok: false, code: "not_found", message: "No receipt" };
    }
    if (call.command === "attachment.add") return { ok: true, result: [{ attachment_id: "added" }] };
    if (call.command !== "draft.image") return original(call);
    const { action } = call.args as { action: { type: string; offset?: number; base64?: string; upload_id?: string } };
    if (action.type === "begin") return { ok: true, result: { type: "begun", upload_id: `upload-${++serial}` } };
    if (action.type === "append") return { ok: true, result: { type: "appended", received_bytes: action.offset! + atob(action.base64!).length } };
    return { ok: true, result: { type: "committed", attachment: { id: `managed-${action.upload_id}` } } };
  };
  respondAsOwner(f.t, db, () => true);
  const host = document.body.appendChild(document.createElement("div"));
  cleanup = () => { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); };
  act(() => render(<Conversation model={f.model} panelCollapsed />, host));
  const box = () => host.querySelector("textarea")!;
  act(() => {
    box().value = TEXT;
    box().dispatchEvent(new Event("input", { bubbles: true }));
    const target = f.model.composerTarget()!;
    if (kind === "path") f.model.pageDrafts.selectPath(target, { path: "/fixture/notes.txt", name: "notes.txt", bytes: 11, kind: "file" }, f.model.ops.localMutationKey());
    else f.model.pageDrafts.pick(target, [png()]);
  });
  return { ...f, host, box, receipts };
}

const buttonNamed = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.trim() === name || el.getAttribute("aria-label") === name);

/** Sends the draft, holds its message call on i1, announces its receipt, and restarts Core as i2 of the same directory. */
async function sendOverRestart(f: Awaited<ReturnType<typeof mount>>, kind: Kind, restart: Restart) {
  const { t, db, model, host } = f;
  const held = kind === "path" ? t.request("message.send", call => call.selected_instance === "i1")
    : t.request("draft.submit", call => call.selected_instance === "i1");
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const call = await held;
  db.answered.add(call.id);
  if (kind === "files") act(() => t.announce(call.id, "submit-before-restart"));
  const receiptId = model.pendingOwnMessage.peek()?.receiptId;
  expect(receiptId).toBe(kind === "files" ? "submit-before-restart" : call.operation_id);
  if (restart === "socket") {
    await act(async () => { t.drop(); await settle(t, db); });
    await act(async () => { t.open(); t.push(hello("i2")); await settle(t, db); });
  } else {
    await act(async () => { t.push({ t: "owner", event: "restarted", owner: connected("i2") }); await settle(t, db); });
    await act(async () => { t.push({ t: "result", id: call.id, error: { code: "call_lost", message: "Core stopped" } }); await settle(t, db); });
  }
  return receiptId!;
}

const saved = (state: "completed" | "failed") => (id: string) => ({ ok: true as const, result: savedReceipt(id, state) });
const busy = () => ({ ok: false as const, code: "busy", message: "Try later" });
const savedReceipt = (id: string, state: "completed" | "failed") => ({ operation_id: id, instance_id: "i1", created_at: "2026-12-24T00:00:00Z", current_instance: false,
  state, replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false,
  outcome: state === "completed" ? { result: { thread_id: RECEIPT_THREAD, message_id: "sent-before-restart" } } : { error: { code: "invalid_argument", message: "Core refused it" } } });

const staged = (f: Awaited<ReturnType<typeof mount>>, kind: Kind) => kind === "path"
  ? f.host.textContent?.includes("notes.txt") === true : f.host.querySelector('img[alt="staged.png"]') !== null;

const cases = (["files", "path"] as const).flatMap(kind => (["socket", "owner frame"] as const).map(restart => [kind, restart] as const));

it.each(cases)("Studio asks for the receipt once by itself; accepted ends the send and the draft leaves (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  f.receipts.push(saved("completed"));
  await sendOverRestart(f, kind, restart);
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.box().value).toBe("");
  expect(staged(f, kind)).toBe(false);
  expect(f.t.calls("operation.get")).toHaveLength(1);
});

it.each(cases)("a refused receipt ends the send and leaves the draft editable (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  f.receipts.push(saved("failed"));
  await sendOverRestart(f, kind, restart);
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.box().value).toBe(TEXT);
  expect(f.box().readOnly).toBe(false);
  expect(staged(f, kind)).toBe(true);
  expect(buttonNamed(f.host, f.model.t.value("composer.send"))!.getAttribute("aria-disabled")).not.toBe("true");
  expect(f.host.textContent).toContain(f.model.t.value("composer.failed", { message: "Core refused it" }));
});

it.each(["socket", "owner frame"] as const)("after the instance that minted the path send's ID has ended, Retry is not offered and Discard keeps the draft (%s)", async restart => {
  const f = await mount("path");
  await sendOverRestart(f, "path", restart);
  expect(buttonNamed(f.host, f.model.t.value("composer.checkReceipt"))).toBeDefined();
  expect(buttonNamed(f.host, f.model.t.value("composer.retry"))).toBeUndefined();
  await act(async () => { buttonNamed(f.host, f.model.t.value("composer.discard"))!.click(); await settle(f.t, f.db); });
  expect(f.box().value).toBe(TEXT);
  expect(f.box().readOnly).toBe(false);
  expect(staged(f, "path")).toBe(true);
});

it("a refusal that arrives while another Thread is open is not shown in that Thread", async () => {
  const f = await mount("files");
  await sendOverRestart(f, "files", "socket");
  await act(async () => { f.model.applyRoute({ view: "conversation", threadId: "child" }); await settle(f.t, f.db); });
  f.receipts.push(saved("failed"));
  await act(async () => { f.t.drop(); await settle(f.t, f.db); });
  await act(async () => { f.t.open(); f.t.push(hello("i2")); await settle(f.t, f.db); });
  expect(f.t.calls("operation.get")).toHaveLength(2);
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.host.textContent).not.toContain(f.model.t.value("composer.failed", { message: "Core refused it" }));
});

it.each(cases)("without a receipt the send stays Unconfirmed with Check outcome and Discard, the draft read-only (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  await sendOverRestart(f, kind, restart);
  expect(f.t.calls("operation.get")).toHaveLength(1);
  expect(f.model.pendingOwnMessage.peek()?.phase).toBe("unconfirmed");
  expect(buttonNamed(f.host, f.model.t.value("composer.checkReceipt"))).toBeDefined();
  expect(buttonNamed(f.host, f.model.t.value("composer.discard"))).toBeDefined();
  expect(f.box().value).toBe(TEXT);
  expect(f.box().readOnly).toBe(true);
  expect(staged(f, kind)).toBe(true);
});

it.each(cases)("a failed question asks once again on the next connection (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  f.receipts.push(busy, saved("completed"));
  await sendOverRestart(f, kind, restart);
  expect(f.model.pendingOwnMessage.peek()?.phase).toBe("unconfirmed");
  expect(f.box().readOnly).toBe(true);
  await act(async () => { f.t.drop(); await settle(f.t, f.db); });
  await act(async () => { f.t.open(); f.t.push(hello("i2")); await settle(f.t, f.db); });
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.box().value).toBe("");
  expect(f.t.calls("operation.get")).toHaveLength(2);
});

it.each(cases)("Discard after the sending instance ended drops the send and keeps the draft editable (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  await sendOverRestart(f, kind, restart);
  await act(async () => { buttonNamed(f.host, f.model.t.value("composer.discard"))!.click(); await settle(f.t, f.db); });
  expect(f.model.pendingOwnMessage.peek()).toBeUndefined();
  expect(f.box().value).toBe(TEXT);
  expect(f.box().readOnly).toBe(false);
  expect(staged(f, kind)).toBe(true);
  // The person sends it again, knowingly: it reaches the instance that answers now.
  const next = kind === "path" ? f.t.request("message.send", call => call.selected_instance === "i2")
    : f.t.request("draft.submit", call => call.selected_instance === "i2");
  act(() => buttonNamed(f.host, f.model.t.value("composer.send"))!.click());
  expect((await next).args).toMatchObject(kind === "path" ? { text: TEXT } : { draft: { text: expect.stringMatching(/^Sent over the restart/) } });
});

it.each(["files", "path"] as const)("visiting another Thread changes nothing about the open send (%s)", async kind => {
  const f = await mount(kind);
  await sendOverRestart(f, kind, "socket");
  await act(async () => { f.model.applyRoute({ view: "conversation", threadId: "child" }); await settle(f.t, f.db); });
  expect(buttonNamed(f.host, f.model.t.value("composer.discard"))).toBeUndefined();
  await act(async () => { f.model.applyRoute({ view: "conversation", threadId: "lead" }); await settle(f.t, f.db); });
  expect(buttonNamed(f.host, f.model.t.value("composer.checkReceipt"))).toBeDefined();
  expect(buttonNamed(f.host, f.model.t.value("composer.discard"))).toBeDefined();
  expect(f.box().value).toBe(TEXT);
});

it("a path attach step an ended instance never took is refused by the new one, and the next Send takes a new ID", async () => {
  const f = await mount("path");
  const { t, db, model, host } = f;
  const held = t.request("attachment.add", call => call.selected_instance === "i1");
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const first = await held;
  db.answered.add(first.id);
  await act(async () => { t.drop(); await settle(t, db); });
  await act(async () => { t.open(); t.push(hello("i2")); await settle(t, db); });
  const firstId = first.operation_id;
  expect(firstId).toMatch(/^i1\.0:/);
  const stale = t.request("attachment.add", call => call.selected_instance === "i2");
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const replay = await stale;
  db.answered.add(replay.id);
  expect(replay.operation_id).toBe(firstId);
  await act(async () => {
    t.ownerError(replay.id, "operation_expired", "Operation ID is from an earlier owner instance", { request_may_have_been_applied: true, reason: "operation_epoch_stale" });
    await settle(t, db);
  });
  expect(f.box().readOnly).toBe(false);
  expect(buttonNamed(host, model.t.value("composer.images.remove", { name: "notes.txt" }))).toBeDefined();
  const fresh = t.request("attachment.add", call => call.selected_instance === "i2");
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const next = await fresh;
  db.answered.add(next.id);
  expect(next.operation_id).toMatch(/^i2\.0:/);
});
