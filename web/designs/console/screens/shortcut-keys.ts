import { effect } from "@preact/signals-core";
import { commands, invokeCommand, isImeKeydown, keyboardCommand, type CommandTargets, type KeyFacts } from "../../../ui-core/src/commands";
import type { AppModel } from "../../../ui-core/src/model";
import { hasKeyboardLayer } from "../system/components/OverlayHost";

export function customStroke(e: KeyFacts) {
  return e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "x" ? "Ctrl+X"
      : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^Digit[0-9]$/.test(e.code ?? "") ? `Alt+${e.code!.slice(5)}`
      : !e.ctrlKey && !e.altKey && !e.metaKey ? e.key : undefined;
}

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
      || target?.closest('input,textarea,select,iframe,[role="textbox"],[contenteditable]:not([contenteditable="false"])')
      || /^(Dead|Process|Unidentified)$/.test(e.key)) { clear(); return; }
    if (/^(Alt|Control|Meta|Shift)$/.test(e.key)) return;
    const rows = route.view === "enrolled" ? [] : selection?.active.peek();
    if (selection && !rows) return;
    const conversation = route.view === "conversation" && !!model.binding.peek()?.handle;
    const stroke = customStroke(e);
    const scoped = rows?.filter(row => (row.scope === route.view || row.scope === "everywhere")
      && (commands[row.command].scope !== "conversation" || conversation)).sort((a, b) => Number(b.scope === route.view) - Number(a.scope === route.view));
    if (prefix && e.repeat) return;
    const second = prefix && scoped?.find(row => row.keys?.length === 2 && row.keys[0] === prefix && row.keys[1] === stroke);
    clear();
    const first = second || scoped?.find(row => row.keys?.[0] === stroke && row.keys);
    if (first) {
      if (first.keys?.length === 2 && !second) {
        if (!e.repeat) {
          prefix = stroke;
          cancel = model.scheduler.timeout(clear, 3000);
          overlay.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "hidden", "aria-modal", "data-keyboard-layer"] });
        }
        e.preventDefault();
      } else if (invokeCommand(first.command, targets())) e.preventDefault();
      return;
    }
    const omitted = new Set(scoped?.filter(row => !row.keys).map(row => row.command));
    const id = keyboardCommand(e, conversation ? "conversation" : "studio", false, omitted);
    if (id && invokeCommand(id, targets())) e.preventDefault();
  };
  const events = { keydown: onKey, blur, focusin: clear, focusout: blur, pointerdown: clear, compositionstart: start, compositionend: blur };
  for (const [event, listener] of Object.entries(events)) addEventListener(event, listener as EventListener, event !== "keydown");
  return () => {
    for (const [event, listener] of Object.entries(events)) removeEventListener(event, listener as EventListener, event !== "keydown");
    stop(); clear();
  };
}
