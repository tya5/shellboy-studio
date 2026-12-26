import { refusalWords } from "../../../ui-core/src/refusal-words";
import { subviewScrollport } from '../system/owned-scrollport';
import type { ComponentProps } from "preact";
import { Section } from '../system/section/Section';
import type { ListRowSpec } from '../system/section/spec';
import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Cancel, layerIdentity, type InstructionLayer, type LayerSource, type LayerWrite, type OpError } from '../../../data/src';
import { formatRoute, type AppModel } from '../../../ui-core/src';
import { resolveInstruction, type WriteState } from '../../../ui-core/src/instruction-layers';
import { subjectState } from '../../../ui-core/src/accepted-page';
import { sectionRetry } from './panel-read';
import { Button } from '../system/components/Button';
import { Field, MultilineField } from '../system/components/Field';
import { Notice } from '../system/components/Notice';
import { PageHeader } from '../system/components/PageHeader';
import { PhoneSectionOpener } from '../system/components/SectionNav';
import { WorkSheet } from '../system/components/WorkSheet';
import { InstructionPreviewSheet, readInstructionPreview } from './InstructionPreview';
import { closedInstructionPreview, transitionInstructionPreview as advance, type InstructionPreviewState } from './instruction-preview-state';
import { recordInfo, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";
import { ACTION_PENDING, type Block, blocked, ConnectionStatus, control, LOST_CONNECTION, UNAVAILABLE } from "../system/connection-status";

type Model = Pick<AppModel, 't' | 'instructionLayers' | 'connection'> & { data: OwnerSource & Pick<ScreenData, 'configChanged'>;
  ops: Pick<AppModel['ops'], 'threadContext' | 'layerFilePage'> };
type Intent = { kind: 'add'; opener: HTMLElement } | { kind: 'edit' | 'remove' | 'preview'; row: InstructionLayer; opener: HTMLElement };
const nameOf = (row: InstructionLayer) => (row.source.kind === 'file' ? row.source.path.split(/[\\/]/).filter(Boolean).at(-1)
  : row.source.text.split(/\r?\n/).find(line => line.trim())?.trim()) || row.id;

function useInstructionRead({ model, thread, revision, focus, enabled = true, canWrite }: { model: Model; thread?: string; revision?: number; focus?: string; enabled?: boolean; canWrite?: () => boolean }) {
  // The layers stay over a loss, a new instance and a refused read, unconfirmed until the live instance reads them again;
  // another data directory drops them (#678). A record without `config.edit` asks nothing.
  const record = recordInfo(model.data);
  const instance = record?.capabilities.includes('config.edit') ? record.instance_id ?? undefined : undefined;
  const lost = model.connection.value !== 'connected';
  const hint = model.data.configChanged.value;
  const port = model.instructionLayers;
  useLayoutEffect(() => { if (enabled) port.observe(instance ? { thread, revision, hint } : undefined); }, [port, !!instance, thread, revision, hint, enabled]);
  useLayoutEffect(() => enabled ? () => port.observe() : undefined, [port, enabled]);
  const props: InstructionListProps = { model, instance, thread, focus, lost,
    rows: enabled ? port.rows.value : undefined, write: enabled ? port.write.value : undefined, confirmed: port.confirmed.value, directory: port.directory.value,
    error: enabled ? port.error.value : undefined, retry: () => port.retry(),
    submit: change => enabled && (!canWrite || canWrite()) && port.submit(change) };
  return props;
}

export function Instructions(input: Parameters<typeof useInstructionRead>[0]) {
  const props = useInstructionRead(input);
  return <InstructionList key={props.thread} {...props} />;
}

export function useThreadInstructions(input: Parameters<typeof useInstructionRead>[0]) {
  return useInstructionList(useInstructionRead(input));
}

type ViewModel = Pick<Model, 't' | 'ops'>;
type InstructionListProps = {
  model: ViewModel; instance?: string; thread?: string; focus?: string; rows?: readonly InstructionLayer[];
  /** The error of the last read; only a read that failed while connected is a failure (`readFailed`). */
  error?: OpError; lost?: boolean; retry?(): void;
  /** The live instance has confirmed the rows: no write before (#678). */
  confirmed: boolean;
  /** The data directory's lifetime: another one ends the open sheet and its text. */
  directory: number;
  write?: WriteState; submit(change: LayerWrite): boolean;
};
function useInstructionList({ model, instance, thread, focus, rows, error, lost = false, retry, confirmed, directory, write = { kind: 'done' }, submit: admit }: InstructionListProps) {
  const t = model.t.value;
  const pending = write.kind === 'writing' || write.kind === 'awaiting';
  const failure = write.kind === 'failed' || write.kind === 'unavailable' ? write : undefined;
  const failureText = failure?.kind === 'failed' ? refusalWords(t, "instruction.change", failure.error) : t('instructions.failed');
  const [intent, setIntent] = useState<Intent>();
  const intentChanged = intent?.kind !== undefined && intent.kind !== 'add' && intent.kind !== 'preview' && !resolveInstruction(rows, intent.row);
  const add = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef<string>();
  const close = () => setIntent(undefined);
  // An open removal ends when its proof ends; another data directory ends every sheet, its text too (#678).
  const shownDirectory = useRef(directory);
  useLayoutEffect(() => {
    if (shownDirectory.current !== directory) { shownDirectory.current = directory; close(); }
    else if (!confirmed && intent?.kind === 'remove') close();
  }, [directory, confirmed, intent]);
  const returnFocus = () => intent?.opener.isConnected ? intent.opener : add.current;
  useLayoutEffect(() => {
    if (!focus || focus === focused.current) return;
    const row = [...(heading.current?.closest('section')?.querySelectorAll<HTMLElement>('[data-setting-id]') ?? [])].find(node => node.dataset.settingId === focus);
    if (!row) return;
    focused.current = focus;
    subviewScrollport(heading.current?.closest<HTMLElement>('.subview-main'))?.reveal(row);
    row.querySelector('button')?.focus({ preventScroll: true });
  }, [focus, rows]);
  const phoneOpener = useContext(PhoneSectionOpener);
  const usePaneHeading = !thread && Boolean(phoneOpener);
  // Its own write runs, the connection is lost, there are no layers, or the live instance has not confirmed them (also
  // after a refused read): one block for every action of the list (Studio issues 603, 624, #678). The lost connection is
  // named by the status bar and a refusal by the section's failure; kept rows are held in place without words.
  const block: Block | undefined = pending ? { kind: 'running', words: t(ACTION_PENDING) } : lost ? blocked(LOST_CONNECTION, t)
    : !rows ? { kind: 'reason', words: t('instructions.unavailable') } : !confirmed ? { kind: 'reading' } : undefined;
  const entry = { disabled: !!block, disabledReason: block && 'words' in block ? block.words : undefined };
  const submit = (change: LayerWrite) => {
    if (!block && !intentChanged && admit(change)) close();
  };
  const list = instance ? rows?.map((row): ListRowSpec => {
    const id = layerIdentity(row), name = nameOf(row);
    const scope = !row.thread ? t('instructions.global') : row.readOnly ? t('instructions.project') : t('instructions.thread');
    const open = (kind: 'preview' | 'edit' | 'remove', opener: HTMLElement | null) => { if (opener) setIntent({ kind, row, opener }); };
    const external = !!thread && !row.thread;
    const items: NonNullable<ListRowSpec['menu']>['items'] = external ? [{ id: 'settings', label: t('instructions.settings'), icon: 'list.openDetail',
      href: formatRoute({ view: 'settings', section: 'instructions', instruction: id }) }] : thread ? [] : [
      { id: 'view', label: t('instructions.view'), icon: 'list.openDetail', modalHandoff: true, run: opener => open('preview', opener) },
      ...(!row.readOnly ? [
        { id: 'edit', label: t('instructions.edit'), icon: 'thread.rename' as const, modalHandoff: true, ...entry, run: (opener: HTMLElement | null) => open('edit', opener) },
        { id: 'remove', label: t('instructions.remove'), icon: 'action.delete' as const, destructive: true, modalHandoff: true, ...entry, run: (opener: HTMLElement | null) => open('remove', opener) },
      ] : []),
    ];
    return { family: 'list', id, settingId: id, title: name, mark: { kind: 'icon', icon: 'work.command' },
      valuePlacement: "secondary", value: thread ? { kind: 'instruction-state', state: row.enabled ? row.applied ? 'applied' : 'next-reply' : row.applied ? 'previously-applied' : 'off' } : undefined,
      line2: { left: row.source.kind === 'file' ? { kind: 'path', path: row.source.path } : { kind: 'scope', name: scope } },
      target: { kind: 'open', open: opener => open('preview', opener) },
      control: external ? undefined : { kind: 'switch', label: name, on: row.enabled, block,
        change: enabled => { if (!block) admit({ kind: 'toggle', row, enabled }); } },
      menu: items.length ? { label: t('instructions.actions', { name }), items } : undefined,
      feedback: failure?.target === id ? { kind: 'error', message: failureText } : undefined };
  }) ?? [] : [];
  const section: ComponentProps<typeof Section> = { t, subject: 'instructions', spec: { title: t('instructions.title'), headingRef: heading, rows: list,
    // No instance is no record with config.edit; a lost connection keeps the rows and is no failure (#603).
    state: subjectState({ loaded: !!rows, firstLoading: !rows, error, emptyAllowed: !list.length, readiness: instance && !lost ? 'ready' : 'unavailable' }),
    retry: sectionRetry(instance ? retry : undefined, lost),
    headingAction: thread ? undefined : { kind: 'action', label: t('instructions.add'), buttonRef: add,
      block: block ?? (!instance ? { kind: 'reason', words: t('instructions.unavailable') } : undefined), run: opener => { if (opener) setIntent({ kind: 'add', opener }); } },
  } };
  const overlay: InstructionOverlayProps = { model, instance, intent, close, returnFocus, block, submit, intentChanged, failure: failure && !rows?.some(row => layerIdentity(row) === failure.target) ? failureText : undefined };
  return { section, overlay, heading, paneTitle: usePaneHeading ? t('instructions.title') : undefined };
}

type InstructionOverlayProps = { model: ViewModel; instance?: string; intent?: Intent; close(): void; returnFocus(): HTMLElement | null; block?: Block | undefined; submit(change: LayerWrite): void; intentChanged: boolean; failure?: string };

/** The unplaced failure and the open intent's sheet, rendered from useInstructionList's data. */
export function InstructionOverlay({ model, instance, intent, close, returnFocus, block, submit, intentChanged, failure }: InstructionOverlayProps) {
  const t = model.t.value;
  return <>
    {failure !== undefined ? <Notice tone="bad">{failure}</Notice> : null}
    {intent && (intent.kind === 'preview' ? instance && <Preview {...{ model, instance, intent, close, returnFocus }} />
      : intent.kind === 'remove' ? <WorkSheet t={t} open role="alertdialog" title={t('instructions.confirm', { name: nameOf(intent.row) })}
        close={{ placement: 'footer', focus: 'initial', cancel: { label: t('core.cancel') } }} onClose={close} getReturnFocusTarget={returnFocus}
        footerActions={<Button variant="stop-confirm" {...control(intentChanged ? { kind: 'reason', words: t('instructions.targetChanged') } : block, useContext(ConnectionStatus))} onClick={() => submit({ kind: 'remove', row: intent.row })}>{t('instructions.remove')}</Button>}>
        <p>{t('instructions.removeNote')}</p>
        {intentChanged && <Notice tone="bad">{t('instructions.targetChanged')}</Notice>}
      </WorkSheet> : <EditLayer {...{ model, intent, close, returnFocus, block, submit, intentChanged }} />)}
  </>;
}

export function InstructionList(props: InstructionListProps) {
  const { section, overlay, paneTitle } = useInstructionList(props);
  return <div class="stack" data-setting-id="thread.instructions" tabIndex={-1}>
    {paneTitle && <PageHeader title={paneTitle} />}
    <Section {...section} />
    <InstructionOverlay {...overlay} />
  </div>;
}

function EditLayer({ model, intent, close, returnFocus, block, submit, intentChanged }: { model: ViewModel; intent: Intent; close(): void; returnFocus(): HTMLElement | null; block?: Block | undefined; intentChanged: boolean; submit(change: LayerWrite): void }) {
  const t = model.t.value;
  const row = intent.kind === 'edit' ? intent.row : undefined;
  const [kind, setKind] = useState<LayerSource['kind']>(row?.source.kind ?? 'file');
  const [file, setFile] = useState(row?.source.kind === 'file' ? row.source.path : '');
  const [text, setText] = useState(row?.source.kind === 'text' ? row.source.text : '');
  const form = useId();
  const save = control(intentChanged ? { kind: 'reason', words: t('instructions.targetChanged') } : block, useContext(ConnectionStatus));
  return <WorkSheet t={t} open title={t(row ? 'instructions.edit' : 'instructions.add')} close={{ placement: 'footer', focus: 'initial', cancel: { label: t('core.cancel') } }} onClose={close}
    getReturnFocusTarget={returnFocus} footerActions={<Button type="submit" form={form} variant="primary" {...save} state={save.state.kind === 'ready' && !(kind === 'file' ? file.trim() : text.trim()) ? UNAVAILABLE : save.state}>{t('instructions.save')}</Button>}>
    {intentChanged && <Notice tone="bad">{t('instructions.targetChanged')}</Notice>}
    <form class="stack" id={form} onSubmit={event => {
      event.preventDefault();
      const source: LayerSource = kind === 'file' ? { kind, path: file.trim() } : { kind, text };
      submit(row ? { kind: 'edit', row, source } : { kind: 'add', id: crypto.randomUUID(), source });
    }}>
      <Field as="select" label={t('instructions.source')} value={kind} onSelectChange={value => setKind(value === 'file' ? 'file' : 'text')}
        options={[{ value: 'file', label: t('instructions.file') }, { value: 'text', label: t('instructions.inline') }]} />
      {kind === 'file' ? <Field label={t('instructions.file')} required value={file} onInput={event => setFile(event.currentTarget.value)} />
        : <MultilineField label={t('instructions.inline')} required rows={4} value={text} onInput={event => setText(event.currentTarget.value)} />}
    </form>
  </WorkSheet>;
}

function Preview({ model, instance, intent, close, returnFocus }: { model: ViewModel; instance: string; intent: Extract<Intent, { row: InstructionLayer }>; close(): void; returnFocus(): HTMLElement | null }) {
  const { row } = intent;
  const description = useId();
  const [state, setState] = useState<InstructionPreviewState>(() => row.source.kind === 'text' ? { kind: 'ready', revision: 1, text: row.source.text }
    : advance(closedInstructionPreview, { type: 'open', target: { thread: layerIdentity(row), path: row.source.path, instance } }));
  useLayoutEffect(() => {
    if (state.kind !== 'loading') return;
    const cancel = new Cancel();
    void readInstructionPreview(state, cancel, (read, cancel) => model.ops.layerFilePage(row.thread === undefined ? undefined : model.ops.threadContext(row.thread), row, instance, read.cursor, cancel), setState);
    return () => cancel.cancel();
  }, [instance, row]);
  return <InstructionPreviewSheet path={row.source.kind === 'file' ? row.source.path : nameOf(row)} t={model.t.value} {...{ state, description, returnFocus }} onClose={close} />;
}
