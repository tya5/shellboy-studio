import { fixtureReadSession } from "../../data/test/read-session";
import { RetainedBudget } from "../../data/src/retained-budget";
// Repair assertions; unresolved baseline diagnostics are preserved at b5d1019.
import { effect } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import { Link, MAX_IN_FLIGHT } from "../../data/src/link";
import { Operations } from "../../data/src/operations";
import { FakeTransport, flush } from "../../data/test/harness";
import { Branches } from "../src/branching";

function fixture(budget = new RetainedBudget()) {
  const t = new FakeTransport(), link = new Link(t); link.start(); t.open();
  let owner: string | undefined = "a", seq = 0;
  const b = new Branches(new Operations(link, () => `op-${++seq}`, () => true, undefined, fixtureReadSession), budget, () => owner);
  b.ownerChanged(owner);
  const target = { threadId: "parent", nodeId: "point" }; b.target.value = target;
  return { t, link, b, target, change(next: string | undefined) { owner = next; b.ownerChanged(next); } };
}
const child = { thread_id: "child", title: "child" };
const recover = (f: ReturnType<typeof fixture>, kind: "fork" | "rewind", discard = false) => {
  const row = f.b.heldActions().find(row => row.type === "action" && row.kind === kind);
  return row && f.b.recover(row.id, discard);
};
describe("fork receipt repair", () => {
  it("known-ID lost fork reply performs only a read-only receipt lookup", async () => {
    const f=fixture();const first=f.b.forkAt(f.target);const one=f.t.calls("thread.fork")[0]!;
    const id=one.operation_id!;expect(one.operation_id).toMatch(/^a:/);
    f.t.drop();await first;f.t.open();const checked=recover(f, "fork");await flush();
    const lookup=f.t.calls("operation.get")[0]!;
    expect(lookup.args).toEqual({operation_id:id});
    f.t.push({ t: "result", id: lookup.id, error: { code: "busy", message: "busy" } }); await checked;
    const offline = recover(f, "fork"); f.t.drop(); await offline; f.t.open();
    const again = recover(f, "fork"), read = f.t.calls("operation.get").at(-1)!;
    expect(read.id).not.toBe(lookup.id);
    expect(read.args).toEqual({ operation_id: id });
    f.t.okRaw(read.id, { operation_id: id, instance_id: "a", created_at: "date", current_instance: true,
      state: "completed", replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false, outcome: {} });
    await again;
    expect(f.b.fork.value.kind).toBe("failed");
    expect(f.t.calls("thread.fork")).toHaveLength(1);expect(f.t.calls("thread.rewind")).toHaveLength(0);
    f.link.stop();
  });

  it("inflight duplicates join and changed payload is refused",async()=>{
    const f=fixture();const a=f.b.forkAt(f.target,"fixed"),b=f.b.forkAt(f.target," fixed ");
    const changed=f.b.forkAt(f.target,"changed");expect(f.t.calls("thread.fork")).toHaveLength(1);
    f.t.drop();await Promise.all([a,b,changed]);f.link.stop();
  });
  for(const roundtrip of [false,true]) it(`late fork success after owner change${roundtrip?" and return":""} cannot send or project`,async()=>{
    const f=fixture();const p=f.b.forkAt(f.target,"fixed");f.change("b");if(roundtrip)f.change("a");f.b.actionError.value={operation:"thread.fork",error:{kind:"owner",code:"fixture",diagnosticText:"new owner"}};
    f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await p;
    expect(f.t.calls("message.send")).toHaveLength(0);expect(f.b.actionError.value?.error.diagnosticText).toBe("new owner");expect(f.t.calls("thread.branches")).toHaveLength(0);f.link.stop();
  });
  it("leave invalidates late result but explicit return recovers the known child without refork",async()=>{
    const f=fixture();const p=f.b.forkAt(f.target,"fixed");f.b.leave();f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await p;
    expect(f.t.calls("message.send")).toHaveLength(0);expect(f.t.calls("thread.branches")).toHaveLength(0);
    const retry=recover(f, "fork");await flush();expect(f.t.calls("thread.fork")).toHaveLength(1);
    f.t.ok(f.t.calls("message.send")[0]!.id,{message_id:"accepted-message",thread_id:(f.t.calls("message.send")[0]!.args as {thread_id:string}).thread_id});await retry;f.link.stop();
  });
  it("a known-ID uncertain follow-up checks its receipt and never sends again",async()=>{
    const f=fixture();const p=f.b.forkAt(f.target,"fixed");f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await p;
    const sending=recover(f,"fork");
    const send=f.t.calls("message.send")[0]!;const id=send.operation_id!;
    f.t.drop();await sending;f.t.open();const check=recover(f, "fork");await flush();
    const lookup=f.t.calls("operation.get")[0]!;expect(lookup.args).toEqual({operation_id:id});
    f.t.ownerError(lookup.id,"temporary_failure");await check;
    expect(f.t.calls("thread.fork")).toHaveLength(1);expect(f.t.calls("message.send")).toHaveLength(1);
    expect(f.t.calls("thread.rewind")).toHaveLength(0);f.link.stop();
  });

});

