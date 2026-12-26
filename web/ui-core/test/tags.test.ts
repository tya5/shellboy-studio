import { describe, expect, it } from "vitest";
import { checkTag } from "../src";
import { fixtureModel } from "./fixture";
import { settle } from "../../data/test/harness";

describe("single-Thread tag editing", () => {
  it("validates the owner tag rule", () => {
    expect(checkTag(" bug hunt ")).toEqual({ ok: true, tag: "bug hunt" });
    expect(checkTag(" ")).toEqual({ ok: false, invalid: "empty" });
    expect(checkTag("a".repeat(129))).toEqual({ ok: false, invalid: "long" });
    expect(checkTag("x\ny")).toEqual({ ok: false, invalid: "chars" });
  });

  it("applies one Thread's tag changes without an organizer read", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.tags"] });
    try {
      model.threadActions.value.openTagsFor("lead");
      model.threadActions.value.addTag(" urgent ", model.threadActions.value.tagDraft.peek().id);
      const write = model.threadActions.value.applyTags(model.threadActions.value.tagDraft.peek().id, () => { throw new Error("no closed failure"); });
      await settle(t, db);
      await write;
      expect(t.calls("thread.tag").at(-1)?.args).toEqual({ thread_ids: ["lead"], add: ["urgent"] });
      expect(t.calls("thread.list").filter(call => (call.args as { limit?: number }).limit === 200)).toHaveLength(0);
    } finally { model.dispose(); }
  });
  it("hands a failure that arrives after the editor or the Move picker closed to its owner outside (Studio 635)", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["thread.tags", "thread.reparent"], ownerResponds: call => call.command !== "thread.tag" && call.command !== "thread.set" });
    const actions = model.threadActions.value;
    const closed: string[] = [];
    actions.openTagsFor("lead");
    const draftId = actions.tagDraft.peek().id;
    actions.addTag("urgent", draftId);
    const tagging = actions.applyTags(draftId, error => closed.push(`tag: ${error.diagnosticText}`));
    actions.openTags(false, draftId);
    await Promise.resolve();
    t.ownerError(t.calls("thread.tag").at(-1)!.id, "conflict", "tag refused");
    await tagging;
    expect(actions.tagDraft.peek().action).toMatchObject({ kind: "failed", error: { kind: "owner", code: "conflict", diagnosticText: "tag refused" } });
    actions.pickParent("lead", "Lead", undefined);
    actions.previewMove(actions.move.peek() as Extract<typeof actions.move.value, { kind: "picking" }>, "other");
    const moving = actions.confirmMove(actions.move.peek(), error => closed.push(`move: ${error.diagnosticText}`));
    await Promise.resolve();
    actions.cancelMove(actions.move.peek());
    t.ownerError(t.calls("thread.set").at(-1)!.id, "conflict", "move refused");
    await moving;
    expect(actions.move.peek()).toEqual({ kind: "idle" });
    expect(closed).toEqual(["tag: tag refused", "move: move refused"]);
  });
  it("hands a tag failure to the band when the editor was reopened for another Thread before it arrived (Studio 635)", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["thread.tags"], ownerResponds: call => call.command !== "thread.tag" });
    const actions = model.threadActions.value;
    const closed: string[] = [];
    actions.openTagsFor("lead");
    const first = actions.tagDraft.peek().id;
    actions.addTag("urgent", first);
    const tagging = actions.applyTags(first, error => closed.push(error.diagnosticText));
    actions.openTags(false, first);
    actions.openTagsFor("other");
    const reopened = actions.tagDraft.peek();
    await Promise.resolve();
    t.ownerError(t.calls("thread.tag").at(-1)!.id, "conflict", "tag refused");
    await tagging;
    expect(closed).toEqual(["tag refused"]);
    expect(actions.tagDraft.peek()).toBe(reopened);
  });
  it("hands a move failure to the band when the picker was reopened for another Thread before it arrived (Studio 635)", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["thread.reparent"], ownerResponds: call => call.command !== "thread.set" });
    const actions = model.threadActions.value;
    const closed: string[] = [];
    actions.pickParent("lead", "Lead", undefined);
    actions.previewMove(actions.move.peek() as Extract<typeof actions.move.value, { kind: "picking" }>, "other");
    const moving = actions.confirmMove(actions.move.peek(), error => closed.push(error.diagnosticText));
    await Promise.resolve();
    actions.cancelMove(actions.move.peek());
    actions.pickParent("other", "Other", undefined);
    const reopened = actions.move.peek();
    t.ownerError(t.calls("thread.set").at(-1)!.id, "conflict", "move refused");
    await moving;
    expect(closed).toEqual(["move refused"]);
    expect(actions.move.peek()).toBe(reopened);
  });
});
