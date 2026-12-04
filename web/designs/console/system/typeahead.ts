export function focusByPrefix(state: { value: string; at: number }, key: string, items: readonly HTMLElement[], from: number) {
  const now = performance.now();
  const character = key.toLocaleLowerCase();
  const previous = now - state.at < 500 ? state.value : "";
  state.value = [...previous].every(value => value === character) ? character : previous + character;
  state.at = now;
  const ordered = [...items.slice(from + 1), ...items.slice(0, from + 1)];
  ordered.find(item => item.textContent?.trim().toLocaleLowerCase().startsWith(state.value))?.focus();
}
