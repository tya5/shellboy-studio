// @vitest-environment happy-dom
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { OpError, StudioStorageTotals } from "../../../data/src";
import { formatBytes, translator } from "../../../ui-core/src";
import { GuideSourcesView } from "../screens/GuideRegistrationContent";
import { StudioStorageView } from "../screens/StudioStorageView";
import { type GuideSourcesState, guideCanSave, initGuideSources, transitionGuideSources } from "../screens/guide-registration-state";
import { initStudioStorage, studioStorageReturnToOpener, transitionStudioStorage, type StudioStorageState } from "../screens/studio-storage-state";
import { OverlayHost } from "../system/components/OverlayHost";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");
const nothing = () => {};
const noFocus = () => null;
const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find(node => (node.querySelector(".panel-list-title")?.textContent ?? buttonAccessibleName(node)) === label);
const dialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>("dialog[open]")!;
const name = (node: Element) => document.getElementById(node.getAttribute("aria-labelledby")!)?.textContent;
const refusal = (code: string, message: string): OpError => ({ kind: "bridge", code, diagnosticText: message });
function mount(check: (host: HTMLElement, show: (node: ComponentChildren) => void) => void) {
  const host = document.body.appendChild(document.createElement("div"));
  try { check(host, node => act(() => render(<OverlayHost>{node}</OverlayHost>, host))); }
  finally { act(() => render(null, host)); host.remove(); }
}

const empty = { count: 0, bytes: 0 };
const initial = { reports: empty, rescue: { count: 2, bytes: 96 }, logs: empty, guides: { count: 2, bytes: 256 } } satisfies StudioStorageTotals;
const remaining = { ...initial, rescue: { count: 1, bytes: 40 } };
const rescueButton = () => t("studioStorage.rescue");
const openStudio = () => transitionStudioStorage(initStudioStorage(), initial, { type: "connection", open: true });

it("keeps published Studio totals independent of refusal or acknowledgement and preserves the return-focus rule", () => mount((host, show) => {
  const base = openStudio();
  const draw = (state = base, totals: StudioStorageTotals | null = initial) => show(<StudioStorageView view={{ state, totals, t, language: "en" }}
    onIntent={nothing} returnFocus={noFocus} />);
  draw();
  expect(button(host, t("studioStorage.guides"))).toBeUndefined();
  expect(host.textContent).toContain(t("studioStorage.items", { count: initial.guides.count }));
  const opener = button(host, rescueButton())!;
  const selecting = transitionStudioStorage(base, initial, { type: "select", group: "rescue" });
  draw(selecting);
  expect(document.activeElement).toBe(button(dialog(host), t("core.cancel")));
  expect(dialog(host).querySelector("[data-sheet-part=facts]")?.textContent).toContain(formatBytes(initial.rescue.bytes));
  const removing = transitionStudioStorage(selecting, initial, { type: "delete" });
  draw(removing, remaining);
  const deleteButton = button(dialog(host), t("studioStorage.delete"))!;
  expect(deleteButton.getAttribute("aria-disabled")).toBe("true");
  const cancel = button(dialog(host), t("common.close"))!;
  expect(cancel.disabled).toBe(false);
  expect(cancel.hasAttribute("aria-disabled")).toBe(false);
  const description = deleteButton.getAttribute("aria-describedby")?.split(/\s+/)
    .map(id => document.getElementById(id)?.textContent).join(" ");
  expect(description).toBe(t("activity.actionPending"));
  expect(dialog(host).querySelector('[role="status"]')).toBeNull();
  const partial = transitionStudioStorage(removing, remaining, { type: "result", request: removing.deletion!, error: refusal("inventory_partially_removed", "Some items remain") });
  draw(partial, remaining);
  expect(name(dialog(host))).toBe(t("studioStorage.rescue"));
  expect(dialog(host).querySelector("[data-sheet-outcome]")?.textContent).toContain(t("studioStorage.partial"));
  expect(dialog(host).querySelector('[role="alert"]')?.textContent).toContain(t("refusal.action.studio.storage.delete"));
  expect(button(dialog(host).querySelector<HTMLElement>('[role="alert"]')!, t("action.retry"))).toBeDefined();
  const rescueRow = host.querySelector('[data-panel-row-id="rescue"]');
  expect(rescueRow?.querySelector('[data-stable-value="size"]')?.textContent).toBe(formatBytes(remaining.rescue.bytes));
  const retry = transitionStudioStorage(partial, remaining, { type: "delete" });
  const accepted = transitionStudioStorage(retry, remaining, { type: "result", request: retry.deletion! });
  draw(accepted, remaining);
  expect(dialog(host)).toBeNull();
  expect(host.querySelector('[data-panel-row-id="rescue"] [data-stable-value="size"]')?.textContent).toBe(formatBytes(remaining.rescue.bytes));
  draw(accepted, { ...remaining, rescue: empty });
  expect(opener.isConnected).toBe(false);
  draw(selecting);
  draw(transitionStudioStorage(selecting, null, { type: "connection", open: false }), null);
  expect(dialog(host)).toBeNull();
  expect(studioStorageReturnToOpener(remaining.rescue)).toBe(true);
  expect(studioStorageReturnToOpener(empty)).toBe(false);
  expect(studioStorageReturnToOpener(null)).toBe(false);
  expect(studioStorageReturnToOpener({ ...empty, reason: "unreadable" })).toBe(false);
}));

