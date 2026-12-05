const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export type LayerSource = { kind: 'file'; path: string } | { kind: 'text'; text: string };
export type InstructionLayer = {
  id: string; owner: string; thread?: string; registration?: string;
  source: LayerSource; readOnly: boolean; launch: boolean; enabled: boolean; applied?: boolean;
};
export type LayerPage = { rows: readonly InstructionLayer[]; next?: string };
export type LayerWrite = { kind: 'add'; id: string; source: LayerSource }
  | { kind: 'edit'; row: InstructionLayer; source: LayerSource }
  | { kind: 'remove'; row: InstructionLayer }
  | { kind: 'toggle'; row: InstructionLayer; enabled: boolean };

export const layerIdentity = (row: InstructionLayer) => JSON.stringify([row.thread ?? null, row.owner, row.id, row.launch]);
export const layerTarget = (row: InstructionLayer) => ({ id: row.id, owner: row.owner,
  ...(row.thread && { thread_id: row.thread }), ...(row.registration && { registration_id: row.registration }) });

export function readLayerPage(value: unknown, thread?: string): LayerPage | undefined {
  if (!isObject(value) || !Array.isArray(value.items) || value.items.length > 50 ||
      (value.next_cursor != null && (typeof value.next_cursor !== 'string' || !value.next_cursor))) return;
  const rows: InstructionLayer[] = [];
  for (const row of value.items) {
    if (!isObject(row) || typeof row.id !== 'string' || !row.id || typeof row.owner !== 'string' || !row.owner ||
        typeof row.read_only !== 'boolean' || typeof row.enabled !== 'boolean' ||
        (thread !== undefined && typeof row.applied !== 'boolean') ||
        (row.launch_provided !== undefined && row.launch_provided !== true) ||
        (row.registration_id != null && (typeof row.registration_id !== 'string' || !row.registration_id)) ||
        (row.scope === 'global' ? row.thread_id != null : row.scope !== 'thread' || !thread || row.thread_id !== thread) ||
        !isObject(row.source)) return;
    const source: LayerSource | undefined = row.source.kind === 'file' && typeof row.source.path === 'string' && row.source.path
      ? { kind: 'file', path: row.source.path }
      : row.source.kind === 'text' && typeof row.source.text === 'string' ? { kind: 'text', text: row.source.text } : undefined;
    if (!source) return;
    rows.push({ id: row.id, owner: row.owner, source, readOnly: row.read_only, launch: row.launch_provided === true, enabled: row.enabled,
      ...(row.scope === 'thread' && thread && { thread }), ...(typeof row.registration_id === 'string' && { registration: row.registration_id }),
      ...(thread && typeof row.applied === 'boolean' && { applied: row.applied }) });
  }
  return { rows, ...(typeof value.next_cursor === 'string' && { next: value.next_cursor }) };
}
