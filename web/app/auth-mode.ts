import type { Lang } from '../ui-core/src/i18n';
import './auth-mode.css';
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals-core';

const confirmed = signal(false), front = signal<boolean>();
export const teamOidc: ReadonlySignal<boolean> = confirmed;
/** Confirmed: no Team front serves this page, by either of its sign-ins. Studio's own choices are not a Team's. */
export const personal: ReadonlySignal<boolean> = computed(() => front.value === false);
let generation = 0;
let stopWarningLanguage: (() => void) | undefined;
function decodeMode(value: unknown): 'oidc' | 'authenticated' | 'no-auth' | 'unknown' {
  if (typeof value !== 'object' || value === null || !('authentication_required' in value)) return 'unknown';
  if (value.authentication_required === false) return 'no-auth';
  if (value.authentication_required !== true) return 'unknown';
  return 'team_oidc' in value && value.team_oidc === true ? 'oidc' : 'authenticated';
}

/** The endpoint reports authentication mode, never credentials or owner data. */
export async function showAuthMode(language: ReadonlySignal<Lang>): Promise<void> {
  const current = ++generation;
  let mode: ReturnType<typeof decodeMode> = 'unknown', served = false;
  try {
    const response = await fetch('/auth-mode', { credentials: 'same-origin', cache: 'no-store' });
    if (response.ok) {
      const value: unknown = await response.json();
      mode = decodeMode(value);
      served = (value as { team?: unknown } | null)?.team === true;
    }
  } catch { /* Unavailable mode confirms neither OIDC nor no-auth. */ }
  if (current !== generation) return;
  confirmed.value = mode === 'oidc';
  if (mode === 'unknown') return;
  front.value = served;
  if (mode === 'oidc' || mode === 'authenticated') {
    stopWarningLanguage?.();
    stopWarningLanguage = undefined;
    document.querySelector('.studio-no-auth')?.remove();
    document.body.classList.remove('studio-no-auth-mode');
    return;
  }
  if (document.querySelector('.studio-no-auth')) return;
  const warning = document.createElement('div');
  warning.className = 'studio-no-auth';
  warning.setAttribute('role', 'status');
  stopWarningLanguage?.();
  stopWarningLanguage = effect(() => {
    const ja = language.value === 'ja';
    warning.textContent = ja ? '認証なし' : 'Authentication off';
    warning.title = ja
      ? '到達できる全員が操作できます。インターネット公開は禁止です（Tailscale Funnel など）。VPN はユーザー認証の代わりにはなりません。'
      : 'Anyone who can reach Studio can operate it. Never expose it publicly (for example via Tailscale Funnel). A VPN is not user authentication.';
  });
  document.body.classList.add('studio-no-auth-mode');
  document.body.prepend(warning);
}
