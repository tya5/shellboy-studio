import { CommittedFocusScope, returnFocusAfterCommit, tabStops, visibleFocusTarget } from "../../focus";
import { createContext, type ComponentChildren, type JSX } from "preact";
import { ModalOverlaySlot, ModalSurface, useOverlayOwner } from "../OverlayHost";
import { Button, IconButton } from "../Button";
import { Notice } from "../Notice";
import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type ControlState, HELD } from "../../connection-status";
import { SUBJECT_READY } from "../../../../../ui-core/src/accepted-page";
import { CopyButton } from "../CopyButton";
import { SheetChoiceRows } from "../ListRow";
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

/** The close icon's name is always the Close word; WorkSheet owns it, so no caller can name the icon otherwise (Studio 640). */
type CloseControl = {
  placement?: "header" | "footer" | "compact-footer";
  /** `sheet`: nobody pressed anything to open this sheet, so where the body has no field the sheet itself takes the focus. */
  focus?: "initial" | "sheet" | { transition: string } | undefined;
  /**
   * The footer Cancel (Studio 640). Its word never changes: `state` is `running` while a sent action cannot be stopped,
   * and absent where Cancel still stops the work. A sheet with no action left passes none, and its footer goes.
   */
  cancel?: { label: string; state?: ControlState | undefined };
};

/**
 * The sheet's one main action; the footer's note and presence follow from it (Studio 640). `state`: its control state (Button
 * README); ready when absent. `reason`: words the person can act on; while it is not running they stand at the start of the
 * footer row and the action is unavailable by them. `variant`: stop-confirm unless the act is a plain go-ahead (`primary`,
 * App launch's Open). `form`: the action is the native submit of that form instead of `activate`.
 */
type Confirmation = { label: string; visible: boolean; state?: ControlState | undefined; reason?: string | undefined; variant?: "primary" | "ghost" }
  & ({ activate: () => void; form?: never } | { form: string; activate?: never });

/**
 * The sheet's outcome, in one place directly above the footer (Studio 640, 655).
 * A refusal is the bad Notice; a change that asks to look again (Trim's stale preview) is the wait Notice; a result is fact
 * rows, drawn like the Facts part. A failure's next action (Retry) follows its
 * message in that Notice, as in every failure Notice (Notice README, Studio 659); the footer keeps Cancel.
 */
/** The Notice outcome's action is always the Retry form (Button README); the caller supplies what runs. A new Trim preview has its own label. */
export type SheetOutcomeAction = { readonly retry?: "thread.trimRefresh"; readonly run: () => void; readonly state?: ControlState | undefined };
export type SheetOutcome = { readonly kind: "refused" | "changed"; readonly message: string; readonly action?: SheetOutcomeAction; readonly dismiss?: () => void; readonly diagnostic?: JSX.Element }
  | { readonly kind: "result"; readonly t: Translate; readonly language: string; readonly title: string; readonly facts: readonly PropertyRowSpec[] };

/** Each Retry draws its literal key, so check-retry-variant.mjs reads it here as everywhere (Studio issue 658). */
function OutcomeRetry({ t, action, buttonRef }: { t: Translate; action: SheetOutcomeAction; buttonRef: (node: HTMLButtonElement | null) => void }) {
  const press = { state: action.state, onClick: action.run, buttonRef };
  return action.retry === "thread.trimRefresh" ? <Button variant="retry" {...press}>{t("thread.trimRefresh")}</Button>
    : <Button variant="retry" {...press}>{t("action.retry")}</Button>;
}

type SheetBase = { t: Translate; outcome?: SheetOutcome | undefined; committedReturn?: boolean; open: boolean; title: string; onClose: () => void; children: ComponentChildren; role?: "dialog" | "alertdialog"; dismissOnOutside?: boolean; describedBy?: string; onKeyDown?: JSX.KeyboardEventHandler<HTMLDialogElement>; keyShortcuts?: string; getReturnFocusTarget: () => HTMLElement | null };
type FooterClose = CloseControl & { placement: "footer" | "compact-footer" };
type NoFooter = { footerActions?: never; confirmation?: never; pickerLayout?: never; previewLayout?: never; footerNote?: never };

