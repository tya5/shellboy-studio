// Add Studio page commands here; keep widget-local keys in their owning component.
import type { MessageKey, Translate } from "./i18n";
import type { ViewName } from "./route";

export interface KeyFacts {
  key: string;
  code?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  defaultPrevented?: boolean;
}

/** Safari can end composition before the confirming keydown, but still reports 229. */
export function isImeKeydown(e: Pick<KeyFacts, "isComposing" | "keyCode">, composing = false): boolean {
  return composing || !!e.isComposing || e.keyCode === 229;
}

export const composerSendKey = "Enter";
export function composerAction(e: KeyFacts, composing = false): "send" | "none" {
  return e.key === composerSendKey && !isImeKeydown(e, composing) && !e.shiftKey && !e.altKey ? "send" : "none";
}

type Destination = Exclude<ViewName, "setup">;
type Panel = "decisions" | "work" | "outputs" | "thread";
type Action = () => boolean | void;
export type CommandTargets = {
  showView?(view: Destination): boolean | void;
  showHome?: Action;
  selectPanel?(tab: Panel): boolean | void;
  toggleNav?: Action; togglePanel?: Action; openNext?: Action; createThread?: Action; searchThreads?: Action;
  newest?: Action; focusComposer?: Action; focusHistory?: Action;
};
type Binding = { kind: "number-row"; digit: number; allowShift?: true } | { kind: "primary"; key: "B" } | { kind: "escape" };
type Command = { name: MessageKey; scope: "studio" | "conversation" | "composer"; binding?: Binding; invoke(targets: CommandTargets): boolean | void };
const view = (id: Destination, name: MessageKey, digit?: number): Command => ({
  name, scope: "studio", binding: digit === undefined ? undefined : { kind: "number-row", digit, allowShift: true },
  invoke: targets => targets.showView ? targets.showView(id) : false,
});
const panel = (id: Panel): Command => ({ name: `panel.tab.${id}`, scope: "conversation", invoke: targets => targets.selectPanel ? targets.selectPanel(id) : false });
const action = (name: MessageKey, scope: Command["scope"], target: keyof Omit<CommandTargets, "showView" | "selectPanel">, binding?: Binding): Command => ({
  name, scope, binding, invoke: targets => targets[target] ? targets[target]() : false,
});

export const commands = {
  "view.conversation": view("conversation", "view.conversation", 1),
  "view.inbox": view("inbox", "view.inbox", 3),
  "view.analytics": view("analytics", "view.analytics", 4),
  "view.settings": view("settings", "view.settings", 5),
  "view.branches": view("branches", "view.branches", 6),
  "view.apps": view("apps", "view.apps", 8),
  "view.home": action("commands.home", "studio", "showHome"),
  "nav.toggle": action("commands.nav", "studio", "toggleNav", { kind: "primary", key: "B" }),
  "panel.toggle": action("commands.panel", "conversation", "togglePanel", { kind: "number-row", digit: 9 }),
  "panel.decisions": panel("decisions"), "panel.work": panel("work"), "panel.outputs": panel("outputs"), "panel.thread": panel("thread"),
  "request.open-next": action("commands.nextRequest", "studio", "openNext"),
  "thread.create": action("threads.new", "studio", "createThread"),
  "threads.search": action("threads.search", "studio", "searchThreads"),
  "conversation.newest": action("commands.newest", "conversation", "newest"),
  "composer.focus": action("commands.composer", "conversation", "focusComposer"),
  "conversation.focus": action("commands.history", "composer", "focusHistory", { kind: "escape" }),
} satisfies Record<string, Command>;
export type CommandId = keyof typeof commands;

export function commandHint(id: CommandId): string | undefined {
  const binding = commands[id].binding;
  if (!binding) return;
  if (binding.kind === "escape") return "Escape";
  if (binding.kind === "primary") return `Cmd/Ctrl+${binding.key}`;
  return `Alt+${binding.digit}`;
}

export function composerHint(t: Translate): string { return t("composer.hint", { send: composerSendKey }); }

export function matchesCommandBinding(binding: Binding, e: KeyFacts): boolean {
  if (binding.kind === "escape") return e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
  if (binding.kind === "primary") return e.key.toUpperCase() === binding.key && !e.altKey && !e.shiftKey && !!e.ctrlKey !== !!e.metaKey;
  return e.code === `Digit${binding.digit}` && !!e.altKey && !e.ctrlKey && !e.metaKey && (binding.allowShift || !e.shiftKey);
}

export function keyboardCommand(e: KeyFacts, scope: Command["scope"], composing = false, omitted?: ReadonlySet<CommandId>): CommandId | undefined {
  if (e.defaultPrevented || isImeKeydown(e, composing)) return;
  return (Object.keys(commands) as CommandId[]).find(id => {
    const command = commands[id];
    return !omitted?.has(id) && (command.scope === scope || command.scope === "studio" && scope === "conversation") && !!command.binding && matchesCommandBinding(command.binding, e);
  });
}

export function invokeCommand(id: CommandId, targets: CommandTargets): boolean { return commands[id].invoke(targets) !== false; }

/** Dispatch at most one admitted command; an unavailable command never falls through. */
export function dispatchKeyboardCommand(e: KeyFacts, scope: Command["scope"], targets: CommandTargets, composing = false): boolean {
  const id = keyboardCommand(e, scope, composing);
  return id !== undefined && invokeCommand(id, targets);
}
