// Use a same-origin request without relaxing Studio's form-action policy.
export async function signOut(button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  try {
    const response = await fetch('/_team/sign-out', { method: 'POST', credentials: 'same-origin', redirect: 'error' });
    if (response.status === 204) {
      location.assign('/');
      return;
    }
  } catch { /* Keep the current page if sign-out could not be confirmed. */ }
  button.disabled = false;
  button.textContent = navigator.language.startsWith('ja') ? 'サインアウトを再試行' : 'Retry sign-out';
}