/** Footer props exist only where the footer renders: a header sheet cannot be given an action it would drop. */
type WorkSheetProps =
  | (SheetBase & NoFooter & { close: Omit<CloseControl, "placement"> & { placement?: "header" } })
  | (SheetBase & { close: FooterClose; footerActions?: ComponentChildren; confirmation?: Confirmation; pickerLayout?: never; previewLayout?: never; footerNote?: never })
  | (SheetBase & { close: FooterClose; footerActions?: ComponentChildren; confirmation?: Confirmation; pickerLayout: true; previewLayout?: boolean; footerNote?: ComponentChildren });

const RetiringAction = createContext<(action: HTMLElement) => void>(() => {});

/**
 * Content that retires with its source (a preview, an open step). On retirement it hands off only focus it owned, then drops
 * what it showed: the last shown content stays for that one hand-off render and is never kept as a second display source.
 */
export function WorkSheetRetiringRegion({ visible, children }: { visible: boolean; children: ComponentChildren }) {
  const region = useRef<HTMLDivElement>(null);
  const retire = useContext(RetiringAction);
  const shown = useRef<ComponentChildren>(visible ? children : null);
  if (visible) shown.current = children;
  const [, dropped] = useState(0);
  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    element.hidden = !visible;
    if (visible || shown.current === null) return;
    retire(element);
    shown.current = null;
    dropped(n => n + 1);
  }, [visible, retire]);
  return <div ref={region} class="work-sheet-region" hidden={!visible}>{visible ? children : shown.current}</div>;
}

export function WorkSheet(props: WorkSheetProps) {
  return <ModalSurface><WorkSheetDialog {...props} /></ModalSurface>;
}

