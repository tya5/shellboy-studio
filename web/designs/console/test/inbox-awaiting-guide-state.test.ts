// Studio #558 step 11, third group: the Inbox and Awaiting states come from the carriers.
// Each table is the old inline rule's output (origin/main daf2b09ea9) for every input the reader can publish,
// so the move renders nothing differently.
import { expect, it } from "vitest";
import { countFromCut, ownerPageState } from "../../../ui-core/src/accepted-page";
import { inboxEmptiness } from "../screens/Inbox";

it("Awaiting you, one owner: [page, sign-in needed] -> state", () => {
  type Page = { loaded: boolean; unavailable: boolean; emptyAllowed: boolean } | undefined;
  const table: [Page, boolean, string][] = [[undefined, false, "loading"], [undefined, true, "sign-in-needed"]];
  for (const loaded of [false, true]) for (const unavailable of [false, true]) for (const emptyAllowed of [false, true]) {
    const page = { loaded, unavailable, emptyAllowed };
    table.push([page, false, unavailable ? "retained-unavailable" : !loaded ? "loading" : emptyAllowed ? "empty" : "ready"], [page, true, "sign-in-needed"]);
  }
  for (const [page, signIn, state] of table) expect([page, signIn, ownerPageState(page, signIn)]).toEqual([page, signIn, state]);
});

it("Inbox: the You section and the whole-page empty line over every accepted cut", () => {
  // PageRun publishes `complete` only with an accepted cut (`loaded`); the named readers supply no coverage.
  const cuts: readonly { readonly loaded: boolean; readonly complete?: boolean }[] = [{ loaded: false }, { loaded: true, complete: false }, { loaded: true, complete: true }];
  const sized = cuts.flatMap(cut => [0, 1].map(n => ({ cut, items: Array.from({ length: n }) })));
  const groupSets = [[], ...sized.map(group => [group]), [sized[5]!, sized[4]!]];
  let checked = 0;
  for (const human of sized) for (const directory of cuts) for (const groups of groupSets) {
    // The old inline rule (Inbox.tsx at daf2b09ea9).
    const humanEmpty = human.cut.complete === true && human.items.length === 0;
    const showHumanSection = human.items.length > 0 || human.cut.complete !== true;
    const allEmpty = humanEmpty && directory.complete === true && groups.every(({ cut, items }) => cut.complete === true && items.length === 0);
    // The new rule: the You count is model.pendingCount over the same cut.
    const next = inboxEmptiness(countFromCut(human.cut, human.items.length), { ...directory, items: [] },
      groups.map(({ cut, items }) => ({ state: cut, items })));
    expect({ human, directory, groups, humanEmpty: next.humanEmpty, showHumanSection: !next.humanEmpty, allEmpty: next.allEmpty })
      .toEqual({ human, directory, groups, humanEmpty, showHumanSection, allEmpty });
    checked++;
  }
  expect(checked).toBe(6 * 3 * 8);
});
