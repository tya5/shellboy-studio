import type { ComponentChildren } from "preact";
import { ConversationCharacter, type CharacterTone } from "../ConversationCharacter";
import { IconButton } from "../Button";
import { Icon } from "../Icon";
import { Tooltip, TooltipBubble, truncatedText, useTooltip } from "../Tooltip";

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

type RowProps = {
  kind: "status" | "held";
  character: RowCharacter;
  /** The state word: the character's accessible name and Tooltip; visible muted text only when the row has no text (desktop). */
  word: string;
  text?: string | undefined;
  muted?: boolean;
  facts?: ComponentChildren;
  actions?: ComponentChildren;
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

function ActionRow({ kind, character, word, text, muted, facts, actions, open }: RowProps) {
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
    {actions ? <span class="conversation-line-actions">{actions}</span> : null}
    {open ? <Trail><IconButton glyph="list.openDetail" label={open.label} onClick={open.run} /></Trail> : null}
  </div>;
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
