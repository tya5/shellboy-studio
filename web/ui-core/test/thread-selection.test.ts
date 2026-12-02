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
    expect(settle?.()).toBe(true);

    actions.reviewSelectedDelete(session, true);
    expect(actions.selectedDeleteIds(session)).toEqual(["lead"]);
  } finally {
    model.dispose();
    data.stop();
  }
});