it("a failed receipt question after replacement keeps the attempt and does not authorize another mutation",async()=>{
  const f=fixture();const p=f.b.forkAt(f.target,"fixed");const sent=f.t.calls("thread.fork")[0]!;const id=sent.operation_id!;f.t.drop();await p;f.t.open();f.change("b");
  const lookup=recover(f, "fork");await flush();const check=f.t.calls("operation.get")[0]!;expect(check.args).toEqual({operation_id:id});
  f.t.ownerError(check.id,"unavailable");await lookup;expect(f.t.calls("thread.fork")).toHaveLength(1);
  f.change("a");const again=recover(f, "fork");await flush();const checkAgain=f.t.calls("operation.get")[1]!;expect(checkAgain.args).toEqual({operation_id:id});
  f.t.ownerError(checkAgain.id,"unavailable");await again;expect(f.t.calls("thread.fork")).toHaveLength(1);expect(f.t.calls("message.send")).toHaveLength(0);f.link.stop();
});

it("owner unavailable roundtrip during send keeps the original receipt and blocks late projection",async()=>{
  const f=fixture();const p=f.b.forkAt(f.target,"fixed");f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await p;
  const reads=f.t.calls("thread.branches").length;
  const sending=recover(f,"fork");const send=f.t.calls("message.send")[0]!;
  f.change(undefined);f.change("a");f.b.actionError.value={operation:"thread.fork",error:{kind:"owner",code:"fixture",diagnosticText:"new epoch"}};f.t.ok(send.id,{message_id:"accepted-message",thread_id:(send.args as {thread_id:string}).thread_id});await sending;
  expect(f.b.actionError.value?.error.diagnosticText).toBe("new epoch");expect(f.t.calls("thread.branches")).toHaveLength(reads);
  await recover(f, "fork");expect(f.t.calls("thread.fork")).toHaveLength(1);expect(f.t.calls("message.send")).toHaveLength(1);f.link.stop();
});
it("same owner explicit rejoin cannot revive a fork continuation from before owner ABA",async()=>{
  const f=fixture();const first=f.b.forkAt(f.target,"fixed");f.change("b");f.change("a");const joined=f.b.forkAt(f.target,"fixed");
  f.b.actionError.value={operation:"thread.fork",error:{kind:"owner",code:"fixture",diagnosticText:"new epoch"}};f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await first;await joined;
  expect(f.t.calls("message.send")).toHaveLength(0);expect(f.b.actionError.value?.error.diagnosticText).toBe("new epoch");
  const explicit=recover(f, "fork");await flush();expect(f.t.calls("message.send")).toHaveLength(1);
  f.t.ok(f.t.calls("message.send")[0]!.id,{message_id:"accepted-message",thread_id:(f.t.calls("message.send")[0]!.args as {thread_id:string}).thread_id});await explicit;f.link.stop();
});
it("synchronous transport reentry joins before the first fork send",async()=>{
  const f=fixture();const original=f.t.send.bind(f.t);let reentered=false,joined:Promise<void>|undefined;
  f.t.send=frame=>{const result=original(frame);if(frame.t==="call"&&frame.command==="thread.fork"&&!reentered){reentered=true;joined=f.b.forkAt(f.target);}return result;};
  const first=f.b.forkAt(f.target);expect(f.t.calls("thread.fork")).toHaveLength(1);f.t.drop();await first;await joined;f.link.stop();
});
it("expired receipts remain uncertain and repeated checks never resend",async()=>{
  const f=fixture();const first=f.b.forkAt(f.target,"fixed");const sent=f.t.calls("thread.fork")[0]!;const id=sent.operation_id!;f.t.ownerError(sent.id,"operation_expired");await first;
  const check=recover(f, "fork");await flush();const lookup=f.t.calls("operation.get")[0]!;expect(lookup.args).toEqual({operation_id:id});f.t.ownerError(lookup.id,"temporary_failure");await check;
  const again=recover(f, "fork");await flush();const lookupAgain=f.t.calls("operation.get")[1]!;expect(lookupAgain.args).toEqual({operation_id:id});f.t.ownerError(lookupAgain.id,"temporary_failure");await again;
  expect(f.t.calls("thread.fork")).toHaveLength(1);f.link.stop();
});

