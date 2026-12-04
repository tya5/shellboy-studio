import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../designs/console/system/components/Button';
import { DataTable } from '../../designs/console/system/components/DataTable';
import { Disclosure } from '../../designs/console/system/components/Disclosure';
import { Field } from '../../designs/console/system/components/Field';
import { Icon } from '../../designs/console/system/components/Icon';
import { ListRow } from '../../designs/console/system/components/ListRow';
import { isImeKeydown } from '../../ui-core/src/commands';
import { Switch } from '../../designs/console/system/components/Switch';
import { Picker } from './Picker';

const home = '/home/demo';
const tree: Readonly<Record<string, readonly string[]>> = {
  '/': ['home/'], '/home': ['demo/'],
  [home]: ['guides/', 'projects/', 'AGENTS.md', 'palette.png', '.studio/', ...['CONTRIBUTING', 'CHANGELOG', 'LICENSE', 'OVERVIEW', 'SETUP', 'RELEASES', 'TESTING', 'FAQ', 'NOTES', 'ROADMAP'].map(name => `${name}.md`)],
  ...Object.fromEntries(['archives', 'examples', 'notes', 'reference', 'skills', 'templates', 'workshops'].map(name => [`${home}/guides/${name}`, []])),
  [`${home}/.studio`]: [],
  [`${home}/guides`]: ['REFERENCE.md', 'STUDIO.md', ...['archives', 'examples', 'notes', 'reference', 'skills', 'templates', 'workshops'].map(name => `${name}/`)],
  [`${home}/projects`]: ['atlas/', 'ember/', 'README.md'],
  [`${home}/projects/atlas`]: ['docs/', 'README.md'],
  [`${home}/projects/atlas/docs`]: ['SETUP.md'],
  [`${home}/projects/ember`]: ['README.md'],
};
const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
const join = (path: string, name: string) => `${path === '/' ? '' : path}/${name.replace(/\/$/, '')}`;
const entries = (path: string) => Object.hasOwn(tree, path) ? tree[path]! : [];
const start = (path: string) => Object.hasOwn(tree, path) ? path : entries(parent(path)).some(name => join(parent(path), name) === path) ? parent(path) : home;

const labels = {
  en: { browse: 'Browse the Core computer', remote: 'Core is on another computer. Enter the path manually.', file: 'Choose a file from the Core computer', folder: 'Choose a folder from the Core computer', location: 'Current path', items: 'Folder contents', selected: 'Chosen path', noSelection: 'No file selected', use: 'Use', cancel: 'Cancel', empty: 'No matching items in this folder.' },
  ja: { browse: 'Core のパソコンを参照', remote: 'Core は別のパソコンにあります。パスを手入力してください。', file: 'Core のパソコンからファイルを選ぶ', folder: 'Core のパソコンからフォルダを選ぶ', location: '現在のパス', items: 'フォルダの内容', selected: '選択したパス', noSelection: 'ファイル未選択', use: '使う', cancel: 'キャンセル', empty: 'このフォルダに対象の項目がありません。' },
};

export function PathField({ label, kind, lang, local, value, onInput }: { label: string; kind: 'file' | 'folder'; lang: 'en' | 'ja'; local: boolean; value: string; onInput: (value: string) => void }) {
  const copy = labels[lang];
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return <>
    <Field label={label} value={value} help={local ? undefined : copy.remote} onInput={event => onInput(event.currentTarget.value)} />
    {local ? <Button variant="ghost" buttonRef={opener} onClick={() => setOpen(true)}><Icon role="thread.directory" size="small" />{copy.browse}</Button> : null}
    {open ? <PathPicker kind={kind} lang={lang} initial={value} onChoose={onInput} onClose={() => setOpen(false)} returnFocus={() => opener.current} /> : null}
  </>;
}

