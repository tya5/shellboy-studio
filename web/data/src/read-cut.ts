export type Cut<V> = { readonly value: V; readonly depth: number; readonly complete: boolean; readonly cursor?: string };

export function acceptCut<V>(value: V, depth: number, complete: boolean, cursor?: string): Cut<V> {
  return { value, depth, complete, cursor };
}

export function expireCursor<V>(cut: Cut<V>): Cut<V> { return { ...cut, cursor: undefined }; }

export function isCompleteEmpty<V>(cut: Cut<V> | undefined, empty: (value: V) => boolean): boolean {
  return !!cut?.complete && empty(cut.value);
}
