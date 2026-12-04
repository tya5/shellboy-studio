import { useState } from 'preact/hooks';
import type { AppModel } from '../../ui-core/src';
import type { ThreadActions } from '../../ui-core/src/branching';
import { Field } from '../../designs/console/system/components/Field';
import { ListRow } from '../../designs/console/system/components/ListRow';
import { Picker } from '../studio-298/Picker';

export function ParentPicker({ model, actions, move, title, chooseLabel, cancelLabel, opener, dismiss, preview }: {
  model: AppModel;
  actions: ThreadActions;
  move: Extract<ThreadActions['move']['value'], { kind: 'picking' }>;
  title: string;
  chooseLabel: string;
  cancelLabel: string;
  opener: HTMLElement;
  dismiss: () => void;
  preview: () => void;
}) {
  const t = model.t.value;
  const [query, setQuery] = useState('');
  const [selected, select] = useState<string>();
  const noParent = { id: '', title: t('org.noParent') };
  const rows = [...model.data.threadRows.value.values()].filter(row => row.thread_id !== move.threadId);
  const choices = [noParent, ...rows.filter(row => row.thread_id !== move.parentId &&
    row.title.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 50).map(row => ({ id: row.thread_id, title: row.title }))];
  const choice = selected === '' ? noParent.title : rows.find(row => row.thread_id === selected)?.title;
  const close = () => { actions.cancelMove(move); dismiss(); };
  return <Picker title={title} cancelLabel={cancelLabel} chooseLabel={chooseLabel}
    returnFocus={() => opener} onClose={close} chooseDisabled={choice === undefined}
    onChoose={() => {
      if (choice === undefined || selected === undefined) return;
      actions.previewMove(move, selected);
      preview();
    }}
    input={<Field autofocus ariaLabel={t('org.moveFilter')} placeholder={t('org.moveFilter')} value={query} onInput={event => setQuery(event.currentTarget.value)} />}
    results={choices.map(row => <ListRow key={row.id} id={row.id} title={row.title} selected={row.id === selected} onSelect={() => select(row.id)} />)}
    choice={choice ?? '—'} />;
}
