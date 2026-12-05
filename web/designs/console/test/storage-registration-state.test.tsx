// @vitest-environment happy-dom
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { OpError, StudioStorageTotals } from "../../../data/src";
import { formatBytes, translator } from "../../../ui-core/src";
import { GuideRegistrationContent, GuideServeContent, GuideSourcesView } from "../screens/GuideRegistrationContent";
import { ManagedAttachmentStorageView } from "../screens/ManagedAttachmentStorageView";
import { StudioStorageView } from "../screens/StudioStorageView";
import { guideCanSave, initGuideSources, transitionGuideServe, transitionGuideSources } from "../screens/guide-registration-state";
import { initManagedStorage, transitionManagedStorage, type ManagedFacts } from "../screens/managed-attachment-state";
import { initStudioStorage, studioStorageReturnToOpener, transitionStudioStorage } from "../screens/studio-storage-state";
import { OverlayHost } from "../system/components/OverlayHost";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");
const nothing = () => {};
const noFocus = () => null;
const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label);
const dialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>("dialog[open]")!;
const name = (node: Element) => document.getElementById(node.getAttribute("aria-labelledby")!)?.textContent;
const refusal = (code: string, message: string): OpError => ({ kind: "bridge", code, message });
function mount(check: (host: HTMLElement, show: (node: ComponentChildren) => void) => void) {
  const host = document.body.appendChild(document.createElement("div"));
  try { check(host, node => act(() => render(<OverlayHost>{node}</OverlayHost>, host))); }
  finally { act(() => render(null, host)); host.remove(); }
}

const managed = { instance: "core-a", allowed: true, bytes: 8192, loading: false } satisfies ManagedFacts;
it("renders Core's managed bytes, confirmation, and actionable failure hints from facts", () => mount((host, show) => {
  const selected = transitionManagedStorage(initManagedStorage(), managed, { type: "select" });
  const draw = (state = selected, facts: ManagedFacts = managed) => show(<ManagedAttachmentStorageView view={{ state, facts, t }}
    onIntent={nothing} description="reclaim-intent" returnFocus={noFocus} />);
  draw();
  expect(host.textContent).toContain(formatBytes(8192));
  expect(dialog(host).getAttribute("role")).toBe("alertdialog");
  expect(document.activeElement).toBe(button(dialog(host), t("thread.deleteCancel")));
  const report = { instance: managed.instance, count: 1, refusals: ["a1: Core could not reclaim this file"], deferred: true, truncated: true };
  draw({ ...initManagedStorage(), report }, { ...managed, bytes: 4096 });
  expect(dialog(host)).toBeNull();
  expect(host.textContent).toContain(formatBytes(4096));
  expect(host.textContent).toContain(report.refusals[0]);
  expect(host.textContent).toContain(t("storage.reclaimDeferred"));
  expect(host.textContent).toContain(t("storage.reclaimTruncated"));
  draw({ ...initManagedStorage(), report }, { ...managed, allowed: false, instance: "core-b" });
  expect(host.textContent).not.toContain(report.refusals[0]);
  expect(button(host, t("storage.reclaimNow"))).toBeUndefined();
}));

it("qualifies managed reclaim by exact selected owner and accepts only the submitted result", () => {
  const start = initManagedStorage();
  expect(transitionManagedStorage(start, managed, { type: "reclaim" }).request).toBeUndefined();
  const selected = transitionManagedStorage(start, managed, { type: "select" });
  const other = { ...managed, instance: "core-b" };
  expect(transitionManagedStorage(selected, other, { type: "reclaim" }).request).toBeUndefined();
  const first = transitionManagedStorage(selected, managed, { type: "reclaim" });
  expect(first.request?.instance).toBe(managed.instance);
  expect(transitionManagedStorage(first, managed, { type: "close" }).selected).toBe(managed.instance);
  const event = { type: "result", request: first.request!, result: { ok: true, value: {
    managed_failure_count: 1, managed_failures: [["a1", "kept"], [2, "not a record"]], deferred: true,
  } } } as const;
  expect(transitionManagedStorage(first, other, event).report).toBeUndefined();
  const done = transitionManagedStorage(first, managed, event);
  expect(done.request).toBeUndefined();
  expect(done.selected).toBeUndefined();
  expect(done.report).toMatchObject({ refusals: ["a1: kept"], deferred: true });
  const next = transitionManagedStorage(transitionManagedStorage(done, managed, { type: "select" }), managed, { type: "reclaim" });
  const stale = transitionManagedStorage(next, managed, event);
  expect(stale.request).toEqual(next.request);
  expect(stale.report).toBeUndefined();
});

