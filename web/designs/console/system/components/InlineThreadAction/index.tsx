import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { ThreadActions } from "../../../../../ui-core/src/branching";

export function InlineThreadAction({ actions, kind, focusFallback, onDismiss, children }: {
  actions: ThreadActions;
  kind: "move" | "tags";
  focusFallback: () => HTMLElement | null;
  onDismiss: () => void;
  children: (dismiss: () => void) => ComponentChildren;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const returnFocus = () => {
    const opener = actions.inlineOpeners[kind];
    if (opener?.isConnected && !opener.closest('[inert], dialog:not([open])') && !opener.matches(':disabled')) opener.focus();
    if (!opener || document.activeElement !== opener) focusFallback()?.focus();
  };
  useLayoutEffect(() => actions.scope.onRetire(() => {
    if (panel.current?.contains(document.activeElement)) returnFocus();
  }), [actions, kind, focusFallback]);
  return <div ref={panel}>{children(() => { onDismiss(); returnFocus(); })}</div>;
}