function WorkSheetDialog({ t, outcome, open, title, close, onClose, children, role = "dialog", dismissOnOutside = true, describedBy, footerActions, confirmation, pickerLayout, previewLayout, footerNote, getReturnFocusTarget, committedReturn, onKeyDown, keyShortcuts }: WorkSheetProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement | null>(null);
  const bindRetryButton = useCallback((node: HTMLButtonElement | null) => {
    const previous = retryButton.current;
    retryButton.current = node;
    // The ref detaches before removal, while we can still tell whether Retry owns focus.
    if (!node && previous && previous === document.activeElement) {
      void returnFocusAfterCommit(() => {
        const region = body.current;
        if (!region?.closest("dialog[open]") || retryButton.current) return null;
        return tabStops(region).find(field => field.matches('input,select,textarea,[contenteditable]'))
          ?? visibleFocusTarget(confirmButton.current)
          ?? visibleFocusTarget(cancelButton.current)
          ?? visibleFocusTarget(closeButton.current);
      }, previous);
    }
  }, []);
  const titleId = `work-sheet-title-${useId()}`;
  const bodyId = `work-sheet-body-${useId()}`;
  const { placement = "header", focus } = close;
  const dialog = useWorkSheetDialog({ open, onClose, getReturnFocusTarget, dismissOnOutside, committedReturn });
  const onSheet = focus === "sheet";
  const focusRequested = focus !== undefined && !onSheet;
  const transition = typeof focus === "object" ? focus.transition : undefined;
  useLayoutEffect(() => {
    if (open && focusRequested) (cancelButton.current ?? closeButton.current)?.focus();
    // Without a requested target, the body's first tab stop takes the focus, and the heading's close icon only when the body has
    // none (Studio 640). Focus the body already took stays.
    else if (open && body.current && !body.current.contains(document.activeElement)) (tabStops(body.current)[0] ?? (onSheet ? dialog.ref.current : closeButton.current))?.focus();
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
  const confirmationProps = confirmation && { buttonRef: confirmButton, class: "work-sheet-confirmation",
    state: !showConfirmation ? HELD : reason !== undefined ? { kind: "unavailable" as const, by: reasonId } : confirmation.state,
    ...(confirmation.form !== undefined ? { type: "submit" as const, form: confirmation.form } : { onClick: () => confirmation.activate() }) };
  const confirmationAction = confirmation && confirmationProps && (confirmation.variant === "ghost"
    ? <Button {...confirmationProps} variant="ghost">{confirmation.label}</Button>
    : <Button {...confirmationProps} variant={confirmation.variant ?? "stop-confirm"}>{confirmation.label}</Button>);
  const inFooter = placement !== "header";
  // Closing is always the icon at the inline end of the heading row; the footer holds only Cancel and the actions (Studio 640).
  const iconClose = <IconButton buttonRef={closeButton} onClick={onClose} glyph="settings.close" label={t("common.close")} />;
  const cancel = close.cancel;
  const closeAction = inFooter && cancel ? <Button buttonRef={cancelButton} variant="ghost" state={cancel.state} onClick={onClose}>{cancel.label}</Button> : null;
  return <dialog {...dialog} tabIndex={onSheet ? -1 : undefined} autofocus={onSheet || undefined} onKeyDown={onKeyDown} aria-keyshortcuts={keyShortcuts} data-picker-sheet={pickerLayout || undefined} data-picker-preview={previewLayout || undefined} class={placement === "compact-footer" ? "work-sheet work-sheet-footer-close" : "work-sheet"} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy ?? bodyId}>
    <div class="work-sheet-head" data-sheet-head=""><h2 id={titleId}>{title}</h2>{iconClose}</div>
    <div ref={body} id={bodyId} class="work-sheet-body" data-sheet-body=""><RetiringAction.Provider value={retireAction}>{children}</RetiringAction.Provider></div>
    {outcome ? <div class="work-sheet-outcome" data-sheet-outcome={outcome.kind}>{outcome.kind !== "result" ? <Notice tone={outcome.kind === "refused" ? "bad" : "wait"} actions={outcome.action ? <OutcomeRetry t={t} action={outcome.action} buttonRef={bindRetryButton} /> : outcome.dismiss ? <IconButton glyph="settings.close" label={t("conn.noticeDismiss")} onClick={outcome.dismiss} /> : undefined}>{outcome.message}{outcome.diagnostic && <> {outcome.diagnostic}</>}</Notice>
      : <SheetFacts t={outcome.t} language={outcome.language} title={outcome.title} rows={outcome.facts} />}</div> : null}
    {/* One footer: present while an action is left (Studio 640), mounted so a retiring confirmation can hand off its focus.
      Its note is the main action's reason; a picker's own note keeps the picker geometry. */}
    {inFooter ? <footer class={pickerLayout ? undefined : "work-sheet-footer"} hidden={!(closeAction || footerActions || showConfirmation)}>
      {reason !== undefined ? <div class="work-sheet-note"><span id={reasonId}>{reason}</span></div> : footerNote}
      <div class="work-sheet-actions" data-sheet-actions="">{closeAction}{footerActions}{confirmationAction}</div></footer> : null}
    <ModalOverlaySlot />
  </dialog>;
}

/** A Thread as a sheet fact (Studio 640, 660): its name at the start, its short ID in code at the end. Every sheet uses this one row. */
export function threadFact(title: string | undefined, threadId: string): PropertyRowSpec {
  const short = threadId.slice(0, 8);
  return { family: "property", id: `thread:${threadId}`, label: title || short, value: { kind: "command", command: short } };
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
    {choices?.length ? <div class="sheet-choices" data-sheet-part="choices"><SheetChoiceRows.Provider value={true}><Section labelOnly t={t} language={language} subject={`sheet-choices-${title}`} spec={{ title, state: SUBJECT_READY, rows: choices }} /></SheetChoiceRows.Provider></div> : null}
    {facts?.length ? <SheetFacts t={t} language={language} title={title} rows={facts} /> : null}
    {effect ? <p class="sheet-effect" id={effectId}>{effect}</p> : null}
    {options?.length ? <div class="sheet-options" data-sheet-part="options"><Section labelOnly t={t} language={language} subject={`sheet-options-${title}`} spec={{ title, state: SUBJECT_READY, rows: options }} /></div> : null}
    {steps?.length ? <div class="sheet-instructions"><ol class="sheet-steps" role="list">{steps.map(step => <li key={step.id}><span class="sheet-step-text">{step.text}</span>
      {step.command ? <div class="sheet-command"><code>{step.command.text}</code><CopyButton text={step.command.text} label={step.command.copyLabel} copiedLabel={step.command.copiedLabel} /></div> : null}</li>)}</ol>{reference && <a class="nav-link sheet-step-reference" href={reference.href}>{reference.label}</a>}</div> : null}
  </>;
}
