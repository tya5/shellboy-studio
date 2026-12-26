import { CommittedFocusScope, returnFocusAfterCommit } from "../../focus";
import { createContext, type ComponentChildren, type JSX } from "preact";
import { ModalOverlaySlot, ModalSurface, useOverlayOwner } from "../OverlayHost";
import { Button, IconButton } from "../Button";
import { Notice } from "../Notice";
import { useContext, useId, useLayoutEffect, useRef } from "preact/hooks";
import { type ControlState, HELD } from "../../connection-status";
import { SUBJECT_READY } from "../../../../../ui-core/src/accepted-page";
import { CopyButton } from "../CopyButton";
import { Section } from "../../section/Section";
import type { ListRowSpec, PropertyRowSpec } from "../../section/spec";
import type { Translate } from "../../../../../ui-core/src/i18n";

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
  /**
   * The footer Cancel (Studio 640). Its word never changes: `state` is `running` while a sent action cannot be stopped,
   * and absent where Cancel still stops the work. A sheet with no action left passes none, and its footer goes.
   */
  cancel?: { label: string; state?: ControlState | undefined };
};

/**
 * `state`: the confirmation's own control state (Button README); ready when absent. `reason`: words the person can act on;
 * they stand at the start of the footer row and the confirmation is unavailable by them, as App launch's Open (Studio 640).
 */
type Confirmation = { label: string; visible: boolean; state?: ControlState | undefined; reason?: string | undefined; activate: () => void };

/**
 * The sheet's outcome, in one place directly above the footer (Studio 640, 655).
 * A refusal is the bad Notice; a result is fact rows, drawn like the Facts part.
 */
export type SheetOutcome = { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "result"; readonly t: Translate; readonly language: string; readonly title: string; readonly facts: readonly PropertyRowSpec[] };

type SheetBase = { outcome?: SheetOutcome | undefined; committedReturn?: boolean; open: boolean; title: string; onClose: () => void; children: ComponentChildren; role?: "dialog" | "alertdialog"; dismissOnOutside?: boolean; describedBy?: string; onKeyDown?: JSX.KeyboardEventHandler<HTMLDialogElement>; keyShortcuts?: string; getReturnFocusTarget: () => HTMLElement | null };
type FooterClose = CloseControl & { placement: "footer" | "compact-footer" };
type NoFooter = { footerActions?: never; confirmation?: never; pickerLayout?: never; previewLayout?: never; footerNote?: never };

/** Footer props exist only where the footer renders: a header sheet cannot be given an action it would drop. */
type WorkSheetProps =
  | (SheetBase & NoFooter & { close: Omit<CloseControl, "placement"> & { placement?: "header" } })
  | (SheetBase & { close: FooterClose; footerActions?: ComponentChildren; confirmation?: Confirmation; pickerLayout?: never; previewLayout?: never; footerNote?: ComponentChildren })
  | (SheetBase & { close: FooterClose; footerActions?: ComponentChildren; confirmation?: Confirmation; pickerLayout: true; previewLayout?: boolean; footerNote?: ComponentChildren });

const FOCUSABLE = "input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),a[href],[tabindex]:not([tabindex='-1'])";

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
  return <div ref={region} class="work-sheet-region">{children}</div>;
}

export function WorkSheet(props: WorkSheetProps) {
  return <ModalSurface><WorkSheetDialog {...props} /></ModalSurface>;
}

