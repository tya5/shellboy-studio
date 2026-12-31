// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { details, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import type { DesignContext } from "../../../ui-core/src";
import type { HomeCandidate, HomeClient } from "../../../ui-core/src/home-choice";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { App } from "../screens/App";
import { HomeWriteButton } from "../screens/ConversationHomeTrial";

const digest = "a".repeat(64);
const offer = `Prose that must stay.\n\n[Morning check](shellboy-home:morning?rev=${digest})`;
const candidate: HomeCandidate = { slug: "morning", digest, source: '{"version":1,"title":"Morning check","sources":["questions"]}',
  profile: { version: 1, title: "Morning check", sources: ["questions"] } };

it.each(["assistant", "assistant_response"] as const)("offers the cold saved %s and returns to the same conversation and draft", async kind => {
  let finishTry!: (value: Awaited<ReturnType<HomeClient["tryOffer"]>>) => void;
  const tryOffer = vi.fn<HomeClient["tryOffer"]>().mockResolvedValueOnce({ kind: "refused", reason: "invalid_digest" })
    .mockImplementationOnce(() => new Promise(resolve => { finishTry = resolve; }))
    .mockResolvedValue({ kind: "read", value: candidate });
  const f = await fixtureModel({ ownerResponds: call => call.command !== "message.send" && call.command !== "attachment.add", capabilities: ["history.window"], threadId: "t", home: { tryOffer, read: vi.fn(), write: vi.fn() }, configure(db) {
    db.threads = { t: summary("t") }; db.details.t = details("t");
    db.history.t = [{ kind, node_id: "answer", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "text", text: offer, text_complete: true }] },
      { kind: "user", node_id: "human", selection: { ordinal: 1 }, items: [{ kind: "text", item_identity: "text", text: offer, text_complete: true }] },
      { kind, node_id: "clipped", selection: { ordinal: 2 }, items: [{ kind: "text", item_identity: "text", text: offer, text_complete: false }] },
      { kind, node_id: "unfinished", selection: { ordinal: 3 }, items: [
        { kind: "text", item_identity: "early", text: offer.replace("Morning check", "Early check"), text_complete: true },
        { kind: "text", item_identity: "later", text: "Unfinished final item", text_complete: false },
      ] }];
  } });
  const host = document.createElement("div");
  document.body.append(host);
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, [{ name: "console", themes: [{ name: "light" }] }])),
    updatePrefs: () => {}, designs: [], submitToken: async () => false };
  const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent) === name);
  const published = (name: string, predicate: () => boolean) => ({ name, ...domPublication(host, predicate) });
  const visibleOffer = () => button("Try Home: Morning check", host.querySelector(".conversation-history-content:not([inert])") ?? document.createDocumentFragment());
  const ready = published("saved Try action", () => !!visibleOffer());
  const refusal = published("changed-proposal notice", () => host.textContent!.includes("This Home proposal has changed"));
  const trial = published("Return control in admitted trial", () => !!button("Back to conversation"));
  try {
    act(() => render(<App context={context} />, host));
    await ready.promise;
    expect(tryOffer).not.toHaveBeenCalled();
    expect(button("Try Home: Morning check", host.querySelector('[data-node="human"]')!)).toBeUndefined();
    expect(button("Try Home: Morning check", host.querySelector('[data-node="clipped"]')!)).toBeUndefined();
    expect(host.textContent).toContain("Early check");
    expect(button("Try Home: Early check")).toBeUndefined();
    const composer = () => host.querySelector<HTMLTextAreaElement>("textarea[data-conversation-composer]") ?? host.querySelector("textarea")!;
    const field = composer();
    field.value = "Draft to keep";
    act(() => { field.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => visibleOffer()!.click());
    await refusal.promise;
    expect(visibleOffer()?.closest(".message-markdown")?.textContent).toContain("Prose that must stay.");
    act(() => visibleOffer()!.click());
    const updated = published("new saved History prose while Try is pending", () => host.textContent!.includes("New saved History prose"));
    try {
      f.db.history.t!.push({ kind: "user", node_id: "new-history", selection: { ordinal: 4 },
        items: [{ kind: "text", item_identity: "text", text: "New saved History prose", text_complete: true }] });
      f.db.historyRevisions.t = 2;
      f.t.push({ t: "changed", thread_ids: ["t"], list: true, config_changed: false });
      await updated.promise;
      finishTry({ kind: "read", value: candidate });
    } finally { updated.dispose(); }
    await trial.promise;
    expect(tryOffer).toHaveBeenLastCalledWith({ slug: "morning", digest, label: "Morning check" }, expect.any(AbortSignal));
    expect(visibleOffer()).toBeUndefined();
    expect(composer().value).toBe("Draft to keep");
    expect(host.textContent).not.toContain("Make this Home");
    const restored = published("restored saved Try action", () => !!visibleOffer() && !button("Back to conversation"));
    try { act(() => button("Back to conversation")!.click()); await restored.promise; }
    finally { restored.dispose(); }
    expect(composer().value).toBe("Draft to keep");
    const reopened = published("reopened trial", () => !!button("Back to conversation"));
    try { act(() => visibleOffer()!.click()); await reopened.promise; }
    finally { reopened.dispose(); }
    const path = { thread: "t" };
    act(() => f.model.pageDrafts.selectPath(path, { path: "/notes.txt", name: "notes.txt", bytes: 42, kind: "file" }, "note"));
    const attachment = f.t.request("attachment.add", call => (call.args as { paths: string[] }).paths[0] === "/notes.txt");
    const prepRefused = published("attachment refusal beside the retained composer", () => host.textContent!.includes(f.model.t.peek()("refusal.action.attachment.add")));
    try {
      act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
      f.t.ownerError((await attachment).id, "not_applied", "Attachment refused");
      await prepRefused.promise;
      expect(composer().value).toBe("Draft to keep");
      expect(button("Back to conversation")).toBeDefined();
      expect(f.t.calls("message.send")).toHaveLength(0);
    } finally { prepRefused.dispose(); }
    act(() => f.model.pageDrafts.removePath(path));
    const dispatched = published("visible message row before the send reply", () => !!visibleOffer() && !button("Back to conversation")
      && [...host.querySelectorAll('[data-pending-own-message]')].some(row => row.textContent?.includes("Draft to keep")));
    const refused = published("ordinary refused message Retry", () => {
      const retry = button("Send again");
      return !!retry && retry.closest(".conversation-history-content:not([inert])") !== null;
    });
    try {
      const sent = f.t.request("message.send", call => (call.args as { text: string }).text === "Draft to keep");
      act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
      const request = await sent;
      await dispatched.promise;
      f.t.ownerError(request.id, "not_applied", "Not applied");
      await refused.promise;
      expect(button("Send again")?.closest("[data-pending-own-message]")?.textContent).toContain("Draft to keep");
    } finally { dispatched.dispose(); refused.dispose(); }
    const reopenedAfterRefusal = published("saved Try reopens after refusal", () => !!button("Back to conversation"));
    try { act(() => visibleOffer()!.click()); await reopenedAfterRefusal.promise; }
    finally { reopenedAfterRefusal.dispose(); }

  } finally { ready.dispose(); refusal.dispose(); trial.dispose(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});


it("keeps the pressed Keep busy through reread and shows refusal only there", async () => {
  const unavailable = { kind: "refused", reason: "unavailable" } as const;
  let release!: (result: typeof unavailable) => void;
  const read = vi.fn<HomeClient["read"]>().mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const write = vi.fn<HomeClient["write"]>().mockResolvedValue({ kind: "observed", read: unavailable });
  const f = await fixtureModel({ home: { read, write, tryOffer: vi.fn() } });
  const owner = f.model.homeSelection!;
  const keep = { kind: "keep", directory: "/temp/owner-a", revision: "standard", record: { version: 1, slug: candidate.slug, source: candidate.source, digest } } as const;
  const run = (origin: object) => { void owner.write(keep, undefined, origin); };
  const host = document.createElement("div");
  document.body.append(host);
  const primary = () => host.querySelector<HTMLButtonElement>('[aria-label="Trial"] button')!;
  const other = () => host.querySelector<HTMLButtonElement>('[aria-label="Another trial"] button')!;
  const feedback = (button: HTMLButtonElement) => (button.getAttribute("aria-describedby") ?? "").split(" ")
    .map(id => document.getElementById(id)?.textContent).join(" ");
  const refused = domPublication(host, () => !!primary() && feedback(primary()).includes("Could not save Home"));
  try {
    await owner.write(keep);
    act(() => render(<><section aria-label="Trial"><HomeWriteButton model={f.model} kind="keep" run={run} /></section>
      <section aria-label="Another trial"><HomeWriteButton model={f.model} kind="keep" run={run} /></section></>, host));
    act(() => primary().click());
    expect(primary().getAttribute("aria-busy")).toBe("true");
    act(() => other().click());
    expect(write).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    release(unavailable);
    await refused.promise;
    expect(primary().getAttribute("aria-busy")).toBeNull();
    expect(feedback(other())).not.toContain("Could not save Home");
    expect(write).toHaveBeenCalledOnce();
  } finally { refused.dispose(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});