const empty = { count: 0, bytes: 0 };
const initial = { reports: empty, rescue: { count: 2, bytes: 96 }, logs: empty, guides: { count: 2, bytes: 256 } } satisfies StudioStorageTotals;
const remaining = { ...initial, rescue: { count: 1, bytes: 40 } };
const rescueButton = () => t("studioStorage.deleteGroup", { group: t("studioStorage.rescue") });
const amount = (total: { count: number; bytes: number }) => t("studioStorage.amount", { count: total.count, size: formatBytes(total.bytes) });
const openStudio = () => transitionStudioStorage(initStudioStorage(), initial, { type: "connection", open: true });

it("keeps published Studio totals independent of refusal or acknowledgement and preserves the return-focus rule", () => mount((host, show) => {
  const base = openStudio();
  const draw = (state = base, totals: StudioStorageTotals | null = initial) => show(<StudioStorageView view={{ state, totals, t }}
    onIntent={nothing} returnFocus={noFocus} />);
  draw();
  expect(button(host, t("studioStorage.deleteGroup", { group: t("studioStorage.guides") }))).toBeUndefined();
  expect(host.textContent).toContain(amount(initial.guides));
  const opener = button(host, rescueButton())!;
  const selecting = transitionStudioStorage(base, initial, { type: "select", group: "rescue" });
  draw(selecting);
  expect(document.activeElement).toBe(button(dialog(host), t("core.cancel")));
  expect(dialog(host).textContent).toContain(amount(initial.rescue));
  const removing = transitionStudioStorage(selecting, initial, { type: "delete" });
  expect(removing.deletion?.group).toBe("rescue");
  draw(removing, remaining);
  expect(button(dialog(host), t("studioStorage.delete"))?.getAttribute("aria-disabled")).toBe("true");
  const partial = transitionStudioStorage(removing, remaining, { type: "result", request: removing.deletion!, error: refusal("inventory_partially_removed", "Some items remain") });
  draw(partial, remaining);
  expect(name(dialog(host))).toBe(t("studioStorage.partial"));
  expect(dialog(host).querySelector('[role="alert"]')?.textContent).toContain("Some items remain");
  expect(button(dialog(host), t("studioStorage.retry"))).toBeDefined();
  expect(host.textContent).toContain(amount(remaining.rescue));
  const retry = transitionStudioStorage(partial, remaining, { type: "delete" });
  const accepted = transitionStudioStorage(retry, remaining, { type: "result", request: retry.deletion! });
  draw(accepted, remaining);
  expect(dialog(host)).toBeNull();
  expect(host.textContent).toContain(amount(remaining.rescue));
  draw(accepted, { ...remaining, rescue: empty });
  expect(opener.getAttribute("aria-disabled")).toBe("true");
  draw(selecting);
  draw(transitionStudioStorage(selecting, null, { type: "connection", open: false }), null);
  expect(dialog(host)).toBeNull();
  expect(studioStorageReturnToOpener(remaining.rescue)).toBe(true);
  expect(studioStorageReturnToOpener(empty)).toBe(true);
  expect(studioStorageReturnToOpener(null)).toBe(false);
  expect(studioStorageReturnToOpener({ ...empty, reason: "unreadable" })).toBe(false);
}));

it("rejects stale Studio Storage results after reconnect or a newer list and does not reread on removal", () => {
  const first = openStudio();
  const second = transitionStudioStorage(first, initial, { type: "list" });
  expect(transitionStudioStorage(second, initial, { type: "result", request: first.list!, error: refusal("busy", "old") }).feedback).toBe("");
  const listed = transitionStudioStorage(second, initial, { type: "result", request: second.list! });
  const selected = transitionStudioStorage(listed, initial, { type: "select", group: "rescue" });
  const pending = transitionStudioStorage(selected, initial, { type: "delete" });
  const disconnected = transitionStudioStorage(pending, null, { type: "connection", open: false });
  const reconnected = transitionStudioStorage(disconnected, remaining, { type: "connection", open: true });
  const late = transitionStudioStorage(reconnected, remaining, { type: "result", request: pending.deletion!, error: refusal("inventory_failed", "old") });
  expect(late.failure).toBeUndefined();
  expect(late.selection).toBeUndefined();
  expect(late.list).toEqual(reconnected.list);
  expect(transitionStudioStorage(pending, remaining, { type: "result", request: pending.deletion! }).list).toBeUndefined();
});

const core = "core-a";
const company = { name: "company", path: "/guides/company", readOnly: true };
const team = { name: "team", path: "/guides/team", readOnly: false };
const guideStart = initGuideSources(core);
const edit = () => transitionGuideSources(guideStart, core, { type: "open", editor: { kind: "add" } });

