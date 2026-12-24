import type { ComponentChildren } from "preact";

import { useEffect, useId, useRef, useState } from "preact/hooks";
import { composerAction } from "../../../../../ui-core/src";
import { Icon } from "../Icon";
import { Button } from "../Button";
import { TooltipBubble, useTooltip } from "../Tooltip";

export function Composer(props: { label: string; placeholder: string; feedback?: string; feedbackDetail?: string; feedbackActions?: ComponentChildren; shortcutHint?: string; sendLabel: string; sendBlockReason?: string; sendBlockedBy?: string; emptyReason?: string; busyReason?: string; canSend: boolean; busy: boolean; hasContent?: boolean; draftStatus?: (text: string) => { blocked: boolean; feedback?: string }; draftScope?: string; controlledDraft?: { readonly?: boolean; text: string; read(): string; update(text: string): void }; attachments?: ComponentChildren; onPaste?: (event: ClipboardEvent) => void; onDrop?: (event: DragEvent) => void; onDragOver?: (event: DragEvent) => void; start?: ComponentChildren; context?: ComponentChildren; stop: { label: string; disabledReason: string; run?: () => void }; disabledInput?: boolean; onSend?: (text: string, onReserved?: () => void) => Promise<boolean> }) {
  const [, renderDraft] = useState(0);
  const drafts = useRef(new Map<string | undefined, string>());
  const textarea = useRef<HTMLTextAreaElement>(null);
  const generation = useRef(0);
  const latestScope = useRef(props.draftScope);
  if (latestScope.current !== props.draftScope) latestScope.current = props.draftScope;
  const text = props.controlledDraft?.text ?? drafts.current.get(props.draftScope) ?? "";
  const updateDraft = (value: string) => {
    if (props.controlledDraft) { props.controlledDraft.update(value); return; }
    const scope = props.draftScope;
    if ((drafts.current.get(scope) ?? "") === value) return;
    drafts.current.delete(scope);
    if (value !== "") drafts.current.set(scope, value);
    if (drafts.current.size > 16) drafts.current.delete(drafts.current.keys().next().value);
    renderDraft(++generation.current);
  };
  const status = props.draftStatus?.(text);
  const feedback = status?.feedback ?? props.feedback;
  // The start-slot text's detail (a failed send's diagnostic) opens in the shared Tooltip; draft admission text has none.
  const detail = status?.feedback ? undefined : props.feedbackDetail;
  const detailId = useId();
  const hint = useTooltip({ label: detail, descriptionId: detailId });

  const decideSend = (text: string, draft = props.draftStatus?.(text)) => !props.canSend
    ? { reason: props.sendBlockReason, by: props.sendBlockedBy } : props.busy ? { reason: props.busyReason }
      : draft?.blocked ? { reason: draft.feedback } : !text.trim() && !props.hasContent ? { reason: props.emptyReason } : undefined;
  const blocked = decideSend(text, status);
  // Its own send running only dims Send; the pending text is its description, not its tooltip (Studio issue 624).
  const running = props.canSend && props.busy ? props.busyReason : undefined;
  const submitting = useRef(false);
  const submit = async () => {
    const submittedScope = props.draftScope;
    const submittedText = props.controlledDraft?.read() ?? drafts.current.get(submittedScope) ?? "";
    if (!props.onSend || submitting.current || decideSend(submittedText)) return;
    const clearOriginal = () => {
      if (props.controlledDraft) return;
      if (drafts.current.get(submittedScope) !== submittedText) return;
      drafts.current.delete(submittedScope);
      renderDraft(++generation.current);
      if (latestScope.current === submittedScope && textarea.current) textarea.current.value = "";
    };
    submitting.current = true;
    let notifying = true, reserved = false;
    try {
      const result = props.onSend(submittedText, () => {
        if (!notifying || reserved) return;
        reserved = true;
        clearOriginal();
      });
      notifying = false;
      if (await result) clearOriginal();
    }
    finally { notifying = false; submitting.current = false; }
  };
  const send = <Button tooltipSlot icon label={props.sendLabel} actionTooltip={props.shortcutHint ?? props.sendLabel} describeActionTooltip={!!props.shortcutHint}
    busy={running} disabledReason={running === undefined ? blocked?.reason : undefined} blockedBy={blocked && "by" in blocked ? blocked.by : undefined} variant="primary" disabled={!!blocked} onClick={() => void submit()}>
    <Icon role="composer.send" />
  </Button>;
  return (
    <div class="composer-root" onDrop={props.onDrop} onDragOver={props.onDragOver}>
      {props.attachments}
      <textarea
        disabled={props.disabledInput}
        readOnly={props.controlledDraft && (props.busy || props.controlledDraft.readonly)}
        ref={textarea}
        id="composer"
        aria-label={props.label}
        placeholder={props.placeholder}
        rows={2}
        value={text}
        onPaste={props.onPaste}
        onInput={(e) => updateDraft(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (composerAction(e) === "send") {
            e.preventDefault();
            void submit();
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
          <Button tooltipSlot icon label={props.stop.label} actionTooltip={props.stop.label} variant="stop" disabled={!props.stop.run} disabledReason={props.stop.disabledReason} onClick={props.stop.run}>
            <Icon role="action.stop" size="small" />
          </Button>
          {send}
        </div>
      </div>
    </div>
  );
}

export function ComposerAttachmentPicker({ label, disabled, disabledReason, blockedBy, buttonRef, onPick, source }: {
  label: string; disabled: boolean; disabledReason: string; blockedBy?: string; buttonRef: import("preact").Ref<HTMLButtonElement>; onPick: (files: readonly File[]) => void; source?: (openDevice: () => void) => ComponentChildren;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <><input ref={input} hidden type="file" multiple onChange={event => {
    onPick(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
  }} />{source ? source(() => input.current?.click()) : <Button tooltipSlot icon buttonRef={buttonRef} label={label} actionTooltip={label} variant="ghost" disabled={disabled} disabledReason={disabledReason} blockedBy={blockedBy} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button>}</>;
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
