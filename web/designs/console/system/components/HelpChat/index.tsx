import type { ComponentChildren } from "preact";
import { Disclosure } from "../Disclosure";

export function HelpChatArea({ children }: { children: ComponentChildren }) {
  return <section class="help-chat-area">{children}</section>;
}

export function HelpChat({ title, open, onToggle, children }: {
  title: string; open: boolean; onToggle?: (open: boolean) => void; children: ComponentChildren;
}) {
  return <Disclosure class="help-chat" open={open} touchTarget>
    <summary aria-disabled={!onToggle || undefined} onClick={event => { event.preventDefault(); onToggle?.(!open); }}>{title}</summary>
    <div class="help-chat-body">{children}</div>
  </Disclosure>;
}

export function HelpChatMessage({ speaker, children }: { speaker: string; children: ComponentChildren }) {
  return <article class="help-chat-message"><strong>{speaker}</strong><p>{children}</p></article>;
}
