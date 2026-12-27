// @vitest-environment happy-dom
import { domPublication } from "../../../test-support/dom-publication";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import '@preact/signals';
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { flush } from '../../../data/test/harness';
import { fixtureModel, NOW, settle, usageItem, usagePage } from '../../../ui-core/test/fixture';
import { expectSectionAnatomy } from './fixtures/section-invariant';
import { App } from '../screens/App';
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { RollingOverview } from '../screens/RollingOverview';

describe('Analytics selected-bucket screen path', () => {
  it.each([false, true])('retires rows from the old selection before replacing them (first page refused: %s)', async rejectFirstPage => {
    let now = NOW;
    const { model, t, db } = await fixtureModel({ route: 'analytics', section: 'overview', settle: false, nowMs: () => now });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const { group_by, thread_id } = call.args as { group_by?: string; thread_id?: string };
      if (call.command !== 'usage.get' || (group_by !== 'thread' && group_by !== 'model')) return answer(call);
      const keys = group_by === 'thread' ? ['lead', ...Array.from({ length: 25 }, (_, i) => `thread-${i}`)]
        : Array.from({ length: 26 }, (_, i) => `model-${i}`);
      return { ok: true, result: { ...usagePage(keys.map((key, i) => usageItem(key, { count: 26 - i + (now === NOW ? 0 : 100), input: null, cached: null, output: null }))), group_by, thread_id } };
    };
    const host = document.createElement('div');
    document.body.append(host);
    try {
      model.insights.setRollingPeriod();
      await act(async () => { await settle(t, db); });
      await act(async () => { render(<RollingOverview context={{ model, scheduler: idleScheduler, designs: [], prefs: signal({ design: 'console', theme: 'light', lang: 'en', weights: { cached: 0.1, output: 5 } }), updatePrefs() {}, submitToken: async () => false }} />, host); });
      expect(model.insights.bucketDrilldown.peek()).toBeUndefined();
      expect(t.calls('usage.get').some(call => (call.args as {group_by?: string}).group_by === 'thread')).toBe(false);
      expect(host.textContent).toContain('All data for this Core');
      const next = host.querySelector<HTMLButtonElement>('button[aria-label="Previous bucket"]');
      expect(next).not.toBeNull();
      await act(async () => { next!.click(); await settle(t, db); });
      const selected = model.insights.bucketDrilldown.peek();
      expect(selected).toBeDefined();
      expect(selected?.key.bucket).toBe(model.insights.rolling.displayed.peek()?.selection?.key);
      expect(host.textContent).toContain('Threads in this hour');
      const discloseRanks = async (scope: "Threads" | "Models") => {
        const region = host.querySelector(`section[aria-label="${scope} in this hour"]`)!;
        const table = region.querySelector('tbody')!;
        expect(table.querySelectorAll("tr")).toHaveLength(25);
        const more = [...region.querySelectorAll('button')].find(button => buttonAccessibleName(button) === 'Show 1 more');
        const bounds = model.insights.bucketDrilldown.peek()!.displayed!.bounds;
        const threadReads = () => t.calls('usage.get').filter(call => {
          const { group_by, since, until } = call.args as { group_by?: string; since?: string; until?: string };
          return group_by === 'thread' && since === bounds.since && until === bounds.until;
        });
        const reads = threadReads().length;
        expect(more).toBeDefined();
        await act(async () => { more!.click(); });
        expect(table.querySelectorAll("tr")).toHaveLength(26);
        expect(table.querySelector('tr:last-child')?.textContent).toContain(scope === 'Threads' ? 'thread-24' : 'model-25');
        if (scope === 'Threads') {
          expect(reads).toBeGreaterThan(0);
          expect(threadReads()).toHaveLength(reads);
        }
      };
      await discloseRanks("Threads");
      const lastLink = [...host.querySelectorAll<HTMLAnchorElement>('tbody a')].at(-1)!;
      const section = lastLink.closest('[role=region]')!;
      lastLink.focus();
      expect(document.activeElement).toBe(lastLink);
      expect(lastLink.previousElementSibling?.textContent).toBe('1');
      expectSectionAnatomy(section, 1);
      const oldBounds = model.insights.bucketDrilldown.peek()!.displayed!.bounds.until;
      now += 60_000;
      await act(async () => { const key = model.insights.rolling.selectedKey.peek()!; model.insights.setPeriod(14); model.insights.setRollingPeriod(); model.insights.selectBucketThreads(key); await flush(); });
      expect(section.textContent).toContain('Waiting for this hour');
      expect(section.querySelectorAll('tbody tr')).toHaveLength(0);
      expect(model.insights.bucketDrilldown.peek()?.displayed).toBeUndefined();
      expect(document.activeElement).not.toBe(lastLink);
      expect(section.querySelectorAll('tbody tr')).toHaveLength(0);
      const hourly = t.calls('usage.get').filter(call => (call.args as { group_by?: string }).group_by === 'hour').at(-1)!;
      await act(async () => { db.answered.add(hourly.id); t.ok(hourly.id, usagePage([])); await flush(); });
      expect(model.insights.bucketDrilldown.peek()?.displayed).toBeUndefined();
      if (rejectFirstPage) {
        const refused = t.calls('usage.get').filter(call => (call.args as { group_by?: string }).group_by === 'thread').at(-1)!;
        await act(async () => { db.answered.add(refused.id); t.ownerError(refused.id, 'busy', 'owner refused'); await flush(); });
        expect(section.textContent).toContain("Couldn't read this.");
        expect(section.querySelectorAll('tbody tr')).toHaveLength(0);
        const retry = [...section.querySelectorAll('button')].find(button => button.textContent === 'Retry')!;
        await act(async () => { retry.click(); });
      }
      await act(async () => { await settle(t, db); });
      const replacementLastLink = [...host.querySelectorAll<HTMLAnchorElement>('tbody a')].at(-1)!;
      expect(section.textContent).not.toContain('Showing the previous ranking');
      expect(section.querySelectorAll('tbody tr')).toHaveLength(26);
      expect(model.insights.bucketDrilldown.peek()).toMatchObject({ displayed: { stale: false } });
      expect(replacementLastLink.previousElementSibling?.textContent).toBe('101');
      expect(Date.parse(model.insights.bucketDrilldown.peek()!.displayed!.bounds.until)).toBe(Date.parse(oldBounds) + 60_000);
      const scope = host.querySelector<HTMLSelectElement>('select');
      expect(scope).not.toBeNull();
      await act(async () => {
        scope!.value = 'lead';
        scope!.dispatchEvent(new Event('change', { bubbles: true }));
        await settle(t, db);
      });
      expect(t.calls('usage.get').some(call => {
        const args = call.args as {group_by?: string; thread_id?: string};
        return args.group_by === 'model' && args.thread_id === 'lead';
      })).toBe(true);
      expect(host.textContent).toContain('Models in this hour');
      expect(host.textContent).toContain('Scope: Improve history search');
      expect(host.textContent).toContain('Scope: Improve history search');
      expect([...host.querySelector('select')!.options].map(option => option.value)).toEqual(['', 'lead']);
      await discloseRanks("Models");
    } finally {
      render(null, host);
      host.remove();
      model.dispose();
    }
  });
});

