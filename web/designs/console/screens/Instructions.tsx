import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Cancel, layerIdentity, type InstructionLayer, type LayerSource, type LayerWrite } from '../../../data/src';
import { formatRoute, type AppModel } from '../../../ui-core/src';
import { InstructionLayers } from '../../../ui-core/src/instruction-layers';
import { Button } from '../system/components/Button';
import { Field, MultilineField } from '../system/components/Field';
import { Icon } from '../system/components/Icon';
import type { MenuEntry } from '../system/components/Menu';
import { Notice } from '../system/components/Notice';
import { Section } from '../system/components/Section';
import { SettingRow } from '../system/components/SettingRow';
import { Switch } from '../system/components/Switch';
import { useRowMenu } from '../system/components/useRowMenu';
import { WorkSheet } from '../system/components/WorkSheet';
import { InstructionPreviewSheet } from './InstructionPreview';
import { closedInstructionPreview, transitionInstructionPreview as advance, type InstructionPreviewState } from './instruction-preview-state';

type Model = Pick<AppModel, 't'> & { data: Pick<AppModel['data'], 'owner' | 'capabilities' | 'configChanged'>;
  ops: Pick<AppModel['ops'], 'instructionLayers' | 'writeInstruction' | 'layerFilePage'> };
type Intent = { kind: 'add'; opener: HTMLElement } | { kind: 'edit' | 'remove' | 'preview'; row: InstructionLayer; opener: HTMLElement };
const nameOf = (row: InstructionLayer) => (row.source.kind === 'file' ? row.source.path.split(/[\\/]/).filter(Boolean).at(-1)
  : row.source.text.split(/\r?\n/).find(line => line.trim())?.trim()) || row.id;

function LayerMenu({ label, entries }: { label: string; entries: MenuEntry[] }) {
  const menu = useRowMenu({ label, entries });
  return <div data-row-menu-owner onKeyDown={menu.rowHandlers.onKeyDown}>{menu.trigger}{menu.menu}</div>;
}

export function Instructions({ model, thread, turn, focus }: { model: Model; thread?: string; turn?: unknown; focus?: string }) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const instance = owner.state === 'connected' && model.data.capabilities.value.includes('config.edit') ? owner.info.instance_id ?? undefined : undefined;
  const hint = model.data.configChanged.value;
  const port = useMemo(() => new InstructionLayers(model.ops), [model.ops]);
  const turnRevision = useRef({ value: turn, count: 0 });
  if (turnRevision.current.value !== turn) turnRevision.current = { value: turn, count: turnRevision.current.count + 1 };
  const generation = JSON.stringify([hint, turnRevision.current.count]);
  useLayoutEffect(() => { port.observe(instance ? { instance, thread, generation, hint } : undefined); }, [port, instance, thread, generation]);
  useLayoutEffect(() => () => port.observe(), [port]);
  return <InstructionList key={JSON.stringify([instance, thread])} {...{ model, port, instance, thread, focus }} />;
}

