/** Active Turn identities already qualified by the selected Work owner. */
export function turnCue(active: readonly string[]): string | undefined {
  const [first, ...rest] = active;
  return first && rest.every(turn => turn === first) ? first : undefined;
}
