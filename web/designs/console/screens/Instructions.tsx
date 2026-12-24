import { subviewScrollport } from '../system/owned-scrollport';
import type { ComponentProps } from "preact";
import { Section } from '../system/section/Section';
import type { ListRowSpec } from '../system/section/spec';
import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Cancel, layerIdentity, type InstructionLayer, type LayerSource, type LayerWrite, type OpError } from '../../../data/src';
import { sectionRetry, subjectState } from './panel-read';
import { formatRoute, type AppModel } from '../../../ui-core/src';
import { resolveInstruction, type WriteState } from '../../../ui-core/src/instruction-layers';
import { Button } from '../system/components/Button';
import { Field, MultilineField } from '../system/components/Field';
import { Notice } from '../system/components/Notice';
import { PageHeader } from '../system/components/PageHeader';
import { PhoneSectionOpener } from '../system/components/SectionNav';
import { WorkSheet } from '../system/components/WorkSheet';
import { InstructionPreviewSheet, readInstructionPreview } from './InstructionPreview';
import { closedInstructionPreview, transitionInstructionPreview as advance, type InstructionPreviewState } from './instruction-preview-state';

type Model = Pick<AppModel, 't' | 'instructionLayers'> & { data: Pick<AppModel['data'], 'owner' | 'capabilities' | 'configChanged' | 'ownerDataDir'>;
  ops: Pick<AppModel['ops'], 'threadContext' | 'layerFilePage'> };
type Intent = { kind: 'add'; opener: HTMLElement } | { kind: 'edit' | 'remove' | 'preview'; row: InstructionLayer; opener: HTMLElement };
const nameOf = (row: InstructionLayer) => (row.source.kind === 'file' ? row.source.path.split(/[\\/]/).filter(Boolean).at(-1)
  : row.source.text.split(/\r?\n/).find(line => line.trim())?.trim()) || row.id;

function useInstructionRead({ model, thread, revision, focus, enabled = true, canWrite }: { model: Model; thread?: string; revision?: number; focus?: string; enabled?: boolean; canWrite?: () => boolean }) {
  const owner = model.data.owner.value;
  const connected = owner.state === 'connected';
  const instance = connected && model.data.capabilities.value.includes('config.edit') ? owner.info.instance_id ?? undefined : undefined;
  const hint = model.data.configChanged.value;
  const dataDir = model.data.ownerDataDir.value;
  const port = model.instructionLayers;
  useLayoutEffect(() => { if (enabled) port.observe(instance && dataDir ? { instance, dataDir, thread, revision, hint } : undefined); }, [port, instance, dataDir, thread, revision, hint, enabled]);
  useLayoutEffect(() => enabled ? () => port.observe() : undefined, [port, enabled]);
  const publication = port.publication.value;
  // What is shown is the last accepted rows of this owner data directory, over a lost connection and a restarted
  // Core, until the connected instance's answer replaces them (#603). Writing needs that answer.
  const shown = enabled ? port.shown(dataDir, thread) : undefined;
  const props: InstructionListProps = { model, connected, instance, scope: JSON.stringify([dataDir ?? null, thread ?? null]), thread, focus,
    rows: shown?.rows, unconfirmed: shown?.unconfirmed, retry: enabled ? () => port.retry() : undefined, write: enabled ? port.write.value : undefined,
    error: enabled && publication && 'error' in publication ? publication.error : undefined, submit: change => enabled && (!canWrite || canWrite()) && !!instance && port.submit(change, instance) };
  return props;
}

export function Instructions(input: Parameters<typeof useInstructionRead>[0]) {
  const props = useInstructionRead(input);
  return <InstructionList key={props.scope} {...props} />;
}

export function useThreadInstructions(input: Parameters<typeof useInstructionRead>[0]) {
  return useInstructionList(useInstructionRead(input));
}

