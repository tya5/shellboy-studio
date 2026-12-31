import type { ComponentChildren, Ref } from "preact";

import { useEffect, useId, useRef, useState } from "preact/hooks";
import { composerAction, dispatchKeyboardCommand } from "../../../../../ui-core/src";
import { Icon } from "../Icon";
import { hasKeyboardLayer } from "../OverlayHost";
import { Button } from "../Button";
import { TooltipBubble, useTooltip } from "../Tooltip";
import { type Control, type ControlState, READY, UNAVAILABLE } from "../../connection-status";

export function Composer(props: { id?: string; textareaRef?: Ref<HTMLTextAreaElement>; label: string; placeholder: string; feedback?: string; feedbackDetail?: string; feedbackActions?: ComponentChildren; shortcutHint?: string; sendLabel: string; /** Send as its owner decides it: running, unavailable (the connection named) or a reason (Studio issues 603, 624). */ send: Control; emptyReason?: string; hasContent?: boolean; draftStatus?: (text: string) => { blocked: boolean; feedback?: string }; controlledDraft?: { readonly?: boolean; text: string; read(): string; update(text: string): void }; attachments?: ComponentChildren; onPaste?: (event: ClipboardEvent) => void; onDrop?: (event: DragEvent) => void; onDragOver?: (event: DragEvent) => void; start?: ComponentChildren; context?: ComponentChildren; stop: { label: string; disabledReason: string; run?: () => void }; disabledInput?: boolean; focusHistory?: () => boolean; onSend?: (text: string) => Promise<boolean> }) {
  // The draft lives in the page's one store (`PageDrafts`); the Composer keeps no copy. Typing stays open while a send
  // is open; only a draft whose files or path are being sent is read-only (Studio issue 618).
  const composing = useRef(false);
  const text = props.controlledDraft?.text ?? "";
  const updateDraft = (value: string) => props.controlledDraft?.update(value);
  const status = props.draftStatus?.(text);
  const feedback = status?.feedback ?? props.feedback;
  // The start-slot text's detail (a failed send's diagnostic) opens in the shared Tooltip; draft admission text has none.
  const detail = status?.feedback ? undefined : props.feedbackDetail;
  const detailId = useId();
  const hint = useTooltip({ label: detail, descriptionId: detailId });

  // The owner's Send first; then the draft's own state: no room for it, or nothing to send.
  const words = (reason: string | undefined): Control => reason ? { state: READY, reason } : { state: UNAVAILABLE };
  const decideSend = (text: string, draft = props.draftStatus?.(text)): Control | undefined => props.send.state.kind !== "ready" || props.send.reason ? props.send
    : draft?.blocked ? words(draft.feedback) : !text.trim() && !props.hasContent ? words(props.emptyReason) : undefined;
  const blocked = decideSend(text, status);
  // Whether a send is open is the model's rule alone; the Composer keeps no latch of its own (Studio issue 618).
  const submit = () => {
    const submittedText = props.controlledDraft?.read() ?? "";
    if (!props.onSend || decideSend(submittedText)) return;
    void props.onSend(submittedText);
  };
  const send = <Button tooltipSlot icon label={props.sendLabel} actionTooltip={props.shortcutHint ?? props.sendLabel} describeActionTooltip={!!props.shortcutHint}
    {...blocked} variant="primary" onClick={submit}>
    <Icon role="composer.send" />
  </Button>;
  return (
    <div class="composer-root" onDrop={props.onDrop} onDragOver={props.onDragOver}>
      {props.attachments}
      <textarea
        disabled={props.disabledInput}
        readOnly={props.controlledDraft?.readonly}
        id={props.id ?? `${detailId}-composer`}
        ref={props.textareaRef}
        data-conversation-composer
        aria-label={props.label}
        placeholder={props.placeholder}
        rows={2}
        value={text}
        onPaste={props.onPaste}
        onInput={(e) => updateDraft(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onBlur={() => { composing.current = false; }}
        onKeyDown={(e) => {
          if (composerAction(e, composing.current) === "send") {
            e.preventDefault();
            submit();
          } else if (!hasKeyboardLayer(e.currentTarget.ownerDocument)
            && dispatchKeyboardCommand(e, "composer", { focusHistory: props.focusHistory }, composing.current)) {
            e.preventDefault();
          }
        }}
      />
      <div class="composer-row">
        {props.start}
        {feedback ? <span class="composer-hint" role="status" tabIndex={detail ? 0 : undefined} aria-describedby={detail ? detailId : undefined} {...hint.handlers}>{feedback}</span> : null}
        <TooltipBubble {...hint.bubble} />
        {props.feedbackActions}
        <div class="right">
          {props.context}
          <Button tooltipSlot icon label={props.stop.label} actionTooltip={props.stop.label} variant="stop" reason={!props.stop.run ? props.stop.disabledReason : undefined} onClick={props.stop.run}>
            <Icon role="action.stop" size="small" />
          </Button>
          {send}
        </div>
      </div>
    </div>
  );
}

export function ComposerAttachmentPicker({ label, state, reason, buttonRef, onPick, source }: {
  label: string; state: ControlState; reason?: string | undefined; buttonRef: import("preact").Ref<HTMLButtonElement>; onPick: (files: readonly File[]) => void; source?: (openDevice: () => void) => ComponentChildren;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <><input ref={input} hidden type="file" multiple onChange={event => {
    onPick(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
  }} />{source ? source(() => input.current?.click()) : <Button tooltipSlot icon buttonRef={buttonRef} label={label} actionTooltip={label} variant="ghost" state={state} reason={reason} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button>}</>;
}

export function ImageThumbnail({ src, file, name, status, detail, remove, onError, onLoad }: {
  onError?: () => void;
  onLoad?: () => void;
  src?: string; file?: File; name: string; status?: string;
  /** The outcome's reason (a refused or lost upload), in the status label's shared Tooltip. */
  detail?: string | undefined;
  remove?: { label: string; run: () => void; ref?: import("preact").Ref<HTMLButtonElement> };
}) {
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const url = src ?? preview;
  return <div class="image-thumbnail" title={name}>
    {url ? <img src={url} alt={name} loading={file ? undefined : "lazy"} onError={onError} onLoad={onLoad} />
      : <span class="image-thumbnail-empty" role="img" aria-label={name}></span>}
    {status && <DraftStatus class="image-thumbnail-status" status={status} detail={detail} />}
    {remove && <Button variant="ghost" buttonRef={remove.ref} icon compactIcon label={remove.label} title={remove.label} class="image-thumbnail-remove" onClick={remove.run}><Icon role="composer.removeAttachment" size="small" /></Button>}
  </div>;
}

export function DraftFileChip({ name, size, status, detail, remove }: {
  name: string; size?: string; status?: string; detail?: string | undefined;
  remove?: { label: string; run: () => void; ref?: import("preact").Ref<HTMLButtonElement> };
}) {
  return <div class={remove ? "draft-file-chip draft-file-token" : "draft-file-chip"}>
    <span><bdi>{name}</bdi><span class="caption muted">{size}</span>{status && <DraftStatus class="caption" status={status} detail={detail} />}</span>
    {remove && <Button variant="ghost" buttonRef={remove.ref} icon compactIcon label={remove.label} title={remove.label} onClick={remove.run}><Icon role="composer.removeAttachment" size="small" /></Button>}
  </div>;
}

/** Pending area notes: one row per note, in note order, above the text field. */
export function AreaNoteList({ heading, children }: { heading: string; children: ComponentChildren }) {
  const id = useId();
  return <section class="area-notes" aria-labelledby={id}><h3 id={id} class="area-notes-heading">{heading}</h3>{children}</section>;
}

export function AreaNoteRow({ file, name, line, status, detail, remove }: {
  file?: File; name: string; line: string; status?: string; detail?: string | undefined;
  remove?: { label: string; run: () => void; ref?: import("preact").Ref<HTMLButtonElement> };
}) {
  return <div class="area-note-row">
    <ImageThumbnail file={file} name={name} status={status} detail={detail} />
    <span class="area-note-line" dir="auto">{line}</span>
    {remove ? <Button variant="ghost" buttonRef={remove.ref} icon compactIcon label={remove.label} title={remove.label} onClick={remove.run}><Icon role="composer.removeAttachment" size="small" /></Button> : <span />}
  </div>;
}

/** A draft item's outcome label; a reason makes it focusable and opens the shared Tooltip (a positioned label takes no wrapper). */
function DraftStatus({ class: className, status, detail }: { class: string; status: string; detail?: string | undefined }) {
  const id = useId();
  const { handlers, bubble } = useTooltip({ label: detail, descriptionId: id });
  return <><span role="status" class={className} tabIndex={detail ? 0 : undefined} aria-describedby={detail ? id : undefined} {...handlers}>{status}</span><TooltipBubble {...bubble} /></>;
}

export function ImageThumbnailStrip({ children }: { children: ComponentChildren }) {
  return <div class="image-thumbnail-strip">{children}</div>;
}
