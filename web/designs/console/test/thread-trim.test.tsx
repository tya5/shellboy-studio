// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import type { AppModel } from "../../../ui-core/src";
import type { ThreadExportOutcome } from "../../../data/src/thread-export";
import { domPublication } from "../../../test-support/dom-publication";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
import { guideDestinationKey } from "../../../ui-core/src/guide-sources";
import { translator } from "../../../ui-core/src/i18n";
import { ThreadTrim, TrimExtractionDisclosure } from "../screens/ThreadTrim";
import { WorkSheet, WorkSheetRetiringRegion } from "../system/components/WorkSheet";

it.each([true, false])("retiring the confirmation respects focus ownership: %s", async ownsFocus => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const paint = (visible: boolean, pending: boolean) => act(async () => render(<OverlayHost>
    <WorkSheet open title="Trim" role="alertdialog" close={{ label: "Cancel", placement: "compact-footer", focus: "initial" }}
      onClose={() => {}} getReturnFocusTarget={() => null} confirmation={{ label: "Trim now", visible, pending, activate }}>
      <button>Other action</button>
    </WorkSheet>
  </OverlayHost>, host));
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
    .find(b => b.textContent?.trim() === label)!;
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

it.each(["ask", "picker", "other"] as const)("hands off retiring extraction focus only when owned: %s", async cause => {
  const host = document.body.appendChild(document.createElement("div"));
  const accepted = vi.fn();
  function Sheet({ valid }: { valid: boolean }) {
    const [open, setOpen] = useState(false);
    const [sent, setSent] = useState(false);
    return <OverlayHost><WorkSheet open title="Trim" close={{ label: "Cancel", placement: "compact-footer", focus: "initial" }}
      onClose={() => {}} getReturnFocusTarget={() => null}>
      <button>Outside disclosure</button>
      <WorkSheetRetiringRegion visible={valid && !sent}>
        <TrimExtractionDisclosure t={t} open={open} setOpen={setOpen} rows={[docs]} qualified={[docs]}
          onAsk={(source, key) => { accepted(source, key); setSent(true); }} />
      </WorkSheetRetiringRegion>
    </WorkSheet></OverlayHost>;
  }
  const paint = (valid: boolean) => act(async () => render(<Sheet valid={valid} />, host));
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
    .find(b => b.textContent?.trim() === label)!;
  try {
    await paint(true);
    const opener = button(t("thread.trimExtract"));
    opener.focus();
    await act(async () => opener.click());
    const picker = document.querySelector<HTMLSelectElement>('dialog[open] select')!;
    const cancel = button("Cancel");
    const other = button("Outside disclosure");
    expect(document.activeElement).toBe(picker);
    if (cause === "ask") {
      await act(async () => {
        picker.value = guideDestinationKey(docs);
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const ask = button(t("thread.trimAsk"));
      ask.focus();
      await act(async () => ask.click());
      expect(accepted).toHaveBeenCalledExactlyOnceWith(docs, guideDestinationKey(docs));
    } else {
      if (cause === "other") other.focus();
      await paint(false);
      expect(accepted).not.toHaveBeenCalled();
    }
    expect(picker.closest("[hidden]")).not.toBeNull();
    expect(document.activeElement).toBe(cause === "other" ? other : cancel);
  } finally {
    await act(async () => render(null, host));
    host.remove();
  }
});

it.each(["saved", "handedOff", "cancelled", "failed", "retired"] as const)("keeps Trim independent of export settlement: %s", async outcome => {
  const host = document.body.appendChild(document.createElement("div"));
  let settle!: (result: ThreadExportOutcome) => void;
  const held = new Promise<ThreadExportOutcome>(resolve => { settle = resolve; });
  const run = vi.fn<NonNullable<Parameters<typeof ThreadTrim>[0]["runExport"]>>(() => held);
  const preview = { sourceIds: ["original"], marker: "reviewed", logicalBytes: 12, summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0 };
  const confirm = vi.fn(async () => ({ ok: true, value: { gcJobId: "job" } }));
  const owner = signal({ state: "connected", info: { instance_id: "owner", operation_epoch: "epoch" } });
  const model = {
    selectedId: signal("thread"), route: signal({ view: "conversation" }), t: signal(t),
    data: { owner, trimReviewChange: signal({}) }, guideSources: { owner: () => owner.value.info.instance_id },
    ops: { previewThreadTrim: async () => ({ ok: true, value: preview }), confirmThreadTrim: confirm },
  } as unknown as AppModel;
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(b => b.textContent?.trim() === label);
  const trim = () => button(t("thread.trimConfirm"));
  const exporter = () => button(t("thread.trimExport"));
  const show = domPublication(host, () => !!trim() && !!exporter());
  try {
    act(() => render(<OverlayHost><ThreadTrim model={model} threadId="thread" instance="owner" onClose={() => {}}
      getReturnFocusTarget={() => null} runExport={run} /></OverlayHost>, host));
    await show.promise;
    const action = exporter()!;
    const confirmation = trim()!;
    const pending = domPublication(host, () => confirmation.getAttribute("aria-disabled") === "true");
    act(() => { action.focus(); action.click(); });
    await pending.promise;
    const [target, abort] = run.mock.calls[0]!;
    expect(target).toEqual({ instance: "owner", epoch: "epoch", thread_id: "thread" });
    expect(trim()).toBe(confirmation);
    expect(document.activeElement).toBe(action);
    act(() => confirmation.click());
    expect(confirm).not.toHaveBeenCalled();
    if (outcome === "retired") {
      act(() => { owner.value = { state: "connected", info: { instance_id: "different", operation_epoch: "new" } }; });
      expect(abort.aborted).toBe(true);
      settle("saved");
      await held;
      expect(host.textContent).not.toContain(t("thread.trimExport.saved"));
      act(() => confirmation.click());
      expect(confirm).not.toHaveBeenCalled();
    } else {
      const published = domPublication(host, () => confirmation.getAttribute("aria-disabled") !== "true");
      settle(outcome);
      await published.promise;
      expect(confirm).not.toHaveBeenCalled();
      if (outcome === "failed") expect(host.querySelector('[role="alert"]')).not.toBeNull();
      if (outcome === "saved" || outcome === "handedOff") expect(host.textContent).toContain(t(`thread.trimExport.${outcome}`));
      if (outcome !== "saved") expect(host.textContent).not.toContain(t("thread.trimExport.saved"));
      act(() => confirmation.click());
      expect(confirm).toHaveBeenCalledWith(preview, expect.objectContaining({ selectedInstance: "owner" }));
    }
  } finally {
    show.dispose();
    act(() => render(null, host));
    host.remove();
  }
});
