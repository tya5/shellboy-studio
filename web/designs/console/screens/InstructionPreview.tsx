import { refusalWords } from "../../../ui-core/src/refusal-words";
import { useSignal } from '@preact/signals';
import { useId, useLayoutEffect, useRef } from 'preact/hooks';
import type { Ref } from 'preact';
import { Cancel } from '../../../data/src';
import type { AppModel } from '../../../ui-core/src';
import type { Translate } from '../../../ui-core/src/i18n';
import { Button } from '../system/components/Button';
import { Markdown } from '../system/components/Message';
import { WorkSheet } from '../system/components/WorkSheet';
import { closedInstructionPreview, transitionInstructionPreview, type InstructionPreviewState, type InstructionRead } from './instruction-preview-state';
import { ownerScope, peekOwnerScope, scopeInfo, type OwnerSource } from "../../../ui-core/src/owner-connection";
import { UNAVAILABLE } from "../system/connection-status";

type Model = { t: AppModel['t']; data: OwnerSource; ops: Pick<AppModel['ops'], 'threadContext' | 'instructionPage'> };

/** One cancellable page driver for declared instruction previews. */
export async function readInstructionPreview(state: InstructionPreviewState, cancel: Cancel,
  readPage: (read: InstructionRead, cancel: Cancel) => Promise<import('../../../data/src').ReadOutcome<import('../../../data/src').InstructionPage>>,
  publish: (next: InstructionPreviewState) => void) {
  while (state.kind === 'loading') {
    const { read } = state;
    const result = await readPage(read, cancel);
    if (cancel.cancelled) return;
    state = transitionInstructionPreview(state, { type: 'page', read, result });
    publish(state);
  }
}

export function InstructionPreview({ model, thread, path }: { model: Model; thread: string; path: string }) {
  const owner = ownerScope(model.data);
  const instance = scopeInfo(owner)?.instance_id;
  const state = useSignal(closedInstructionPreview);
  const active = useRef<{ owner: typeof owner; cancel: Cancel }>();
  const button = useRef<HTMLButtonElement>(null);
  const description = useId();
  const close = () => {
    active.current?.cancel.cancel();
    active.current = undefined;
    state.value = transitionInstructionPreview(state.peek(), { type: 'close' });
  };
  useLayoutEffect(() => close, [owner]);

  const open = async () => {
    if (!instance || state.peek().kind !== 'closed' || peekOwnerScope(model.data) !== owner) return;
    const cancel = new Cancel();
    active.current = { owner, cancel };
    state.value = transitionInstructionPreview(state.peek(), { type: 'open', target: { thread, path, instance } });
    await readInstructionPreview(state.peek(), cancel, (read, cancel) =>
      model.ops.instructionPage(model.ops.threadContext(read.thread), read.path, read.instance, read.cursor, cancel),
      next => { if (peekOwnerScope(model.data) === owner) state.value = next; });
  };
  const view = state.value;

  return <InstructionPreviewView path={path} t={model.t.value} enabled={!!instance}
    state={active.current?.owner === owner ? view : closedInstructionPreview}
    description={description} button={button} returnFocus={() => button.current} onOpen={() => void open()} onClose={close} />;
}

export function InstructionPreviewView({ path, t, enabled, state, description, button, returnFocus, onOpen, onClose }: {
  path: string; t: Translate; enabled: boolean; state: InstructionPreviewState; description: string;
  button?: Ref<HTMLButtonElement>; returnFocus(): HTMLElement | null; onOpen(): void; onClose(): void;
}) {
  return <>
    <Button variant="ghost" panelLink class="mono" buttonRef={button} state={!enabled ? UNAVAILABLE : undefined} onClick={onOpen}>{path}</Button>
    <InstructionPreviewSheet {...{ path, t, state, description, returnFocus, onClose }} />
  </>;
}


export function InstructionPreviewSheet({ path, t, state, description, returnFocus, onClose }: {
  path: string; t: Translate; state: InstructionPreviewState; description: string;
  returnFocus(): HTMLElement | null; onClose(): void;
}) {
  return state.kind !== 'closed' && <WorkSheet t={t} open title={t('threadSettings.instructionPreview')} describedBy={description}
      close={{ focus: 'initial' }} onClose={onClose} getReturnFocusTarget={returnFocus}>
      <p id={description} class="mono">{path}</p>
      {state.kind === 'loading' ? <p role="status">{t('artifact.loading')}</p>
        : state.kind === 'refused' ? <p role="alert">{refusalWords(t, "read", state.error)}</p>
        : <Markdown text={state.text} copyLabel={t('code.copy')} copiedLabel={t('code.copied')} copyFailedLabel={t('output.copyFailed')} />}
    </WorkSheet>;
}
