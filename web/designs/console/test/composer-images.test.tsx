// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
import { formatBytes } from "../../../ui-core/src";
import { signalArrival } from "../../../test-support/signal-arrival";
import "@preact/signals";
import { type ComponentChildren } from "preact";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Conversation } from "../screens/Conversation";
import { ConversationComposer } from "../screens/ConversationComposer";
import { RescueHeldRow } from "../screens/app-rescue";
import { details, respondAsOwner, summary } from "../../../data/test/harness";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";

const encodedPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
const png = (name: string) => new File([Uint8Array.from(atob(encodedPng), ch => ch.charCodeAt(0))], name, { type: "image/png" });
const button = (host: HTMLElement, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const pick = (host: HTMLElement, files: File[]) => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
};
const leadSubmit = (call: ReturnType<Fixture["t"]["calls"]>[number]) => call.selected_instance === "i1" && (call.args as DraftSubmit).thread_id === "lead";
const enter = (host: HTMLElement, text: string) => {
  const box = host.querySelector("textarea")!;
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true }));
};

type Fixture = Awaited<ReturnType<typeof fixtureModel>>;
async function selectThread(model: Fixture["model"], id: string, node?: string) {
  const selected = signalArrival(() => model.details.value?.thread_id === id && (!node ||
    model.binding.value?.longReader.value?.acceptedView.current.rows.some(row => row.node_id === node)) ? true : undefined);
  try { await act(async () => { model.applyRoute({ view: "conversation", threadId: id }); await selected.promise; }); }
  finally { selected.dispose(); }
  if (node) await act(() => vi.dynamicImportSettled());
}
function transfers({ t, db }: Fixture, options?: { failure: "refused" | "lost" }) {
  let serial = 0;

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
    return { ok: true, result: { type: "committed", attachment: { id: `managed-${serial}`, path: `/core/managed/clipboard/managed-${serial}.png` } } };
  };
  respondAsOwner(t, db, () => true);
  const heldCommit = options && t.request("draft.image", call => {
    const { instance_id, action } = call.args as DraftUpload;
    return instance_id === "i1" && action.type === "commit" && action.upload_id === "transfer-2";
  });
  return { commits, heldCommit, release(id: number) {
    commits.push("transfer-2");
    t.push({ t: "result", id, error: options?.failure === "lost" ? { code: "owner_error", message: "Commit reply lost", owner_error: { code: "io_failed", message: "Commit reply lost" } } : { code: "invalid_argument", message: "Core refused this image" } });
  } };
}

