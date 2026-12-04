import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../designs/console/system/components/Button';
import { Field } from '../../designs/console/system/components/Field';
import { Icon } from '../../designs/console/system/components/Icon';
import { KeyValue } from '../../designs/console/system/components/KeyValue';
import { ListRow } from '../../designs/console/system/components/ListRow';
import { WorkSheet } from '../../designs/console/system/components/WorkSheet';

const home = '/home/demo';
const tree: Readonly<Record<string, readonly string[]>> = {
  '/': ['home/'], '/home': ['demo/'],
  [home]: ['guides/', 'projects/', 'AGENTS.md', 'palette.png'],
  [`${home}/guides`]: ['REFERENCE.md', 'STUDIO.md'],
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
  en: { browse: 'Browse owner paths', remote: 'Browsing unavailable: the owner is on another machine. Enter the path manually.', file: 'Choose an owner file', folder: 'Choose an owner folder', location: 'Owner folder', up: 'Parent folder', useFile: 'Use this file', useFolder: 'Use this folder', cancel: 'Cancel', empty: 'No matching items in this folder.' },
  ja: { browse: '\u30aa\u30fc\u30ca\u30fc\u5074\u306e\u30d1\u30b9\u3092\u53c2\u7167', remote: '\u30aa\u30fc\u30ca\u30fc\u304c\u5225\u306e\u30de\u30b7\u30f3\u306b\u3044\u308b\u305f\u3081\u53c2\u7167\u3067\u304d\u307e\u305b\u3093\u3002\u30d1\u30b9\u3092\u624b\u5165\u529b\u3057\u3066\u304f\u3060\u3055\u3044\u3002', file: '\u30aa\u30fc\u30ca\u30fc\u5074\u306e\u30d5\u30a1\u30a4\u30eb\u3092\u9078\u629e', folder: '\u30aa\u30fc\u30ca\u30fc\u5074\u306e\u30d5\u30a9\u30eb\u30c0\u30fc\u3092\u9078\u629e', location: '\u30aa\u30fc\u30ca\u30fc\u5074\u306e\u30d5\u30a9\u30eb\u30c0\u30fc', up: '\u89aa\u30d5\u30a9\u30eb\u30c0\u30fc', useFile: '\u3053\u306e\u30d5\u30a1\u30a4\u30eb\u3092\u4f7f\u3046', useFolder: '\u3053\u306e\u30d5\u30a9\u30eb\u30c0\u30fc\u3092\u4f7f\u3046', cancel: '\u30ad\u30e3\u30f3\u30bb\u30eb', empty: '\u3053\u306e\u30d5\u30a9\u30eb\u30c0\u30fc\u306b\u5bfe\u8c61\u306e\u9805\u76ee\u304c\u3042\u308a\u307e\u305b\u3093\u3002' },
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
  const up = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    (listing.current?.querySelector('button') ?? up.current)?.focus();
  }, [folder]);
  const openFolder = (path: string) => { setFile(undefined); setFolder(path); };
  const shown = entries(folder).filter(name => kind === 'file' || name.endsWith('/'));
  const choice = kind === 'folder' ? folder : file;

  return <WorkSheet title={copy[kind]} open close={{ label: copy.cancel, placement: 'compact-footer' }} onClose={onClose}
      getReturnFocusTarget={returnFocus} footerActions={<Button variant="primary" disabled={!choice} onClick={() => { if (choice) { onChoose(choice); onClose(); } }}>{chooseLabel ?? (kind === 'folder' ? copy.useFolder : copy.useFile)}</Button>}>
      <KeyValue rows={[{ key: copy.location, value: <code>{folder}</code> }]} />
      <Button variant="ghost" buttonRef={up} disabled={folder === '/'} onClick={() => openFolder(parent(folder))}><Icon role="panel.back" size="small" />{copy.up}</Button>
      <div ref={listing} aria-label={copy.location} role="group" onKeyDown={event => {
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const from = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (from === -1) return;
        const to = event.key === 'ArrowDown' ? from + 1 : event.key === 'ArrowUp' ? from - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
        if (to === undefined) return;
        event.preventDefault();
        buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus();
      }}>
        {shown.map(name => {
          const path = join(folder, name);
          const directory = name.endsWith('/');
          return <ListRow key={path} id={path} title={directory ? name.slice(0, -1) : name} icon={directory ? 'thread.directory' : undefined} selected={!directory && path === file}
            onSelect={() => directory ? openFolder(path) : setFile(path)} />;
        })}
        {!shown.length ? <p>{copy.empty}</p> : null}
      </div>
    </WorkSheet>;
}