it("synchronous forking notification invalidation cannot dispatch even after owner ABA",async()=>{
  const f=fixture();const stop=effect(()=>{if(f.b.fork.value.kind==="forking"){f.change("b");f.change("a");}});
  f.b.setRequestDraft("fork", f.target, "fixed");
  await f.b.forkAt(f.target);expect(f.t.calls("thread.fork")).toHaveLength(0);expect(f.t.calls("message.send")).toHaveLength(0);
  expect(f.b.requestDraft("fork", f.target)).toBe("fixed");
  stop();const resume=f.b.forkAt(f.target);expect(f.t.calls("thread.fork")).toHaveLength(1);f.t.drop();await resume;f.link.stop();
});
it("unknown owner starts no fork and changing the selected node blocks late follow-up",async()=>{
  const f=fixture();f.change(undefined);await f.b.forkAt(f.target,"fixed");expect(f.t.calls("thread.fork")).toHaveLength(0);
  f.change("a");const p=f.b.forkAt(f.target,"fixed");f.b.target.value={...f.target,nodeId:"different"};f.b.actionError.value={operation:"thread.fork",error:{kind:"owner",code:"fixture",diagnosticText:"new point"}};
  f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await p;expect(f.t.calls("message.send")).toHaveLength(0);expect(f.b.actionError.value?.error.diagnosticText).toBe("new point");f.link.stop();
});

for (const invalidation of ["owner", "aba", "leave", "target"] as const) it(`done notification ${invalidation} invalidates refresh before dispatch`,async()=>{
  const f=fixture();const stop=effect(()=>{if(f.b.fork.value.kind!=="done")return;
    if(invalidation==="owner")f.change("b");
    if(invalidation==="aba"){f.change("b");f.change("a");}
    if(invalidation==="leave")f.b.leave();
    if(invalidation==="target")f.b.target.value={...f.target,nodeId:"different"};
  });
  const p=f.b.forkAt(f.target);f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await p;
  expect(f.t.calls("thread.branches")).toHaveLength(0);expect(f.t.calls("message.send")).toHaveLength(0);
  stop();f.link.stop();
});

it("failed notification invalidation preserves the new owner's error",async()=>{
  const f=fixture();const stop=effect(()=>{if(f.b.fork.value.kind==="failed"){f.change("b");f.b.actionError.value={operation:"thread.fork",error:{kind:"owner",code:"fixture",diagnosticText:"new owner error"}};}});
  const p=f.b.forkAt(f.target);f.t.ownerError(f.t.calls("thread.fork")[0]!.id,"operation_expired");await p;
  expect(f.b.actionError.value?.error.diagnosticText).toBe("new owner error");expect(f.t.calls("thread.branches")).toHaveLength(0);stop();f.link.stop();
});
it("a refused explicit Send does not lose the confirmed branch or its unsent request",async()=>{
  const f=fixture();
  const fork=f.b.forkAt(f.target,"fixed");
  f.t.ok(f.t.calls("thread.fork")[0]!.id,child);await fork;
  const sending=recover(f,"fork");
  f.t.ownerError(f.t.calls("message.send")[0]!.id,"thread_busy","Thread is busy");await sending;
  expect(f.t.calls("thread.fork")).toHaveLength(1);
  expect(f.b.heldActions()).toMatchObject([{choice:"send",text:"fixed"}]);
  f.link.stop();
});

