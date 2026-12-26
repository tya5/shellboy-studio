import { SessionCopy } from '../data/src/session-copy';

// Use a same-origin request without relaxing Studio's form-action policy.
export async function signOut(): Promise<boolean> {
  try {
    const response = await fetch('/_team/sign-out', { method: 'POST', credentials: 'same-origin', redirect: 'error' });
    if (response.status === 204) {
      // What the person typed does not outlive their sign-out in this tab (Studio #650).
      new SessionCopy(() => sessionStorage).clear();
      location.assign('/');
      return true;
    }
  } catch { /* Keep the current page if sign-out could not be confirmed. */ }
  return false;
}
