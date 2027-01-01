// @vitest-environment happy-dom
import { signal } from '@preact/signals-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { personal, showAuthMode, teamOidc } from './auth-mode';
const probe = () => showAuthMode(signal('en' as const));

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; document.body.className = ''; });
describe('explicit no-auth bootstrap indicator', () => {
  it('shows a persistent strip outside the swappable design only on explicit false', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ authentication_required: false }) }));
    document.body.innerHTML = '<main id="root"></main>';
    await probe();
    const strip = document.querySelector('.studio-no-auth')!;
    expect(strip.textContent).toContain('Authentication off');
    expect(strip.parentElement).toBe(document.body);
    document.getElementById('root')!.replaceChildren();
    expect(strip.isConnected).toBe(true);
    expect(document.body.classList.contains('studio-no-auth-mode')).toBe(true);
  });
  it.each([{}, { authentication_required: true }, { authentication_required: null }])('never guesses unauthenticated from %o', async body => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
    await probe(); expect(document.querySelector('.studio-no-auth')).toBeNull();
  });
  it('does not leak errors or credentials on unavailable bootstrap', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('synthetic')));
    await probe(); expect(document.body.textContent).toBe('');
  });
});

it('does not duplicate the indicator and only clears it on explicit authentication', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ authentication_required: false }) });
  vi.stubGlobal('fetch', fetcher);
  await probe(); await probe();
  expect(document.querySelectorAll('.studio-no-auth')).toHaveLength(1);
  fetcher.mockResolvedValue({ ok: false });
  await probe();
  expect(document.querySelectorAll('.studio-no-auth')).toHaveLength(1);
  fetcher.mockResolvedValue({ ok: true, json: async () => ({ authentication_required: true }) });
  await probe(); expect(document.querySelector('.studio-no-auth')).toBeNull();
});

it.each([[{ authentication_required: true }, true], [{ authentication_required: false }, true], [{ authentication_required: true, team: true, team_oidc: false }, false]])('knows from %o whether the page is one person\'s, and keeps that over a read without an answer', async (body, own) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
  await probe();
  expect(personal.value).toBe(own);
  expect(teamOidc.value).toBe(false);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('synthetic')));
  await probe();
  expect(personal.value).toBe(own);
});

it('withdraws OIDC confirmation when a read is unknown without creating a no-auth warning', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ authentication_required: true, team_oidc: true }) });
  vi.stubGlobal('fetch', fetcher);
  await probe();
  expect(teamOidc.value).toBe(true);
  fetcher.mockResolvedValue({ ok: true, json: async () => ({}) });
  await probe();
  expect(teamOidc.value).toBe(false);
  expect(document.querySelector('.studio-no-auth')).toBeNull();
});

it.each(['en', 'ja'] as const)('prohibits public exposure generically in no-auth mode (%s)', async language => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ authentication_required: false }) }));
  await showAuthMode(signal(language));
  const title = document.querySelector<HTMLElement>('.studio-no-auth')!.title;
  expect(title).toMatch(/public|公開/);
  expect(title).toContain('Funnel');
  expect(title).not.toMatch(/tailnet/i);
  expect(title).toMatch(/Never|禁止/);
});

it('uses the running language when the probe resolves and updates the warning without another probe', async () => {
  const lang = signal<'en' | 'ja'>('en');
  let resolve!: (response: Response) => void;
  const reply = new Promise<Response>(done => { resolve = done; });
  const fetcher = vi.fn(() => reply);
  vi.stubGlobal('fetch', fetcher);
  const pending = showAuthMode(lang);
  lang.value = 'ja';
  resolve(new Response(JSON.stringify({ authentication_required: false })));
  await pending;
  expect(document.querySelector('[role="status"]')?.textContent).toBe('認証なし');
  expect(document.querySelector('[role="status"]')?.getAttribute('title')).toContain('公開');
  lang.value = 'en';
  expect(document.querySelector('[role="status"]')?.textContent).toBe('Authentication off');
  expect(document.querySelector('[role="status"]')?.getAttribute('title')).toContain('public');
  expect(fetcher).toHaveBeenCalledOnce();
});
