import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { ConversationCharacter, type CharacterTone } from "../ConversationCharacter";
import { Button, IconButton } from "../Button";
import { Icon, type IconRole } from "../Icon";
import type { MenuEntry } from "../Menu";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";
import { Tooltip, TooltipBubble, truncatedText, useTooltip } from "../Tooltip";
import { returnFocusAfterCommit } from "../../focus";

export type RowCharacter = { readonly name: string; readonly running: boolean; readonly tone: CharacterTone };

/** Artwork and tile for a Thread status, or for its recovery or failed activity. */
export function rowCharacter(status: string | undefined): RowCharacter {
  switch (status) {
    case "running": return { name: "thinking", running: true, tone: "accent" };
    case "waiting": return { name: "thinking", running: false, tone: "muted" };
    case "awaiting": return { name: "ask", running: false, tone: "wait" };
    case "recovery": case "failed": return { name: "error", running: false, tone: "bad" };
    default: return { name: "neutral", running: false, tone: "muted" };
  }
}

/** Held messages keep the thinking artwork still; none held is the neutral artwork. */
export function heldCharacter(count: number): RowCharacter {
  return count ? { name: "thinking", running: false, tone: "muted" } : { name: "neutral", running: false, tone: "muted" };
}

/**
 * One action of the action variant: its button, and its item when it goes into the row's overflow at phone width.
 * `run` gets the control the person used (the button, or the overflow's trigger for an item). A `stop` action is the
 * emergency Stop and never goes into the overflow (row-actions.md). A blocked action has the `unavailable` state and
 * the reason the shared Tooltip describes it with.
 */
export type RowActions = { list: readonly RowAction[]; menuLabel: string; focusAfterMenu?: () => HTMLElement | null };
export type RowAction = { key: string; label: string; icon: IconRole; variant: "warn" | "retry" | "ghost" | "stop"; run(opener: HTMLElement | null): void; destructive?: boolean;
  state?: { kind: "unavailable" }; reason?: string };

type RowProps = {
  kind: "status" | "held";
  character: RowCharacter;
  /** The state word: the character's accessible name and Tooltip; visible muted text only when the row has no text (desktop). */
  word: string;
  text?: string | undefined;
  muted?: boolean;
  facts?: ComponentChildren;
  /**
   * The row's actions. With three or more, phone width keeps the first and every Stop visible and puts the rest in one
   * row overflow, the destructive one last after a separator (row-actions.md, mixed-risk form; Studio issues 618, 631).
   */
  rowActions?: RowActions;
  open?: { label: string; run(): void } | undefined;
  /** The whole row is the open target; it then takes no separate actions. A row with actions uses the action variant, same lanes. */
  whole?: boolean;
};

/** One fixed-height Conversation footer row: character | ellipsized text | trailing facts, actions and open. */
export function ConversationRow(props: RowProps) {
  return props.whole && props.open ? <NavigationRow {...props} open={props.open} /> : <ActionRow {...props} />;
}

/**
 * The leading lane: the same element, class and fixed width in every variant, so the character and the text start
 * keep one x whether the row is the whole-row button or carries actions.
 */
function Lead({ children }: { children: ComponentChildren }) {
  return <span class="conversation-line-lead" data-row-lane="lead">{children}</span>;
}

/**
 * The trailing open lane: the same element, class and fixed width in every variant, so the open glyph (›) of the
 * status row and the held row share one x whether it is an IconButton (action variant) or a bare icon (whole-row button).
 */
function Trail({ children }: { children: ComponentChildren }) {
  return <span class="conversation-line-open" data-row-lane="open">{children}</span>;
}

/** Text, or the state word as muted text when the row has none; phone width hides the word (style.css). */
function rowText(text: string | undefined, word: string, muted: boolean | undefined) {
  return text ? { value: text, muted, word: false } : { value: word || undefined, muted: true, word: !!word };
}

function ActionRow({ kind, character, word, text, muted, facts, rowActions, open }: RowProps) {
  const shown = rowText(text, word, muted);
  return <div class={`conversation-line conversation-${kind}`} data-conversation-row={kind} data-row-variant="action">
    <Lead><Tooltip label={word || undefined}>
      <span class="conversation-line-character" role={word ? "img" : undefined} aria-label={word || undefined} tabIndex={word ? 0 : -1}><ConversationCharacter {...character} /></span>
    </Tooltip></Lead>
    <span class="conversation-status-run" data-row-lane="text">
      <Tooltip className="conversation-status-description-tooltip" label={text || undefined}><span tabIndex={text ? 0 : -1} data-status-description data-muted={shown.muted ? "" : undefined}
        data-state-word={shown.word ? "" : undefined} aria-hidden={shown.word ? true : undefined}>{shown.value}</span></Tooltip>
      <span class="conversation-status-facts">{facts}</span>
    </span>
    {rowActions?.list.length ? <RowActionList {...rowActions} /> : null}
    {open ? <Trail><IconButton glyph="list.openDetail" label={open.label} onClick={open.run} /></Trail> : null}
  </div>;
}

