// The #202 / #530 class: a refresh in flight is not a display state.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

/**
 * Tripwire for the #202 / #530 class: a refresh in flight is not a display state.
 * Every read of `loading` or `stale` in Studio's model and screens is listed here with the reason it
 * does not turn a refresh into a visible state. A new read fails this test: decide from the accepted page
 * through `lastAcceptedPage` (or the section's `panelReadStatus`) instead, or add a row with its reason.
 *
 * What it counts: property reads (`x.loading`, `x?.stale`) and destructured reads in `const/let/var { … } =`,
 * `function f({ … })` and `({ … }) =>` patterns, including renames (`{ loading: busy }`).
 * What it does not catch: flags derived under another name (`busy`, `refreshing`, `indexBusy`,
 * `firstLoading`, `actionBusy`) and their uses; destructuring nested deeper than one brace level or
 * assigned outside those patterns; `web/data/src`, which produces these flags. Counts are per file,
 * so one added read can hide behind one removed read in the same file.
 */
const READS: Record<string, readonly [count: number, reason: string]> = {
  "ui-core/src/accepted-page.ts": [3, "the shared section owner (subjectState, readSubjectState): loading only before the first accepted page"],
  "ui-core/src/apps.ts": [4, "busy/loading only before the first accepted page or for an explicit refresh; the catalogue's `stale` and the launch spec's read activity decide only authority: a kept, unconfirmed cut or a spec read in flight holds Open and the cards in place, and runs only the failure's own Retry (Studio #679)"],
  "ui-core/src/branch-compare.ts": [1, "own `stale`: the compared path changed, not a read in flight"],
  "ui-core/src/config.ts": [2, "the snapshot publishes its lifecycle's read activity as the editor's own read flag; model picker status is `pending` only while that read runs and no cut confirmed by the current instance serves the owner, never during a hint re-read. Writes decide from the confirmed cut and Core refuses a stale hash (#532, Studio issue 676)"],
  "designs/console/screens/question-body.tsx": [2, "settled body admission and Retry or full-message action state"],
  "ui-core/src/headings.ts": [3, "read scheduling, not display"],
  "ui-core/src/home-sources.ts": [6, "Inbox first load and owning Retry; Thread/schedule requalification blocks opening without changing rows, and request activity only blocks Retry"],
  "ui-core/src/insights.ts": [7, "read scheduling; bucket ranking marked stale only for other bounds or a failure; storage cleanup decides from the last accepted read through qualifiedResource (#532)"],
  "ui-core/src/large-threads-consult.ts": [1, "own `stale`: the list changed since a manual cut, no read in flight"],
  "ui-core/src/large-threads.ts": [11, "own `stale`: the list changed since a manual cut, no read in flight"],
  "ui-core/src/history-bodies.ts": [3, "message body reads (a press during a background body read marks it asked, Studio issue 658)"],
  "ui-core/src/model.ts": [2, "reply settlement waits for an accepted page; own-send cancellation requires a non-stale Work value"],
  "ui-core/src/panel-decisions.ts": [1, "For you coverage (threadDecisions, #558 A5): humanPendingCut keeps the human list's read only before its first accepted page (#530)"],
  "ui-core/src/shell-activity.ts": [2, "shell output body reads and placement scheduling, not page refresh"],
  "ui-core/src/window.ts": [1, "message body read completeness"],
  "designs/console/screens/ArtifactPanel.tsx": [2, "First load and Retry admission, not the visibility of a settled failure"],
  "designs/console/screens/SchedulePanel.tsx": [1, "First load and Retry admission, not the visibility of a settled failure"],
  "designs/console/screens/App.tsx": [2, "first load (`!loaded`)"],
  "designs/console/screens/AppFrame.tsx": [2, "props that receive first-load flags only (`!loaded && loading`)"],
  "designs/console/screens/Apps.tsx": [1, "first load (`!loaded`)"],
  "designs/console/screens/Branches.tsx": [4, "first load and settled Retry admission; a comparison stale after loss is rescheduled (#651)"],
  "designs/console/screens/Conversation.tsx": [18, "body/output and first loads; attachment Retry is blocked while the same failure remains visible; the Inbox list read only explains a held answer action, never hides its detail (#703)"],
  "designs/console/screens/LargeThreads.tsx": [2, "own `stale`: the list changed since a manual cut, said by holding the measure actions; destructured `loading` is the explicit manual page read (hints only set `stale`)"],
  "designs/console/screens/OwnerSwitch.tsx": [2, "first load (`!loaded`)"],
  "designs/console/screens/OwnerThreadList.tsx": [4, "a child page's first load; `labels.loading` is the continuation label text and its running words (the footer follows the last accepted cut, #532)"],
  "designs/console/screens/Resources.tsx": [4, "first display and existing Index header Retry; local resource Retry takes the owning read’s running state"],
  "designs/console/screens/RollingOverview.tsx": [2, "bucket ranking for other bounds or after a failure"],
  "designs/console/screens/SettingsConfig.tsx": [1, "first load (no facts)"],
  "designs/console/screens/SettingsView.tsx": [2, "first load (no facts)"],
  "designs/console/screens/panel-read.ts": [1, "usageSectionRead: a read's `loading` counts only before its first accepted value (`!read.loaded && read.loading`), through subjectState (Studio issue 637)"],
  "designs/console/system/components/ChildrenChip/index.tsx": [1, "receives first load only"],
  "designs/console/system/components/FilterMenu/index.tsx": [2, "explicit More guard"],
  "designs/console/system/components/ThreadMovePicker/index.tsx": [1, "first load (`!loaded`)"],
  "designs/console/system/section/Section.tsx": [1, "explicit continuation pending label"],
  "designs/console/screens/GuideRegistration.tsx": [1, "passes the registry read's activity to its Section (Studio issue 684)"],
  "designs/console/screens/GuideRegistrationContent.tsx": [1, "first load with no retained results and Retry admission; a reread does not displace rows or a settled failure"],
};

