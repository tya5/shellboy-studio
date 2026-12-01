import './auth-mode.css';
import { signal, type ReadonlySignal } from '@preact/signals-core';

const confirmed = signal(false);
export const teamOidc: ReadonlySignal<boolean> = confirmed;
let generation = 0;
function decodeMode(value: unknown): 'oidc' | 'no-auth' | 'other' {
  if (typeof value !== 'object' || value === null || !('authentication_required' in value)) return 'other';
  if (value.authentication_required === false) return 'no-auth';
  return value.authentication_required === true && 'team_oidc' in value && value.team_oidc === true ? 'oidc' : 'other';
}

/** The endpoint reports authentication mode, never credentials or owner data. */
export async function showAuthMode(): Promise<void> {
  const current = ++generation;
  let mode: ReturnType<typeof decodeMode> = 'other';
  try {
    const response = await fetch('/auth-mode', { credentials: 'same-origin', cache: 'no-store' });
    if (response.ok) mode = decodeMode(await response.json());
  } catch { /* Unavailable mode confirms neither OIDC nor no-auth. */ }
  if (current !== generation) return;
  confirmed.value = mode === 'oidc';
  if (mode !== 'no-auth') {
    document.querySelector('.studio-no-auth')?.remove();
    document.body.classList.remove('studio-no-auth-mode');
    return;
  }
  if (document.querySelector('.studio-no-auth')) return;
  const warning = document.createElement('div');
  warning.className = 'studio-no-auth';
  warning.setAttribute('role', 'status');
  warning.textContent = navigator.language.startsWith('ja') ? '認証なし' : 'Authentication off';
  warning.title = navigator.language.startsWith('ja')
    ? '到達できる全員が操作できます。インターネット公開は禁止です（Tailscale Funnel など）。VPN はユーザー認証の代わりにはなりません。'
    : 'Anyone who can reach this bridge can operate it. Never expose it publicly (for example via Tailscale Funnel). A VPN is not user authentication.';
  document.body.classList.add('studio-no-auth-mode');
  document.body.prepend(warning);
}