/**
 * Every action is a button; with three or more the row also owns the overflow that holds the second and later ones,
 * except Stop. style.css shows the overflow instead of those buttons at phone width only. A menu item runs exactly its
 * button's action.
 * When the overflow leaves while open (the row or its actions changed), focus goes where the screen says.
 */
function RowActionList({ list, menuLabel, focusAfterMenu }: RowActions) {
  const overflow = list.length >= 3 ? list.slice(1).filter(action => action.variant !== "stop") : [];
  const entries: MenuEntry[] = overflow.flatMap(action => [
    ...(action.destructive ? [{ key: `${action.key}-separator`, separator: true as const }] : []),
    { key: action.key, label: action.label, icon: action.icon, onSelect: (opener: HTMLElement | null) => action.run(opener),
      ...(action.destructive && { destructive: true }), ...(action.state?.kind === "unavailable" && { disabled: true, disabledReason: action.reason }) },
  ]);
  const menu = useRowMenu(overflow.length ? { label: menuLabel, entries } : undefined);
  const open = useRef(false);
  open.current = menu.open;
  const placeFocus = useRef(focusAfterMenu);
  placeFocus.current = focusAfterMenu;
  useLayoutEffect(() => () => {
    if (open.current) void returnFocusAfterCommit(() => placeFocus.current?.() ?? null);
  }, [overflow.length > 0]);
  return <span class="conversation-line-actions" data-row-menu-owner={overflow.length ? "" : undefined} data-row-overflow={overflow.length ? "" : undefined}>
    {list.map(action => <span key={action.key} class="conversation-line-action" data-row-overflowed={overflow.includes(action) ? "" : undefined}>
      <RowActionButton action={action} />
    </span>)}
    <RowMenuTrigger menu={menu} /><RowMenu menu={menu} />
  </span>;
}

/** One form for a blocked action, in every row: the button stays in place, blocked, described by the shared Tooltip. */
function RowActionButton({ action }: { action: RowAction }) {
  const reason = useId();
  const blocked = action.state?.kind === "unavailable";
  const state = blocked ? { kind: "unavailable" as const, by: action.reason ? reason : undefined } : undefined;
  const run = (event: { currentTarget: HTMLButtonElement }) => action.run(event.currentTarget);
  const button = action.variant === "ghost" ? <Button variant="ghost" state={state} onClick={run}>{action.label}</Button>
    : <Button variant={action.variant} state={state} onClick={run}>{action.label}</Button>;
  return blocked ? <Tooltip label={action.reason} descriptionId={action.reason ? reason : undefined}>{button}</Tooltip> : button;
}

function NavigationRow({ kind, character, word, text, muted, facts, open }: RowProps & { open: NonNullable<RowProps["open"]> }) {
  const { handlers, bubble } = useTooltip({ measure: anchor => [word, truncatedText(anchor)].filter(Boolean).join("\n") || undefined });
  const shown = rowText(text, word, muted);
  return <>
    <button type="button" class={`conversation-line conversation-${kind}`} data-conversation-row={kind} data-row-variant="whole" aria-description={open.label} onClick={open.run} {...handlers}>
      <Lead><span class="conversation-line-character" role={word ? "img" : undefined} aria-label={word || undefined}><ConversationCharacter {...character} /></span></Lead>
      <span class="conversation-status-run" data-row-lane="text">
        <span data-status-description data-truncatable data-muted={shown.muted ? "" : undefined}
          data-state-word={shown.word ? "" : undefined} aria-hidden={shown.word ? true : undefined}>{shown.value}</span>
        <span class="conversation-status-facts">{facts}</span>
      </span>
      <Trail><Icon role="list.openDetail" size="small" /></Trail>
    </button>
    <TooltipBubble {...bubble} />
  </>;
}

/** The shared Pending surface, with the ordinary held summary last. */
export function ConversationPendingRegion({ children }: { children: ComponentChildren }) {
  return <div class="conversation-pending-region" data-pending-region="">{children}</div>;
}

export function ConversationPendingOutcome({ operationId, state, row, notice }: {
  operationId: string; state: string; row: ComponentChildren; notice: ComponentChildren;
}) {
  return <div class="conversation-pending-outcome" data-pending-own-message={operationId} data-send-state={state}>
    {row}<div class="conversation-pending-notice">{notice}</div>
  </div>;
}
