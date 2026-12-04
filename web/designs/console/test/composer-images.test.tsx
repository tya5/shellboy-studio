// @vitest-environment happy-dom
import { waitForCondition } from "../../../test-support/wait-for-condition.mjs";
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { Conversation } from "../screens/Conversation";
import { ConversationComposer, UnconfirmedSendNotice } from "../screens/ConversationComposer";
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
    if (options && action.upload_id === "transfer-2") { held = call.id; return { ok: false, code: "held" }; }
    return { ok: true, result: { type: "committed", attachment: { id: `managed-${serial}`, path: `/core/managed/clipboard/managed-${serial}.png` } } };
  };
  return { commits, heldCommit: () => held, release() {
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
    await waitForCondition("second transfer Commit held by Core fixture", async () => { await drain(); return core.heldCommit(); });
    expect([...host.querySelectorAll('[role="status"]')].some(el => el.textContent === "Uploading…")).toBe(true);
    act(() => { render(null, host); model.applyRoute({ view: "conversation", threadId: "child" }); });
    await act(async () => { await settle(t, db); render(<ConversationComposer model={model} allowImages />, host); });
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(host.querySelector('img[alt="third.png"]')).toBeNull();
    act(() => enter(host, "Child draft"));
    expect(host.querySelector("textarea")!.value).toBe("Child draft");
    await act(async () => { core.release(); });
    expect(host.querySelector("textarea")!.value).toBe("Child draft");
    expect(t.calls("draft.submit")).toHaveLength(0);
    act(() => { render(null, host); model.applyRoute({ view: "conversation", threadId: "lead" }); });
    await act(async () => { await settle(t, db); render(<ConversationComposer model={model} allowImages />, host); });
    expect(host.querySelector("textarea")!.value).toBe("画像を見て");
    expect(host.textContent).toContain("Attached");
    expect(host.textContent).toContain("Not processed");
    expect(host.textContent).toContain(failure === "lost" ? "Unconfirmed" : "Core refused this image");
    expect(button(host, "Remove first.png")).toBeNull();
    if (failure === "lost") {
      expect(button(host, "Send").getAttribute("aria-disabled")).toBe("true");
      expect(button(host, "Remove second.png")).toBeNull();
      expect(core.commits).toEqual(["transfer-1", "transfer-2"]);
    } else {
      act(() => button(host, "Send").click());
      const submit = await waitForCondition("selected owner receives image draft submit", async () => { await drain(); return t.calls("draft.submit").find(call => call.selected_instance === "i1" && (call.args as { thread_id?: string }).thread_id === "lead"); });
      expect(core.commits).toEqual(["transfer-1", "transfer-2", "transfer-3", "transfer-4"]);
      expect(submit).toMatchObject({ selected_instance: "i1", args: { thread_id: "lead", deliver: "next", draft: {
        text: "画像を見て\ufffc\ufffc\ufffc", attachments: [{ id: "managed-1", position: 15 }, { id: "managed-3", position: 18 }, { id: "managed-4", position: 21 }],
      } } });
    }
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("settles a lost submit from its receipt and leaves the opaque saved row unscanned", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true, capabilities: ["history.window", "attachment.list.page"], configure(db) { db.history.lead = []; } });
  const { model, data, t, db } = f;
  transfers(f);
  const host = document.createElement("div");
  document.body.append(host);
  const node = "new-image-message", receipt = "owner-draft-receipt";
  const answer = db.answer.bind(db);
  t.onCall = call => { if (call.command === "draft.submit") db.answered.add(call.id); };
  const drain = () => act(async () => { await settle(t, db); });
  const accept = { thread_id: "lead", message_id: node };
  try {
    await act(async () => { render(<Conversation model={model} panelCollapsed />, host); await settle(t, db); });
    act(() => { pick(host, [png("image.png")]); enter(host, "Sent with image"); });
    act(() => button(host, "Send").click());
    const submit = await waitForCondition("selected owner receives image draft submit", async () => { await drain(); return t.calls("draft.submit").find(call => call.selected_instance === "i1" && (call.args as { thread_id?: string }).thread_id === "lead"); });
    db.answered.add(submit.id);
    await act(async () => {
      t.announce(submit.id, receipt);
      t.push({ t: "result", id: submit.id, error: { code: "owner_error", message: "Reply lost", owner_error: { code: "io_failed", message: "Reply lost" } } });
    });
    expect(button(host, "Send").getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector("textarea")!.value).toBe("Sent with image");
    db.answer = call => call.command === "operation.get" ? { ok: true, result: {
      operation_id: receipt, instance_id: "i1", created_at: "2026-12-04T00:00:00Z", current_instance: true,
      state: "completed", replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false, outcome: { result: accept },
    } } : answer(call);
    const check = await waitForCondition("receipt check is available", () => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === model.t.value("composer.checkReceipt")));
    expect(check.disabled).toBe(false);
    act(() => check.click());
    await waitForCondition("receipt clears the draft", async () => { await drain(); return host.querySelector("textarea")?.value === ""; });
    expect(t.calls("operation.get")).toMatchObject([{ args: { operation_id: receipt } }]);
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(host.querySelector('img[alt="image.png"]')).toBeNull();
    await act(async () => {
      db.history.lead!.push({ kind: "user", node_id: node, items: [{ kind: "text", item_identity: "new-text", text: "Sent with image", text_complete: true }, { kind: "unavailable", item_identity: "opaque-ref", reason: "opaque" }] });
      db.historyRevisions.lead = 2;
      t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
      await settle(t, db);
    });
    await waitForCondition("owner history publishes the saved message", async () => { await drain(); return host.querySelector(`[data-node="${node}"]`); });
    await act(async () => {
      for (const group of host.querySelectorAll<HTMLDetailsElement>("[data-work-group]")) {
        group.open = true;
        group.dispatchEvent(new Event("toggle"));
      }
    });
    await waitForCondition("opaque attachment marker", () => host.querySelector('[data-items-unavailable-reason="opaque"]'));
    expect(host.querySelector('img[alt="Conversation image"]')).toBeNull();
    expect(t.calls("attachment.list").find(call => (call.args as { thread_id?: string }).thread_id === "lead")).toBeUndefined();
    expect(host.textContent?.match(/Sent with image/g)).toHaveLength(1);
    expect(t.calls("draft.submit")).toHaveLength(1);
    expect(t.calls("message.send")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("clears text and image drafts together on a Core instance change", async () => {
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    act(() => render(<ConversationComposer model={model} allowImages />, host));
    act(() => { pick(host, [png("old.png")]); enter(host, "Old owner draft"); });
    expect(host.querySelector('img[alt="old.png"]')).not.toBeNull();
    expect(host.querySelector("textarea")!.value).toBe("Old owner draft");
    await act(async () => {
      t.push({ t: "hello", bridge_version: "0.0.1", desktop: true, owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } });
      await settle(t, db);
    });

    expect(host.querySelector("textarea")!.value).toBe("");
    expect(button(host, "Remove old.png")).toBeNull();
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each([{ desktop: true, allowImages: false }, { desktop: false, allowImages: true }])("keeps the text-only draft local to the mounted composer (%o)", async ({ desktop, allowImages }) => {
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", desktop });
  const host = document.createElement("div");
  document.body.append(host);
  const mount = () => render(<ConversationComposer model={model} allowImages={allowImages} />, host);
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
    expect(host.querySelector("textarea")!.value).toBe("");
    act(() => enter(host, "Plain send"));
    await act(async () => { button(host, "Send").click(); await settle(t, db); });
    expect(t.calls("message.send")).toMatchObject([{ args: { thread_id: "lead", text: "Plain send", deliver: "next" } }]);
    expect(t.calls("draft.submit")).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each(["attachment refusal and replay", "off-Thread acceptance", "message refusal", "not-applied receipt", "message replay"] as const)("stages a visible Picker choice and handles %s", async (scenario) => {
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true });
  const host = document.createElement("div"); document.body.append(host);
  const path = "/fixture/readme.md";
  const label = model.t.value;
  const click = async (find: () => HTMLElement | null | undefined) => {
    const node = await waitForCondition("available composer control", find);
    await act(async () => node.click());
  };
  const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(node => node.textContent?.trim() === name || node.getAttribute("aria-label") === name);
  const pendingBrowse = new Set<number>();
  const exactCall = (command: string, matches: (call: ReturnType<typeof t.calls>[number]) => boolean) => waitForCondition(`${command} matching dispatch`, () => t.calls(command).find(matches));
  const attachments = () => t.calls("attachment.add").filter(call => {
    const args = call.args as { thread_id?: string; paths?: string[]; kind?: string };
    return call.selected_instance === "i1" && args.thread_id === "lead" && args.kind === "file" &&
      args.paths?.length === 1 && args.paths[0] === path;
  });
  const attachment = (match: (call: ReturnType<typeof t.calls>[number]) => boolean) =>
    exactCall("attachment.add", call => attachments().includes(call) && match(call));
  const sent = (text: string, match: (call: ReturnType<typeof t.calls>[number]) => boolean = () => true) =>
    exactCall("message.send", call => {
      const args = call.args as { thread_id?: string; text?: string };
      return call.selected_instance === "i1" && args.thread_id === "lead" && args.text === text && match(call);
    });
  const messageText = "Read the attached file";
  const correctedText = "Corrected attachment message";
  const open = async () => {
    await click(() => named(label("composer.images.attach")));
    await click(() => named(label("picker.browse")));
    const call = await exactCall("bridge.path_browse", call =>
      !pendingBrowse.has(call.id) && (call.args as { instance_id?: string }).instance_id === "i1");
    pendingBrowse.add(call.id);
    await act(async () => t.ok(call.id, { directory:"/fixture", home:"/fixture", ancestors:[], file:null, listing_status:"complete", entries:[{path,name:"readme.md",folder:false,bytes:100,modified:null}] }));
  };
  const choose = async () => { await open(); await click(() => named("readme.md")); await click(() => named(label("picker.use"))); };
  const send = () => click(() => named(label("composer.send")));
  try {
    t.push({ t:"hello", desktop:true, path_browse:true, bridge_version:"test", owner:{ state:"connected", info:{ protocol_version:85, instance_id:"i1", operation_epoch:"test.0", capabilities:["history.window"] } } });
    await settle(t, db);
    await act(async () => render(<><UnconfirmedSendNotice model={model} /><ConversationComposer model={model} allowImages /></>, host));
    await open(); await click(() => named(label("threadSettings.cancel")));
    expect(host.textContent).not.toContain(label("picker.pathDraft"));
    await choose(); expect(host.textContent).toContain(label("picker.pathDraft"));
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
    expect(t.calls("attachment.add")).toHaveLength(0);
    await act(async () => enter(host, messageText));
    await send();
    let registrationIds: number[];
    if (scenario === "attachment refusal and replay") {
      const refused = await attachment(call => !!call.operation_id);
      expect(t.calls("message.send")).toHaveLength(0);
      await act(async () => t.ownerError(refused.id, "invalid_argument", "Core refused the file"));
      await waitForCondition("Core attachment refusal shown", () => host.textContent?.includes("Core refused the file"));
      expect(t.calls("message.send")).toHaveLength(0);
      await click(() => named(label("composer.images.remove", { name:path })));
      await choose(); await send();
      const attached = await attachment(call => call.id !== refused.id && !!call.operation_id && call.operation_id !== refused.operation_id);
      expect(attached).toMatchObject({ selected_instance:"i1", args:{ thread_id:"lead", paths:[path], kind:"file" } });
      expect(attached.operation_id).not.toBe(refused.operation_id);
      expect(t.calls("message.send")).toHaveLength(0);
      await act(async () => t.ownerError(attached.id, "delivery_unconfirmed", "Receipt lost", { request_may_have_been_applied:true }));
      await waitForCondition("lost attachment receipt shown", () => host.textContent?.includes("Receipt lost"));
      await send();
      const replay = await attachment(call => call.id !== attached.id && call.operation_id === attached.operation_id);
      expect(replay).toMatchObject({ operation_id:attached.operation_id, args:attached.args });
      await act(async () => t.ok(replay.id, [{ attachment_id:"registered" }]));
      registrationIds = [refused.id, attached.id, replay.id];
    } else {
      const registered = await attachment(call => !!call.operation_id);
      await act(async () => t.ok(registered.id, [{ attachment_id: "registered" }]));
      registrationIds = [registered.id];
    }
    const message = await sent(messageText, call => !!call.operation_id);
    expect(message).toMatchObject({ selected_instance:"i1", args:{ thread_id:"lead", text:"Read the attached file" } });
    expect(attachments().some(call => call.operation_id === message.operation_id)).toBe(false);
    if (scenario === "attachment refusal and replay") {
      await act(async () => t.ok(message.id, { thread_id: "lead", message_id: "saved" }));
      await waitForCondition("applied message clears its attachment draft", () => !host.textContent?.includes(label("picker.pathDraft")));
      expect(attachments().map(call => call.id)).toEqual(registrationIds);
      return;
    }
    if (scenario !== "off-Thread acceptance") {
      const field = () => host.querySelector("textarea")!;
      if (scenario === "message refusal") {
        await act(async () => t.ownerError(message.id, "invalid_argument", "Correct the message"));
        await waitForCondition("message refusal shown", () => host.textContent?.includes("Correct the message"));
      } else {
        await act(async () => t.ownerError(message.id, "delivery_unconfirmed", "Message receipt lost", { request_may_have_been_applied:true }));
        await waitForCondition("uncertain message freezes editing", () => field().readOnly);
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
          await click(() => named(label("composer.retry")));
        } else {
          await click(() => named(label("composer.checkReceipt")));
          const check = await exactCall("operation.get", call => (call.args as { operation_id?: string }).operation_id === message.operation_id);
          await act(async () => t.ok(check.id, { operation_id: message.operation_id, instance_id:"i1", created_at:"2026-12-04T00:00:00Z", current_instance:true,
            state:"failed", replay_policy:"return_saved_outcome", targets:{}, result_uncertain:false, result_expired:false,
            outcome:{ error:{ code:"invalid_argument", message:"Receipt proves no send" } } }));
          await waitForCondition("proven refusal shown", () => host.textContent?.includes("Receipt proves no send"));
        }
      }
      if (scenario !== "message replay") {
        await waitForCondition("definite refusal permits correction", () => !field().readOnly);
        expect(host.textContent).toContain(label("picker.pathDraft"));
        await act(async () => enter(host, correctedText));
        await send();
      }
      const replaying = scenario === "message replay";
      const next = await sent(replaying ? messageText : correctedText, call => call.id !== message.id &&
        (replaying ? call.operation_id === message.operation_id : !!call.operation_id && call.operation_id !== message.operation_id));
      if (scenario === "message replay") expect(next).toMatchObject({ operation_id: message.operation_id, args: message.args });
      else {
        expect(next.operation_id).not.toBe(message.operation_id);
        expect(next.args).toMatchObject({ thread_id:"lead", text:"Corrected attachment message" });
      }
      await act(async () => t.ok(next.id, { thread_id:"lead", message_id:"saved" }));
      await waitForCondition("applied message clears its attachment draft", () => !host.textContent?.includes(label("picker.pathDraft")));
      expect(attachments().map(call => call.id)).toEqual(registrationIds);
      return;
    }
    db.answered.add(message.id); // Keep the accepted receipt pending while navigating.

    await act(async () => { model.route.value = { view:"conversation", threadId:"child" }; await settle(t, db); });
    await act(async () => t.ok(message.id, { thread_id:"lead", message_id:"saved" }));
    await act(async () => { model.route.value = { view:"conversation", threadId:"lead" }; await settle(t, db); });
    await waitForCondition("return to cleared attachment draft", () => !host.textContent?.includes(label("picker.pathDraft")) && host.querySelector("textarea")?.value === "");
    expect(attachments().map(call => call.id)).toEqual(registrationIds);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("renders the saved History attachment at its item without reading Activity", async () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true,
    capabilities: ["history.window", "attachment.list.page"], configure(db) {
      db.history.lead = [{ node_id: "saved-image", kind: "user", selection: { ordinal: 0 }, items: [
        { kind: "text", item_identity: "text", text: "Saved with image", text_complete: true },
        { kind: "attachment", item_identity: "image", attachment_id: id },
      ] }];
    } });
  const host = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => { render(<Conversation model={model} panelCollapsed />, host); await settle(t, db); });
    const url = `/composer-image-preview/i1/lead/${id}`;
    const image = await waitForCondition("exact saved History thumbnail", () =>
      host.querySelector<HTMLImageElement>(`img[src="${url}"][alt="${model.t.value("composer.images.saved")}"]`));
    expect(host.textContent).toContain("Saved with image");
    act(() => { image.dispatchEvent(new Event("error")); });
    expect(host.textContent).toContain(model.t.value("composer.images.unavailable"));
    expect(host.contains(image)).toBe(false);
    expect(t.calls("attachment.list").find(call => (call.args as { thread_id?: string }).thread_id === "lead")).toBeUndefined();
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