function WorkSheetDialog({ outcome, open, title, close, onClose, children, role = "dialog", dismissOnOutside = true, describedBy, footerActions, confirmation, pickerLayout, previewLayout, footerNote, getReturnFocusTarget, committedReturn, onKeyDown, keyShortcuts }: WorkSheetProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const titleId = `work-sheet-title-${useId()}`;
  const bodyId = `work-sheet-body-${useId()}`;
  const { label, placement = "header", focus } = close;
  const dialog = useWorkSheetDialog({ open, onClose, getReturnFocusTarget, dismissOnOutside, committedReturn });
  const focusRequested = focus !== undefined;
  const transition = typeof focus === "object" ? focus.transition : undefined;
  useLayoutEffect(() => {
    if (open && focusRequested) (cancelButton.current ?? closeButton.current)?.focus();
    // Without a requested target, the native dialog focus lands on the heading's close icon; the body's first control takes
    // it instead, and the icon keeps it only when the body has nothing to focus (Studio 640). Focus the body already took stays.
    else if (open && document.activeElement === closeButton.current) body.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, [open, focusRequested, transition]);
  const retireAction = (action: HTMLElement) => {
    if (action.contains(document.activeElement)) (cancelButton.current ?? closeButton.current)?.focus({ preventScroll: true });
  };
  const showConfirmation = confirmation?.visible === true;
  const reasonId = `work-sheet-reason-${useId()}`;
  const reason = showConfirmation && confirmation.state?.kind !== "running" ? confirmation.reason : undefined;
  useLayoutEffect(() => {
    const button = confirmButton.current;
    if (!button) return;
    // Move owned focus before hiding the retiring action; leave other focus alone.
    if (!showConfirmation) retireAction(button);
    button.hidden = !showConfirmation;
  }, [showConfirmation]);
  const confirmationAction = confirmation ? <Button buttonRef={confirmButton} class="work-sheet-confirmation" variant="stop-confirm"
    state={!showConfirmation ? HELD : reason !== undefined ? { kind: "unavailable", by: reasonId } : confirmation.state}
    onClick={() => confirmation.activate()}>{confirmation.label}</Button> : null;
  const inFooter = placement !== "header";
  // Closing is always the icon at the inline end of the heading row; the footer holds only Cancel and the actions (Studio 640).
  const iconClose = <IconButton buttonRef={closeButton} onClick={onClose} glyph="settings.close" label={label} />;
  const cancel = close.cancel;
  const closeAction = inFooter && cancel ? <Button buttonRef={cancelButton} variant="ghost" state={cancel.state} onClick={onClose}>{cancel.label}</Button> : null;
  return <dialog {...dialog} onKeyDown={onKeyDown} aria-keyshortcuts={keyShortcuts} data-picker-sheet={pickerLayout || undefined} data-picker-preview={previewLayout || undefined} class={placement === "compact-footer" ? "work-sheet work-sheet-footer-close" : "work-sheet"} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy ?? bodyId}>
    <div class="work-sheet-head" data-sheet-head=""><h2 id={titleId}>{title}</h2>{iconClose}</div>
    <div ref={body} id={bodyId} class="work-sheet-body" data-sheet-body=""><RetiringAction.Provider value={retireAction}>{children}</RetiringAction.Provider></div>
    {outcome ? <div class="work-sheet-outcome" data-sheet-outcome={outcome.kind}>{outcome.kind === "refused" ? <Notice tone="bad">{outcome.message}</Notice>
      : <SheetFacts t={outcome.t} language={outcome.language} title={outcome.title} rows={outcome.facts} />}</div> : null}
    {pickerLayout ? <footer>{footerNote}<div class="work-sheet-actions" data-sheet-actions="">{closeAction}{footerActions}{confirmationAction}</div></footer>
      // With no action left the footer goes (Studio 640); it stays mounted so a retiring confirmation can hand off its focus.
      : inFooter ? <footer class="work-sheet-footer" hidden={!(closeAction || footerActions || showConfirmation)}>{reason !== undefined ? <div class="work-sheet-note"><span id={reasonId}>{reason}</span></div> : footerNote ? <div class="work-sheet-note">{footerNote}</div> : null}<div class="work-sheet-actions" data-sheet-actions="">{closeAction}{footerActions}{confirmationAction}</div></footer> : null}
    <ModalOverlaySlot />
  </dialog>;
}

/** One numbered step; its command, if any, stands in one boxed row with copy at the end. */
export type SheetStep = { readonly id: string; readonly text: string; readonly command?: { readonly text: string; readonly copyLabel: string; readonly copiedLabel: string } };

function SheetFacts({ t, language, title, rows }: { t: Translate; language: string; title: string; rows: readonly PropertyRowSpec[] }) {
  return <div class="sheet-facts" data-sheet-part="facts"><Section labelOnly t={t} language={language} subject={`sheet-facts-${title}`} spec={{ title, state: SUBJECT_READY, rows }} /></div>;
}

/**
 * The inside of a sheet, as typed parts in one order, each only if it has content:
 * choice, facts (property rows), what happens (one paragraph, at most two sentences), options (described rows with a trailing
 * action), steps (Studio 640, 655). The outcome and the footer belong to WorkSheet. A screen passes no free paragraphs.
 */
export function SheetParts({ t, language, title, choices, facts, effect, effectId, options, steps, reference }: {
  t: Translate; language: string; title: string;
  choices?: readonly ListRowSpec[]; facts?: readonly PropertyRowSpec[]; effect?: string; effectId?: string;
  options?: readonly ListRowSpec[]; steps?: readonly SheetStep[]; reference?: { readonly href: string; readonly label: string };
}) {
  return <>
    {choices?.length ? <div class="sheet-choices" data-sheet-part="choices"><Section labelOnly t={t} language={language} subject={`sheet-choices-${title}`} spec={{ title, state: SUBJECT_READY, rows: choices }} /></div> : null}
    {facts?.length ? <SheetFacts t={t} language={language} title={title} rows={facts} /> : null}
    {effect ? <p class="sheet-effect" id={effectId}>{effect}</p> : null}
    {options?.length ? <div class="sheet-options" data-sheet-part="options"><Section labelOnly t={t} language={language} subject={`sheet-options-${title}`} spec={{ title, state: SUBJECT_READY, rows: options }} /></div> : null}
    {steps?.length ? <div class="sheet-instructions"><ol class="sheet-steps" role="list">{steps.map(step => <li key={step.id}><span class="sheet-step-text">{step.text}</span>
      {step.command ? <div class="sheet-command"><code>{step.command.text}</code><CopyButton text={step.command.text} label={step.command.copyLabel} copiedLabel={step.command.copiedLabel} /></div> : null}</li>)}</ol>{reference && <a class="nav-link sheet-step-reference" href={reference.href}>{reference.label}</a>}</div> : null}
  </>;
}
