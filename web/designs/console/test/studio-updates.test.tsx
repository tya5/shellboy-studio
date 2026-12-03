// @vitest-environment happy-dom
import "@preact/signals";

import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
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
  const t = f.model.t.value;
  const context: DesignContext = {
    model: f.model, designs: [], prefs, submitToken: async () => false,
    setPrefs(change) { prefs.value = { ...prefs.value, ...change }; savePrefs(storage, prefs.value); },
    updates: { busy: signal(false), failed: signal(false), async setEnabled(enabled) { requests.push(enabled); } },
  };
  const publish = (enabled: boolean, version: string | null) => act(async () => {
    f.t.push({ t: 'release_notice', state: { enabled, version } });
  });
  const checked = () => host.querySelector('[role=switch]')?.getAttribute('aria-checked');
  const releaseLink = () => host.querySelector<HTMLAnchorElement>('.notice-advisory a');
  try {
    await act(async () => render(<><StudioUpdates context={context} t={t} /><ReleaseNotice context={context} t={t} /></>, host));
    await publish(true, null);
    expect(checked()).toBe('true');
    expect(releaseLink()).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[role=switch]')!.click());
    expect(requests).toEqual([false]);
    expect(checked()).toBe('true');
    await publish(false, 'v1.0.0');
    expect(checked()).toBe('false');
    expect(releaseLink()).toBeNull();
    await publish(true, 'v1.0.0');
    expect(releaseLink()?.href).toBe('https://github.com/tya5/shellboy-studio/releases/tag/v1.0.0');
    await act(async () => host.querySelector<HTMLButtonElement>('.notice-advisory button')!.click());
    expect(loadPrefs(storage, defaults).dismissedRelease).toBe('v1.0.0');
    await publish(true, 'v1.0.0');
    expect(releaseLink()).toBeNull();
    await publish(true, 'v1.1.0');
    expect(releaseLink()?.href).toBe('https://github.com/tya5/shellboy-studio/releases/tag/v1.1.0');
  } finally {
    render(null, host);
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
