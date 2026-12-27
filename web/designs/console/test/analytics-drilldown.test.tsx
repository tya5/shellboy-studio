// @vitest-environment happy-dom
import { domPublication } from "../../../test-support/dom-publication";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { App } from '../screens/App';
import '@preact/signals';
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { fixtureModel, NOW, usageItem, usagePage } from '../../../ui-core/test/fixture';
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { Analytics } from '../screens/Analytics';

describe('Analytics selected-bucket screen path', () => {
  it.each([false, true])('retires rows from the old selection before replacing them (first page refused: %s)', async rejectFirstPage => {
    const { model, t, db, data } = await fixtureModel({ route: 'analytics', section: 'overview', ownerResponds: () => true, nowMs: () => NOW });
    // With the fixture clock at 19:20 in UTC+09:00, Previous selects the partial hour,
    // then Previous again selects the full hour immediately before it.
    const firstHour = { since: '2026-11-07T19:00:00.000+09:00', until: '2026-11-07T19:20:00.000+09:00' };
    const secondHour = { since: '2026-11-07T18:00:00.000+09:00', until: firstHour.since };
    const lastThread = 'Last Thread of the Hour';
    const lastModel = 'model-25';
    const replacement = 'Replacement Hour Thread';
    type Query = { group_by?: string; thread_id?: string; since?: string; until?: string };
    const matches = (args: Query, bounds: typeof firstHour) => args.since === bounds.since && args.until === bounds.until;
    const threadReads = (bounds: typeof firstHour) => t.calls('usage.get').filter(call => {
      const args = call.args as Query;
      return args.group_by === 'thread' && matches(args, bounds);
    });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const args = call.args as Query;
      if (call.command !== 'usage.get') return answer(call);
      const keys = args.group_by === 'thread' && matches(args, firstHour)
        ? ['lead', ...Array.from({ length: 24 }, (_, i) => `thread-${i}`), lastThread]
        : args.group_by === 'model' && args.thread_id === 'lead' && matches(args, secondHour)
          ? [...Array.from({ length: 25 }, (_, i) => `model-${i}`), lastModel] : undefined;
      if (!keys) return answer(call);
      return { ok: true, result: { ...usagePage(keys.map((key, i) => usageItem(key, { count: keys.length - i, input: null, cached: null, output: null }))), group_by: args.group_by, thread_id: args.thread_id } };
    };
    const host = document.body.appendChild(document.createElement('div'));
    const button = (root: ParentNode, name: string) => [...root.querySelectorAll('button')].find(node => buttonAccessibleName(node) === name)!;
    const region = (name: string) => host.querySelector(`[role="region"][aria-label="${name}"]`)!;
    const cell = (root: ParentNode, name: string) => [...root.querySelectorAll('tbody td')].some(node => node.textContent?.trim() === name);
    const publish = async (published: () => boolean, action: () => void) => {
      const publication = domPublication(host, published);
      try {
        await act(async () => { action(); });
        await publication.promise;
      } finally { publication.dispose(); }
    };
    const disclose = async (scope: 'Threads' | 'Models', name: string) => {
      const ranking = region(`${scope} in this hour`);
      expect(cell(ranking, name)).toBe(false);
      const more = button(ranking, 'Show 1 more');
      expect(more).toBeDefined();
      await act(async () => { more.click(); });
      expect(cell(ranking, name)).toBe(true);
      expect(button(ranking, 'Show 1 more')).toBeUndefined();
    };
    try {
      await act(async () => {
        const context = { model, scheduler: idleScheduler, designs: [], prefs: signal({ design: 'console', theme: 'light', lang: 'en' as const, weights: { cached: 0.1, output: 5 } }), updatePrefs() {}, submitToken: async () => false };
        render(<SectionLayoutContext.Provider value={{ ...context, t: model.t.value, narrow: false }}><Analytics context={context} /></SectionLayoutContext.Provider>, host);
      });
      await publish(() => !!button(host, 'Previous bucket'), () => button(host, '24 hours').click());
      expect(threadReads(firstHour)).toHaveLength(0);
      await publish(() => !!region('Threads in this hour')?.textContent?.includes('Show 1 more'), () => button(host, 'Previous bucket').click());
      const reads = threadReads(firstHour).length;
      expect(reads).toBeGreaterThan(0);
      await disclose('Threads', lastThread);
      expect(threadReads(firstHour)).toHaveLength(reads);

      const reserveSecond = () => t.request('usage.get', call => {
        const args = call.args as Query;
        return args.group_by === 'thread' && matches(args, secondHour);
      });
      const second = reserveSecond();
      const threadRanking = () => region('Threads in this hour');
      await publish(() => !!threadRanking()?.textContent?.includes("Reading this hour's usage."),
        () => button(host, 'Previous bucket').click());
      let pending = await second;
      if (rejectFirstPage) {
        await publish(() => !!button(threadRanking(), 'Retry'), () => t.ownerError(pending.id, 'busy', 'owner refused'));
        expect(threadRanking().textContent).toContain("Couldn't read this.");
        const retry = reserveSecond();
        act(() => button(threadRanking(), 'Retry').click());
        pending = await retry;
      }
      await publish(() => cell(threadRanking(), replacement), () => {
        t.ok(pending.id, { ...usagePage([usageItem('lead', { count: 2, input: null, cached: null, output: null }),
          usageItem(replacement, { count: 1, input: null, cached: null, output: null })]), group_by: 'thread' });
      });
      expect(cell(threadRanking(), replacement)).toBe(true);
      expect(cell(threadRanking(), lastThread)).toBe(false);
      expect(threadRanking().textContent).not.toContain('Showing the previous ranking');
      const scope = threadRanking().querySelector<HTMLSelectElement>('select')!;
      await publish(() => !!region('Models in this hour')?.textContent?.includes('Show 1 more'), () => {
        scope.value = 'lead';
        scope.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(t.calls('usage.get').some(call => {
        const args = call.args as Query;
        return args.group_by === 'model' && args.thread_id === 'lead' && matches(args, secondHour);
      })).toBe(true);
      expect(region('Models in this hour').textContent).toContain('Scope: Improve history search');
      await disclose('Models', lastModel);
    } finally {
      render(null, host);
      host.remove();
      model.dispose();
      data.stop();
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