it.each([0, 1])('shows incomplete Analytics only after %s accepted windows', async windows => {
  const { model, t, data } = await fixtureModel({ scheduler: idleScheduler, ownerResponds: call => call.command !== 'usage.get' });
  const callFor = (cursor?: string) => t.request('usage.get', call => {
    const args = call.args as { group_by?: string; thread_id?: string; cursor?: string };
    return args.group_by === 'day' && args.thread_id === undefined && args.cursor === cursor;
  });
  const first = callFor();
  const host = document.body.appendChild(document.createElement('div'));
  try {
    await act(async () => {
      render(<App context={{ model, scheduler: idleScheduler, designs: [], prefs: signal({ design: 'console', theme: 'light', lang: 'en', weights: { cached: 0.1, output: 5 } }), updatePrefs() {}, submitToken: async () => false }} />, host);
    });
    await act(async () => { model.applyRoute({ view: 'analytics', section: 'tokens' }); });
    let failed = await first;
    if (windows > 0) {
      const next = callFor('next');
      await act(async () => { t.ok(failed.id, usagePage([usageItem('2026-11-07', { input: 120, cached: 30, output: 70 })], 'next')); });
      failed = await next;
    }
    const painted = domPublication(host, () => host.textContent?.includes(model.t.value('refusal.code.io_failed')) === true);
    try {
      await act(async () => { t.ownerError(failed.id, 'io_failed', 'Fixture read stopped'); });
      await painted.promise;
    } finally { painted.dispose(); }
    expect(host.textContent).toContain(model.t.value('refusal.code.io_failed'));
    expect(host.textContent?.includes(model.t.value('analytics.incomplete'))).toBe(windows > 0);
    expect(host.textContent).not.toContain('Fixture read stopped');
  } finally { render(null, host); host.remove(); model.dispose(); data.stop(); }
});
