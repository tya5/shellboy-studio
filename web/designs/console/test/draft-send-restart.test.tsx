import { FixtureConversation } from "./mounted-conversation-fixture";
import { domPublication } from "../../../test-support/dom-publication";
import { refusalWords } from "../../../ui-core/src/refusal-words";
// @vitest-environment happy-dom
// Studio #613 (decision 8020536758): an open draft send ends by what Core saved, whichever instance answers; its draft waits
// until then and is never lost by it.
import "@preact/signals";
import { type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
import { ConversationComposerView } from "../screens/ConversationComposer";
import { translator } from "../../../ui-core/src/i18n";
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
const hello = (instance: string) => ({ t: "hello" as const, enrolled_owner: null, bridge_version: "0.0.1", local_attachments: true, data_dir: "/temp/owner-a", owner: connected(instance) });

async function mount(kind: Kind | "plain") {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true, operationEpoch: "i1.0", configure(db) {
    db.history.lead = [];
    if (kind === "plain") db.threads.lead = { ...db.threads.lead!, state: "completed", activity: "completed" };
  } });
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
  act(() => render(<FixtureConversation model={f.model} panelCollapsed />, host));
  const box = () => host.querySelector("textarea")!;
  act(() => {
    box().value = TEXT;
    box().dispatchEvent(new Event("input", { bubbles: true }));
    const target = f.model.composerTarget()!;
    if (kind === "path") f.model.pageDrafts.selectPath(target, { path: "/fixture/notes.txt", name: "notes.txt", bytes: 11, kind: "file" }, f.model.ops.localMutationKey());
    else if (kind === "files") f.model.pageDrafts.pick(target, [png()]);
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
  // Every kind carries the ID the page made before the first dispatch (#618).
  const receiptId = model.ownSendIn("lead")?.operationId;
  expect(receiptId).toBe(call.operation_id);
  expect(receiptId).toMatch(/^i1\.0:/);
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

it("keeps the first refusal in its Message and brings back welcome only after Discard", async () => {
  const f = await mount("plain");
  const { model, t, db, host } = f;
  const welcome = () => host.querySelector(".empty-state-root");
  const sendRow = () => host.querySelector("[data-pending-own-message]");
  const edit = (text: string) => { f.box().value = text; f.box().dispatchEvent(new Event("input", { bubbles: true })); };
  await act(async () => { await settle(t, db); });
  expect(welcome()).not.toBeNull();
  respondAsOwner(t, db, call => call.command !== "message.send");
  const awaited = t.request("message.send", () => true);
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const call = await awaited;
  expect(welcome()).toBeNull();
  expect(sendRow()?.querySelector(".message-sender small")?.textContent).toBe(model.t.value("composer.pending.sending"));
  expect(host.querySelector(".composer-hint")?.textContent).not.toBe(model.t.value("composer.pending.sending"));
  act(() => edit("A newer draft"));
  db.answered.add(call.id);
  const painted = domPublication(host, () => sendRow()?.textContent?.includes("Send didn't go through.") === true);
  try {
    await act(async () => { t.push({ t: "result", id: call.id, response: { protocol_version: 5,
      operation_id: t.announcedIds.get(call.id) ?? "fixture-send", ok: false, error: { code: "invalid_argument", message: "Example refusal" } } }); });
    await painted.promise;
  } finally { painted.dispose(); }
  const notice = sendRow()?.querySelector(".msg .message-notice .notice.bad");
  expect(notice?.querySelector(".notice-text span[aria-describedby]")?.textContent).toBe("Send didn't go through.");
  expect(notice?.querySelector("button.btn-retry")).toBeInstanceOf(HTMLButtonElement);
  expect(welcome()).toBeNull();
  act(() => buttonNamed(host, model.t.value("composer.discard"))!.click());
  expect(sendRow()).toBeNull();
  expect(welcome()).not.toBeNull();
  expect(f.box().value).toBe("A newer draft");
});

it("keeps the ordinary Composer refusal prose in its focusable status Tooltip", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const t = translator("en");
  const summary = t("refusal.action.draft.submit");
  const diagnosticText = "The owner declined the draft at its input boundary.";
  const hint = "Owner hint: inspect the configured limit.";
  const noop = () => {};
  try {
    act(() => render(<ConversationComposerView attachmentOwner t={t} turn={undefined} allowStop={false} canStop={false} stopModel={noop}
      record={{ kind: "plain", state: "returned", thread: "lead", operationId: "send-1", failure: { message: summary, diagnostic: { diagnosticText, hint } } }}
      draft={{ text: "Meeting notes", images: [] }} hasTarget connected ownSendBlocked={false}
      corePicker={() => null} pick={noop} remove={noop} removePath={noop} read={() => "Meeting notes"} update={noop}
      admission={() => "ready"} onSend={async () => false} />, host));
    const status = host.querySelector<HTMLElement>(".composer-hint[role=status][tabindex='0']")!;
    const tooltip = document.getElementById(status.getAttribute("aria-describedby")!)!;
    act(() => status.focus());
    expect(document.activeElement).toBe(status);
    expect(tooltip.getAttribute("role")).toBe("tooltip");
    expect(tooltip.textContent).toContain(diagnosticText);
    expect(tooltip.textContent).toContain(hint);
    expect(status.textContent).toBe(summary);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("keeps welcome while the first image is still preparing in the composer", async () => {
  const f = await mount("files");
  const { model, t, db, host } = f;
  await act(async () => { await settle(t, db); });
  expect(host.querySelector(".empty-state-root")).not.toBeNull();
  const preparing = t.request("draft.image", () => true);
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const upload = await preparing;
  expect(model.ownSendIn("lead")).toMatchObject({ state: "sending", preparing: true });
  expect(host.querySelector(".empty-state-root")).not.toBeNull();
  expect(host.querySelector("[data-pending-own-message]")).toBeNull();
  db.answered.add(upload.id);
  await act(async () => { t.push({ t: "result", id: upload.id, error: { code: "invalid_argument", message: "Fixture ends preparation" } }); await settle(t, db); });
});

const cases = (["files", "path"] as const).flatMap(kind => (["socket", "owner frame"] as const).map(restart => [kind, restart] as const));

it.each(cases)("Studio asks for the receipt once by itself; accepted ends the send and the draft leaves (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  f.receipts.push(saved("completed"));
  await sendOverRestart(f, kind, restart);
  expect(f.model.ownSendIn("lead")).toBeUndefined();
  expect(f.box().value).toBe("");
  expect(staged(f, kind)).toBe(false);
  expect(f.t.calls("operation.get")).toHaveLength(1);
});

it.each(cases)("a refused receipt ends the send and leaves the draft editable (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  f.receipts.push(saved("failed"));
  await sendOverRestart(f, kind, restart);
  // Refused, with its draft back in the composer: only the failure is said, and Send is open.
  expect(f.box().value).toBe(TEXT);
  expect(f.box().readOnly).toBe(false);
  expect(staged(f, kind)).toBe(true);
  expect(buttonNamed(f.host, f.model.t.value("composer.send"))!.getAttribute("aria-disabled")).not.toBe("true");
  expect(f.host.textContent).toContain(refusalWords(f.model.t.value, "draft.submit", { kind: "not_applied", diagnosticText: "fixture" }));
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
  expect(f.host.textContent).not.toContain(refusalWords(f.model.t.value, "draft.submit", { kind: "not_applied", diagnosticText: "fixture" }));
  // Back in its Thread: the draft is editable and the refusal is said there (#618).
  await act(async () => { f.model.applyRoute({ view: "conversation", threadId: "lead" }); await settle(f.t, f.db); });
  expect(f.host.textContent).toContain(refusalWords(f.model.t.value, "draft.submit", { kind: "not_applied", diagnosticText: "fixture" }));
  expect(f.box().readOnly).toBe(false);
});

it.each(cases)("without a receipt the send stays Unconfirmed with Check outcome and Discard, the draft read-only (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  await sendOverRestart(f, kind, restart);
  expect(f.t.calls("operation.get")).toHaveLength(1);
  expect(f.model.ownSendIn("lead")?.state).toBe("unconfirmed");
  expect(f.host.querySelector(".empty-state-root")).toBeNull();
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
  expect(f.model.ownSendIn("lead")?.state).toBe("unconfirmed");
  expect(f.box().readOnly).toBe(true);
  await act(async () => { f.t.drop(); await settle(f.t, f.db); });
  await act(async () => { f.t.open(); f.t.push(hello("i2")); await settle(f.t, f.db); });
  expect(f.model.ownSendIn("lead")).toBeUndefined();
  expect(f.box().value).toBe("");
  expect(f.t.calls("operation.get")).toHaveLength(2);
});

it.each(cases)("Discard after the sending instance ended drops the send and keeps the draft editable (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  await sendOverRestart(f, kind, restart);
  await act(async () => { buttonNamed(f.host, f.model.t.value("composer.discard"))!.click(); await settle(f.t, f.db); });
  expect(f.model.ownSendIn("lead")).toBeUndefined();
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

// Studio #618 (decision 8026267928): the table of an own send after a restart.
const expired = (state: "completed" | "failed") => (id: string) => ({ ok: true as const, result: { ...savedReceipt(id, state), result_expired: true, replay_policy: "operation_expired", outcome: null } });

it.each(cases)("the send's ID in History ends an Unconfirmed send as accepted, and its draft leaves (%s, %s)", async (kind, restart) => {
  const f = await mount(kind);
  const id = await sendOverRestart(f, kind, restart);
  expect(f.model.ownSendIn("lead")?.state).toBe("unconfirmed");
  await act(async () => {
    f.db.history.lead = [{ kind: "user", node_id: "saved-send", items: [{ kind: "text", item_identity: "saved-send-text", text: TEXT, text_complete: true }], provenance: { sender: { kind: "human" }, client_operation_id: id } }];
    f.db.historyRevisions.lead = 2;
    f.t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
    await settle(f.t, f.db);
  });
  expect(f.model.ownSends.peek()).toEqual([]);
  expect(f.box().value).toBe("");
  expect(staged(f, kind)).toBe(false);
  expect(f.host.textContent?.match(new RegExp(TEXT, "g"))).toHaveLength(1);
});

it.each(["files", "path"] as const)("an expired receipt still settles the send: completed is accepted, failed is refused (%s)", async kind => {
  for (const state of ["completed", "failed"] as const) {
    const f = await mount(kind);
    f.receipts.push(expired(state));
    await sendOverRestart(f, kind, "socket");
    expect(f.box().value).toBe(state === "completed" ? "" : TEXT);
    expect(staged(f, kind)).toBe(state === "failed");
    expect(f.box().readOnly).toBe(false);
    cleanup?.(); cleanup = undefined;
  }
});

it("deleting a Thread from this page ends its send and its draft goes", async () => {
  const f = await mount("files");
  await sendOverRestart(f, "files", "socket");
  expect(f.model.ownSendIn("lead")?.state).toBe("unconfirmed");
  act(() => f.model.onThreadSetDeleted(["lead"]));
  expect(f.model.ownSends.peek()).toEqual([]);
  expect(f.model.pageDrafts.get({ thread: "lead" })).toMatchObject({ text: "", images: [] });
});

it("a plain send whose reply was lost is asked once on the next connection, and its saved acceptance ends it", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", operationEpoch: "i1.0", configure(db) { db.history.lead = []; } });
  cleanup = () => { f.model.dispose(); f.data.stop(); };
  respondAsOwner(f.t, f.db, () => true);
  const original = f.db.answer.bind(f.db);
  f.db.answer = call => call.command === "operation.get"
    ? saved("completed")((call.args as { operation_id: string }).operation_id) : original(call);
  const held = f.t.request("message.send", call => call.selected_instance === undefined || call.selected_instance === "i1");
  const sent = f.model.send(f.model.binding.peek(), TEXT);
  const call = await held;
  f.db.answered.add(call.id);
  await act(async () => { f.t.drop(); await settle(f.t, f.db); });
  expect(await sent).toBe(false);
  await act(async () => { f.t.open(); f.t.push(hello("i2")); await settle(f.t, f.db); });
  expect(f.t.calls("operation.get").map(row => (row.args as { operation_id: string }).operation_id)).toEqual([call.operation_id]);
  expect(f.model.ownSends.peek()).toMatchObject([{ state: "accepted", operationId: call.operation_id }]);
});

it.each(["files", "path"] as const)("preserves the next draft when History replaces an accepted %s send", async kind => {
  const { t, db, host, box, model } = await mount(kind);
  const send = t.request(kind === "files" ? "draft.submit" : "message.send", () => true);
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const call = await send;
  const accepted = domPublication(host, () => box().value === "" && !box().readOnly);
  try {
    await act(async () => t.ok(call.id, { thread_id: "lead", message_id: "saved-send" }));
    await accepted.promise;
  } finally { accepted.dispose(); }
  const next = "next unsent message";
  act(() => {
    box().value = next;
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const read = t.request("history.window", request => (request.args as { thread_id: string }).thread_id === "lead");
  const savedRow = domPublication(host, () => host.querySelector('[data-node="saved-send"]')?.textContent?.includes(TEXT) === true);
  try {
    db.history.lead = [{ kind: "user", node_id: "saved-send", items: [{ kind: "text", item_identity: "saved-send-text", text: TEXT, text_complete: true }], provenance: { sender: { kind: "human" }, client_operation_id: call.operation_id } }];
    db.historyRevisions.lead = 2;
    act(() => t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }));
    const window = await read;
    const result = db.answer(window);
    if (!result.ok) throw new Error("Expected saved History");
    await act(async () => t.ok(window.id, result.result));
    await savedRow.promise;
  } finally { savedRow.dispose(); }
  expect(box().value).toBe(next);
});

// Refusing a duplicate registration makes the named edited send unreachable if it tries to add the path again.
function requireRegisteredPath({ db }: Awaited<ReturnType<typeof mount>>) {
  const answer = db.answer.bind(db);
  db.answer = call => call.command === "attachment.add"
    ? { ok: false, code: "invalid_argument", message: "Path already registered" } : answer(call);
}

it("unlocks a mixed path and device draft after Core refuses its message", async () => {
  const fixture = await mount("path");
  const { box, host, model, t } = fixture;
  act(() => model.pageDrafts.pick({ thread: "lead" }, [png()]));
  const submit = t.request("draft.submit", () => true);
  const sendButton = () => buttonNamed(host, model.t.value("composer.send"))!;
  act(() => sendButton().click());
  const call = await submit;
  expect(box().readOnly).toBe(true);
  const refusal = refusalWords(model.t.value, "draft.submit", { kind: "owner", code: "invalid_argument", diagnosticText: "Core refused it" });
  const refused = domPublication(host, () => host.textContent?.includes(refusal) === true);
  try {
    await act(async () => t.ownerError(call.id, "invalid_argument", "Core refused it"));
    await refused.promise;
  } finally { refused.dispose(); }
  expect(box().value).toBe(TEXT);
  expect(box().readOnly).toBe(false);
  expect(sendButton().getAttribute("aria-disabled")).not.toBe("true");
  requireRegisteredPath(fixture);
  const edited = "Updated mixed draft";
  act(() => { box().value = edited; box().dispatchEvent(new Event("input", { bubbles: true })); });
  const retry = t.request("draft.submit", next => next.operation_id !== call.operation_id && (next.args as { draft: { text: string } }).draft.text.startsWith(edited));
  act(() => sendButton().click());
  const repeated = await retry;
  const accepted = domPublication(host, () => box().value === "");
  try {
    await act(async () => t.ok(repeated.id, { thread_id: "lead", message_id: "mixed-accepted" }));
    await accepted.promise;
  } finally { accepted.dispose(); }
});

it("keeps a path send frozen after replay admission fails, until its receipt proves refusal", async () => {
  const fixture = await mount("path");
  const { box, host, model, t } = fixture;
  const first = t.request("message.send", () => true);
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const sent = await first;
  const check = () => buttonNamed(host, model.t.value("composer.checkReceipt"));
  const unconfirmed = domPublication(host, () => check() !== undefined && box().readOnly);
  try {
    await act(async () => t.push({ t: "result", id: sent.id, error: { code: "call_lost", message: "Reply lost after dispatch" } }));
    await unconfirmed.promise;
  } finally { unconfirmed.dispose(); }
  const retry = t.request("message.send", call => call.operation_id === sent.operation_id);
  act(() => buttonNamed(host, model.t.value("composer.retry"))!.click());
  const repeat = await retry;
  const stillUnknown = domPublication(host, () => check() !== undefined && box().readOnly);
  try {
    await act(async () => t.ownerError(repeat.id, "invalid_state", "IPC work capacity is busy", { phase: "admission", request_may_have_been_applied: false, retry_after_ms: 250 }));
    await stillUnknown.promise;
  } finally { stillUnknown.dispose(); }
  const receipt = t.request("operation.get", call => (call.args as { operation_id: string }).operation_id === sent.operation_id);
  act(() => check()!.click());
  const lookup = await receipt;
  const editable = domPublication(host, () => !box().readOnly && box().value === TEXT && check() === undefined);
  try {
    await act(async () => t.ok(lookup.id, savedReceipt(sent.operation_id!, "failed")));
    await editable.promise;
  } finally { editable.dispose(); }
  requireRegisteredPath(fixture);
  const edited = "Updated path draft";
  act(() => { box().value = edited; box().dispatchEvent(new Event("input", { bubbles: true })); });
  const next = t.request("message.send", call => call.operation_id !== sent.operation_id && (call.args as { text: string }).text === edited);
  act(() => buttonNamed(host, model.t.value("composer.send"))!.click());
  const editedSend = await next;
  const accepted = domPublication(host, () => box().value === "");
  try {
    await act(async () => t.ok(editedSend.id, { thread_id: "lead", message_id: "path-accepted" }));
    await accepted.promise;
  } finally { accepted.dispose(); }
});