const web = resolve(import.meta.dirname, "..");

const BRACES = String.raw`\{((?:[^{}]|\{[^{}]*\})*)\}`;
const DESTRUCTURING = [
  new RegExp(String.raw`(?:const|let|var)\s*` + BRACES + String.raw`\s*=`, "g"),
  new RegExp(String.raw`function\s*\w*\s*\(\s*` + BRACES, "g"),
  new RegExp(String.raw`\(\s*` + BRACES + String.raw`\s*(?::[^)]*)?\)\s*(?::[^=]*)?=>`, "g"),
];

function readsIn(path: string): number {
  const source = readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""');
  const access = (source.match(/[\w)\]?]\.(?:loading|stale)\b/g) ?? []).length;
  const destructured = DESTRUCTURING.flatMap(pattern => [...source.matchAll(pattern)])
    .reduce((n, match) => n + (match[1]!.match(/(?<![\w.$])(?:loading|stale)\b(?=\s*(?:[,:=]|$))/g) ?? []).length, 0);
  return access + destructured;
}

function scan(dir: string, out: Record<string, number>): Record<string, number> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== "test" && name !== "node_modules") scan(path, out); continue; }
    if (!/\.tsx?$/.test(name) || /\.(test|typecheck)\./.test(name)) continue;
    const count = readsIn(path);
    if (count) out[relative(web, path).split("\\").join("/")] = count;
  }
  return out;
}

it("every read of loading or stale is a listed, non-display use (#202, #530)", () => {
  const found = scan(join(web, "designs/console"), scan(join(web, "ui-core/src"), {}));
  // Inbox uses mounted read witnesses instead of counting source occurrences.
  delete found["designs/console/screens/Inbox.tsx"];
  const listed = Object.fromEntries(Object.entries(READS).map(([file, [count]]) => [file, count]));
  expect(found).toEqual(listed);
});
