import { commandHint, commands, matchesCommandBinding, type CommandId, type KeyFacts } from "./commands";
import { shortcutViews, type KeysRow } from "./kept-keys";
import type { ViewName } from "./route";

export function shortcutAvailable(id: CommandId, facts: { sidebar: boolean; apps: boolean; home: boolean }) {
  switch (id) {
    case "nav.toggle": return facts.sidebar;
    case "view.apps": return facts.apps;
    case "view.home": return facts.home;
    case "request.open-next": return false;
    default: return true;
  }
}

const ids = Object.keys(commands) as CommandId[];
const defaults = ids.flatMap(command => {
  const entry = commands[command], key = commandHint(command);
  return key ? [{ command, scope: entry.scope === "studio" ? "everywhere" : "conversation", keys: [key] } satisfies KeysRow] : [];
});

export function customStroke(e: KeyFacts) {
  return e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "x" ? "Ctrl+X"
    : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^Digit[0-9]$/.test(e.code ?? "") ? `Alt+${e.code!.slice(5)}`
    : !e.ctrlKey && !e.altKey && !e.metaKey ? e.key : undefined;
}

export function matchesShortcut(row: KeysRow, e: KeyFacts, custom: boolean) {
  return custom ? row.keys?.includes(customStroke(e) ?? "") : matchesCommandBinding(commands[row.command].binding!, e);
}

export function shortcutMap(rows: readonly KeysRow[], view: ViewName) {
  const custom = rows.filter(row => row.keys);
  return [...custom.filter(row => row.scope === view), ...custom.filter(row => row.scope === "everywhere"),
    ...defaults.filter(row => commands[row.command].scope !== "composer" && (row.scope === view || row.scope === "everywhere")
      && !rows.some(other => !other.keys && other.command === row.command && other.scope === row.scope))];
}

export function resolveShortcut(rows: readonly KeysRow[], view: ViewName, event: KeyFacts, prefix?: string) {
  const map = shortcutMap(rows, view), stroke = customStroke(event);
  const second = prefix && map.find(row => row.keys?.length === 2 && row.keys[0] === prefix && row.keys[1] === stroke);
  const row = second || map.find(row => rows.includes(row) ? row.keys?.[0] === stroke : matchesShortcut(row, event, false));
  return row && { command: row.command, prefix: !second && row.keys?.length === 2 ? stroke : undefined };
}

export function shortcutRows(rows: readonly KeysRow[], trial: boolean): { row: KeysRow; custom: boolean; strike?: boolean; replaced?: boolean; winners?: { view: typeof shortcutViews[number]; winner: KeysRow }[] }[] {
  return [...rows.filter(row => row.keys).map(row => ({ row, custom: true })), ...defaults.flatMap(row => {
    const screens = shortcutViews.filter(view => row.scope === "everywhere" || row.scope === view);
    const results = screens.map(view => ({ view, winner: shortcutMap(rows, view).find(candidate => candidate.keys?.[0] === row.keys[0]) }));
    const removed = rows.some(other => !other.keys && other.command === row.command && other.scope === row.scope);
    const winners = results.flatMap(({ view, winner }) => winner && winner !== row && (removed || winner.command !== row.command || rows.includes(winner)) ? [{ view, winner }] : []);
    const replaced = winners.length === screens.length;
    return trial && !removed && !winners.length ? [] : [{ row, custom: false, strike: removed || replaced, winners, replaced }];
  })];
}
