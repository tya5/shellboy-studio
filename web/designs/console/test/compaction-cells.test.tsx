// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { DEFAULT_WEIGHTS, translator } from "../../../ui-core/src";
import { settleCompactions } from "../../../ui-core/src/thread-compactions";
import { CompactionEffectTable } from "../screens/Analytics";
import { RecentCompactions } from "../screens/Conversation";

const at = "2026-11-07T02:24:23Z";
const reduction = {
  event_id: "summary", thread_id: "lead", kind: "automatic_reduction", at,
  state: "adopted", metrics: { summary_node_id: "summary" },
  trigger: { input_tokens: 60000, auto_at_tokens: 60000 },
  post_compaction_attempt_id: "next-attempt", post_compaction_input_tokens: 3300,
};

describe.each(["en", "ja"] as const)("compaction input cells (%s)", language => {
  const t = translator(language);
  const range = (before: string, after: string) => t("threadSettings.inputRange", { before, after });
  const unreadable = t("common.notReadable");
  it.each([
    { name: "spill has no applicable counts", row: { event_id: "spill", thread_id: "lead", kind: "spill", at, metrics: {} },
      kind: t("compact.spill"), input: "\u2014", measured: false },
    { name: "adopted reduction awaits a later measurement", row: { ...reduction, post_compaction_attempt_id: null, post_compaction_input_tokens: null },
      kind: t("compact.automatic"), input: range("60k", t("compact.notYet")), measured: false },
    { name: "adopted reduction has both measurements", row: reduction,
      kind: t("compact.automatic"), input: range("60k", "3.3k"), measured: true },
    { name: "negative trigger and fractional after are unreadable", row: { ...reduction, trigger: { input_tokens: -1 }, post_compaction_input_tokens: 3.5 },
      kind: t("compact.automatic"), input: range(unreadable, unreadable), measured: false },
    { name: "fractional trigger and negative after are unreadable", row: { ...reduction, trigger: { input_tokens: 2.5 }, post_compaction_input_tokens: -1 },
      kind: t("compact.automatic"), input: range(unreadable, unreadable), measured: false },
  ])("$name in both tables", ({ row, kind, input, measured }) => {
    const read = settleCompactions({ failed: false }, { ok: true, value: {
      items: [row], limit: 3, filters: { thread_id: "lead" }, more: false, period: null,
      coverage: { candidate_limit_reached: false },
    } });
    const host = document.createElement("div");
    const dateKey = signal("2026-11-07");
    const check = (inputColumn: string) => {
      expect(host.querySelector(`tbody td[data-label="${t("compact.kind")}"]`)?.textContent).toContain(kind);
      const cell = host.querySelector(`tbody td[data-label="${inputColumn}"]`);
      const visuallyCompact = cell?.querySelector('[aria-hidden="true"][title]');
      expect((visuallyCompact ?? cell)?.textContent).toBe(input);
      if (visuallyCompact) {
        const exactText = [...cell!.querySelectorAll('span:not([aria-hidden])')].map(node => node.textContent).join('');
        expect(exactText).toBe(range('60,000', measured ? '3,300' : t('compact.notYet')));
        expect(visuallyCompact.getAttribute('title')).toBe(exactText);
      }
      expect(Boolean(visuallyCompact)).toBe(input.startsWith('60k'));
      return cell;
    };
    try {
      act(() => render(<RecentCompactions t={t} read={read} loading={false} dateKey={dateKey} language={language} />, host));
      check(t("threadSettings.inputBeforeAfter"));
      act(() => render(<CompactionEffectTable t={t} events={read.cut?.rows ?? []} weights={DEFAULT_WEIGHTS} dateKey={dateKey} language={language} />, host));
      const cell = check(t("compact.effect"));
      expect(Boolean(cell?.querySelector('[role="img"]'))).toBe(measured);
    } finally { render(null, host); }
  });
});
