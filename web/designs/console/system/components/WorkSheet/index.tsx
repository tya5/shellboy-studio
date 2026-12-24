import { CommittedFocusScope, returnFocusAfterCommit } from "../../focus";
import { createContext, type ComponentChildren, type JSX } from "preact";
import { ModalOverlaySlot, ModalSurface, useOverlayOwner } from "../OverlayHost";
import { Button, IconButton } from "../Button";
import { useContext, useId, useLayoutEffect, useRef } from "preact/hooks";
import { type ControlState, HELD } from "../../connection-status";

export function useWorkSheetDialog({ open, onClose, getReturnFocusTarget, focusOnOpen, dismissOnOutside = true, committedReturn = false }: { committedReturn?: boolean; open: boolean; onClose: () => void; getReturnFocusTarget: () => HTMLElement | null; focusOnOpen?: () => void; dismissOnOutside?: boolean }) {
  const owner = useOverlayOwner();
  const focusScope = useContext(CommittedFocusScope);
  const ref = useRef<HTMLDialogElement>(null);
  const returnTarget = useRef(getReturnFocusTarget);
  returnTarget.current = getReturnFocusTarget;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !owner) return;
    const close = () => {
      if (!dialog.open) return;
      const active = document.activeElement;
      const ownedFocus = dialog.contains(active);
      const resolve = returnTarget.current;
      owner.retire(dialog);
      dialog.close();
      if (!committedReturn) { resolve()?.focus(); return; }
      // Native close can synchronously restore a different element than the opener.
      const fromClose = ownedFocus ? document.activeElement : null;
      if (focusScope) focusScope.retireSheet(fromClose, resolve);
      else if (ownedFocus) void returnFocusAfterCommit(resolve, fromClose);
    };
    if (!open) { close(); return; }
    if (!dialog.open) dialog.showModal();
    focusOnOpen?.();
    return close;
  }, [open, owner, focusScope]);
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
  focus?: "initial" | { transition: string } | undefined;
};

/** `state`: the confirmation's own control state (Button README); ready when absent. */
type Confirmation = { label: string; visible: boolean; state?: ControlState | undefined; activate: () => void };

type SheetBase = { committedReturn?: boolean; open: boolean; title: string; onClose: () => void; children: ComponentChildren; role?: "dialog" | "alertdialog"; dismissOnOutside?: boolean; describedBy?: string; onKeyDown?: JSX.KeyboardEventHandler<HTMLDialogElement>; keyShortcuts?: string; getReturnFocusTarget: () => HTMLElement | null };
type FooterClose = CloseControl & { placement: "footer" | "compact-footer" };
type NoFooter = { footerActions?: never; afterFooterActions?: never; confirmation?: never; pickerLayout?: never; previewLayout?: never; footerNote?: never };

/** Footer props exist only where the footer renders: a header sheet cannot be given an action it would drop. */
type WorkSheetProps =
  | (SheetBase & NoFooter & { close: Omit<CloseControl, "placement"> & { placement?: "header" } })
  | (SheetBase & { close: FooterClose; footerActions?: ComponentChildren; afterFooterActions?: ComponentChildren; confirmation?: Confirmation; pickerLayout?: never; previewLayout?: never; footerNote?: never })
  | (SheetBase & { close: FooterClose; footerActions?: ComponentChildren; confirmation?: Confirmation; afterFooterActions?: never; pickerLayout: true; previewLayout?: boolean; footerNote?: ComponentChildren });

const RetiringAction = createContext<(action: HTMLElement) => void>(() => {});

export function WorkSheetRetiringRegion({ visible, children }: { visible: boolean; children: ComponentChildren }) {
  const region = useRef<HTMLDivElement>(null);
  const retire = useContext(RetiringAction);
  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    if (!visible) retire(element);
    element.hidden = !visible;
  }, [visible, retire]);
  return <div ref={region}>{children}</div>;
}

export function WorkSheet(props: WorkSheetProps) {
  return <ModalSurface><WorkSheetDialog {...props} /></ModalSurface>;
}

function WorkSheetDialog({ open, title, close, onClose, children, role = "dialog", dismissOnOutside = true, describedBy, footerActions, afterFooterActions, confirmation, pickerLayout, previewLayout, footerNote, getReturnFocusTarget, committedReturn, onKeyDown, keyShortcuts }: WorkSheetProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const titleId = `work-sheet-title-${useId()}`;
  const bodyId = `work-sheet-body-${useId()}`;
  const { label, placement = "header", focus } = close;
  const dialog = useWorkSheetDialog({ open, onClose, getReturnFocusTarget, dismissOnOutside, committedReturn });
  const focusRequested = focus !== undefined;
  const transition = typeof focus === "object" ? focus.transition : undefined;
  useLayoutEffect(() => {
    if (open && focusRequested) closeButton.current?.focus();
  }, [open, focusRequested, transition]);
  const retireAction = (action: HTMLElement) => {
    if (action.contains(document.activeElement)) closeButton.current?.focus({ preventScroll: true });
  };
  const showConfirmation = confirmation?.visible === true;
  useLayoutEffect(() => {
    const button = confirmButton.current;
    if (!button) return;
    // Move owned focus before hiding the retiring action; leave other focus alone.
    if (!showConfirmation) retireAction(button);
    button.hidden = !showConfirmation;
  }, [showConfirmation]);
  const confirmationAction = confirmation ? <Button buttonRef={confirmButton} class="work-sheet-confirmation" variant="stop-confirm"
    state={showConfirmation ? confirmation.state : HELD}
    onClick={() => confirmation.activate()}>{confirmation.label}</Button> : null;
  const props = { buttonRef: closeButton, onClick: onClose };
  const inFooter = placement !== "header";
  const closeAction = inFooter || role === "alertdialog" ? <Button {...props} variant="ghost">{label}</Button>
    : <IconButton {...props} glyph="settings.close" label={label} />;
  return <dialog {...dialog} onKeyDown={onKeyDown} aria-keyshortcuts={keyShortcuts} data-picker-sheet={pickerLayout || undefined} data-picker-preview={previewLayout || undefined} class={placement === "compact-footer" ? "work-sheet work-sheet-footer-close" : "work-sheet"} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy ?? bodyId}>
    <div class="work-sheet-head" data-sheet-head=""><h2 id={titleId}>{title}</h2>{!inFooter && closeAction}</div>
    <div id={bodyId} class="work-sheet-body" data-sheet-body=""><RetiringAction.Provider value={retireAction}>{children}</RetiringAction.Provider>{inFooter && !pickerLayout ? <><div class="work-sheet-actions">{closeAction}{footerActions}{confirmationAction}</div>{afterFooterActions}</> : null}</div>
    {pickerLayout ? <footer>{footerNote}<div class="work-sheet-actions" data-sheet-actions="">{closeAction}{footerActions}{confirmationAction}</div></footer> : null}
    <ModalOverlaySlot />
  </dialog>;
}
