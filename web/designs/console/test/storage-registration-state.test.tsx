// @vitest-environment happy-dom
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { OpError, StudioStorageTotals } from "../../../data/src";
import { formatBytes, translator } from "../../../ui-core/src";
import { GuideSourcesView } from "../screens/GuideRegistrationContent";
import { StudioStorageView } from "../screens/StudioStorageView";
import { guideCanSave, initGuideSources, transitionGuideSources } from "../screens/guide-registration-state";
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
  expect(host.textContent).toContain(t("studioStorage.items", { count: initial.guides.count }));
  const opener = button(host, rescueButton())!;
  const selecting = transitionStudioStorage(base, initial, { type: "select", group: "rescue" });
  draw(selecting);
  expect(document.activeElement).toBe(button(dialog(host), t("core.cancel")));
  expect(dialog(host).textContent).toContain(amount(initial.rescue));
  const removing = transitionStudioStorage(selecting, initial, { type: "delete" });
  draw(removing, remaining);
  const deleteButton = button(dialog(host), t("studioStorage.delete"))!;
  expect(deleteButton.getAttribute("aria-disabled")).toBe("true");
  const cancel = button(dialog(host), t("core.cancel"))!;
  expect(cancel.disabled).toBe(false);
  expect(cancel.hasAttribute("aria-disabled")).toBe(false);
  const description = deleteButton.getAttribute("aria-describedby")?.split(/\s+/)
    .map(id => document.getElementById(id)?.textContent).join(" ");
  expect(description).toBe(t("activity.actionPending"));
  expect(dialog(host).querySelector('[role="status"]')?.textContent).toBe(t("activity.actionPending"));
  const partial = transitionStudioStorage(removing, remaining, { type: "result", request: removing.deletion!, error: refusal("inventory_partially_removed", "Some items remain") });
  draw(partial, remaining);
  expect(name(dialog(host))).toBe(t("studioStorage.partial"));
  expect(dialog(host).querySelector('[role="alert"]')?.textContent).toContain("Some items remain");
  expect(button(dialog(host), t("studioStorage.retry"))).toBeDefined();
  const rescueRow = host.querySelector('[data-panel-row-id="rescue"]');
  expect(rescueRow?.textContent).toContain(t("studioStorage.items", { count: remaining.rescue.count }));
  expect(rescueRow?.querySelector('[data-stable-value="size"]')?.textContent).toBe(formatBytes(remaining.rescue.bytes));
  const retry = transitionStudioStorage(partial, remaining, { type: "delete" });
  const accepted = transitionStudioStorage(retry, remaining, { type: "result", request: retry.deletion! });
  draw(accepted, remaining);
  expect(dialog(host)).toBeNull();
  expect(host.querySelector('[data-panel-row-id="rescue"] [data-stable-value="size"]')?.textContent).toBe(formatBytes(remaining.rescue.bytes));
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
  const draw = (state = guideStart, rows = [company], readError?: string) => show(<GuideSourcesView view={{ t, state, rows, readError, canBrowse: false }} onIntent={nothing} returnFocus={noFocus} />);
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
  expect(host.textContent).toContain("Registry read failed");
  expect([button(dialog(host), t("threadSettings.save"))?.getAttribute("aria-disabled"), button(dialog(host), t("threadSettings.save"))?.getAttribute("aria-busy")]).toEqual(["true", "true"]);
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

it("renders the published storage count compactly without changing the byte amount", () => mount((host, show) => {
  const large = { count: 12_345, bytes: 256 };
  const draw = (totals: StudioStorageTotals | null) => show(<StudioStorageView view={{ state: openStudio(), totals, t }}
    onIntent={nothing} returnFocus={noFocus} />);
  draw(null);
  expect(host.textContent).toContain(t("studioStorage.unavailable"));
  draw({ ...initial, guides: large });
  const count = host.querySelector('[title="12,345"]')!;
  expect(count.getAttribute("aria-label")).toBe("12,345");
  expect(count.parentElement?.parentElement?.querySelector('[data-stable-value="size"]')?.textContent).toBe(formatBytes(large.bytes));
  expect(count.parentElement?.textContent).toBe(t("studioStorage.items", { count: "12.3K" }));
}));
