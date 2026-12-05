import { returnFocusAfterCommit } from "../../focus";
import type { ComponentChildren, JSX } from "preact";
import { ModalOverlaySlot, ModalSurface, useOverlayOwner } from "../OverlayHost";
import { Button, IconButton } from "../Button";
import { useId, useLayoutEffect, useRef } from "preact/hooks";

export function useWorkSheetDialog({ open, onClose, getReturnFocusTarget, focusOnOpen, dismissOnOutside = true, committedReturn = false }: { committedReturn?: boolean; open: boolean; onClose: () => void; getReturnFocusTarget: () => HTMLElement | null; focusOnOpen?: () => void; dismissOnOutside?: boolean }) {
  const owner = useOverlayOwner();
  const ref = useRef<HTMLDialogElement>(null);
  const returnTarget = useRef(getReturnFocusTarget);
  returnTarget.current = getReturnFocusTarget;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !owner) return;
    const close = () => {
      if (!dialog.open) return;
      const ownedFocus = dialog.contains(document.activeElement);
      const resolve = returnTarget.current;
      owner.retire(dialog);
      dialog.close();
      if (!committedReturn) resolve()?.focus();
      else if (ownedFocus) returnFocusAfterCommit(resolve, document.activeElement);
    };
    if (!open) { close(); return; }
    if (!dialog.open) dialog.showModal();
    focusOnOpen?.();
    return close;
  }, [open, owner]);
  return { ref, "data-overlay-modal": "", onClick: (event: JSX.TargetedMouseEvent<HTMLDialogElement>) => {
    if (dismissOnOutside && event.target === event.currentTarget && event.button === 0 && !event.ctrlKey) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }
  }, onCancel: (event: Event) => { event.preventDefault(); onClose(); } };
}

type CloseControl = {
  label: string;
  placement?: "header" | "footer" | "compact-footer";
  variant?: "ghost";
  focus?: "initial" | { transition: string } | undefined;
};

type WorkSheetProps = { close: CloseControl; committedReturn?: boolean; open: boolean; title: string; onClose: () => void; children: ComponentChildren; role?: "dialog" | "alertdialog"; dismissOnOutside?: boolean; describedBy?: string; footerActions?: ComponentChildren; pickerLayout?: boolean; previewLayout?: boolean; footerNote?: ComponentChildren; onKeyDown?: JSX.KeyboardEventHandler<HTMLDialogElement>; keyShortcuts?: string; getReturnFocusTarget: () => HTMLElement | null };

export function WorkSheet(props: WorkSheetProps) {
  return <ModalSurface><WorkSheetDialog {...props} /></ModalSurface>;
}

function WorkSheetDialog({ open, title, close, onClose, children, role = "dialog", dismissOnOutside = true, describedBy, footerActions, pickerLayout, previewLayout, footerNote, getReturnFocusTarget, committedReturn, onKeyDown, keyShortcuts }: WorkSheetProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = `work-sheet-title-${useId()}`;
  const bodyId = `work-sheet-body-${useId()}`;
  const { label, placement = "header", focus } = close;
  const dialog = useWorkSheetDialog({ open, onClose, getReturnFocusTarget, dismissOnOutside, committedReturn });
  const focusRequested = focus !== undefined;
  const transition = typeof focus === "object" ? focus.transition : undefined;
  useLayoutEffect(() => {
    if (open && focusRequested) closeButton.current?.focus();
  }, [open, focusRequested, transition]);
  const props = { buttonRef: closeButton, onClick: onClose };
  const inFooter = placement !== "header";
  const closeAction = inFooter || role === "alertdialog" ? <Button {...props} variant={close.variant}>{label}</Button>
    : <IconButton {...props} glyph="settings.close" label={label} />;
  return <dialog {...dialog} onKeyDown={onKeyDown} aria-keyshortcuts={keyShortcuts} data-picker-sheet={pickerLayout || undefined} data-picker-preview={previewLayout || undefined} class={placement === "compact-footer" ? "work-sheet work-sheet-footer-close" : "work-sheet"} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy ?? bodyId}>
    <div class="work-sheet-head" data-sheet-head=""><h2 id={titleId}>{title}</h2>{!inFooter && closeAction}</div>
    <div id={bodyId} class="work-sheet-body" data-sheet-body="">{children}{inFooter && !pickerLayout ? <div class="work-sheet-actions">{closeAction}{footerActions}</div> : null}</div>
    {pickerLayout ? <footer>{footerNote}<div class="work-sheet-actions" data-sheet-actions="">{closeAction}{footerActions}</div></footer> : null}
    <ModalOverlaySlot />
  </dialog>;
}