it.each(["fork", "rewind"] as const)("%s joins an in-flight mutation and explicitly reuses its receipt after a lost reply", async action => {
  const f = fixture();
  try {
    f.b.choose(undefined);
    const familyRead = f.b.read("parent");
    f.t.ok(f.t.calls("thread.branches").at(-1)!.id, { thread_id: "parent", items: [{ thread_id: "parent", selection_revision: 1 }] });
    await familyRead;
    f.b.choose(f.target);
    const command = action === "fork" ? "thread.fork" : "thread.rewind";
    if (action === "rewind") {
      const preview = f.b.previewRewind(f.target);
      f.t.ok(f.t.calls(command)[0]!.id, { thread_id: "parent", node_id: "point", dry_run: true });
      await preview;
      expect(f.b.rewind.value.kind).toBe("ready");
    }
    const submit = () => action === "fork" ? f.b.forkAt(f.target) : f.b.confirmRewind();
    const mutations = () => f.t.calls(command).filter(call => action !== "rewind" || !(call.args as { dry_run?: boolean }).dry_run);
    const first = submit();
    const joined = submit();
    expect(mutations()).toHaveLength(1);
    const original = mutations()[0]!;
    f.t.drop();
    await Promise.all([first, joined]);
    f.t.open();
    await flush();
    expect(mutations()).toHaveLength(1);
    const id = original.operation_id!;
    expect(f.t.calls("operation.get")).toHaveLength(0);
    const retry = recover(f, action);
    await flush();
    const lookup = f.t.calls("operation.get").at(-1)!;
    expect(lookup.args).toEqual({ operation_id: id });
    expect(mutations()).toHaveLength(1);
    f.t.ownerError(lookup.id, "temporary_failure");
    await retry;
    expect(f.t.calls("message.send")).toHaveLength(0);
  } finally { f.link.stop(); }
});

it("discards an unknown fork locally after owner replacement and allows another target", async () => {
  const f = fixture();
  const lost = f.b.forkAt(f.target, "held text");
  f.t.drop(); await lost; f.t.open(); f.change("replacement");
  const next = { ...f.target, nodeId: "next-point" };
  f.b.target.value = next;
  expect(f.b.heldActions()).toMatchObject([{ kind: "fork", text: "held text", choice: "check" }]);
  recover(f, "fork", true);
  expect(f.b.heldActions()).toEqual([]);
  const fresh = f.b.forkAt(next);
  const call = f.t.calls("thread.fork").at(-1)!;
  expect(call.args).toEqual({ thread_id: next.threadId, node_id: next.nodeId });
  f.t.ok(call.id, child); await fresh;
  f.link.stop();
});

it("checks a follow-up receipt against the fork's destination, not any accepted Send", async () => {
  const f = fixture();
  const fork = f.b.forkAt(f.target, "held follow-up");
  f.t.ok(f.t.calls("thread.fork")[0]!.id, child); await fork;
  const sending = recover(f, "fork");
  const send = f.t.calls("message.send")[0]!, id = send.operation_id!;
  f.t.drop(); await sending; f.t.open();
  for (const destination of ["wrong-thread", child.thread_id]) {
    expect(f.b.heldActions()).toMatchObject([{ kind: "fork", choice: "check" }]);
    const checking = recover(f, "fork");
    await flush();
    const read = f.t.calls("operation.get").at(-1)!;
    f.t.okRaw(read.id, { operation_id: id, instance_id: "a", created_at: "date", current_instance: true,
      state: "completed", replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false,
      outcome: { result: { thread_id: destination, message_id: "accepted" } } });
    await checking;
    expect(f.t.calls("message.send")).toHaveLength(1);
  }
  expect(f.b.heldActions()).toEqual([]);
  f.link.stop();
});

