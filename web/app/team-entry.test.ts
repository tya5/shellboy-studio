// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  delete document.body.dataset.entryState;
  delete document.body.dataset.identity;
  delete document.body.dataset.gateway;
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
  document.body.dataset.identity = gateway ? '' : identity;
  document.body.dataset.gateway = 'https://gateway.example.test/access?team=example';
  document.body.innerHTML = '<div id="app"></div>';
  await import('./team-entry');
  expect(document.body.textContent?.includes(identity)).toBe(!gateway);
  const link = document.querySelector('main a');
  const expectedLink = gateway ? 'Open team gateway' : retry ? 'Manage gateway session' : undefined;
  expect(link?.textContent).toBe(expectedLink);
  expect(link?.getAttribute('href')).toBe(expectedLink ? document.body.dataset.gateway : undefined);
  expect(document.body.textContent?.includes('via the team gateway')).toBe(retry);
  expect([...document.querySelectorAll('button')].some(button => button.textContent === 'Retry connection')).toBe(retry);
});