type ViewModel = Pick<Model, 't' | 'ops'>;
type InstructionListProps = {
  model: ViewModel; connected: boolean; instance?: string; scope?: string; thread?: string; focus?: string; rows?: readonly InstructionLayer[];
  /** The rows were answered by an earlier instance of the same data directory; no action uses them until this one answers. */
  unconfirmed?: boolean; error?: OpError; retry?: () => void;
  write?: WriteState; submit(change: LayerWrite): boolean;
};
function useInstructionList({ model, connected, instance, unconfirmed = false, thread, focus, rows, error, retry, write = { kind: 'done' }, submit: admit }: InstructionListProps) {
  const t = model.t.value;
  const pending = write.kind === 'writing' || write.kind === 'awaiting';
  const failure = write.kind === 'failed' || write.kind === 'unavailable' ? write : undefined;
  const failureText = failure?.kind === 'failed' ? failure.error.message : t('instructions.failed');
  const [intent, setIntent] = useState<Intent>();
  const intentChanged = intent?.kind !== undefined && intent.kind !== 'add' && intent.kind !== 'preview' && !resolveInstruction(rows, intent.row);
  const add = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef<string>();
  const close = () => setIntent(undefined);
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
  // A lost connection is named once by the status bar: the switch and Add keep their place, blocked by it (#603).
  const lost = !pending && !connected;
  const reason = pending ? t('activity.actionPending') : lost || unconfirmed ? undefined : !instance || !rows || error ? t('instructions.unavailable') : undefined;
  const blocked = !!reason || lost || unconfirmed;
  const menuReason = reason ?? (lost ? t('activity.actionDisconnected') : undefined);
  const submit = (change: LayerWrite) => {
    if (!blocked && !intentChanged && admit(change)) close();
  };
  const list = rows?.map((row): ListRowSpec => {
    const id = layerIdentity(row), name = nameOf(row);
    const scope = !row.thread ? t('instructions.global') : row.readOnly ? t('instructions.project') : t('instructions.thread');
    const open = (kind: 'preview' | 'edit' | 'remove', opener: HTMLElement | null) => { if (opener) setIntent({ kind, row, opener }); };
    const external = !!thread && !row.thread;
    const items: NonNullable<ListRowSpec['menu']>['items'] = external ? [{ id: 'settings', label: t('instructions.settings'), icon: 'list.openDetail',
      href: formatRoute({ view: 'settings', section: 'instructions', instruction: id }) }] : thread ? [] : [
      { id: 'view', label: t('instructions.view'), icon: 'list.openDetail', modalHandoff: true, run: opener => open('preview', opener) },
      ...(!row.readOnly ? [
        { id: 'edit', label: t('instructions.edit'), icon: 'thread.rename' as const, modalHandoff: true, disabled: blocked, disabledReason: menuReason, run: (opener: HTMLElement | null) => open('edit', opener) },
        { id: 'remove', label: t('instructions.remove'), icon: 'action.delete' as const, destructive: true, modalHandoff: true, disabled: blocked, disabledReason: menuReason, run: (opener: HTMLElement | null) => open('remove', opener) },
      ] : []),
    ];
    return { family: 'list', id, settingId: id, title: name, mark: { kind: 'icon', icon: 'work.command' },
      valuePlacement: "secondary", value: thread ? { kind: 'instruction-state', state: row.enabled ? row.applied ? 'applied' : 'next-reply' : row.applied ? 'previously-applied' : 'off' } : undefined,
      line2: { left: row.source.kind === 'file' ? { kind: 'path', path: row.source.path } : { kind: 'scope', name: scope } },
      target: { kind: 'open', open: opener => open('preview', opener) },
      control: external ? undefined : { kind: 'switch', label: name, on: row.enabled, disabled: blocked, disabledReason: reason, blockedBy: lost ? 'connection' : unconfirmed && !reason ? 'unconfirmed' : undefined,
        change: enabled => { if (!blocked) admit({ kind: 'toggle', row, enabled }); } },
      menu: items.length ? { label: t('instructions.actions', { name }), items } : undefined,
      feedback: failure?.target === id ? { kind: 'error', message: failureText } : undefined };
  }) ?? [];
  const section: ComponentProps<typeof Section> = { t, subject: 'instructions', blockedActions: !thread && pending ? { reason: t('activity.actionPending'), heading: true } : undefined, spec: { title: t('instructions.title'), headingRef: heading, rows: list,
    state: subjectState({ loaded: rows !== undefined, firstLoading: error === undefined, error, emptyAllowed: list.length === 0, readiness: instance ? 'ready' : 'unavailable' }),
    retry: sectionRetry(retry, !connected),
    headingAction: thread ? undefined : { kind: 'action', label: t('instructions.add'), buttonRef: add, disabled: blocked || !instance, blockedBy: lost ? 'connection' : undefined,
      disabledReason: reason ?? (!instance && !lost ? t('instructions.unavailable') : undefined), run: opener => { if (opener) setIntent({ kind: 'add', opener }); } },
  } };
  const overlay: InstructionOverlayProps = { model, instance, intent, close, returnFocus, reason: menuReason, submit, intentChanged, failure: failure && !rows?.some(row => layerIdentity(row) === failure.target) ? failureText : undefined };
  return { section, overlay, heading, paneTitle: usePaneHeading ? t('instructions.title') : undefined };
}