it.each(["refused", "lost"] as const)("keeps the page draft scoped during a held Commit that is %s", async failure => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true });
  const { model, data, t } = f;
  const core = transfers(f, { failure });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    act(() => { pick(host, [png("first.png"), png("second.png"), png("third.png"), png("remove.png")]); enter(host, "画像を見て"); });
    expect(host.querySelector('img[alt="first.png"]')).not.toBeNull();
    act(() => { const remove = button(host, "Remove remove.png"); remove.focus(); remove.click(); });
    expect(document.activeElement).toBe(button(host, "Remove third.png"));
    expect(host.textContent).not.toContain("first.png");
    const sendDraft = vi.spyOn(model, "sendComposer");
    act(() => button(host, "Send").click());
    const held = await core.heldCommit!;
    expect([...host.querySelectorAll('[role="status"]')].some(el => el.textContent === "Uploading…")).toBe(true);
    act(() => { render(null, host); model.applyRoute({ view: "conversation", threadId: "child" }); });
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(host.querySelector('img[alt="third.png"]')).toBeNull();
    act(() => enter(host, "Child draft"));
    expect(host.querySelector("textarea")!.value).toBe("Child draft");
    await act(async () => { core.release(held.id); await sendDraft.mock.results[0]!.value; });
    expect(host.querySelector("textarea")!.value).toBe("Child draft");
    expect(t.calls("draft.submit")).toHaveLength(0);
    act(() => { render(null, host); model.applyRoute({ view: "conversation", threadId: "lead" }); });
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    expect(host.querySelector("textarea")!.value).toBe("画像を見て");
    expect(host.textContent).toContain("Attached");
    expect(host.textContent).toContain("Not processed");
    expect(host.textContent).toContain(failure === "lost" ? "Unconfirmed" : "Add the image didn't go through.");
    expect(host.textContent).not.toContain("Core refused this image");
    expect(button(host, "Remove first.png")).toBeNull();
    if (failure === "lost") {
      expect(button(host, "Send").getAttribute("aria-disabled")).toBe("true");
      expect(button(host, "Remove second.png")).toBeNull();
      expect(core.commits).toEqual(["transfer-1", "transfer-2"]);
    } else {
      const send = button(host, "Send");
      expect(send.disabled).toBe(false);
      expect(send.getAttribute("aria-disabled")).not.toBe("true");
      const pending = t.request("draft.submit", leadSubmit);
      act(() => send.click());
      const submit = await pending;
      expect(core.commits).toEqual(["transfer-1", "transfer-2", "transfer-3", "transfer-4"]);
      expect(submit).toMatchObject({ selected_instance: "i1", args: { thread_id: "lead", deliver: "next", draft: {
        text: "画像を見て\ufffc\ufffc\ufffc", attachments: [{ id: "managed-1", position: 15 }, { id: "managed-3", position: 18 }, { id: "managed-4", position: 21 }],
      } } });
    }
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("sends an image with no text through one draft submission (#525)", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true });
  const { model, data, t } = f;
  transfers(f);
  const host = document.body.appendChild(document.createElement("div"));
  try {
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    expect(button(host, "Send").getAttribute("aria-disabled")).toBe("true");
    act(() => pick(host, [png("only.png")]));
    const send = button(host, "Send");
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(send.disabled).toBe(false);
    expect(send.getAttribute("aria-disabled")).not.toBe("true");
    const pending = t.request("draft.submit", leadSubmit);
    act(() => send.click());
    expect(await pending).toMatchObject({ selected_instance: "i1", args: { thread_id: "lead", deliver: "next",
      draft: { text: "\ufffc", attachments: [{ id: "managed-1", position: 0 }] } } });
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("#642 retires an actual files-only send only when its attachment is in accepted History", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true, configure(db) {
    db.threads.lead = summary("lead");
    db.history.lead = [];
  } });
  const { model, data, t } = f;
  transfers(f);
  const exact = (args: unknown) => (args as {expect_node_id?:string}).expect_node_id === "image-node";
  respondAsOwner(t, f.db, call => call.command !== "draft.submit" && !(call.command === "history.window" && exact(call.args)));
  const host = document.body.appendChild(document.createElement("div"));
  const accepted = signalArrival(() => model.acceptedSends.value.find(row => row.messageId === "image-node"));
  const readRevision = (revision:number) => signalArrival(() => model.binding.value?.longReader.value?.acceptedView.current.revision === revision ? true : undefined);
  const deferred = readRevision(2), painted = signalArrival(() => model.acceptedSends.value.length ? undefined : model.binding.value?.longReader.value?.acceptedView.current.rows.some(row => row.node_id === "image-node" && row.items?.some(item => item.kind === "attachment")) ? true : undefined);
  try {
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    act(() => pick(host, [png("only.png")]));
    const pending = t.request("draft.submit", leadSubmit);
    const commit = t.request("draft.image", call => (call.args as DraftUpload).action.type === "commit");
    act(() => button(host, "Send").click());
    const upload = await commit;
    expect(model.ownSendTail("lead")).toEqual([]);
    expect(model.ownSendPendingRows("lead").at(-1)).toBeUndefined();
    t.ok(upload.id, {type:"committed",attachment:{id:"managed-1",path:"/core/managed/clipboard/managed-1.png"}});
    const submit = await pending;
    expect(submit).toMatchObject({args:{draft:{text:"\ufffc"}}});
    t.ok(submit.id,{thread_id:"lead",message_id:"image-node"});
    expect(await accepted.promise).toMatchObject({kind:"files",text:""});
    const node = {node_id:"image-node",kind:"user",selection:{ordinal:0},provenance:{client_operation_id:submit.operation_id}};
    const read = t.request("history.window", call => exact(call.args));
    f.db.historyRevisions.lead = 2;
    f.db.history.lead = [{...node,items:null,items_unavailable_reason:"response_budget"}];
    t.push({t:"changed",thread_ids:["lead"],config_changed:false,list:false});
    await deferred.promise;
    expect(model.acceptedSends.value).toHaveLength(1);
    t.ok((await read).id,{thread_id:"lead",revision:2,total:1,items:[{...node,items:[{kind:"attachment",item_identity:"image-item",attachment_id:"managed-1"}]}]});
    await painted.promise;
    expect(model.binding.value?.longReader.value?.acceptedView.current.displayPlan?.entries).toEqual(expect.arrayContaining([expect.objectContaining({item:expect.objectContaining({source:expect.objectContaining({kind:"attachment",attachmentId:"managed-1"})})})]));
    expect(model.acceptedSends.value).toEqual([]);
  } finally {accepted.dispose(); deferred.dispose(); painted.dispose(); act(() => render(null,host)); host.remove(); model.dispose(); data.stop();}
});

it.each([
  ["invalid_argument", "Managed attachment is not known to this Core"],
  ["target_unavailable", "Managed attachment was removed"],
] as const)("shows Core's %s refusal of a managed attachment ID in place (#533)", async (code, reason) => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true });
  const { model, data, t } = f;
  transfers(f);
  const host = document.body.appendChild(document.createElement("div"));
  try {
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    act(() => { pick(host, [png("kept.png")]); enter(host, "With image"); });
    const sendDraft = vi.spyOn(model, "sendComposer");
    const pending = t.request("draft.submit", leadSubmit);
    act(() => button(host, "Send").click());
    const submit = await pending;
    expect((submit.args as DraftSubmit).draft.attachments).toEqual([{ id: "managed-1", kind: "image", state: "ready", position: 10 }]);
    await act(async () => { t.ownerError(submit.id, code, reason); await sendDraft.mock.results[0]!.value; });
    expect(host.textContent).toContain(code === "invalid_argument" ? "Send didn't go through." : "This couldn't be found.");
    expect(host.textContent).not.toContain(reason);
    expect(host.querySelector("textarea")!.value).toBe("With image");
    expect(host.querySelector('img[alt="kept.png"]')).not.toBeNull();
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("settles a lost submit from its receipt and leaves the opaque saved row unscanned", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true, capabilities: ["history.window", "attachment.list.page"], configure(db) { db.history.lead = []; } });
  const { model, data, t, db } = f;
  transfers(f);
  const host = document.createElement("div");
  document.body.append(host);
  const node = "new-image-message";
  const accept = { thread_id: "lead", message_id: node };
  try {
    act(() => render(<FixtureConversation model={model} panelCollapsed />, host));
    expect(host.querySelector("textarea:not([readonly])")).not.toBeNull();
    const sendDraft = vi.spyOn(model, "sendComposer");
    const pending = t.request("draft.submit", leadSubmit);
    act(() => { pick(host, [png("image.png")]); enter(host, "Sent with image"); });
    act(() => button(host, "Send").click());

    const submit = await pending;
    // The page made the submit's operation ID before the first dispatch (#618); its receipt is asked by that ID.
    const receipt = submit.operation_id!;
    expect(receipt).toMatch(/^epoch-1:/);
    await act(async () => {
      t.push({ t: "result", id: submit.id, error: { code: "owner_error", message: "Reply lost", owner_error: { code: "io_failed", message: "Reply lost" } } });
      await sendDraft.mock.results[0]!.value;
    });
    expect(button(host, "Send").getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector("textarea")!.value).toBe("Sent with image");
    const checkReceipt = vi.spyOn(model, "checkSendReceipt");
    const lookup = t.request("operation.get", call => (call.args as { operation_id?: string }).operation_id === receipt);
    const check = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === model.t.value("composer.checkReceipt"))!;
    expect(check.disabled).toBe(false);
    act(() => check.click());
    const recorded = await lookup;
    await act(async () => {
      t.ok(recorded.id, { operation_id: receipt, instance_id: "i1", created_at: "2026-12-04T00:00:00Z", current_instance: true,
        state: "completed", replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false, outcome: { result: accept } });
      await checkReceipt.mock.results[0]!.value;
    });
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(host.querySelector('img[alt="image.png"]')).toBeNull();
    const published = signalArrival(() => model.binding.value?.longReader.value?.acceptedView.current.rows.some(row => row.node_id === node) ? true : undefined);
    try { await act(async () => {
      db.history.lead!.push({ kind: "user", node_id: node, items: [{ kind: "text", item_identity: "new-text", text: "Sent with image", text_complete: true }, { kind: "unavailable", item_identity: "opaque-ref", reason: "opaque" }] });
      db.historyRevisions.lead = 2;
      t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
      await published.promise;
    }); } finally { published.dispose(); }
    expect(host.querySelector(`[data-node="${node}"]`)).not.toBeNull();
    await act(async () => {
      for (const group of host.querySelectorAll<HTMLDetailsElement>("[data-work-group]")) {
        group.open = true;
        group.dispatchEvent(new Event("toggle"));
      }
    });
    expect(host.querySelector('[data-items-unavailable-reason="opaque"]')).not.toBeNull();
    expect(host.querySelector('img[alt="Conversation image"]')).toBeNull();
    expect(t.calls("attachment.list").find(call => (call.args as { thread_id?: string }).thread_id === "lead")).toBeUndefined();
    expect(host.textContent?.match(/Sent with image/g)).toHaveLength(1);
    expect(t.calls("draft.submit")).toHaveLength(1);
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

