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
  /** The state word: the character's accessible name and Tooltip, never visible text. */
  word: string;
  text?: string | undefined;
  muted?: boolean;
  facts?: ComponentChildren;
  actions?: ComponentChildren;
  open?: { label: string; run(): void } | undefined;
  /** The whole row is the open target; it then takes no separate actions. */
  whole?: boolean;
};

/** One fixed-height Conversation footer row: character | ellipsized text | trailing facts, actions and open. */
export function ConversationRow(props: RowProps) {
  return props.whole && props.open ? <NavigationRow {...props} open={props.open} /> : <ActionRow {...props} />;
}

function ActionRow({ kind, character, word, text, muted, facts, actions, open }: RowProps) {
  return <div class={`conversation-line conversation-${kind}`} data-conversation-row={kind}>
    <Tooltip className="conversation-line-lead" label={word || undefined}>
      <span class="conversation-line-character" role={word ? "img" : undefined} aria-label={word || undefined} tabIndex={word ? 0 : -1}><ConversationCharacter {...character} /></span>
    </Tooltip>
    <span class="conversation-status-run">
      <Tooltip className="conversation-status-description-tooltip" label={text || undefined}><span tabIndex={text ? 0 : -1} data-status-description data-muted={muted ? "" : undefined}>{text}</span></Tooltip>
      <span class="conversation-status-facts">{facts}</span>
    </span>
    {actions ? <span class="conversation-line-actions">{actions}</span> : null}
    {open ? <IconButton glyph="list.openDetail" label={open.label} onClick={open.run} /> : null}
  </div>;
}

function NavigationRow({ kind, character, word, text, muted, facts, open }: RowProps & { open: NonNullable<RowProps["open"]> }) {
  const { handlers, bubble } = useTooltip({ measure: anchor => [word, truncatedText(anchor)].filter(Boolean).join("\n") || undefined });
  return <>
    <button type="button" class={`conversation-line conversation-${kind}`} data-conversation-row={kind} aria-description={open.label} onClick={open.run} {...handlers}>
      <span class="conversation-line-character" role={word ? "img" : undefined} aria-label={word || undefined}><ConversationCharacter {...character} /></span>
      <span class="conversation-status-run">
        <span data-status-description data-truncatable data-muted={muted ? "" : undefined}>{text}</span>
        <span class="conversation-status-facts">{facts}</span>
      </span>
      <span class="conversation-line-open"><Icon role="list.openDetail" size="small" /></span>
    </button>
    <TooltipBubble {...bubble} />
  </>;
}
