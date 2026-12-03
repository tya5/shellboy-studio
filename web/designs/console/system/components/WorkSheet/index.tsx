import { returnFocusAfterCommit } from "../../focus";
import type { ComponentChildren, JSX } from "preact";
import { Button, IconButton } from "../Button";
import { useId, useLayoutEffect, useRef } from "preact/hooks";

export function useWorkSheetDialog({ open, onClose, getReturnFocusTarget, focusOnOpen, dismissOnOutside = true, committedReturn = false }: { committedReturn?: boolean; open: boolean; onClose: () => void; getReturnFocusTarget: () => HTMLElement | null; focusOnOpen?: () => void; dismissOnOutside?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTarget = useRef(getReturnFocusTarget);
  returnTarget.current = getReturnFocusTarget;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const close = () => {
      if (!dialog.open) return;
      const ownedFocus = dialog.contains(document.activeElement);
      const resolve = returnTarget.current;
      dialog.close();
      if (!committedReturn) resolve()?.focus();
      else if (ownedFocus) returnFocusAfterCommit(resolve, document.activeElement);
    };
    if (!open) { close(); return; }
    if (!dialog.open) dialog.showModal();
    focusOnOpen?.();
    return close;
  }, [open]);
  return { ref, onClick: (event: JSX.TargetedMouseEvent<HTMLDialogElement>) => {
    if (dismissOnOutside && event.target === event.currentTarget && event.button === 0 && !event.ctrlKey) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }
  }, onCancel: (event: Event) => { event.preventDefault(); onClose(); } };
}

export function WorkSheet({ open, title, closeLabel, onClose, children, role = "dialog", dismissOnOutside = true, describedBy, focusCloseOnOpen = false, footerActions, getReturnFocusTarget, committedReturn, footerClose = false, closeBlocked = false, closeFocusPhase }: { footerClose?: boolean; closeBlocked?: boolean; closeFocusPhase?: string; committedReturn?: boolean; open: boolean; title: string; closeLabel: string; onClose: () => void; children: ComponentChildren; role?: "dialog" | "alertdialog"; dismissOnOutside?: boolean; describedBy?: string; focusCloseOnOpen?: boolean; footerActions?: ComponentChildren; getReturnFocusTarget: () => HTMLElement | null }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = `work-sheet-title-${useId()}`;
  const bodyId = `work-sheet-body-${useId()}`;
  const dismiss = () => { if (!closeBlocked) onClose(); };
  const dialog = useWorkSheetDialog({ open, onClose: dismiss, getReturnFocusTarget, dismissOnOutside, committedReturn });
  useLayoutEffect(() => {
    if (open && focusCloseOnOpen) closeButton.current?.focus();
  }, [open, focusCloseOnOpen, closeFocusPhase]);
  const hasFooter = footerClose || !!footerActions;
  return <dialog {...dialog} class={footerClose ? "work-sheet work-sheet-footer-close" : "work-sheet"} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy ?? bodyId}>
    <div class="work-sheet-head"><h2 id={titleId}>{title}</h2>{hasFooter ? null : role === "alertdialog" ? <Button buttonRef={closeButton} aria-disabled={closeBlocked || undefined} onClick={dismiss}>{closeLabel}</Button> : <IconButton glyph="settings.close" buttonRef={closeButton} label={closeLabel} aria-disabled={closeBlocked || undefined} onClick={dismiss} />}</div>
    <div id={bodyId} class="work-sheet-body">{children}{hasFooter ? <div class="work-sheet-actions"><Button buttonRef={closeButton} aria-disabled={closeBlocked || undefined} onClick={dismiss}>{closeLabel}</Button>{footerActions}</div> : null}</div>
  </dialog>;
}
