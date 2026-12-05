// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  delete document.body.dataset.entryState;
  delete document.body.dataset.identity;
  delete document.body.dataset.gateway;
  delete document.body.dataset.authMode;
});

it.each([
  ['signed_out', true, false],
  ['not_ready', false, false],
  ['unreachable', false, true],
] as const)('offers the appropriate next action for %s', async (state, gateway, retry) => {
  vi.resetModules();
  vi.stubGlobal('navigator', { language: 'en' });
  const identity = 'alice@example.test';
  document.body.dataset.entryState = state;
  document.body.dataset.authMode = 'gateway';
  document.body.dataset.identity = gateway ? '' : identity;
  document.body.dataset.gateway = 'https://gateway.example.test/access?team=example';
  document.body.innerHTML = '<div id="app"></div>';
  await import('./team-entry');
  if (!gateway) expect(document.querySelector('main')?.innerText).toContain(identity);
  const named = (role: 'link' | 'button', name: string) => {
    const native = role === 'link' ? 'a[href]:not([role])' : 'button:not([role])';
    return [...document.querySelectorAll(`${native}, [role="${role}"]`)]
      .filter(control => (control.getAttribute('aria-label') ?? control.textContent?.trim()) === name);
  };
  const expectedLink = gateway ? 'Open team sign-in page' : 'Manage team session';
  const links = named('link', expectedLink);
  expect(links).toHaveLength(1);
  expect(links[0]?.getAttribute('href')).toBe(document.body.dataset.gateway);
  expect(named('link', gateway ? 'Manage team session' : 'Open team sign-in page')).toHaveLength(0);
  expect(named('button', 'Retry connection')).toHaveLength(retry ? 1 : 0);
});

it('offers Studio sign-in rather than the gateway for an OIDC entry', async () => {
  vi.resetModules();
  vi.stubGlobal('navigator', { language: 'en' });
  document.body.dataset.entryState = 'signed_out';
  document.body.dataset.gateway = '/_team/sign-in';
  document.body.dataset.authMode = 'oidc';
  document.body.innerHTML = '<div id="app"></div>';
  await import('./team-entry');
  expect(document.querySelectorAll('main a[href="/_team/sign-in"]')).toHaveLength(1);
});
