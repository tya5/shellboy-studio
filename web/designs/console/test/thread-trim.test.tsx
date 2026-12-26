// @vitest-environment happy-dom
import type { ThreadTrimPreview } from "../../../data/src";
import type { TrimConfirmation, TrimExportView, TrimExtractionState, TrimReviewState } from "../../../ui-core/src/thread-trim";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
import { guideDestinationKey } from "../../../ui-core/src/guide-sources";
import { translator, type Translate } from "../../../ui-core/src/i18n";
import { ThreadTrimSheet, TrimExtractionDisclosure } from "../screens/ThreadTrim";
import { WorkSheet, WorkSheetRetiringRegion } from "../system/components/WorkSheet";
import { running } from "../system/connection-status";
import { buttonAccessibleName } from "./fixtures/accessible-name";

it.each([true, false])("retiring the confirmation respects focus ownership: %s", async ownsFocus => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const paint = (visible: boolean, pending: boolean) => act(async () => render(<OverlayHost>
    <WorkSheet t={t} open title="Trim" role="alertdialog" close={{ placement: "compact-footer", focus: "initial", cancel: { label: "Cancel" } }}
      onClose={() => {}} getReturnFocusTarget={() => null} confirmation={{ label: "Trim now", visible, state: pending ? running("Waiting") : undefined, activate }}>
      <button>Other action</button>
    </WorkSheet>
  </OverlayHost>, host));
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
    .find(b => buttonAccessibleName(b) === label)!;
  try {
    await paint(true, false);
    const cancel = button("Cancel"), confirm = button("Trim now"), other = button("Other action");
    expect(document.activeElement).toBe(cancel);
    confirm.focus();
    confirm.click();
    expect(activate).toHaveBeenCalledOnce();
    await paint(true, true);
    expect(button("Trim now")).toBe(confirm);
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirm);
    confirm.click();
    expect(activate).toHaveBeenCalledOnce();
    if (!ownsFocus) other.focus();
    await paint(false, false);
    expect(confirm.hidden).toBe(true);
    expect(document.activeElement).toBe(ownsFocus ? cancel : other);
  } finally {
    await act(async () => render(null, host));
    host.remove();
  }
});

const t = translator("en");
const docs = { name: "Notes", path: "/project/notes", readOnly: false };

it("the Extract option opens and closes the extraction, says it is expanded, and the extraction has no close of its own (Studio 640, 660)", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  function Sheet() {
    const [open, setOpen] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    return <OverlayHost><WorkSheet t={t} open title="Trim" close={{ placement: "compact-footer", focus: "initial", cancel: { label: "Cancel" } }}
      onClose={() => {}} getReturnFocusTarget={() => null}>
      <button ref={opener} aria-expanded={open} onClick={() => setOpen(!open)}>{t("sheet.trim.extractAction")}</button>
      <TrimExtractionDisclosure t={t} open={open} opener={() => opener.current} rows={[docs]} qualified={[docs]} onAsk={() => {}} />
    </WorkSheet></OverlayHost>;
  }
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(b => buttonAccessibleName(b) === label)!;
  try {
    await act(async () => render(<Sheet />, host));
    const opener = button(t("sheet.trim.extractAction"));
    opener.focus();
    await act(async () => opener.click());
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(document.querySelector('dialog[open] select'));
    expect([...document.querySelectorAll<HTMLButtonElement>('dialog[open] [data-sheet-body] button')].map(buttonAccessibleName)).not.toContain(t("common.close"));
    opener.focus();
    await act(async () => opener.click());
    expect(document.querySelector('dialog[open] select')).toBeNull();
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(opener);
  } finally {
    await act(async () => render(null, host));
    host.remove();
  }
});

it.each(["stale", "queued", "other"] as const)("the Trim sheet hands off its retiring extraction's focus to Cancel only when owned: %s", async cause => {
  const host = document.body.appendChild(document.createElement("div"));
  const preview: ThreadTrimPreview = { threadId: "thread", sourceIds: ["original"], marker: "reviewed", timeSpan: null,
    logicalBytes: 12, summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false };
  const paint = (state: TrimReviewState) => act(async () => render(<OverlayHost>
    <ThreadTrimSheet thread={{ id: "thread", title: "Thread" }} t={t} state={state} exportView={{ available: true }} confirmation={{ kind: "hidden" }}
      extracting onClose={() => {}} getReturnFocusTarget={() => null} onPreview={() => {}} onConfirm={() => {}} onExport={() => {}} onExtractToggle={() => {}}
      extraction={<TrimExtractionDisclosure t={t} open opener={() => null} rows={[docs]} qualified={[docs]} onAsk={() => {}} />} />
  </OverlayHost>, host));
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(b => buttonAccessibleName(b) === label)!;
  try {
    await paint({ kind: "ready", preview });
    const picker = document.querySelector<HTMLSelectElement>('dialog[open] select')!;
    const cancel = button(t("thread.deleteCancel"));
    const close = button(t("common.close"));
    picker.focus();
    if (cause === "other") close.focus();
    await paint(cause === "queued" ? { kind: "queued", jobId: "job" } : { kind: "stale" });
    // The retired extraction is dropped after it handed off only the focus it owned.
    expect(picker.isConnected).toBe(false);
    expect(document.activeElement).toBe(cause === "other" ? close : cancel);
    if (cause === "stale") {
      // The changed preview's sentence and the action that answers it are one Notice in the outcome slot.
      const notice = document.querySelector('dialog[open] [data-sheet-outcome="changed"] .notice')!;
      expect(notice.textContent).toContain(t("refusal.row.thread.prune.preview_stale"));
      expect([...notice.querySelectorAll("button")].map(buttonAccessibleName)).toEqual([t("thread.trimRefresh")]);
    }
  } finally {
    await act(async () => render(null, host));
    host.remove();
  }
});

