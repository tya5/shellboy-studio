import { effect } from "@preact/signals-core";
import { commands, invokeCommand, isImeKeydown, type CommandTargets } from "../../../ui-core/src/commands";
import type { AppModel } from "../../../ui-core/src/model";
import { hasKeyboardLayer } from "../system/components/OverlayHost";

import { nextHumanQuestion } from "./inbox-state";
import { resolveShortcut, shortcutAvailable } from "../../../ui-core/src/shortcut-map";

export function listenForShortcuts(model: AppModel, targets: () => CommandTargets) {
  let prefix: string | undefined, cancel: (() => void) | undefined, composing = false;
  const overlay = new MutationObserver(() => { if (hasKeyboardLayer(document)) clear(); });
  const clear = () => { prefix = undefined; overlay.disconnect(); cancel?.(); cancel = undefined; };
  const blur = () => { composing = false; clear(); };
  const start = () => { composing = true; clear(); };
  const stop = effect(() => {
    void model.route.value; void model.binding.value; void model.connection.value;
    void model.shortcuts?.active.value; void model.shortcuts?.resetPressed.value;
    clear();
  });
  const onKey = (e: KeyboardEvent) => {
    const selection = model.shortcuts, route = model.route.peek();
    const target = e.target instanceof Element ? e.target : document.activeElement;
    if (hasKeyboardLayer(document) || e.defaultPrevented || e.getModifierState("AltGraph") || isImeKeydown(e, composing)
      || document.activeElement?.matches("iframe") || target?.closest('input,textarea,select,iframe,[role="textbox"],[contenteditable]:not([contenteditable="false"])')
      || /^(Dead|Process|Unidentified)$/.test(e.key)) { clear(); return; }
    if (/^(Alt|Control|Meta|Shift)$/.test(e.key)) return;
    const rows = route.view === "enrolled" ? [] : selection?.active.peek();
    if (selection && !rows) return;
    const conversation = route.view === "conversation" && route.appName === undefined && !!model.binding.peek()?.handle;
    if (prefix && e.repeat) return;
    const first = resolveShortcut(rows ?? [], route.view === "enrolled" ? "setup" : route.view, e, prefix);
    clear();
    if (!first) return;
    if (first.kind === "prefix") {
      if (!e.repeat) {
        prefix = first.stroke;
        cancel = model.scheduler.timeout(clear, 3000);
        overlay.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "hidden", "aria-modal", "data-keyboard-layer"] });
      }
      e.preventDefault();
      return;
    }
    const actions = targets();
    if (!shortcutAvailable(first.command, { sidebar: !!actions.toggleNav, apps: !model.apps.list.peek().unavailable,
      nextQuestion: !!nextHumanQuestion(model.pending.confirmed?.peek(), model.pending.items.peek()), home: model.homeSelection?.choice.peek()?.kind === "kept" })) return;
    if ((commands[first.command].scope !== "conversation" || conversation) && invokeCommand(first.command, actions)) e.preventDefault();
  };
  const events = { keydown: onKey, blur, focusin: clear, focusout: blur, pointerdown: clear, compositionstart: start, compositionend: blur };
  for (const [event, listener] of Object.entries(events)) addEventListener(event, listener as EventListener, event !== "keydown");
  return () => {
    for (const [event, listener] of Object.entries(events)) removeEventListener(event, listener as EventListener, event !== "keydown");
    stop(); clear();
  };
}
