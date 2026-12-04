import { fileURLToPath } from 'node:url';
import product from '../../vite.config.ts';
const root = fileURLToPath(new URL('./', import.meta.url));
const once = (source, anchor, next) => {
  if (source.split(anchor).length !== 2) throw Error(`Mock anchor changed: ${anchor}`);
  return source.replace(anchor, next);
};
const enabled = "new URLSearchParams(location.search).has('after')";
export default { ...product, root, plugins: [...product.plugins, { name: 'studio-298-mock-only', enforce: 'pre', transform(source, id) {
  if (id.endsWith('/components/ThreadMovePicker/index.tsx')) {
    source = `import { ChoiceExample } from '../../../../../mocks/studio-298/ChoiceExamples';\n${source}`;
    return once(source, '    const shown = rows.filter', `    if (new URLSearchParams(location.search).get('screen') === 'parent' && ${enabled}) return <ChoiceExample kind="parent" limit={50} title={t('org.moveTitle', { title })} choices={[{ id: '', label: t('org.noParent'), fixed: true }, ...rows.filter(row => row.thread_id !== move.threadId).map(row => ({id: row.thread_id, label: row.title, disabled: move.parentId === row.thread_id})), ...Array.from({ length: 51 }, (_, i) => ({ id: 'mock-parent-' + i, label: i === 50 ? 'Late fixture result' : 'Fixture thread ' + (i + 1) }))]} onClose={() => org.cancelMove(move)} onChoose={id => org.previewMove(move, id)} returnFocus={() => opener() ?? fallback()} />;
    const shown = rows.filter`);
  }
  if (id.endsWith('/components/ModelPicker/index.tsx')) {
    source = `import { ChoiceExample } from '../../../../../mocks/studio-298/ChoiceExamples';\nimport { useRef } from 'preact/hooks';\n${source}`;
    return once(source, '  return <MonitorPopover', `  const trigger = useRef<HTMLButtonElement>(null);
  if (new URLSearchParams(location.search).get('screen') === 'model' && ${enabled}) return <>
    <Button data-mock-model-trigger variant="ghost" buttonRef={trigger} onClick={() => model.openModelPicker()}>{modelLabel(details)} · {effortText}</Button>
    {picker.open ? <ChoiceExample kind="model" title={t('model.change')} choices={[details, { connection: 'local', model: 'mock-large' }, { connection: 'local', model: 'mock-small' }].map((row, index) => ({ id: String(index), label: modelLabel(row) }))} onClose={() => model.closeModelPicker()} onChoose={id => { trigger.current?.dispatchEvent(new CustomEvent('mock-model-chosen', { detail: id })); model.closeModelPicker(); }} returnFocus={() => trigger.current} /> : null}
  </>;
  return <MonitorPopover`);
  }
  if (id.endsWith('/components/DataTable/index.tsx')) {
    if (source.includes('track?: string')) return source;
    source = `import { Button } from '../Button';\n${source}`;
    source = once(source, '  numeric?: boolean;', '  numeric?: boolean; track?: string; sort?: "ascending" | "descending"; onSort?: () => void;');
    source = once(source, '        <thead>', '        {columns.some(c => c.track) ? <colgroup>{columns.map(c => <col key={c.track} data-picker-track={c.track} />)}</colgroup> : null}\n        <thead>');
    return once(source, '>{c.label}</th>', ' aria-sort={c.sort}>{c.onSort ? <Button variant="ghost" onClick={c.onSort}>{c.label}{c.sort ? <span aria-hidden="true">{c.sort === "ascending" ? " ↑" : " ↓"}</span> : null}</Button> : c.label}</th>');
  }
  if (id.endsWith('/components/ListRow/index.tsx')) {
    if (source.includes('wrapTitle?: boolean')) return source;
    source = once(source, 'readonly onSelect:', 'readonly disabled?: boolean; readonly onActivate?: () => void; readonly onSelect:');
    return once(source, 'onClick={event => panel.onSelect(event.currentTarget)}', 'onClick={event => panel.onSelect(event.currentTarget)} disabled={panel.disabled} data-picker-result={panel.onActivate ? true : undefined} onDblClick={panel.onActivate} onKeyDown={event => { if (panel.onActivate && event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); panel.onActivate(); } }}');
  }
  if (id.endsWith('/components/WorkSheet/index.tsx')) {
    if (source.includes('pickerLayout?: boolean')) return source;
    source = once(source, 'footerActions, getReturnFocusTarget', 'footerActions, footerNote, pickerLayout, getReturnFocusTarget');
    source = once(source, 'footerActions?: ComponentChildren;', 'footerActions?: ComponentChildren; footerNote?: ComponentChildren; pickerLayout?: boolean;');
    source = once(source, '<dialog {...dialog} class=', '<dialog {...dialog} data-picker-sheet={pickerLayout || undefined} class=');
    source = once(source, '{children}{inFooter ?', '{children}{inFooter && !pickerLayout ?');
    return once(source, '  </dialog>;' , '    {pickerLayout ? <footer>{footerNote}<div class="work-sheet-actions">{closeAction}{footerActions}</div></footer> : null}\n    </dialog>;');
  }
  if (id.endsWith('/components/Menu/index.tsx')) {
    if (source.includes('unavailableReason?: string')) return source;
    // The shared Menu normally omits disabled items. This mock keeps a reason-bearing item focusable but inert.
    source = once(source, 'disabled?: boolean; keepOpen?', 'disabled?: boolean; unavailableReason?: string; keepOpen?');
    source = once(source, 'aria-checked={entry.checked} tabIndex', 'aria-checked={entry.checked} aria-disabled={entry.unavailableReason ? true : undefined} tabIndex');
    source = once(source, 'onClick={() => { entry.onSelect?.', 'onClick={() => { if (entry.unavailableReason) return; entry.onSelect?.');
    return once(source, '{entry.label}</span></button>', '{entry.label}{entry.unavailableReason ? <><br /><small>{entry.unavailableReason}</small></> : null}</span></button>');
  }
  if (id.endsWith('/screens/ConversationComposer.tsx')) {
    source = once(source, 'useLayoutEffect, useRef', 'useLayoutEffect, useRef, useState');
    source = once(source, '  const draft = model.pageDrafts.get(target);', `  const draft = model.pageDrafts.get(target);
  const key = target ? JSON.stringify([target.instance, target.thread]) : undefined;
  const [fixturePath, setFixturePath] = useState<{ key: string; path: string }>();
  const path = key && fixturePath?.key === key ? fixturePath.path : undefined;
  const pathStatus = document.documentElement.lang === 'ja' ? '下書き・コピーなし' : 'Draft · no copy';`);
    source = once(source, 'onPick={pick} />', 'onPick={pick} onPath={path => { if (key) setFixturePath({ key, path }); }} />');
    source = once(source, 'canSend={model.connection.value', 'canSend={!path && model.connection.value');
    source = once(source, 'target && draft.images.length ? <ImageThumbnailStrip>', 'target && (draft.images.length || path) ? <ImageThumbnailStrip>');
    return once(source, ' />)}</ImageThumbnailStrip>', ` />)}{path ? <ImageThumbnail name={path} status={pathStatus} remove={{
          label: t('composer.images.remove', { name: path }), run: () => { setFixturePath(undefined); picker.current?.focus(); },
        }} /> : null}</ImageThumbnailStrip>`);
  }
  if (id.endsWith('/components/Composer/index.tsx')) {
    source = `import { AttachmentSources } from '../../../../../mocks/studio-298/AttachmentSources';\n${source}`;
    source = once(source, 'buttonRef, onPick }:','buttonRef, onPick, onPath }:');
    source = once(source, 'onPick: (files: readonly File[]) => void;', 'onPick: (files: readonly File[]) => void; onPath?: (path: string) => void;');
    return once(source, '  }} /><Tooltip label={label}><Button icon buttonRef={buttonRef} label={label} variant="ghost" disabled={disabled} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button></Tooltip></>;', `  }} />{${enabled} ? <AttachmentSources label={label} buttonRef={buttonRef} disabled={disabled} openDevice={() => input.current?.click()} onPath={path => onPath?.(path)} /> : <Tooltip label={label}><Button icon buttonRef={buttonRef} label={label} variant="ghost" disabled={disabled} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button></Tooltip>}</>;`);
  }
  if (id.endsWith('/screens/ArtifactPanel.tsx')) return once(source, 'function Preview(', 'export function Preview(');
  if (id.endsWith('/screens/GuideRegistration.tsx')) {
    source = `import { AddPath } from '../../../mocks/studio-298/Placements';\n${source}`;
    return once(source, '<div data-setting-id="guide.manual"><GuideCopy', `{!collapsed && ${enabled} ? <AddPath kind="guide" /> : null}\n    <div data-setting-id="guide.manual"><GuideCopy`);
  }
  if (id.endsWith('/components/GuideCopy/index.tsx')) {
    return once(`import { GuideLine } from '../../../../../mocks/studio-298/Placements';\n${source}`, '<code>{line}</code>', `<code>{${enabled} ? <GuideLine line={line} /> : line}</code>`);
  }
  if (id.endsWith('/screens/ThreadSettingsPanel.tsx')) {
    source = `import { AddPath, MarkdownPath } from '../../../mocks/studio-298/Placements';\n${source}`;
    source = once(source, '</Section>)}\n  </div>;', `</Section>)}\n    {${enabled} ? <AddPath kind="instruction" /> : null}\n  </div>;`);
    return once(source, '>{displayed}</span>', `>{${enabled} && row.field === 'agents' && displayed.endsWith('.md') ? <MarkdownPath path={displayed} kind="instruction" /> : displayed}</span>`);
  }
  if (id.endsWith('/screens/App.tsx')) {
    if (source.includes('function NewThreadFolder')) return source;
    source = `import { NewFolder } from '../../../mocks/studio-298/Placements';\n${source}`;
    source = once(source, '  const [drawer, setDrawer] = useState(false);', '  const [drawer, setDrawer] = useState(false);\n  const [pathMockOpener, setPathMockOpener] = useState<HTMLButtonElement>();');
    source = once(source, 'onClick={() => { setDrawer(false); void model.createThread(); }}', `onClick={event => { if (${enabled}) setPathMockOpener(event.currentTarget); else { setDrawer(false); void model.createThread(); } }}`);
    return once(source, '          {statusFooter}', '          {pathMockOpener ? <NewFolder cwd={model.details.value?.cwd ?? ""} opener={pathMockOpener} onClose={() => setPathMockOpener(undefined)} /> : null}\n          {statusFooter}');
  }
}}] };