it.each(["fork", "rewind"] as const)("keeps the unsent %s follow-up after checking a successful initial receipt", async kind => {
  const f = fixture();
  try {
    f.b.choose(undefined);
    const familyRead = f.b.read("parent");
    f.t.ok(f.t.calls("thread.branches").at(-1)!.id, { thread_id: "parent", items: [{ thread_id: "parent", selection_revision: 1 }] });
    await familyRead;
    f.b.choose(f.target);
    const command = kind === "fork" ? "thread.fork" : "thread.rewind";
    const outcome = kind === "fork" ? child : { thread_id: "parent", node_id: "point" };
    if (kind === "rewind") {
      const preview = f.b.previewRewind(f.target);
      f.t.ok(f.t.calls(command)[0]!.id, { ...outcome, dry_run: true });
      await preview;
    }
    const submit = () => kind === "fork" ? f.b.forkAt(f.target, "held draft") : f.b.confirmRewind("held draft");
    const lost = submit();
    const original = f.t.calls(command).at(-1)!, id = original.operation_id!;
    const branchCalls = f.t.calls(command).length;
    f.t.drop(); await lost; f.t.open();
    const checking = recover(f, kind);
    const read = f.t.calls("operation.get").at(-1)!;
    f.t.okRaw(read.id, { operation_id: id, instance_id: "a", created_at: "date", current_instance: true,
      state: "completed", replay_policy: "return_saved_outcome", targets: {}, result_uncertain: false, result_expired: false, outcome: { result: outcome } });
    await checking;
    expect(f.b.heldActions()).toMatchObject([{ kind, text: "held draft", choice: "send" }]);
    expect(f.t.calls("message.send")).toEqual([]);
    if (kind === "rewind") {
      recover(f, kind, true);
      expect(f.t.calls("message.send")).toEqual([]);
    } else {
      const continuation = recover(f, kind);
      await flush();
      const send = f.t.calls("message.send").at(-1)!;
      expect(send.args).toMatchObject({ thread_id: outcome.thread_id, text: "held draft" });
      f.t.ok(send.id, { thread_id: outcome.thread_id, message_id: "accepted" });
      await continuation;
    }
    expect(f.t.calls(command)).toHaveLength(branchCalls);
    expect(f.b.heldActions()).toEqual([]);
  } finally { f.link.stop(); }
});

 it("keeps typed branch requests pinned above budget until cleared or sent", async () => {
  const limit = 1;
  const budget = new RetainedBudget(limit);
  const f = fixture(budget);
  const text = "Keep this request";
  f.b.setRequestDraft("fork", f.target, text);
  expect(budget.usage.value.pinned).toBeGreaterThan(limit);
  f.b.setRequestDraft("fork", f.target, "");
  expect(budget.usage.value).toEqual({ used: 0, pinned: 0 });
  f.b.setRequestDraft("fork", f.target, text);
  const pending = f.b.forkAt(f.target);
  const first = f.t.calls("thread.fork").at(-1)!;
  expect(budget.usage.value.pinned).toBeGreaterThan(limit);
  f.t.push({ t: "result", id: first.id, error: { code: "busy", message: "Busy" } });
  await pending;
  expect(f.b.heldActions()).toMatchObject([{ choice: "restart", notSent: true, text }]);
  expect(budget.usage.value.pinned).toBeGreaterThan(limit);
  const second = recover(f, "fork");
  f.t.ok(f.t.calls("thread.fork").at(-1)!.id, child);
  await second;
  const sending = recover(f, "fork");
  const send = f.t.calls("message.send").at(-1)!;
  expect(send.args).toEqual({ thread_id: "child", text });
  f.t.ok(send.id, { message_id: "accepted", thread_id: "child" });
  await sending;
  expect(budget.usage.value).toEqual({ used: 0, pinned: 0 });
  f.link.stop();
 });

