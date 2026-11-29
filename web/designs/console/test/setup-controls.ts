function control<T extends HTMLElement>(host: HTMLElement, label: string): T | null {
  return ([...host.querySelectorAll('label')].find(el => el.textContent?.trim() === label)?.control as T | undefined) ?? null;
}

export function selectProvider(host: HTMLElement, value: string) {
  const select = control<HTMLSelectElement>(host, 'Provider');
  if (!select) throw new Error('Provider field not found');
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

export function namedInput(host: HTMLElement, label: string) {
  return control<HTMLInputElement>(host, label);
}
