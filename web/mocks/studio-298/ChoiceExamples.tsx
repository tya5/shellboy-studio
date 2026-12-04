import { useState } from 'preact/hooks';
import { Field } from '../../designs/console/system/components/Field';
import { ListRow } from '../../designs/console/system/components/ListRow';
import { Picker } from '../../designs/console/system/components/Picker';

export function ChoiceExample({ kind, choices, title, limit, initial, onClose, onChoose, returnFocus }: {
  kind: 'parent' | 'model'; choices: readonly { id: string; label: string; disabled?: boolean; fixed?: boolean }[]; title: string; limit?: number; initial?: string;
  onClose: () => void; onChoose: (id: string) => void; returnFocus: () => HTMLElement | null;
}) {
  const ja = document.documentElement.lang === 'ja';
  const [query, search] = useState('');
  const [chosen, choose] = useState(initial);
  const shown = [...choices.filter(row => row.fixed), ...choices.filter(row => !row.fixed && row.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, limit)];
  const label = choices.find(row => row.id === chosen)?.label;
  return <Picker title={title} cancelLabel={ja ? 'キャンセル' : 'Cancel'} chooseLabel={ja ? '選ぶ' : 'Choose'}
    onClose={onClose} onChoose={() => { if (chosen !== undefined) onChoose(chosen); }} returnFocus={returnFocus} chooseDisabled={chosen === undefined}
    navigation={<p>{kind === 'parent' ? (ja ? 'スレッド' : 'Threads') : (ja ? '利用可能なモデル' : 'Available models')}</p>}
    input={<Field label={ja ? '検索' : 'Search'} value={query} onInput={event => search(event.currentTarget.value)} />}
    results={shown.length ? shown.map(row => <ListRow disabled={row.disabled} key={row.id} id={row.id} title={row.label} selected={row.id === chosen} onSelect={() => choose(row.id)} />) : <p>{ja ? '一致する項目はありません' : 'No matches'}</p>}
    choice={<div role="status">{label ?? (ja ? '未選択' : 'No selection')}</div>} />;
}
