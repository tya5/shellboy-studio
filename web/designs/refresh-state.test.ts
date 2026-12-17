// The #202 / #530 class: a refresh in flight is not a display state.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

/**
 * Tripwire for the #202 / #530 class: a refresh in flight is not a display state.
 * Every read of `.loading` or `.stale` in Studio's model and screens is listed here with the reason it
 * does not turn a refresh into a visible state. A new read fails this test: decide from the accepted page
 * through `lastAcceptedPage` (or the section's `panelReadStatus`) instead, or add a row with its reason.
 */
const READS: Record<string, readonly [count: number, reason: string]> = {
  "ui-core/src/apps.ts": [2, "busy/loading only before the first accepted page or for an explicit refresh"],
  "ui-core/src/branch-compare.ts": [1, "own `stale`: the compared path changed, not a read in flight"],
  "ui-core/src/config.ts": [6, "settings write gates bound to the read content hash (evidence for a write)"],
  "ui-core/src/headings.ts": [3, "read scheduling, not display"],
  "ui-core/src/insights.ts": [8, "read scheduling; storage evidence for destructive cleanup; bucket ranking marked stale only for other bounds or a failure"],
  "ui-core/src/instruction-layers.ts": [2, "instruction write gate bound to the read (evidence for a write)"],
  "ui-core/src/large-threads-consult.ts": [1, "own `stale`: the list changed since a manual cut, no read in flight"],
  "ui-core/src/large-threads.ts": [11, "own `stale`: the list changed since a manual cut, no read in flight"],
  "ui-core/src/model.ts": [6, "sidebar unread seeding and sender cache (not display); message body reads; reply settlement waits for an accepted page"],
  "ui-core/src/shell-activity.ts": [4, "shell output body reads and placement scheduling, not page refresh"],
  "ui-core/src/sidebar.ts": [1, "child continuation footer busy (explicit More/Retry)"],
  "ui-core/src/window.ts": [1, "message body read completeness"],
  "designs/console/screens/App.tsx": [3, "first load (`!loaded`) and the child continuation footer"],
  "designs/console/screens/Apps.tsx": [1, "first load (`!loaded`)"],
  "designs/console/screens/Awaiting.tsx": [1, "Refresh waits only for first load, an explicit Refresh or More"],
  "designs/console/screens/Branches.tsx": [1, "first load of the family"],
  "designs/console/screens/Conversation.tsx": [17, "body/output reads; first load through panelReadStatus; card membership waits for an accepted complete cut"],
  "designs/console/screens/EnrolledInbox.tsx": [2, "first load (`!loaded`)"],
  "designs/console/screens/Inbox.tsx": [4, "first load (`!loaded`)"],
  "designs/console/screens/Instructions.tsx": [1, "instruction write gate (evidence for a write)"],
  "designs/console/screens/LargeThreads.tsx": [2, "own `stale`: the list changed since a manual cut"],
  "designs/console/screens/OwnerSwitch.tsx": [2, "approved RemoteThreadList Reload blocker; first load (`!loaded`)"],
  "designs/console/screens/Resources.tsx": [6, "first load (no read time) and Retry after a failure"],
  "designs/console/screens/RollingOverview.tsx": [2, "bucket ranking for other bounds or after a failure"],
  "designs/console/screens/SettingsConfig.tsx": [1, "first load (no facts)"],
  "designs/console/screens/SettingsView.tsx": [2, "first load (no facts)"],
  "designs/console/screens/StorageActions.tsx": [1, "catalogue first load"],
  "designs/console/screens/panel-read.ts": [2, "the shared section owner: loading only before the first accepted page"],
  "designs/console/screens/settings-share-state.ts": [2, "settings import write gate bound to the read content hash"],
  "designs/console/system/components/ChildrenChip/index.tsx": [1, "receives first load only"],
  "designs/console/system/components/FilterMenu/index.tsx": [2, "explicit More guard"],
  "designs/console/system/components/ModelPicker/ConnectionModelBinding.tsx": [1, "model catalogue first load"],
  "designs/console/system/components/ModelPicker/index.tsx": [1, "model catalogue first load"],
  "designs/console/system/section/Section.tsx": [2, "explicit continuation pending label"],
};

const web = resolve(import.meta.dirname, "..");

function readsIn(path: string): number {
  const source = readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""');
  return (source.match(/[\w)\]?]\.(?:loading|stale)\b/g) ?? []).length;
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
  const listed = Object.fromEntries(Object.entries(READS).map(([file, [count]]) => [file, count]));
  expect(found).toEqual(listed);
});