function InstructionList({ model, port, instance, thread, focus }: { model: Model; port: InstructionLayers; instance?: string; thread?: string; focus?: string }) {
  const t = model.t.value;
  const cut = port.cut.value;
  const pending = port.pending.value;
  const failure = port.failure.value;
  const [intent, setIntent] = useState<Intent>();
  const add = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const focused = useRef<string>();
  const close = () => setIntent(undefined);
  const returnFocus = () => intent?.opener.isConnected ? intent.opener : add.current;
  useLayoutEffect(() => {
    if (!focus || focus === focused.current) return;
    const row = [...(root.current?.querySelectorAll<HTMLElement>('[data-setting-id]') ?? [])].find(node => node.dataset.settingId === focus);
    if (!row) return;
    focused.current = focus;
    row.scrollIntoView?.({ block: 'nearest' });
    row.querySelector('button')?.focus({ preventScroll: true });
  }, [focus, cut.rows]);
  const reason = pending ? t('activity.actionPending') : cut.loading ? t('common.loading') : !cut.rows || cut.error ? t('instructions.unavailable') : undefined;
  const submit = (change: LayerWrite) => {
    if (instance && port.submit(change, instance)) close();
  };
  return <div class="stack" ref={root} data-setting-id="thread.instructions" tabIndex={-1}>
    <Section title={t('instructions.title')}>
      {!thread && <Button variant="primary" buttonRef={add} disabled={!!reason || !instance} disabledReason={reason ?? t('instructions.unavailable')}
        onClick={event => setIntent({ kind: 'add', opener: event.currentTarget })}>{t('instructions.add')}</Button>}
      {!instance || cut.error ? <Notice>{t('instructions.unavailable')}</Notice> : null}
      {instance && cut.loading && !cut.rows ? <p role="status">{t('common.loading')}</p> : null}
      {instance && cut.rows?.length === 0 ? <Notice>{t('instructions.empty')}</Notice> : null}
      {failure && !cut.rows?.some(row => layerIdentity(row) === failure.target) ? <Notice tone="bad">{t('instructions.failed')}</Notice> : null}
      {instance && cut.rows?.map(row => {
        const key = layerIdentity(row);
        const name = nameOf(row);
        const scope = !row.thread ? t('instructions.global') : row.readOnly ? t('instructions.project') : t('instructions.thread');
        const source = row.source.kind === 'file' ? row.source.path : t('instructions.inline');
        const open = (kind: 'preview' | 'edit' | 'remove', opener: HTMLElement | null) => {
          if (!opener) return false;
          setIntent({ kind, row, opener });
          return true;
        };
        const menu: MenuEntry[] = [
          { key: 'view', label: t('instructions.view'), icon: 'list.openDetail', modalHandoff: true, onSelect: opener => open('preview', opener) },
          ...(!row.readOnly ? [
            { key: 'edit', label: t('instructions.edit'), icon: 'thread.rename' as const, modalHandoff: true as const, disabled: !!reason, disabledReason: reason, onSelect: (opener: HTMLElement | null) => open('edit', opener) },
            { key: 'separator', separator: true as const },
            { key: 'remove', label: t('instructions.remove'), icon: 'action.delete' as const, destructive: true, modalHandoff: true as const, disabled: !!reason, disabledReason: reason, onSelect: (opener: HTMLElement | null) => open('remove', opener) },
          ] : []),
        ];
        const toggle = <Switch label={name} stateLabel={t(row.enabled ? 'instructions.on' : 'instructions.off')} checked={row.enabled}
          disabled={!!reason} disabledReason={reason} onChange={enabled => { port.submit({ kind: 'toggle', row, enabled }, instance); }} />;
        return <SettingRow key={key} settingId={key} layout="actions" label={<Button panelLink onClick={event => open('preview', event.currentTarget)}>{name}<Icon role="list.openDetail" size="small" /></Button>}
          description={<>{source}{thread && <div>{scope} · {t(!row.enabled ? 'instructions.off' : row.applied ? 'instructions.applied' : 'instructions.next')}
            {!row.enabled && row.applied ? <div>{t('instructions.previous')}</div> : null}</div>}</>}
          feedback={failure?.target === key ? <Notice tone="bad">{t('instructions.failed')}</Notice> : null}
          control={thread && !row.thread ? <Button variant="ghost" href={formatRoute({ view: 'settings', section: 'instructions', instruction: key })}>{t('instructions.settings')}</Button>
            : <>{toggle}{!thread && <LayerMenu label={t('instructions.actions', { name })} entries={menu} />}</>} />;
      })}
    </Section>
    {intent && instance && (intent.kind === 'preview' ? <Preview {...{ model, instance, intent, close, returnFocus }} />
      : intent.kind === 'remove' ? <WorkSheet open role="alertdialog" title={t('instructions.confirm', { name: nameOf(intent.row) })}
        close={{ label: t('core.cancel'), focus: 'initial' }} onClose={close} getReturnFocusTarget={returnFocus}
        footerActions={<Button variant="stop-confirm" disabled={!!reason} disabledReason={reason} onClick={() => submit({ kind: 'remove', row: intent.row })}>{t('instructions.remove')}</Button>}>
        <p>{t('instructions.removeNote')}</p>
      </WorkSheet> : <EditLayer {...{ model, intent, close, returnFocus, reason, submit }} />)}
  </div>;
}

function EditLayer({ model, intent, close, returnFocus, reason, submit }: { model: Model; intent: Intent; close(): void; returnFocus(): HTMLElement | null; reason?: string; submit(change: LayerWrite): void }) {
  const t = model.t.value;
  const row = intent.kind === 'edit' ? intent.row : undefined;
  const [kind, setKind] = useState<LayerSource['kind']>(row?.source.kind ?? 'file');
  const [file, setFile] = useState(row?.source.kind === 'file' ? row.source.path : '');
  const [text, setText] = useState(row?.source.kind === 'text' ? row.source.text : '');
  const form = useId();
  return <WorkSheet open title={t(row ? 'instructions.edit' : 'instructions.add')} close={{ label: t('core.cancel'), focus: 'initial' }} onClose={close}
    getReturnFocusTarget={returnFocus} footerActions={<Button type="submit" form={form} variant="primary" disabled={!!reason || !(kind === 'file' ? file.trim() : text.trim())} disabledReason={reason}>{t('instructions.save')}</Button>}>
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

function Preview({ model, instance, intent, close, returnFocus }: { model: Model; instance: string; intent: Extract<Intent, { row: InstructionLayer }>; close(): void; returnFocus(): HTMLElement | null }) {
  const { row } = intent;
  const description = useId();
  const [state, setState] = useState<InstructionPreviewState>(() => row.source.kind === 'text' ? { kind: 'ready', revision: 1, text: row.source.text }
    : advance(closedInstructionPreview, { type: 'open', target: { thread: layerIdentity(row), path: row.source.path, instance } }));
  useLayoutEffect(() => {
    if (state.kind !== 'loading') return;
    const cancel = new Cancel();
    void (async () => {
      let pending = state;
      while (pending.kind === 'loading') {
        const { read } = pending;
        const result = await model.ops.layerFilePage(row, instance, read.cursor, cancel);
        if (cancel.cancelled) return;
        const next = advance(pending, { type: 'page', read, result });
        setState(next);
        if (next.kind !== 'loading') return;
        pending = next;
      }
    })();
    return () => cancel.cancel();
  }, [instance, row]);
  return <InstructionPreviewSheet path={row.source.kind === 'file' ? row.source.path : nameOf(row)} t={model.t.value} {...{ state, description, returnFocus }} onClose={close} />;
}
