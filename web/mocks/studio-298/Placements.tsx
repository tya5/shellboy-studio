import { createPortal } from 'preact/compat';
import { useRef, useState } from 'preact/hooks';
import { Section } from '../../designs/console/system/components/Section';
import { WorkSheet } from '../../designs/console/system/components/WorkSheet';
import { Preview as ArtifactPreview } from '../../designs/console/screens/ArtifactPanel';
import type { AppModel } from '../../ui-core/src';
import { PathField } from './PathPicker';

const pointer = '$SHELLBOY_DATA_DIR/studio/agent-guide.md';
const lang = new URLSearchParams(location.search).get('lang') === 'ja' ? 'ja' : 'en';
const local = !new URLSearchParams(location.search).has('remote');
const text = lang === 'ja' ? {
  proposal: '新規案', guide: 'ガイドフォルダーを追加', instruction: '指示ファイルを追加', newThread: '新しいスレッド', folder: '作業フォルダー', path: 'パス', close: '閉じる',
} : { proposal: 'Proposed', guide: 'Add guide folder', instruction: 'Add instruction file', newThread: 'New thread', folder: 'Working folder', path: 'Path', close: 'Close' };

// Mock context only: the existing preview needs the selected locale, not a second viewer.
let artifactModel: AppModel;
export function setArtifactModel(model: AppModel) { artifactModel = model; }

export function AddPath({ kind }: { kind: 'guide' | 'instruction' }) {
  const [value, setValue] = useState('');
  return <Section title={text[kind]} sub={text.proposal}>
    <PathField label={text.path} kind={kind === 'guide' ? 'folder' : 'file'} lang={lang} local={local} value={value} onInput={setValue} />
  </Section>;
}

export function NewFolder({ cwd, opener, onClose }: { cwd: string; opener: HTMLButtonElement; onClose: () => void }) {
  const [value, setValue] = useState(cwd);
  return <WorkSheet title={text.newThread} open close={{ label: text.close, placement: 'compact-footer' }} onClose={onClose} getReturnFocusTarget={() => opener}>
    <p>{text.proposal}</p>
    <PathField label={text.folder} kind="folder" lang={lang} local={local} value={value} onInput={setValue} />
  </WorkSheet>;
}

export function MarkdownPath({ path, kind }: { path: string; kind: 'guide' | 'instruction' }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLAnchorElement>(null);
  const title = path.split('/').at(-1)!;
  return <>
    <a href={`#mock-preview-${kind}`} ref={anchor} onClick={event => { event.preventDefault(); setOpen(true); }}>{path}</a>
    {open ? createPortal(<WorkSheet title={title} open close={{ label: text.close, placement: 'compact-footer' }} onClose={() => setOpen(false)} getReturnFocusTarget={() => anchor.current}>
      <ArtifactPreview model={artifactModel} target={{ thread_id: 'lead', artifact_id: `mock-${kind}`, version: 1 }} mime="text/markdown" title={title} />
    </WorkSheet>, document.querySelector('.app') ?? document.body) : null}
  </>;
}

export function GuideLine({ line }: { line: string }) {
  const index = line.indexOf(pointer);
  if (index < 0) return <>{line}</>;
  return <>{line.slice(0, index)}<MarkdownPath path={pointer} kind="guide" />{line.slice(index + pointer.length)}</>;
}
