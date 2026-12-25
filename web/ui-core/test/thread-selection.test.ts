import { expect, it } from "vitest";
import { fixtureModel } from "./fixture";

it("settles an accepted exact Delete without removing a later same-ID selection", async () => {
  const { model, data } = await fixtureModel();
  try {
    const actions = model.threadActions.peek();
    actions.startSelection();
    const session = actions.selection.peek().session;
    actions.toggleSelectedThread(session, "lead", "Lead", false);
    actions.toggleSelectedThread(session, "other", "Other", false);
    actions.reviewSelectedDelete(session, true);
    const settle = actions.captureSelectedDelete(session, ["lead", "other"]);
    expect(settle).toBeDefined();

    actions.toggleSelectedThread(session, "lead", "Lead", false);
    actions.toggleSelectedThread(session, "lead", "Lead", false);
    settle?.(true);

    actions.reviewSelectedDelete(session, true);
    expect(actions.selectedDeleteIds(session)).toEqual(["lead"]);
  } finally {
    model.dispose();
    data.stop();
  }
});

it("ends only the review opening that sent an accepted Delete and keeps a newer one over the remaining Threads", async () => {
  const { model, data } = await fixtureModel();
  try {
    const actions = model.threadActions.peek();
    actions.startSelection();
    const session = actions.selection.peek().session;
    actions.toggleSelectedThread(session, "lead", "Lead", false);
    actions.reviewSelectedDelete(session, true);
    const settle = actions.captureSelectedDelete(session, ["lead"]);
    expect(settle).toBeDefined();

    actions.reviewSelectedDelete(session, false);
    actions.toggleSelectedThread(session, "other", "Other", false);
    actions.reviewSelectedDelete(session, true);
    const newer = actions.selection.peek().reviewing;
    expect(actions.captureSelectedDelete(session, ["lead", "other"])).toBeUndefined();

    settle?.(true);
    expect(actions.selection.peek().reviewing).toBe(newer);
    expect(actions.selectedDeleteIds(session)).toEqual(["other"]);
    expect(actions.captureSelectedDelete(session, ["other"])).toBeDefined();
  } finally {
    model.dispose();
    data.stop();
  }
});
