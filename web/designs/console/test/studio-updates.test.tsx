// @vitest-environment happy-dom
import "@preact/signals";

import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { createUpdatePreference } from '../../../app/update-preference';
import type { DesignContext } from '../../../ui-core/src';
import { loadPrefs, savePrefs } from '../../../ui-core/src/prefs';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { ReleaseNotice, StudioUpdates } from '../screens/StudioUpdates';

it('renders stored preference without waiting for a release and dismisses only the viewed version', async () => {
  const f = await fixtureModel({ lang: 'en' });
  const host = document.createElement('div');
  document.body.append(host);
  let saved: string | null = null;
  const storage = { read: () => saved, write: (value: string) => { saved = value; } };
  const defaults = [{ name: 'console', themes: [{ name: 'light' }] }];
  const prefs = signal(loadPrefs(storage, defaults));
  const requests: boolean[] = [];
  let respond!: (accepted: boolean) => void;
  const updates = createUpdatePreference(f.data.releaseNotice, enabled => {
    requests.push(enabled);
    return new Promise(resolve => { respond = resolve; });
  });
  const t = f.model.t.value;
  const context: DesignContext = {
    model: f.model, designs: [], prefs, submitToken: async () => false,
    setPrefs(change) { prefs.value = { ...prefs.value, ...change }; savePrefs(storage, prefs.value); },
    updates,
  };
  const publish = (enabled: boolean, version: string | null) => act(async () => {
    f.t.push({ t: 'release_notice', state: { enabled, version } });
  });
  const toggle = () => host.querySelector<HTMLButtonElement>('[role=switch]')!;
  const checked = () => toggle().getAttribute('aria-checked');
  const releaseLink = () => host.querySelector<HTMLAnchorElement>('.notice-advisory a');
  try {
    await act(async () => render(<><StudioUpdates context={context} t={t} /><ReleaseNotice context={context} t={t} /></>, host));
    await publish(true, null);
    expect(checked()).toBe('true');
    expect(releaseLink()).toBeNull();
    await act(async () => toggle().click());
    expect(requests).toEqual([false]);
    await act(async () => respond(true)); // HTTP ACK first; preference event is still held.
    expect(checked()).toBe('true');
    expect(toggle().disabled).toBe(true);
    await act(async () => toggle().click());
    expect(requests).toEqual([false]);
    await publish(true, 'v1.0.0'); // Lookup finished, but the preference was not confirmed.
    expect(toggle().disabled).toBe(true);
    await publish(false, 'v1.0.0');
    expect(checked()).toBe('false');
    expect(toggle().disabled).toBe(false);
    expect(releaseLink()).toBeNull();
    await act(async () => toggle().click());
    expect(requests).toEqual([false, true]);
    await act(async () => respond(false));
    expect(checked()).toBe('false');
    expect(toggle().disabled).toBe(false);
    expect(host.textContent).toContain(t('studio.updates.failed'));
    await publish(true, 'v1.0.0');
    expect(releaseLink()?.href).toBe('https://github.com/tya5/shellboy-studio/releases/tag/v1.0.0');
    await act(async () => host.querySelector<HTMLButtonElement>('.notice-advisory button')!.click());
    await act(async () => render(null, host));
    const freshContext = { ...context, prefs: signal(loadPrefs(storage, defaults)) };
    await act(async () => render(<ReleaseNotice context={freshContext} t={t} />, host));
    expect(releaseLink()).toBeNull();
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
