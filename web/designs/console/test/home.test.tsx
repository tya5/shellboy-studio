// @vitest-environment happy-dom

import { render } from "preact";
import { describe, expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { Home, type HomeSource } from "../screens/Home";
import { homeSources, question } from "./home-fixture";

function mount() {
  const host = document.createElement("div");
  const t = translator("ja");
  return { host, t, paint: (sources: Parameters<typeof Home>[0]["sources"]) =>
    render(<Home title="今日の確認" language="ja" t={t} sources={sources} />, host),
    section: (title: string) => host.querySelector<HTMLElement>(`section[aria-label='${title}']`)! };
}

describe("Home presentation", () => {
  it("keeps source order, accepted lower bounds, and real destinations", () => {
    const { host, t, paint, section } = mount();
    const open = vi.fn(), refresh = vi.fn(), inbox = vi.fn();
    const [questions, schedule, usage] = homeSources(undefined, open, refresh);
    paint([usage]);
    expect(host.querySelectorAll("section")).toHaveLength(1);
    paint([schedule, questions]);
    expect([...host.querySelectorAll("section")].map(el => el.getAttribute("aria-label"))).toEqual([schedule.title, questions.title]);
    paint([questions, schedule, usage]);
    const request = section(questions.title).querySelector("a[href='#/inbox/request/lunch']")!;
    expect(request.textContent).toContain(question);
    expect(request.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(t("status.awaiting"));
    expect(section(questions.title).textContent).not.toContain("2+");
    expect(section(questions.title).querySelector("button")).toBeNull();
    paint([{ ...questions, more: { hidden: "unknown", open: inbox } }, schedule, usage]);
    expect(section(questions.title).textContent).toContain("2+");
    const continuation = [...section(questions.title).querySelectorAll("button")].find(button => button.textContent === t("section.showMore"));
    continuation!.click();
    expect(inbox).toHaveBeenCalledOnce();
    section(schedule.title).querySelector<HTMLButtonElement>("button")!.click();
    expect(open).toHaveBeenCalledOnce();
    const metrics = section(usage.title);
    expect(metrics.textContent).toContain(t("usage.minimum", { value: "42,800" }));
    expect(metrics.textContent).toContain(t("analytics.noValue"));
    const instant = usage.totals.asOf.iso;
    const asOf = metrics.querySelector(`time[datetime="${instant}"]`)!;
    expect(asOf.textContent).toBe(new Date(instant).toLocaleTimeString("ja", { hour: "2-digit", minute: "2-digit" }));
    expect(metrics.querySelector("a")).toBeNull();
    const action = metrics.querySelector<HTMLButtonElement>(`button[aria-label="${usage.refresh.label}"]`)!;
    expect(action.textContent).toBe("");
    action.click();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each(["loading", "empty", "partial", "stale", "failed"] as const)(
    "shows the named %s outcome only for the affected source", state => {
      const { host, t, paint, section } = mount();
      const retry = vi.fn();
      const original = homeSources(retry);
      for (const source of original) {
        const pending: HomeSource = state === "stale" ? { ...source, state }
          : source.kind === "usage" ? { ...source, state, totals: undefined }
          : { ...source, state, rows: [], count: undefined };
        const others = original.filter(item => item.kind !== source.kind);
        paint([pending, others[0]!, others[1]!]);
        const card = section(source.title);
        const label = { loading: "common.loading", empty: "panel.emptyList", partial: "panel.partial", stale: "activity.refreshFailed", failed: "section.readFailed" } as const;
        expect(card.textContent).toContain(t(label[state]));
        expect(card.textContent!.includes(source.kind === "usage" ? "入力トークン" : source.rows[0]!.title)).toBe(state === "stale");
        expect(host.querySelectorAll("section")).toHaveLength(3);
        for (const other of others) expect(section(other.title).textContent).toContain(other.kind === "usage" ? "入力トークン" : other.rows[0]!.title);
        if (state === "failed" || state === "stale") {
          const button = [...card.querySelectorAll("button")].find(item => item.textContent === t("action.retry"));
          expect(button).toBeDefined();
          button!.click();
        }
      }
      expect(retry).toHaveBeenCalledTimes(state === "failed" || state === "stale" ? 3 : 0);
    });
});