it("rejects stale Studio Storage results after reconnect or a newer list and does not reread on removal", () => {
  const first = openStudio();
  const second = transitionStudioStorage(first, initial, { type: "list" });
  expect(transitionStudioStorage(second, initial, { type: "result", request: first.list!, error: refusal("busy", "old") }).feedback).toBeUndefined();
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

it("closes while a delete runs, and a failure after close keeps its title in the page's Notice (Studio 635)", () => mount((host, show) => {
  const listed = transitionStudioStorage(openStudio(), initial, { type: "result", request: openStudio().list! });
  const pending = transitionStudioStorage(transitionStudioStorage(listed, initial, { type: "select", group: "rescue" }), initial, { type: "delete" });
  const draw = (state: StudioStorageState) => show(<StudioStorageView view={{ state, totals: initial, t, language: "en" }} onIntent={nothing} returnFocus={noFocus} />);
  draw(pending);
  expect(button(dialog(host), t("common.close"))?.getAttribute("aria-disabled")).toBeNull();
  const closed = transitionStudioStorage(pending, initial, { type: "close" });
  const failed = transitionStudioStorage(closed, initial, { type: "result", request: pending.deletion!, error: refusal("inventory_partially_removed", "Some items remain") });
  expect(failed.feedback).toEqual({ title: "studioStorage.partial", error: refusal("inventory_partially_removed", "Some items remain") });
  draw(failed);
  expect(dialog(host)).toBeNull();
  const notice = host.querySelector('.notice[role="alert"]')!;
  expect(notice.querySelector("strong")?.textContent).toBe(t("studioStorage.partial"));
  expect(notice.textContent).toContain(t("refusal.action.studio.storage.delete"));
}));

it("acts on a Storage sheet only from that sheet's own delete once another group's sheet was opened (Studio 635)", () => mount((host, show) => {
  const totals = { ...initial, logs: { count: 1, bytes: 10 } };
  const listed = transitionStudioStorage(openStudio(), totals, { type: "result", request: openStudio().list! });
  const sent = transitionStudioStorage(transitionStudioStorage(listed, totals, { type: "select", group: "rescue" }), totals, { type: "delete" });
  const reopened = transitionStudioStorage(transitionStudioStorage(sent, totals, { type: "close" }), totals, { type: "select", group: "logs" });
  const draw = (state: StudioStorageState) => show(<StudioStorageView view={{ state, totals, t, language: "en" }} onIntent={nothing} returnFocus={noFocus} />);
  draw(reopened);
  expect(button(dialog(host), t("core.cancel"))).toBeDefined();
  expect(button(dialog(host), t("studioStorage.delete"))?.getAttribute("aria-busy")).toBeNull();
  expect(transitionStudioStorage(reopened, totals, { type: "result", request: sent.deletion! }).selection).toBe(reopened.selection);
  const failed = transitionStudioStorage(reopened, totals, { type: "result", request: sent.deletion!, error: refusal("inventory_failed", "Disk busy") });
  expect(failed.failure).toBeUndefined();
  expect(failed.feedback).toEqual({ title: "studioStorage.failed", error: refusal("inventory_failed", "Disk busy") });
  draw(failed);
  expect(dialog(host).textContent).not.toContain("Disk busy");
  expect(button(dialog(host), t("studioStorage.delete"))?.hasAttribute("aria-disabled")).toBe(false);
  draw(transitionStudioStorage(failed, totals, { type: "close" }));
  expect(host.querySelector('.notice[role="alert"] strong')?.textContent).toBe(t("studioStorage.failed"));
}));

const core = "core-a";
const company = { name: "company", path: "/guides/company", readOnly: true };
const team = { name: "team", path: "/guides/team", readOnly: false };
const guideStart = initGuideSources();
const edit = () => transitionGuideSources(guideStart, core, { type: "open", editor: { kind: "add" } });

it("projects configured, read-only, editable, pending, and owner-refused Guide states", () => mount((host, show) => {
  const draw = (state = guideStart, rows = [company], readError?: string) => show(<GuideSourcesView view={{ t, state, rows, error: readError ? { kind: "invalid_response", diagnosticText: readError } : undefined, canBrowse: false, confirmed: !readError, disconnected: false, loading: false }} onIntent={nothing} returnFocus={noFocus} />);
  draw();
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
  expect(host.querySelector('[data-setting-id="guide.sources"] .notice[role="alert"]')).not.toBeNull();
  expect([button(dialog(host), t("threadSettings.save"))?.getAttribute("aria-disabled"), button(dialog(host), t("threadSettings.save"))?.getAttribute("aria-busy")]).toEqual(["true", "true"]);
  const refused = transitionGuideSources(pending, core, { type: "result", request: pending.request!,
    result: { ok: false, error: { kind: "owner", code: "target_unavailable", diagnosticText: "Docs folder is unavailable" } } });
  draw(refused);
  expect(dialog(host).textContent).toContain(t("refusal.code.target_unavailable"));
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
  expect(mismatch.error).toEqual({ changed: true, action: "remove", editor: remove.editor });
});

it("closes while a Guide submission runs; its failure after close shows in the Guides section (Studio 635)", () => mount((host, show) => {
  const draw = (state: GuideSourcesState) => show(<GuideSourcesView view={{ t, state, rows: [company, team], canBrowse: false, confirmed: true, disconnected: false, loading: false }} onIntent={nothing} returnFocus={noFocus} />);
  const pending = transitionGuideSources(transitionGuideSources(guideStart, core, { type: "open", editor: { kind: "remove", source: team } }), core, { type: "save" });
  draw(pending);
  expect(button(dialog(host), t("common.close"))?.getAttribute("aria-disabled")).toBeNull();
  const closed = transitionGuideSources(pending, core, { type: "close" });
  expect(closed.editor).toBeUndefined();
  expect(closed.request).toEqual(pending.request);
  const failed = transitionGuideSources(closed, core, { type: "result", request: pending.request!,
    result: { ok: false, error: { kind: "owner", code: "target_unavailable", diagnosticText: "Docs folder is unavailable" } } });
  draw(failed);
  expect(dialog(host)).toBeNull();
  expect(host.querySelector('.notice[role="alert"]')?.textContent).toBe(t("refusal.code.target_unavailable"));
  draw(transitionGuideSources(failed, core, { type: "open", editor: { kind: "add" } }));
  expect(host.querySelector('.notice[role="alert"]')).toBeNull();
}));

it("acts on a Guide sheet only from that sheet's own submission once another sheet was opened (Studio 635)", () => mount((host, show) => {
  const draw = (state: GuideSourcesState) => show(<GuideSourcesView view={{ t, state, rows: [company, team], canBrowse: false, confirmed: true, disconnected: false, loading: false }} onIntent={nothing} returnFocus={noFocus} />);
  const sent = transitionGuideSources(transitionGuideSources(edit(), core, { type: "path", value: team.path }), core, { type: "save" });
  const reopened = transitionGuideSources(transitionGuideSources(sent, core, { type: "close" }), core, { type: "open", editor: { kind: "remove", source: team } });
  draw(reopened);
  expect(button(dialog(host), t("threadSettings.cancel"))).toBeDefined();
  expect(button(dialog(host), t("guide.removeSource"))?.getAttribute("aria-busy")).toBeNull();
  const accepted = transitionGuideSources(reopened, core, { type: "result", request: sent.request!, result: { ok: true, value: { kind: "accepted" } } });
  expect(accepted.editor).toBe(reopened.editor);
  const failed = transitionGuideSources(reopened, core, { type: "result", request: sent.request!,
    result: { ok: false, error: { kind: "owner", code: "target_unavailable", diagnosticText: "Docs folder is unavailable" } } });
  draw(failed);
  expect(dialog(host).textContent).not.toContain(t("refusal.code.target_unavailable"));
  const outside = t("refusal.code.target_unavailable");
  expect(host.querySelector('[data-setting-id="guide.sources"] .notice[role="alert"]')?.textContent).toBe(outside);
  draw(transitionGuideSources(failed, core, { type: "close" }));
  expect(host.querySelector('.notice[role="alert"]')?.textContent).toBe(outside);
}));

it("renders the published storage count compactly without changing the byte amount", () => mount((host, show) => {
  const large = { count: 12_345, bytes: 256 };
  const draw = (totals: StudioStorageTotals | null) => show(<StudioStorageView view={{ state: openStudio(), totals, t, language: "en" }}
    onIntent={nothing} returnFocus={noFocus} />);
  draw(null);
  expect(host.textContent).toContain(t("common.notReported"));
  draw({ ...initial, guides: large });
  const count = host.querySelector('[title="12,345"]')!;
  expect(count.getAttribute("aria-label")).toBe("12,345");
  expect(count.closest("[data-storage-row]")?.querySelector('[data-stable-value="size"]')?.textContent).toBe(formatBytes(large.bytes));
  expect(count.parentElement?.textContent).toBe(t("studioStorage.items", { count: "12.3K" }));
}));

it("retires an interrupted removal without a sheet error or a late receipt", () => {
  const opened = transitionGuideSources(guideStart, core, { type: "open", editor: { kind: "remove", source: team } });
  const pending = transitionGuideSources(opened, core, { type: "save" });
  const interrupted = transitionGuideSources(pending, undefined, { type: "interrupted", message: "Unconfirmed" });
  expect(interrupted).toMatchObject({ editor: undefined, request: undefined, error: undefined });
  expect(transitionGuideSources(interrupted, core, { type: "result", request: pending.request!,
    result: { ok: false, error: { kind: "owner", code: "invalid_argument", diagnosticText: "Late answer" } } })).toBe(interrupted);
});