type InstructionOverlayProps = { model: ViewModel; instance?: string; intent?: Intent; close(): void; returnFocus(): HTMLElement | null; reason?: string; submit(change: LayerWrite): void; intentChanged: boolean; failure?: string };

/** The unplaced failure and the open intent's sheet, rendered from useInstructionList's data. */
export function InstructionOverlay({ model, instance, intent, close, returnFocus, reason, submit, intentChanged, failure }: InstructionOverlayProps) {
  const t = model.t.value;
  return <>
    {failure !== undefined ? <Notice tone="bad">{failure}</Notice> : null}
    {intent && instance && (intent.kind === 'preview' ? <Preview {...{ model, instance, intent, close, returnFocus }} />
      : intent.kind === 'remove' ? <WorkSheet open role="alertdialog" title={t('instructions.confirm', { name: nameOf(intent.row) })}
        close={{ label: t('core.cancel'), placement: 'footer', focus: 'initial' }} onClose={close} getReturnFocusTarget={returnFocus}
        footerActions={<Button variant="stop-confirm" disabled={!!reason || intentChanged} disabledReason={intentChanged ? t('instructions.targetChanged') : reason} onClick={() => submit({ kind: 'remove', row: intent.row })}>{t('instructions.remove')}</Button>}>
        <p>{t('instructions.removeNote')}</p>
        {intentChanged && <Notice tone="bad">{t('instructions.targetChanged')}</Notice>}
      </WorkSheet> : <EditLayer {...{ model, intent, close, returnFocus, reason, submit, intentChanged }} />)}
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

function EditLayer({ model, intent, close, returnFocus, reason, submit, intentChanged }: { model: ViewModel; intent: Intent; close(): void; returnFocus(): HTMLElement | null; reason?: string; intentChanged: boolean; submit(change: LayerWrite): void }) {
  const t = model.t.value;
  const row = intent.kind === 'edit' ? intent.row : undefined;
  const [kind, setKind] = useState<LayerSource['kind']>(row?.source.kind ?? 'file');
  const [file, setFile] = useState(row?.source.kind === 'file' ? row.source.path : '');
  const [text, setText] = useState(row?.source.kind === 'text' ? row.source.text : '');
  const form = useId();
  return <WorkSheet open title={t(row ? 'instructions.edit' : 'instructions.add')} close={{ label: t('core.cancel'), placement: 'footer', focus: 'initial' }} onClose={close}
    getReturnFocusTarget={returnFocus} footerActions={<Button type="submit" form={form} variant="primary" disabled={intentChanged || !!reason || !(kind === 'file' ? file.trim() : text.trim())} disabledReason={intentChanged ? t('instructions.targetChanged') : reason}>{t('instructions.save')}</Button>}>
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
