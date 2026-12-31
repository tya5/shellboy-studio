import { arrangementIds, isThreadDocument, oneColumn, threadArrangement, type Arrangement, type Column, type Pane } from "./arrangement";

// The confirmed directory identifies the store across Core process restarts.
const recordKey = "shellboy.conversation-tabs";
// The record holds Thread documents only (Studio #734).
const id = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && !/[\uD800-\uDFFF]/u.test(value) && isThreadDocument(value);
const key = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const share = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

function parseColumn(value: unknown): Column | undefined {
  if (!value || typeof value !== "object" || !("panes" in value) || !Array.isArray(value.panes) || !value.panes.length ||
      !("share" in value) || !share(value.share)) return;
  const panes: Pane[] = [];
  for (const pane of value.panes) {
    if (!pane || !key(pane.key) || !share(pane.share) || !Array.isArray(pane.tabs) || !pane.tabs.length ||
        !pane.tabs.every(id) || !pane.tabs.includes(pane.selected)) return;
    panes.push({ key: pane.key, tabs: pane.tabs, selected: pane.selected, share: pane.share });
  }
  if (Number.isFinite(panes.reduce((sum, pane) => sum + pane.share, 0))) return { panes, share: value.share };
}

export class ArrangementRecord {
  constructor(private readonly storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {}

  read(directory: string): Arrangement | undefined {
    try {
      const raw = this.storage().getItem(recordKey);
      if (!raw) return;
      const value = JSON.parse(raw);
      if (value?.directory !== directory) return;
      if (value.version === 1) {
        if (!Array.isArray(value.ids) || value.ids.length < 2 || !value.ids.every(id) ||
            new Set(value.ids).size !== value.ids.length || !value.ids.includes(value.selected)) return;
        return oneColumn(value.ids, value.selected);
      }
      if (value.version !== 3 || !Array.isArray(value.columns) ||
          !Array.isArray(value.activation) || !key(value.nextKey) || !key(value.current)) return;
      const columns = value.columns.map(parseColumn).filter((column: Column | undefined): column is Column => !!column) as Column[];
      if (columns.length !== value.columns.length || !Number.isFinite(columns.reduce((sum, column) => sum + column.share, 0))) return;
      const panes = columns.flatMap(column => column.panes);
      const keys = new Set(panes.map(pane => pane.key));
      if (keys.size !== panes.length || [...keys].some(id => id >= value.nextKey) || !keys.has(value.current) ||
          value.activation[0] !== value.current || value.activation.length !== keys.size ||
          new Set(value.activation).size !== keys.size || !value.activation.every((id: unknown) => key(id) && keys.has(id))) return;
      const arrangement: Arrangement = { columns, current: value.current, activation: value.activation, nextKey: value.nextKey,
        ...(value.split === true || panes.length > 1 ? { split: true } : {}) };
      const ids = arrangementIds(arrangement);
      if ((ids.length >= 2 || arrangement.split && ids.length === 1) && new Set(ids).size === ids.length) return arrangement;
    } catch { /* The address stands on its own if this browser cannot read the record. */ }
  }

  write(directory: string, arrangement: Arrangement | undefined): void {
    const state = arrangement && threadArrangement(arrangement);
    try {
      if (!state || !state.split && arrangementIds(state).length < 2) this.storage().removeItem(recordKey);
      else this.storage().setItem(recordKey, JSON.stringify({ version: 3, directory, ...state }));
    } catch { /* Page state remains authoritative. */ }
  }
}
