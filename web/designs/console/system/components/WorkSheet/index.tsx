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

type CloseControl = {
  label: string;
  placement?: "header" | "footer" | "compact-footer";
  dismissible?: boolean;
  focus?: "initial" | "follow" | undefined;
};

export function WorkSheet({ open, title, close, onClose, children, role = "dialog", dismissOnOutside = true, describedBy, footerActions, getReturnFocusTarget, committedReturn }: { close: CloseControl; committedReturn?: boolean; open: boolean; title: string; onClose: () => void; children: ComponentChildren; role?: "dialog" | "alertdialog"; dismissOnOutside?: boolean; describedBy?: string; footerActions?: ComponentChildren; getReturnFocusTarget: () => HTMLElement | null }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = `work-sheet-title-${useId()}`;
  const bodyId = `work-sheet-body-${useId()}`;
  const { label, placement = "header", dismissible = true, focus } = close;
  const dismiss = () => { if (dismissible) onClose(); };
  const dialog = useWorkSheetDialog({ open, onClose: dismiss, getReturnFocusTarget, dismissOnOutside, committedReturn });
  const followLabel = focus === "follow" ? label : undefined;
  const followDismissibility = focus === "follow" ? dismissible : undefined;
  useLayoutEffect(() => {
    if (open && focus) closeButton.current?.focus();
  }, [open, focus, followLabel, followDismissibility]);
  const props = { buttonRef: closeButton, "aria-disabled": !dismissible || undefined, onClick: dismiss };
  const inFooter = placement !== "header";
  const closeAction = inFooter || role === "alertdialog" ? <Button {...props}>{label}</Button>
    : <IconButton {...props} glyph="settings.close" label={label} />;
  return <dialog {...dialog} class={placement === "compact-footer" ? "work-sheet work-sheet-footer-close" : "work-sheet"} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy ?? bodyId}>
    <div class="work-sheet-head"><h2 id={titleId}>{title}</h2>{!inFooter && closeAction}</div>
    <div id={bodyId} class="work-sheet-body">{children}{inFooter ? <div class="work-sheet-actions">{closeAction}{footerActions}</div> : null}</div>
  </dialog>;
}
