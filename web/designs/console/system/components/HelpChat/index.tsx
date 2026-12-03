import type { ComponentChildren } from "preact";
import { Disclosure } from "../Disclosure";
import { Button } from "../Button";
import { isImeKeydown } from "../../../../../ui-core/src/commands";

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

export function HelpChatInput({ label, send, text, disabled, onChange, onSend }: {
  label: string; send: string; text: string; disabled: boolean; onChange: (text: string) => void; onSend: () => void;
}) {
  return <form class="help-chat-input" onSubmit={event => { event.preventDefault(); if (!disabled && text.trim()) onSend(); }}>
    <textarea aria-label={label} placeholder={label} value={text} rows={2} disabled={disabled}
      onInput={event => onChange(event.currentTarget.value)} onKeyDown={event => {
        if (event.key !== "Enter" || event.shiftKey || isImeKeydown(event)) return;
        event.preventDefault();
        if (!disabled && text.trim()) onSend();
      }} />
    <Button type="submit" variant="primary" disabled={disabled || !text.trim()}>{send}</Button>
  </form>;
}