it("a Restart interrupted before dispatch retains the definitively refused request", async () => {
  const f = fixture();
  try {
      f.b.setRequestDraft("fork", f.target, "Keep the original");
    const first = f.b.forkAt(f.target);
    f.t.push({ t: "result", id: f.t.calls("thread.fork")[0]!.id, error: { code: "busy", message: "Busy" } });
    await first;
    const stop = effect(() => {
      if (f.b.fork.value.kind === "forking") { f.change("b"); f.change("a"); }
    });
    await recover(f, "fork");
    stop();
    expect(f.b.heldActions()).toMatchObject([{ text: "Keep the original", choice: "restart" }]);
    expect(f.t.calls("thread.fork")).toHaveLength(1);
    const restarted = recover(f, "fork");
    f.t.ok(f.t.calls("thread.fork").at(-1)!.id, child);
    await restarted;
    expect(f.b.heldActions()).toMatchObject([{ text: "Keep the original", choice: "send" }]);
    expect(f.t.calls("message.send")).toEqual([]);
  } finally { f.link.stop(); }
});

it.each(["not applied", "discard"] as const)("row 6: known Send receipt %s", async result => {
  const f = fixture();
  try {
    const fork = f.b.forkAt(f.target, "Original follow-up");
    f.t.ok(f.t.calls("thread.fork")[0]!.id, child); await fork;
    const sending = recover(f, "fork");
    const send = f.t.calls("message.send")[0]!;
    const id = send.operation_id!;
    f.t.drop(); await sending; f.t.open();
    expect(f.b.heldActions()).toMatchObject([{ choice: "check", text: "Original follow-up" }]);
    if (result === "discard") {
      await recover(f, "fork", true);
      expect(f.b.heldActions()).toEqual([]);
    } else {
      const checked = recover(f, "fork");
      const read = f.t.calls("operation.get").at(-1)!;
      expect(read.args).toEqual({ operation_id: id });
      f.t.okRaw(read.id, { operation_id: id, instance_id: "a", current_instance: true, created_at: "date",
        state: "failed", replay_policy: "return_saved_outcome", result_uncertain: false, result_expired: false,
        targets: {}, outcome: { error: { code: "invalid_state", message: "Not accepted" } } });
      await checked;
      expect(f.b.heldActions()).toMatchObject([{ choice: "send", text: "Original follow-up" }]);
    }
    expect(f.t.calls("thread.fork")).toHaveLength(1);
    expect(f.t.calls("message.send")).toHaveLength(1);
  } finally { f.link.stop(); }
});

it.each(["resend", "discard"] as const)("row 7: a queued Send cancelled before dispatch can still %s", async action => {
  const f = fixture();
  try {
    const fork = f.b.forkAt(f.target, "Original follow-up");
    f.t.ok(f.t.calls("thread.fork")[0]!.id, child); await fork;
      const sent = recover(f, "fork");
    f.t.push({ t: "result", id: f.t.calls("message.send")[0]!.id, error: { code: "busy", message: "Busy" } });
    await sent;
    const reads = Array.from({ length: MAX_IN_FLIGHT }, () => f.link.call("status", {}));
    const retry = recover(f, "fork");
    f.change("b"); f.change("a");
    for (const read of f.t.calls("status")) f.t.okRaw(read.id, {});
    await Promise.all(reads.map(r => r.promise));
    await retry;
    expect(f.t.calls("message.send")).toHaveLength(1);
    expect(f.b.heldActions()).toMatchObject([{ choice: "send", followUp: true, text: "Original follow-up" }]);
    if (action === "discard") await recover(f, "fork", true);
    else {
      const resending = recover(f, "fork");
      const send = f.t.calls("message.send").at(-1)!;
      expect(send.args).toEqual({ thread_id: child.thread_id, text: "Original follow-up" });
      f.t.ok(send.id, { thread_id: child.thread_id, message_id: "accepted" });
      await resending;
      expect(f.t.calls("message.send")).toHaveLength(2);
    }
    expect(f.b.heldActions()).toEqual([]);
    expect(f.t.calls("thread.fork")).toHaveLength(1);
  } finally { f.link.stop(); }
});