export function PathPicker({ kind, lang, initial, onChoose, onClose, returnFocus, chooseLabel }: { kind: 'file' | 'folder'; lang: 'en' | 'ja'; initial: string; onChoose: (path: string) => void; onClose: () => void; returnFocus: () => HTMLElement | null; chooseLabel?: string }) {
  const copy = labels[lang];
  const [folder, setFolder] = useState(() => start(initial));
  const [file, setFile] = useState<string>();
  const listing = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    (listing.current?.querySelector('button[data-picker-result]') ?? current.current)?.focus();
  }, [folder]);
  const openFolder = (path: string) => { setFile(undefined); setFolder(path); };
  const ja = lang === 'ja';
  const ui = ja ? { places: '場所', home: 'ホーム', thread: 'スレッドの作業フォルダ', guides: '登録済みガイド・スキル', address: 'パスを入力', invalid: '対象のパスが見つかりません', sort: '並べ替え', hidden: '隠し項目を表示', type: 'ファイルの種類', all: 'すべて', md: 'Markdown', png: 'PNG', name: '名前', modified: '更新日', size: 'サイズ' }
    : { places: 'Places', home: 'Home', thread: 'Thread working folder', guides: 'Registered guides and skills', address: 'Type a path', invalid: 'No matching path', sort: 'Sort by', hidden: 'Show hidden items', type: 'File type', all: 'All files', md: 'Markdown', png: 'PNG', name: 'Name', modified: 'Modified', size: 'Size' };
  const [typed, type] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState<{ key: 'name' | 'modified' | 'size'; descending: boolean }>({ key: 'name', descending: false });
  const typeAhead = useRef({ value: '', at: 0 });
  const visible = (name: string) => hidden || !name.startsWith('.');
  const eligible = (name: string) => name.endsWith('/') || (kind === 'file' && (filter === 'all' || name.endsWith(`.${filter}`)));
  const shown = entries(folder).map((name, i) => ({ name, day: i + 1, size: name.endsWith('/') ? 0 : 768 + i * 512 }))
    .filter(row => visible(row.name) && eligible(row.name))
    .sort((a, b) => Number(b.name.endsWith('/')) - Number(a.name.endsWith('/')) || (sort.descending ? -1 : 1) * (sort.key === 'modified' ? a.day - b.day : sort.key === 'size' ? a.size - b.size : a.name.localeCompare(b.name)));
  const columns = (['name', 'modified', 'size'] as const).map(key => ({
    label: ui[key], numeric: key === 'size',
    sort: sort.key === key ? (sort.descending ? 'descending' : 'ascending') : undefined,
    onSort: () => setSort({ key, descending: sort.key === key && !sort.descending }),
  }));
  const choice = kind === 'folder' ? folder : file;
  const segments = folder.split('/').filter(Boolean);
  const crumbs = [{ part: '/', path: '/' }, ...segments.map((part, index) => ({ part, path: '/' + segments.slice(0, index + 1).join('/') }))];
  const candidates = ['/', ...Object.entries(tree).flatMap(([dir, names]) => names.filter(name => visible(name) && eligible(name)).map(name => join(dir, name)))];
  const suggestions = candidates.filter(path => path.startsWith(typed ?? folder));
  const go = (path: string) => { type(undefined); setInvalid(false); openFolder(path); };
  const accept = (path: string) => { onChoose(path); onClose(); };
  const activate = (name: string) => name.endsWith('/') ? go(join(folder, name)) : accept(join(folder, name));
  const places = [[ui.home, home], [ui.thread, `${home}/projects`], [ui.guides, `${home}/guides`]] as const;

  return <Picker title={copy[kind]} cancelLabel={copy.cancel} chooseLabel={chooseLabel ?? copy.use}
    onClose={onClose} returnFocus={returnFocus} chooseDisabled={!choice} onChoose={() => { if (choice) accept(choice); }}
    choice={<div aria-label={copy.selected} role="status"><code>{choice ?? copy.noSelection}</code></div>}
    navigation={      <nav aria-label={copy.location}>{crumbs.map(({ part, path }, index) => <span key={path}>
        {index > 1 ? <span aria-hidden="true">/</span> : null}
        <Button variant="ghost" aria-current={path === folder ? 'location' : undefined} buttonRef={path === folder ? current : undefined} onClick={() => { if (path !== folder) go(path); }}>{part}</Button>
      </span>)}</nav>}
    input={<>
      <Field ariaLabel={ui.address} placeholder={ui.address} value={typed ?? folder} error={invalid ? ui.invalid : undefined}
        onInput={event => { type(event.currentTarget.value); setInvalid(false); }} onKeyDown={event => {
          if (event.key !== 'Enter' || isImeKeydown(event)) return;
          event.preventDefault();
          const path = (typed ?? folder).replace(/\/$/, '') || '/';
          const match = candidates.includes(path) ? path : suggestions.length === 1 ? suggestions[0] : undefined;
          if (!match) { setInvalid(true); return; }
          if (Object.hasOwn(tree, match)) go(match);
          else { go(parent(match)); setFile(match); }
        }} />
      {typed && suggestions.some(path => path !== typed) ? <div data-picker-completions>
        {suggestions.filter(path => path !== typed).map(path => <Button key={path} variant="ghost" onClick={() => type(path)}>{path}</Button>)}
      </div> : null}</>}
    places={
        <Disclosure touchTarget open={matchMedia('(min-width: 601px)').matches}><summary>{ui.places}</summary>
          {places.map(([name, path]) => <ListRow key={path} id={`place:${path}`} title={name} icon="thread.directory" onSelect={() => go(path)} />)}
        </Disclosure>}
    results={<>
          <div data-picker-controls>
            {kind === 'file' ? <Field as="select" label={ui.type} value={filter} onSelectChange={value => { setFilter(value); setFile(undefined); }} options={['all', 'md', 'png'].map(value => ({ value, label: ui[value as 'all' | 'md' | 'png'] }))} /> : null}
            <Switch label={ui.hidden} stateLabel={ui.hidden} checked={hidden} onChange={value => { setHidden(value); setFile(undefined); }} />
          </div>
          <div ref={listing} aria-label={copy.items} role="group" onKeyDown={event => {
            const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-picker-result]')];
            const from = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (from === -1 || isImeKeydown(event)) return;
            const to = event.key === 'ArrowDown' ? from + 1 : event.key === 'ArrowUp' ? from - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
            if (to !== undefined) { event.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus(); return; }
            if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.altKey || event.metaKey) return;
            // Match Console Menu's 500 ms window and repeated-initial cycling.
            const now = performance.now();
            const character = event.key.toLocaleLowerCase();
            const previous = now - typeAhead.current.at < 500 ? typeAhead.current.value : '';
            const prefix = [...previous].every(value => value === character) ? character : previous + character;
            typeAhead.current = { value: prefix, at: now };
            [...buttons.slice(from + 1), ...buttons.slice(0, from + 1)].find(button => button.textContent?.trim().toLocaleLowerCase().startsWith(prefix))?.focus();
          }}>
            {shown.length ? <DataTable caption={copy.items} flat compact centerRows columns={columns} rows={shown.map(({ name, day, size }) => {
              const path = join(folder, name);
              const directory = name.endsWith('/');
              return { key: path, cells: [<ListRow id={path} title={directory ? name.slice(0, -1) : name} icon={directory ? 'thread.directory' : 'artifact.text'} selected={!directory && path === file}
                onSelect={() => directory ? go(path) : setFile(path)} onActivate={() => activate(name)} />,
                new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2026, 10, day)),
                size ? `${(size / 1024).toFixed(1)} KB` : '—'] };
            })} /> : <p>{copy.empty}</p>}
          </div>
    </>} />;
}