// Synthetic owner answers for draft uploads from any instance; each new upload gets its own managed ID.
function anyInstanceUploads({ db }: Fixture) {
  let serial = 0;
  const files = new Set<string>();
  const original = db.answer.bind(db);
  db.answer = call => {
    if (call.command !== "draft.image") return original(call);
    const { action } = call.args as DraftUpload;
    if (action.type === "begin") {
      const upload_id = `upload-${++serial}`;
      if (action.filename !== undefined) files.add(upload_id);
      return { ok: true, result: { type: "begun", upload_id } };
    }
    if (action.type === "append") return { ok: true, result: { type: "appended", received_bytes: action.offset! + atob(action.base64!).length } };
    return { ok: true, result: { type: "committed", attachment: { id: `managed-${action.upload_id}`, ...(files.has(action.upload_id!) ? { kind: "file" } : {}) } } };
  };
}
const ownerHello = (instance: string, data_dir: string) => ({ t: "hello" as const, enrolled_owner: null, bridge_version: "0.0.1", local_attachments: true, data_dir,
  owner: { state: "connected" as const, info: { protocol_version: 5, instance_id: instance, operation_epoch: `${instance}.0`, capabilities: ["history.window"] } } });
const textFile = () => new File(["plain notes"], "notes.txt", { type: "text/plain" });

