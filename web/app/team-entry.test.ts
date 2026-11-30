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
  ['signed_out', 'Sign in at your team gateway', true, false],
  ['not_ready', 'Your owner is not ready', false, false],
  ['unreachable', 'Your owner is unreachable', false, true],
] as const)('offers the appropriate next action for %s', async (state, title, gateway, retry) => {
  vi.resetModules();
  vi.stubGlobal('navigator', { language: 'en' });
  const identity = 'alice@example.test';
  document.body.dataset.entryState = state;
  document.body.dataset.identity = gateway ? '' : identity;
  document.body.dataset.gateway = 'https://gateway.example.test/';
  document.body.innerHTML = '<div id="app"></div>';
  await import('./team-entry');
  expect(document.querySelector('h1')?.textContent).toBe(title);
  expect(document.body.textContent?.includes(identity)).toBe(!gateway);
  expect(document.querySelector('a[href="https://gateway.example.test/"]') !== null).toBe(gateway);
  expect([...document.querySelectorAll('button')].some(button => button.textContent === 'Retry connection')).toBe(retry);
});
