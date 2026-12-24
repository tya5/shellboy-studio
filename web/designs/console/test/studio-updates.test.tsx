// @vitest-environment happy-dom
import { scopeOf } from "./fixtures/screen-data";
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import "@preact/signals";

import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { createUpdatePreference } from '../../../app/update-preference';
import type { DesignContext } from '../../../ui-core/src';
import { Preferences } from '../../../ui-core/src/prefs';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { pendingRelease, StudioUpdates } from '../screens/StudioUpdates';
import { AppConnectionFooter } from '../screens/AppConnection';
import { bandNotice, projectAppConnection } from '../screens/app-connection-state';

/** The band slot as the App binds it for a release (Studio 552). */
function ReleaseNotice({ context, t }: { context: DesignContext; t: DesignContext['model']['t']['value'] }) {
  const fact = bandNotice({ release: pendingRelease(context) });
  const view = projectAppConnection({ wasConnected: true }, { connection: 'connected', managedDesktop: false, launcher: null, owner: scopeOf({ state: 'unreachable' }) });
  return <AppConnectionFooter view={view} t={t} band={fact?.kind === 'release' ? { fact, dismiss: () => context.updatePrefs(() => ({ dismissedRelease: fact.version })) } : {}} />;
}

it('renders stored preference without waiting for a release and dismisses only the viewed version', async () => {
  const f = await fixtureModel({ lang: 'en' });
  const host = document.createElement('div');
  document.body.append(host);
  let saved: string | null = null;
  const storage = { read: () => saved, write: (value: string) => { saved = value; } };
  const defaults = [{ name: 'console', themes: [{ name: 'light' }] }];
  const preferences = new Preferences(storage, defaults);
  const prefs = preferences.value;
  const updates = createUpdatePreference(f.data);
  const calls = () => f.t.calls('bridge.release_preference.set');
  const t = f.model.t.value;
  const context: DesignContext = {
    model: f.model, designs: [], prefs, submitToken: async () => false,
    updatePrefs: change => preferences.update(change),
    updates,
  };
  const publish = (enabled: boolean, version: string | null) => act(async () => {
    f.t.push({ t: 'release_notice', state: { enabled, version } });
  });
  const toggle = () => host.querySelector<HTMLButtonElement>('[role=switch]')!;
  const checked = () => toggle().getAttribute('aria-checked');
  const releaseLink = () => [...host.querySelectorAll('a[href]')].find(link => link.textContent === t('studio.updates.open')) as HTMLAnchorElement | undefined;
  try {
    await act(async () => render(<><StudioUpdates context={context} t={t} /><ReleaseNotice context={context} t={t} /></>, host));
    expect(host.querySelector("[data-section-state]")).toBeNull();
    await publish(true, null);
    expectSectionAnatomy(host, 1);
    expect(checked()).toBe('true');
    expect(releaseLink()).toBeUndefined();
    await act(async () => toggle().click());
    const first = calls()[0]!;
    expect(first.args).toMatchObject({ enabled: false });
    await publish(false, 'v1.0.0'); // Even a matching watch value does not settle the write.
    await publish(true, 'v1.0.0'); // The other view's opposing write superseded it.
    expect(checked()).toBe('true');
    expect(toggle().getAttribute("aria-disabled")).toBe("true");
    await act(async () => toggle().click());
    expect(calls()).toHaveLength(1);
    await act(async () => f.t.okRaw(first.id + 1000, { enabled: false }));
    expect(toggle().getAttribute("aria-disabled")).toBe("true");
    await act(async () => f.t.okRaw(first.id, { enabled: false }));
    expect(toggle().disabled).toBe(false);
    expect(checked()).toBe('true'); // Even its own result never overwrites the watch.
    await act(async () => toggle().click());
    expect(calls()).toHaveLength(2);
    await act(async () => f.t.push({ t: 'result', id: calls()[1]!.id, error: { code: 'io_failed', message: 'cannot save' } }));
    expect(checked()).toBe('true');
    expect(toggle().disabled).toBe(false);
    expect(host.textContent).toContain(t('studio.updates.failed'));
    expectSectionAnatomy(host, 1);
    await publish(true, 'v1.0.0');
    expect(releaseLink()?.href).toBe('https://github.com/tya5/shellboy-studio/releases/tag/v1.0.0');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === t('studio.updates.dismiss'))!.click());
    await act(async () => render(null, host));
    const reloaded = new Preferences(storage, defaults);
    const freshContext = { ...context, prefs: reloaded.value, updatePrefs: reloaded.update.bind(reloaded) };
    await act(async () => render(<ReleaseNotice context={freshContext} t={t} />, host));
    expect(releaseLink()).toBeUndefined();
    await publish(true, 'v1.1.0');
    expect(releaseLink()?.href).toBe('https://github.com/tya5/shellboy-studio/releases/tag/v1.1.0');
  } finally {
    updates.dispose();
    render(null, host);
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