it.each(["saved", "handedOff", "cancelled", "failed", "retired"] as const)("renders Trim admission directly from the review decision: %s", outcome => {
  const host = document.body.appendChild(document.createElement("div"));
  const confirm = vi.fn();
  const begin = vi.fn();
  const preview: ThreadTrimPreview = { threadId: "thread", sourceIds: ["original"], marker: "reviewed", timeSpan: null,
    logicalBytes: 12, summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false };
  const saved = "fixture: picker closed";
  const handedOff = "fixture: browser handoff";
  const translate: Translate = (key, params) => key === "thread.trimExport.saved" ? saved
    : key === "thread.trimExport.handedOff" ? handedOff : t(key, params);
  const paint = (exportView: TrimExportView, confirmation: TrimConfirmation) => act(() => render(<OverlayHost>
    <ThreadTrimSheet thread={{ id: "thread", title: "Thread" }} t={translate} state={{ kind: "ready", preview }} exportView={exportView} confirmation={confirmation}
      extracting={false} onClose={() => {}} getReturnFocusTarget={() => null} onPreview={() => {}}
      onConfirm={confirm} onExport={begin} />
  </OverlayHost>, host));
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(b => buttonAccessibleName(b) === label)!;
  try {
    paint({ available: true }, { kind: "ready", preview });
    const action = button(`${t("sheet.trim.exportAction")} ${t("sheet.trim.exportTitle")}`);
    const trim = button(t("thread.trimConfirm"));
    act(() => { action.focus(); action.click(); });
    expect(begin).toHaveBeenCalled();
    paint({ available: true, kind: "pending" }, { kind: "exportPending", preview });
    expect(button(t("thread.trimConfirm"))).toBe(trim);
    expect(document.activeElement).toBe(action);
    expect(trim.getAttribute("aria-disabled")).toBe("true");
    act(() => trim.click());
    expect(confirm).not.toHaveBeenCalled();
    if (outcome === "retired") {
      paint({ available: false }, { kind: "hidden" });
      expect(trim.hidden).toBe(true);
      expect(host.querySelector('p[role="status"]')).toBeNull();
    } else {
      paint({ available: true, kind: outcome }, { kind: "ready", preview });
      expect(confirm).not.toHaveBeenCalled();
      expect(!!host.querySelector('[role="alert"]')).toBe(outcome === "failed");
      expect(host.querySelector('p[role="status"]')?.textContent).toBe(
        outcome === "saved" ? saved : outcome === "handedOff" ? handedOff : undefined);
      act(() => trim.click());
      expect(confirm).toHaveBeenCalledWith(preview);
    }
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});

it("closes by the heading icon while its action runs; Cancel keeps its word and runs only while a sent Trim runs (Studio 640)", () => {
  const preview: ThreadTrimPreview = { threadId: "thread", sourceIds: ["original"], marker: "reviewed", timeSpan: null, logicalBytes: 0, summaries: 0, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false } as ThreadTrimPreview;
  const host = document.body.appendChild(document.createElement("div"));
  const close = vi.fn();
  const paint = (state: TrimReviewState, ask?: TrimExtractionState) => act(() => render(<OverlayHost>
    <ThreadTrimSheet thread={{ id: "thread", title: "Thread" }} t={t} state={state} ask={ask} exportView={{ available: true }} confirmation={{ kind: "confirming" }}
      extracting={false} onClose={close} getReturnFocusTarget={() => null} onPreview={() => {}} onConfirm={() => {}} onExport={() => {}} />
  </OverlayHost>, host));
  const cancelControl = () => host.querySelector<HTMLButtonElement>("dialog[open] .work-sheet-actions button")!;
  const closeControl = () => host.querySelector<HTMLButtonElement>("dialog[open] [data-sheet-head] button")!;
  try {
    const cases: [TrimReviewState, TrimExtractionState | undefined, boolean][] = [
      [{ kind: "confirming", sent: false, preview }, undefined, false],
      [{ kind: "confirming", sent: true, preview }, undefined, true],
      [{ kind: "idle" }, { kind: "sending", sent: false }, false],
      [{ kind: "idle" }, { kind: "sending", sent: true }, false],
      [{ kind: "idle" }, { kind: "awaiting", id: "ask" }, false],
    ];
    for (const [state, ask, running] of cases) {
      paint(state, ask);
      expect(buttonAccessibleName(cancelControl())).toBe(t("thread.deleteCancel"));
      expect(cancelControl().getAttribute("aria-busy")).toBe(running ? "true" : null);
      expect(buttonAccessibleName(closeControl())).toBe(t("common.close"));
      close.mockClear();
      act(() => closeControl().click());
      expect(close).toHaveBeenCalledOnce();
    }
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});