// #613: a draft is the person's work for its Thread; only another data directory is other Threads.
it.each([
  ["a lost connection", "i1", "/temp/owner-a", true],
  ["a new Core instance of the same directory", "i2", "/temp/owner-a", true],
  ["another data directory", "i2", "/temp/owner-b", false],
] as const)("keeps the typed text, a staged image and a chosen file over %s", async (_, instance, directory, kept) => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true });
  const { model, data, t, db } = f;
  anyInstanceUploads(f);
  respondAsOwner(t, db, () => true);
  const host = document.body.appendChild(document.createElement("div"));
  try {
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    act(() => { pick(host, [png("staged.png"), textFile()]); enter(host, "Typed before the restart"); });
    // The first Send registers both attachments with i1 and is refused, so they are bound to that instance.
    const sendDraft = vi.spyOn(model, "sendComposer");
    const refused = t.request("draft.submit", leadSubmit);
    act(() => button(host, "Send").click());
    const first = await refused;
    await act(async () => { t.ownerError(first.id, "invalid_argument", "Refused before the restart"); await sendDraft.mock.results[0]!.value; });
    expect(host.textContent).toContain("Attached");
    await act(async () => { t.drop(); t.open(); t.push(ownerHello(instance, directory)); await settle(t, db); });

    if (!kept) {
      expect(host.querySelector("textarea")!.value).toBe("");
      expect(host.querySelector('img[alt="staged.png"]')).toBeNull();
      expect(host.textContent).not.toContain("notes.txt");
      return;
    }
    expect(host.querySelector("textarea")!.value).toBe("Typed before the restart");
    expect(host.querySelector('img[alt="staged.png"]')).not.toBeNull();
    expect(host.textContent).toContain("notes.txt");
    // Attachments the answering instance never received are not shown as already attached.
    expect(host.textContent?.includes("Attached")).toBe(instance === "i1");
    const begins = t.calls("draft.image").length;
    const submit = t.request("draft.submit", call => call.selected_instance === instance);
    act(() => button(host, "Send").click());
    const second = await submit;
    const uploaded = t.calls("draft.image").slice(begins).map(call => call.args as DraftUpload);
    expect(uploaded.every(args => args.instance_id === instance)).toBe(true);
    const attachments = (second.args as DraftSubmit).draft.attachments.map(row => row.id);
    if (instance === "i1") expect(attachments).toEqual(["managed-upload-1", "managed-upload-2"]);
    else expect(attachments).toEqual(["managed-upload-3", "managed-upload-4"]);
    expect((second.args as DraftSubmit).draft.text.startsWith("Typed before the restart")).toBe(true);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

// A submit in flight over a restart: draft-send-restart.test.tsx.
it("keeps the draft in the composer when its upload is in flight over a Core restart", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true, configure(db) { db.history.lead = []; } });
  const { model, data, t, db } = f;
  anyInstanceUploads(f);
  respondAsOwner(t, db, () => true);
  const host = document.body.appendChild(document.createElement("div"));
  try {
    act(() => render(<FixtureConversation model={model} panelCollapsed />, host));
    act(() => { pick(host, [png("staged.png"), textFile()]); enter(host, "Sent over the restart"); });
    const sendDraft = vi.spyOn(model, "sendComposer");
    const held = t.request("draft.image", call => (call.args as DraftUpload).action.type === "commit");
    act(() => button(host, "Send").click());
    await held;
    await act(async () => { t.drop(); await sendDraft.mock.results[0]!.value; });
    await act(async () => { t.open(); t.push(ownerHello("i2", "/temp/owner-a")); await settle(t, db); });
    expect(host.querySelector("textarea")!.value).toBe("Sent over the restart");
    expect(host.querySelector('img[alt="staged.png"]')).not.toBeNull();
    expect(host.textContent).toContain("notes.txt");
    expect(host.textContent).not.toContain("Attached");
    const submit = t.request("draft.submit", next => next.selected_instance === "i2");
    act(() => button(host, "Send").click());
    expect((await submit).args).toMatchObject({ thread_id: "lead", draft: { text: expect.stringMatching(/^Sent over the restart/) } });
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

// One store for composer text on every screen (#618): a text-only draft is its Thread's, also over a remount.
it.each([{ localAttachments: true, allowImages: false }, { localAttachments: false, allowImages: true }])("keeps a text-only draft in its Thread's store (%o)", async ({ localAttachments, allowImages }) => {
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments });
  const host = document.createElement("div");
  document.body.append(host);
  const Host = () => <ConversationComposer model={model} binding={model.binding.value} allowImages={allowImages} />;
  const mount = () => render(<Host />, host);
  try {
    act(mount);
    expect(host.querySelector('input[type="file"]')).toBeNull();
    act(() => enter(host, "Original text-only draft"));
    act(() => model.applyRoute({ view: "conversation", threadId: "child" }));
    await act(async () => { await settle(t, db); });
    expect(host.querySelector("textarea")!.value).toBe("");
    act(() => model.applyRoute({ view: "conversation", threadId: "lead" }));
    await act(async () => { await settle(t, db); });
    expect(host.querySelector("textarea")!.value).toBe("Original text-only draft");
    act(() => render(null, host));
    act(mount);
    expect(host.querySelector("textarea")!.value).toBe("Original text-only draft");
    act(() => enter(host, "Plain send"));
    await act(async () => { button(host, "Send").click(); await settle(t, db); });
    expect(t.calls("message.send")).toMatchObject([{ args: { thread_id: "lead", text: "Plain send", deliver: "next" } }]);
    expect(t.calls("draft.submit")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

type DraftUpload = { instance_id: string; draft_id: string; action: { type: string; encoded_bytes?: number; filename?: string; upload_id?: string; offset?: number; base64?: string } };
type DraftSubmit = { thread_id: string; draft: { draft_id: string; text: string; attachments: { id: string; kind: string; path?: string }[] } };

function reserveDeviceFile(t: Fixture["t"], file: File, binary: string, kind: "image" | "file", draftId?: string) {
  const request = (matches: (args: DraftUpload) => boolean) => t.request("draft.image", call => matches(call.args as DraftUpload));
  const pending = request(({ instance_id, draft_id, action }) => instance_id === "i1"
    && (draftId === undefined || draft_id === draftId) && action.type === "begin"
    && action.encoded_bytes === file.size && action.filename === (kind === "file" ? file.name : undefined));
  return async (reserveNext?: (id: string) => void) => {
    const begin = await pending;
    const { draft_id, action } = begin.args as DraftUpload;
    expect(action).toMatchObject(kind === "file" ? { kind, filename: file.name } : { type: "begin" });
    const upload_id = `upload-${file.name}`;
    const forUpload = (args: DraftUpload) => args.instance_id === "i1" && args.draft_id === draft_id && args.action.upload_id === upload_id;
    let received = "";
    let reply = () => t.ok(begin.id, { type: "begun", upload_id });
    while (received.length < binary.length) {
      const pendingAppend = request(args => forUpload(args) && args.action.type === "append" && args.action.offset === received.length);
      act(() => { reply(); });
      const append = await pendingAppend;
      const chunk = atob((append.args as DraftUpload).action.base64!);
      expect(chunk.length).toBeGreaterThan(0);
      received += chunk;
      reply = () => t.ok(append.id, { type: "appended", received_bytes: received.length });
    }
    expect(received).toBe(binary);
    const pendingCommit = request(args => forUpload(args) && args.action.type === "commit");
    act(() => { reply(); });
    const commit = await pendingCommit;
    const attachment = { id: `managed-${file.name}`, path: `/owner/${file.name}`, kind };
    reserveNext?.(draft_id);
    act(() => { t.ok(commit.id, { type: "committed", attachment }); });
    return { draftId: draft_id, attachment, begin };
  };
}

it("transfers all four device image formats and a named file through one draft", async () => {
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true });
  const host = document.body.appendChild(document.createElement("div"));
  const files = [png("pasted-image"), new File(["jpeg"], "b.jpg", { type: "image/jpeg" }), new File(["gif"], "c.gif", { type: "image/gif" }),
    new File(["webp!"], "d.webp", { type: "image/webp" }), new File(["notes"], "notes.txt", { type: "text/plain" })];
  try {
    await act(async () => { render(<FixtureConversation model={model} panelCollapsed />, host); await settle(t, db); });
    act(() => {
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: { files: [files[0], new File(["skip"], "paste.txt", { type: "text/plain" })], getData: () => "" } });
      host.querySelector("textarea")!.dispatchEvent(paste);
      pick(host, files.slice(1)); enter(host, "Formats");
    });
    expect([...host.querySelectorAll(".image-thumbnail img")].map(img => img.getAttribute("alt"))).toEqual(files.slice(0, 4).map(file => file.name));
    expect([...host.querySelectorAll(".draft-file-chip bdi")].map(node => node.textContent)).toEqual(["notes.txt"]);
    respondAsOwner(t, db, () => true);
    const sendDraft = vi.spyOn(model, "sendComposer");
    const filesAndKinds = [
      [files[0]!, atob(encodedPng), "image"], [files[1]!, "jpeg", "image"], [files[2]!, "gif", "image"],
      [files[3]!, "webp!", "image"], [files[4]!, "notes", "file"],
    ] as const;
    let receive = reserveDeviceFile(t, ...filesAndKinds[0]);
    let submitted: ReturnType<typeof t.request> | undefined;
    act(() => button(host, "Send").click());
    const attachments = [];
    for (const [index] of filesAndKinds.entries()) {
      const uploaded = await receive(id => {
        const next = filesAndKinds[index + 1];
        if (next) receive = reserveDeviceFile(t, next[0], next[1], next[2], id);
        else submitted = t.request("draft.submit", call => {
          const { draft } = call.args as DraftSubmit;
          return leadSubmit(call) && draft.draft_id === id && draft.text === "Formats" + "\ufffc".repeat(5);
        });
      });
      attachments.push(uploaded.attachment);
    }
    const submit = await submitted!;
    // Each entry names Core's managed attachment by its ID; the committed path is never sent (#533).
    const sent = (submit.args as DraftSubmit).draft.attachments;
    expect(sent.map(({ id, kind }) => ({ id, kind }))).toEqual(attachments.map(({ id, kind }) => ({ id, kind })));
    expect(sent.filter(entry => "path" in entry)).toEqual([]);
    await act(async () => { t.ok(submit.id, { thread_id: "lead", message_id: "saved-formats" }); await sendDraft.mock.results[0]!.value; });
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each(["attachment refusal and replay", "off-Thread acceptance", "message refusal", "not-applied receipt", "message replay"] as const)("stages a visible Picker choice and handles %s", async (scenario) => {
  const { model, data, t } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true, localAttachments: true, pathBrowse: "available", operationEpoch: "test.0", ownerResponds: () => true, configure(db) { db.details.child = details("child"); } });
  const host = document.createElement("div"); document.body.append(host);
  const path = "/fixture/readme.md";
  const label = model.t.value;
  const click = async (find: () => HTMLElement | null | undefined) => {
    const node = find()!;
    expect(node).toBeTruthy();
    await act(async () => node.click());
  };
  const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(node => node.textContent?.trim() === name || node.getAttribute("aria-label") === name);
  const exactCall = (command: string, matches: (call: ReturnType<typeof t.calls>[number]) => boolean) => t.request(command, matches);
  const matchesAttachment = (call: ReturnType<typeof t.calls>[number]) => {
    const args = call.args as { thread_id?: string; paths?: string[]; kind?: string };
    return call.selected_instance === "i1" && args.thread_id === "lead" && args.kind === "file" &&
      args.paths?.length === 1 && args.paths[0] === path;
  };
  const attachments = () => t.calls("attachment.add").filter(matchesAttachment);
  const attachment = (match: (call: ReturnType<typeof t.calls>[number]) => boolean) =>
    exactCall("attachment.add", call => matchesAttachment(call) && match(call));
  const matchesSend = (call: ReturnType<typeof t.calls>[number], text: string) => {
    const args = call.args as { thread_id?: string; text?: string };
    return call.selected_instance === "i1" && args.thread_id === "lead" && args.text === text;
  };
  const sent = (text: string, match: (call: ReturnType<typeof t.calls>[number]) => boolean = () => true) =>
    exactCall("message.send", call => matchesSend(call, text) && match(call));
  const messageText = "Read the attached file";
  const correctedText = "Corrected attachment message";
  const open = async () => {
    await click(() => named(label("composer.images.attach")));
    const browse = exactCall("bridge.path_browse", call => {
      const args = call.args as { instance_id?: string; path?: string };
      return args.instance_id === "i1" && args.path === (model.details.peek()?.cwd || undefined);
    });
    await click(() => named(label("picker.browse")));
    const call = await browse;
    await act(async () => t.ok(call.id, { directory:"/fixture", home:"/fixture", ancestors:[], file:null, listing_status:"complete", entries:[{path,name:"readme.md",folder:false,kind:"file",bytes:100,modified:null}] }));
  };
  const choose = async () => { await open(); await click(() => named("readme.md")); await click(() => named(label("picker.use"))); };
  const send = () => click(() => named(label("composer.send")));
  const sendDraft = vi.spyOn(model, "sendComposer");
  const replayDraft = vi.spyOn(model, "replayPathSend");
  const receipt = vi.spyOn(model, "checkSendReceipt");
  const complete = async (reply: () => void, completion = sendDraft.mock.results.at(-1)!.value) => {
    await act(async () => { reply(); await completion; });
  };
  const selected = signalArrival(() => model.details.value?.thread_id === "lead" ? true : undefined);
  try {
    try { await selected.promise; } finally { selected.dispose(); }
    await act(async () => render(<><RescueHeldRow model={model} /><ConversationComposer model={model} binding={model.binding.value} allowImages /></>, host));
    await open(); await click(() => named(label("threadSettings.cancel")));
    expect(host.querySelector(".draft-file-chip")).toBeNull();
    await choose(); expect(host.querySelector(".draft-file-chip bdi")?.textContent).toBe("readme.md");
    if (scenario === "message replay") {
      const trigger = named(label("composer.images.attach"))!;
      await act(async () => trigger.click());
      const core = named(label("picker.browse"))!;
      expect(core.getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(core.getAttribute("aria-describedby")!)?.textContent).toBe(label("picker.pathAlreadyStaged"));
      expect(named(label("picker.device"))?.getAttribute("aria-disabled")).not.toBe("true");
      await act(async () => core.click());
      expect(host.querySelector("dialog[open]")).toBeNull();
      await act(async () => trigger.click());
    }
    expect(attachments()).toEqual([]);
    await act(async () => enter(host, messageText));
    const registeredFirst = attachment(call => !!call.operation_id);
    await send();
    let delivered: ReturnType<typeof t.request>;
    let registrationIds: number[];
    if (scenario === "attachment refusal and replay") {
      const refused = await registeredFirst;
      expect(t.calls("message.send").find(call => matchesSend(call, messageText))).toBeUndefined();
      await complete(() => t.ownerError(refused.id, "invalid_argument", "Core refused the file"));
      expect(host.textContent).toContain(label("refusal.action.attachment.add"));
      expect(t.calls("message.send").find(call => matchesSend(call, messageText))).toBeUndefined();
      await click(() => named(label("composer.images.remove", { name:"readme.md" })));
      await choose();
      const newAttempt = attachment(call => !!call.operation_id && call.operation_id !== refused.operation_id);
      await send();
      const attached = await newAttempt;
      expect(attached).toMatchObject({ selected_instance:"i1", args:{ thread_id:"lead", paths:[path], kind:"file" } });
      expect(attached.operation_id).not.toBe(refused.operation_id);
      expect(t.calls("message.send").find(call => matchesSend(call, messageText))).toBeUndefined();
      await complete(() => t.ownerError(attached.id, "delivery_unconfirmed", "Receipt lost", { request_may_have_been_applied:true }));
      expect(host.textContent).toContain(label("refusal.kind.unconfirmed"));
      const registeredAgain = attachment(call => call.operation_id === attached.operation_id);
      await send();
      const replay = await registeredAgain;
      expect(replay).toMatchObject({ operation_id:attached.operation_id, args:attached.args });
      delivered = sent(messageText, call => !!call.operation_id);
      await act(async () => t.ok(replay.id, [{ attachment_id:"registered" }]));
      registrationIds = [refused.id, attached.id, replay.id];
    } else {
      const registered = await registeredFirst;
      delivered = sent(messageText, call => !!call.operation_id);
      await act(async () => t.ok(registered.id, [{ attachment_id: "registered" }]));
      registrationIds = [registered.id];
    }
    const message = await delivered;
    expect(message).toMatchObject({ selected_instance:"i1", args:{ thread_id:"lead", text:"Read the attached file" } });
    expect(attachments().some(call => call.operation_id === message.operation_id)).toBe(false);
    if (scenario === "attachment refusal and replay") {
      await complete(() => t.ok(message.id, { thread_id: "lead", message_id: "saved" }));
      expect(host.querySelector(".draft-file-chip")).toBeNull();
      expect(attachments().map(call => call.id)).toEqual(registrationIds);
      return;
    }
    if (scenario !== "off-Thread acceptance") {
      let nextSend: ReturnType<typeof t.request>;
      const field = () => host.querySelector("textarea")!;
      if (scenario === "message refusal") {
        await complete(() => t.ownerError(message.id, "invalid_argument", "Correct the message"));
        expect(host.textContent).toContain("Send didn't go through.");
      } else {
        await complete(() => t.ownerError(message.id, "delivery_unconfirmed", "Message receipt lost", { request_may_have_been_applied:true }));
        expect(field().readOnly).toBe(true);
        if (scenario === "message replay") {
          const trigger = named(label("composer.images.attach"))!;
          expect(trigger.getAttribute("aria-disabled")).toBe("true");
          act(() => trigger.focus());
          for (const key of ["Enter", " ", "ArrowDown"]) {
            act(() => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
            expect(trigger.getAttribute("aria-expanded")).toBe("false");
          }
          act(() => trigger.click());
          expect(trigger.getAttribute("aria-expanded")).toBe("false");
          expect(host.textContent).not.toContain(label("composer.retryUnavailable"));
          nextSend = sent(messageText, call => call.operation_id === message.operation_id);
          await click(() => named(label("composer.retry")));
        } else {
          const lookup = exactCall("operation.get", call => (call.args as { operation_id?: string }).operation_id === message.operation_id);
          await click(() => named(label("composer.checkReceipt")));
          const check = await lookup;
          await complete(() => t.ok(check.id, { operation_id: message.operation_id, instance_id:"i1", created_at:"2026-12-04T00:00:00Z", current_instance:true,
            state:"failed", replay_policy:"return_saved_outcome", targets:{}, result_uncertain:false, result_expired:false,
            outcome:{ error:{ code:"invalid_argument", message:"Receipt proves no send" } } }), receipt.mock.results[0]!.value);
          expect(host.textContent).toContain("This wasn't done.");
        }
      }
      if (scenario !== "message replay") {
        expect(field().readOnly).toBe(false);
        expect(host.querySelector(".draft-file-chip bdi")?.textContent).toBe("readme.md");
        await act(async () => enter(host, correctedText));
        nextSend = sent(correctedText, call => !!call.operation_id && call.operation_id !== message.operation_id);
        await send();
      }
      const next = await nextSend!;
      if (scenario === "message replay") expect(next).toMatchObject({ operation_id: message.operation_id, args: message.args });
      else {
        expect(next.operation_id).not.toBe(message.operation_id);
        expect(next.args).toMatchObject({ thread_id:"lead", text:"Corrected attachment message" });
      }
      await complete(() => t.ok(next.id, { thread_id:"lead", message_id:"saved" }), scenario === "message replay" ? replayDraft.mock.results[0]!.value : undefined);
      expect(host.querySelector(".draft-file-chip")).toBeNull();
      expect(attachments().map(call => call.id)).toEqual(registrationIds);
      return;
    }

    await selectThread(model, "child");
    await complete(() => t.ok(message.id, { thread_id:"lead", message_id:"saved" }));
    await selectThread(model, "lead");
    expect(host.querySelector(".draft-file-chip")).toBeNull();
    expect(host.querySelector("textarea")?.value).toBe("");
    expect(attachments().map(call => call.id)).toEqual(registrationIds);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each(["shown", "reconnect", "unrelated append"] as const)("owns a native saved preview through %s", async scenario => {
  const id = "11111111-2222-3333-4444-555555555555";
  const directory = "/synthetic";
  const capabilities = ["history.window", "attachment.list.page"];
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", pathBrowse: "available", operationEpoch: "e1", ownerResponds: () => true,
    dataDir: directory, capabilities, configure(db) {
      db.history.lead = [{ node_id: "saved-image", kind: "user", selection: { ordinal: 0 }, items: [
        { kind: "text", item_identity: "text", text: "Saved with image", text_complete: true },
        { kind: "attachment", item_identity: "image", attachment_id: id },
      ] }];
    } });
  const host = document.body.appendChild(document.createElement("div"));
  const url = `/attachment-image/i1/e1/lead/${id}`;
  const image = () => host.querySelector<HTMLImageElement>(`img[src="${url}"]`);
  const caption = () => host.textContent?.includes(model.t.value("composer.images.unavailable"));
  const reconnect = async () => {
    if (model.connection.peek() === "connected") await act(async () => t.drop());
    await act(async () => {
      t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", path_browse: "available", data_dir: directory,
        owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "e1", capabilities } } });
    });
  };
  const append = (node: string, text: string, withImage = false) => act(async () => {
    const rows = db.history.lead!;
    rows.push({ node_id: node, kind: "user", selection: { ordinal: rows.length }, items: [
      { kind: "text", item_identity: "text", text, text_complete: true },
      ...(withImage ? [{ kind: "attachment" as const, item_identity: "image", attachment_id: id }] : []),
    ] });
    const reader = model.binding.peek()?.longReader.peek()!;
    db.historyRevisions.lead = (reader.acceptedView.peek().revision ?? 0) + 1;
    const arrived = signalArrival(() => reader.acceptedView.current.rows.some(row => row.node_id === node) ? true : undefined);
    try {
      t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
      await arrived.promise;
    } finally { arrived.dispose(); }
  });
  try {
    await act(async () => { render(<FixtureConversation model={model} panelCollapsed />, host); });
    await act(() => vi.dynamicImportSettled());
    const initial = image()!;
    expect(initial).toBeInstanceOf(HTMLImageElement);
    expect(caption()).toBe(false);
    if (scenario === "shown") {
      act(() => { initial.dispatchEvent(new Event("load")); });
      act(() => { initial.dispatchEvent(new Event("error")); });
      expect(image()).toBeInstanceOf(HTMLImageElement);
      expect(caption()).toBe(false);
      await act(async () => t.drop());
      expect(image()).toBeInstanceOf(HTMLImageElement);
      expect(caption()).toBe(false);
      await reconnect();
      await append("append", "Accepted append");
      expect(host.textContent).toContain("Accepted append");
      expect(image()).toBeInstanceOf(HTMLImageElement);
    } else {
      act(() => { initial.dispatchEvent(new Event("error")); });
      expect(image()).toBeNull();
      expect(caption()).toBe(true);
      if (scenario === "unrelated append") {
        await append("append", "Accepted append");
        expect(host.textContent).toContain("Accepted append");
        expect(image()).toBeNull();
        expect(caption()).toBe(true);
        // The event publishes a distinct authorized occurrence of the same source.
        await append("new-image", "Accepted new image occurrence", true);
        expect(host.textContent).toContain("Accepted new image occurrence");
        expect(image()).toBeInstanceOf(HTMLImageElement);
        act(() => { image()!.dispatchEvent(new Event("load")); });
        expect(caption()).toBe(true); // The original occurrence still shows its caption.
      } else {
        await reconnect();
        expect(image()).toBeInstanceOf(HTMLImageElement);
        act(() => { image()!.dispatchEvent(new Event("load")); });
        expect(caption()).toBe(false);
      }
    }
    expect(t.calls("attachment.list").find(call => (call.args as { thread_id?: string }).thread_id === "lead")).toBeUndefined();
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("settles a held mixed device and Core-machine draft after switching Threads", async () => {
  const leadMessage = "Original Thread history";
  const childMessage = "Child Thread history";
  let leadNode!: string;
  const { model, data, t } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true, localAttachments: true, pathBrowse: "available", operationEpoch: "test.0", ownerResponds: () => true, configure(db) {
    const first = db.history.lead?.[0];
    if (!first) throw new Error("Missing lead History fixture");
    if (typeof first.node_id !== "string") throw new Error("Missing lead History node ID");
    leadNode = first.node_id;
    db.history.lead = [{ ...first, excerpt: leadMessage }];
    db.details.child = details("child");
    db.history.child = [{ ...first, node_id: "child-history", excerpt: childMessage }];
  } });
  const childSeed = "Existing child draft";
  const host = document.body.appendChild(document.createElement("div"));
  const file = new File(["notes"], "notes.txt", { type: "text/plain" });
  try {
    await selectThread(model, "lead", leadNode);
    await act(async () => render(<FixtureConversation model={model} panelCollapsed />, host));
    act(() => model.pageDrafts.text({ thread: "child" }, childSeed));
    const tr = model.t.value;
    const action = (label: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(node => node.getAttribute("aria-label") === label || node.textContent?.trim() === label);
    const browsePath = vi.spyOn(model.ops, "browsePath");
    const chooseExact = async (name: string, kind: "image" | "file", bytes: number) => {
      await act(async () => action(tr("composer.images.attach"))!.click());
      expect(action(tr("picker.device"))).toBeDefined();
      const initialPath = model.details.value?.cwd || undefined;
      const browseAt = (path: string | undefined) => t.request("bridge.path_browse", call => {
        const args = call.args as { instance_id: string; path?: string };
        return args.instance_id === "i1" && args.path === path;
      });
      const initial = browseAt(initialPath);
      await act(async () => action(tr("picker.browse"))!.click());
      const browse = await initial;
      const listing = { directory: "/fixture", home: "/fixture", ancestors: [], listing_status: "truncated", entries: [] };
      await act(async () => t.ok(browse.id, { ...listing, file: null }));
      const typed = host.querySelector<HTMLInputElement>("dialog input")!;
      const path = `/fixture/${name}`;
      await act(async () => { typed.value = path; typed.dispatchEvent(new Event("input", { bubbles: true })); });
      const pending = browseAt(path);
      await act(async () => { typed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      const exact = await pending;
      await act(async () => {
        t.ok(exact.id, { ...listing, file: { path, name, folder: false, kind, bytes, modified: null } });
        await browsePath.mock.results.at(-1)!.value;
      });
      const choose = action(tr("picker.use")) as HTMLButtonElement;
      expect(choose.disabled).toBe(false);
      await act(async () => choose.click());
    };
    expect(host.textContent).toContain(leadMessage);
    expect(action(tr("composer.images.attach"))?.getAttribute("aria-disabled")).not.toBe("true");
    await chooseExact("unlisted.txt", "file", 73);
    const chip = host.querySelector(".draft-file-chip")!;
    expect(chip.querySelector("bdi")?.textContent).toBe("unlisted.txt");
    expect(chip.textContent).toContain(formatBytes(73));
    await act(async () => button(host, tr("composer.images.remove", { name: "unlisted.txt" })).click());
    await chooseExact("core.JPEG", "image", 100);
    act(() => { pick(host, [file]); enter(host, "Mixed"); });
    expect(host.querySelector(".draft-file-chip bdi")?.textContent).toBe(file.name);
    expect(host.querySelector('.image-thumbnail-empty[aria-label="core.JPEG"]')).not.toBeNull();
    expect(host.querySelector('img[alt="core.JPEG"]')).toBeNull();
    const registrationMatches = (call: ReturnType<typeof t.calls>[number]) => {
      const args = call.args as { thread_id: string; paths: string[]; kind: string };
      return call.selected_instance === "i1" && args.thread_id === "lead" && args.kind === "image" && args.paths.length === 1 && args.paths[0] === "/fixture/core.JPEG";
    };
    const registrations = () => t.calls("attachment.add").filter(registrationMatches);
    expect(registrations()).toEqual([]);
    const send = vi.spyOn(model, "sendComposer");
    const registration = t.request("attachment.add", registrationMatches);
    act(() => button(host, tr("composer.send")).click());
    const registered = await registration;
    expect(registered.args).toEqual({ thread_id: "lead", paths: ["/fixture/core.JPEG"], kind: "image" });
    const receive = reserveDeviceFile(t, file, "notes", "file");
    act(() => { t.ok(registered.id, [{ attachment_id: "registered" }]); });
    let submitting: ReturnType<typeof t.request> | undefined;
    const { draftId, attachment, begin } = await receive(id => {
      submitting = t.request("draft.submit", call => leadSubmit(call) && (call.args as DraftSubmit).draft.draft_id === id && (call.args as DraftSubmit).draft.text === "Mixed\ufffc");
    });
    const sent = await submitting!;
    const submissions = () => t.calls("draft.submit").filter(call => leadSubmit(call) && (call.args as DraftSubmit).draft.draft_id === draftId);
    expect((sent.args as DraftSubmit).draft.attachments.map(({ id, kind, path }) => ({ id, kind, path }))).toEqual([{ id: attachment.id, kind: attachment.kind, path: undefined }]);
    const retained = host.querySelector(".draft-file-chip")!;
    expect(retained.querySelector("bdi")?.textContent).toBe(file.name);
    expect(retained.textContent).toContain(formatBytes(file.size));
    expect(retained.querySelector("button")).toBeNull();
    await selectThread(model, "child", "child-history");
    expect(host.textContent).toContain(childMessage);
    expect(host.querySelector("textarea")?.readOnly).toBe(false);
    expect(host.querySelector("textarea")?.value).toBe(childSeed);
    act(() => enter(host, "Other draft"));
    await act(async () => { t.ok(sent.id, { thread_id: "lead", message_id: "saved-mixed" }); await send.mock.results[0]!.value; });
    expect(host.textContent).toContain(childMessage);
    expect(host.querySelector<HTMLTextAreaElement>(".composer-root textarea")?.value).toBe("Other draft");
    await selectThread(model, "lead", leadNode);
    expect(host.textContent).toContain(leadMessage);
    expect(host.querySelector<HTMLTextAreaElement>(".composer-root textarea")?.value).toBe("");
    expect(host.querySelector(".composer-root .draft-file-chip, .composer-root .image-thumbnail")).toBeNull();
    expect(registrations().map(call => call.id)).toEqual([registered.id]);
    expect(t.calls("draft.image").filter(call => {
      const args = call.args as DraftUpload;
      return args.instance_id === "i1" && args.draft_id === draftId && args.action.type === "begin";
    }).map(call => call.id)).toEqual([begin.id]);
    expect(submissions().map(call => call.id)).toEqual([sent.id]);
    expect(t.calls("message.send").find(call => {
      const args = call.args as { thread_id?: string; text?: string };
      return call.selected_instance === "i1" && args.thread_id === "lead" && args.text === "Mixed";
    })).toBeUndefined();
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