it("projects configured, read-only, editable, pending, and owner-refused Guide states", () => mount((host, show) => {
  const draw = (state = guideStart, rows = [company], readError?: string) => show(<GuideRegistrationContent
    view={{ t, collapsed: false, paths: ["/configured/AGENTS.md"], preference: { enabled: true, busy: true }, canSetGuideEnabled: true }} onToggle={nothing}
    serve={<GuideServeContent view={{ t, line: "shellboy serve --guide" }} />}
    sources={<GuideSourcesView view={{ t, state, rows, readError, canBrowse: false }} onIntent={nothing} returnFocus={noFocus} />} />);
  draw();
  expect(host.textContent).toContain("/configured/AGENTS.md");
  expect(host.textContent).toContain("shellboy serve --guide");
  expect(button(host, t("guide.disable"))?.getAttribute("aria-disabled")).toBe("true");
  expect(host.textContent).toContain(t("guide.configOwned"));
  expect(button(host, t("guide.removeSource"))).toBeUndefined();
  draw(edit());
  expect(dialog(host).textContent).toContain(t("guide.manualPath"));
  expect(button(dialog(host), t("picker.browse"))).toBeUndefined();
  expect(button(dialog(host), t("threadSettings.save"))?.disabled).toBe(true);
  const draft = transitionGuideSources(edit(), core, { type: "path", value: team.path });
  const pending = transitionGuideSources(draft, core, { type: "save" });
  draw(pending, [company], "Registry read failed");
  expect(host.textContent).toContain(company.path);
  expect(host.textContent).toContain("Registry read failed");
  expect(button(dialog(host), t("threadSettings.save"))?.disabled).toBe(true);
  const refused = transitionGuideSources(pending, core, { type: "result", request: pending.request!,
    result: { ok: false, error: { kind: "owner", code: "target_unavailable", message: "Docs folder is unavailable" } } });
  draw(refused);
  expect(dialog(host).textContent).toContain("Docs folder is unavailable");
  expect(dialog(host).querySelector("input")?.value).toBe(team.path);
  expect(button(dialog(host), t("threadSettings.save"))?.disabled).toBe(false);
  const accepted = transitionGuideSources(pending, core, { type: "result", request: pending.request!, result: { ok: true, value: { kind: "accepted" } } });
  draw(accepted);
  expect(dialog(host)).toBeNull();
  expect(host.textContent).not.toContain(team.path);
  draw(accepted, [company, team]);
  expect(host.textContent).toContain(team.path);
}));

it("keeps picked Guide paths local until Save and qualifies add/remove receipts", () => {
  const picked = transitionGuideSources(edit(), core, { type: "path", value: "/guides/team/" });
  expect(picked.name).toBe("team");
  expect(picked.request).toBeUndefined();
  const named = transitionGuideSources(picked, core, { type: "name", value: "  Engineering  " });
  const moved = transitionGuideSources(named, core, { type: "path", value: "C:\\guides\\work" });
  const add = transitionGuideSources(moved, core, { type: "save" });
  expect(add.request?.submission).toEqual({ kind: "add", name: "Engineering", path: "C:\\guides\\work" });
  expect(guideCanSave(add)).toBe(false);
  const accepted = { type: "result", request: add.request!, result: { ok: true, value: { kind: "accepted" } } } as const;
  expect(transitionGuideSources(add, "other", accepted).editor?.kind).toBe("add");
  expect(transitionGuideSources(add, core, accepted).editor).toBeUndefined();
  const remove = transitionGuideSources(transitionGuideSources(add, core, accepted), core, { type: "open", editor: { kind: "remove", source: team } });
  const pending = transitionGuideSources(remove, core, { type: "save" });
  expect(pending.request?.submission).toEqual({ kind: "remove", source: team });
  expect(transitionGuideSources(pending, core, accepted).request).toEqual(pending.request);
  const mismatch = transitionGuideSources(pending, core, { type: "result", request: pending.request!, result: { ok: true, value: { kind: "changed" } } });
  expect(mismatch.editor).toEqual(remove.editor);
  expect(mismatch.error).toEqual({ changed: true });
});

it("publishes an attached serve line only for a current request and matching owner", () => {
  const lookup = transitionGuideServe({ sequence: 0 }, { type: "read", instance: core });
  const retired = transitionGuideServe(lookup, { type: "retire" });
  const next = transitionGuideServe(retired, { type: "read", instance: "core-b" });
  const old = { type: "result", request: lookup.request!, value: { instance: core, line: "old" } } as const;
  expect(transitionGuideServe(retired, old).line).toBeUndefined();
  expect(transitionGuideServe(next, old).request).toEqual(next.request);
  expect(transitionGuideServe(next, { ...old, request: next.request! }).line).toBeUndefined();
  expect(transitionGuideServe(next, { type: "result", request: next.request!, value: { instance: "core-b", line: "current" } }).line).toBe("current");
});
