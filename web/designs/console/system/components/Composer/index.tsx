import type { ComponentChildren } from "preact";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { composerAction } from "../../../../../ui-core/src";
import { Icon } from "../Icon";
import { Button } from "../Button";
import { Tooltip } from "../Tooltip";

export function Composer(props: { label: string; placeholder: string; feedback?: string; shortcutHint?: string; sendLabel: string; canSend: boolean; busy: boolean; draftStatus?: (text: string) => { blocked: boolean; feedback?: string }; draftScope?: string; draft?: { text: string; read(): string; update(value: string): void }; attachments?: ComponentChildren; onPaste?: (event: ClipboardEvent) => void; onDrop?: (event: DragEvent) => void; onDragOver?: (event: DragEvent) => void; start?: ComponentChildren; context?: ComponentChildren; stop?: { label: string; run: () => void }; onSend: (text: string, onReserved?: () => void) => Promise<boolean> }) {
  const [, renderDraft] = useState(0);
  const drafts = useRef(new Map<string | undefined, string>());
  const textarea = useRef<HTMLTextAreaElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const removingFocusedStop = !props.stop && stopButton.current
    && stopButton.current.ownerDocument.activeElement === stopButton.current;
  useLayoutEffect(() => {
    const field = textarea.current;
    if (removingFocusedStop && field && field.ownerDocument.activeElement === field.ownerDocument.body) field.focus();
  });
  const generation = useRef(0);
  const latestScope = useRef(props.draftScope);
  if (latestScope.current !== props.draftScope) latestScope.current = props.draftScope;
  const text = props.draft?.text ?? drafts.current.get(props.draftScope) ?? "";
  const updateDraft = (value: string) => {
    if (props.draft) { props.draft.update(value); return; }
    const scope = props.draftScope;
    if ((drafts.current.get(scope) ?? "") === value) return;
    drafts.current.delete(scope);
    if (value !== "") drafts.current.set(scope, value);
    if (drafts.current.size > 16) drafts.current.delete(drafts.current.keys().next().value);
    renderDraft(++generation.current);
  };
  const status = props.draftStatus?.(text);
  const feedback = status?.feedback ?? props.feedback;
  const shortcutId = useId();
  const hasContent = text.trim() !== "";
  const submitting = useRef(false);
  const submit = async () => {
    const submittedScope = props.draftScope;
    const submittedText = props.draft?.read() ?? drafts.current.get(submittedScope) ?? "";
    if (submitting.current || !props.canSend || props.draftStatus?.(submittedText).blocked || props.busy || submittedText.trim() === "") return;
    const clearOriginal = () => {
      if (props.draft) return;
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
  const send = <Button icon label={props.sendLabel} aria-describedby={props.shortcutHint ? shortcutId : undefined} variant="primary" disabled={!props.canSend || status?.blocked || props.busy || !hasContent} onClick={() => void submit()}>
    <Icon role="composer.send" />
  </Button>;
  return (
    <div class="composer-root" onDrop={props.onDrop} onDragOver={props.onDragOver}>
      {props.attachments}
      <textarea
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
            if (!props.canSend || props.busy || submitting.current) return;
            void submit();
          }
        }}
      />
      <div class="composer-row">
        {props.start}
        {feedback ? <span class="composer-hint" role="status">{feedback}</span> : null}
        <div class="right">
          {props.context}
          {props.stop ? <Button buttonRef={stopButton} icon label={props.stop.label} title={props.stop.label} variant="stop" onClick={props.stop.run}>
            <Icon role="action.stop" size="small" />
          </Button> : null}
          {props.shortcutHint ? <Tooltip label={props.shortcutHint} descriptionId={shortcutId}>{send}</Tooltip> : send}
        </div>
      </div>
    </div>
  );
}

export function ComposerImagePicker({ label, disabled, buttonRef, onPick }: {
  label: string; disabled: boolean; buttonRef: import("preact").Ref<HTMLButtonElement>; onPick: (files: readonly File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <><input ref={input} hidden type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp" onChange={event => {
    onPick(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
  }} /><Tooltip label={label}><Button icon buttonRef={buttonRef} label={label} variant="ghost" disabled={disabled} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button></Tooltip></>;
}

export function ImageThumbnail({ src, file, name, status, unavailable, remove }: {
  src?: string; file?: File; name: string; status?: string; unavailable?: string;
  remove?: { label: string; run: () => void; ref?: import("preact").Ref<HTMLButtonElement> };
}) {
  const [preview, setPreview] = useState<string>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const url = src ?? preview;
  return <div class="image-thumbnail" title={name}>
    {url && url !== failed ? <img src={url} alt={name} loading={file ? undefined : "lazy"} onError={() => setFailed(url)} />
      : <span class="image-thumbnail-empty" role="img" aria-label={name}>{unavailable && url === failed ? unavailable : null}</span>}
    {status && <span role="status" class="image-thumbnail-status">{status}</span>}
    {remove && <Button buttonRef={remove.ref} icon compactIcon label={remove.label} title={remove.label} class="image-thumbnail-remove" onClick={remove.run}><Icon role="composer.removeAttachment" size="small" /></Button>}
  </div>;
}

export function ImageThumbnailStrip({ children }: { children: ComponentChildren }) {
  return <div class="image-thumbnail-strip">{children}</div>;
}
