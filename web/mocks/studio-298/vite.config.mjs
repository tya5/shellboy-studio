import { fileURLToPath } from 'node:url';
import product from '../../vite.config.ts';
const root = fileURLToPath(new URL('./', import.meta.url));
const once = (source, anchor, next) => {
  if (source.split(anchor).length !== 2) throw Error(`Mock anchor changed: ${anchor}`);
  return source.replace(anchor, next);
};
const enabled = "new URLSearchParams(location.search).has('after')";
export default { ...product, root, plugins: [...product.plugins, { name: 'studio-298-mock-only', enforce: 'pre', transform(source, id) {
  if (id.endsWith('/components/Composer/index.tsx')) {
    source = `import { AttachmentSources } from '../../../../../mocks/studio-298/AttachmentSources';\n${source}`;
    return once(source, '  }} /><Tooltip label={label}><Button icon buttonRef={buttonRef} label={label} variant="ghost" disabled={disabled} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button></Tooltip></>;', `  }} />{${enabled} ? <AttachmentSources label={label} buttonRef={buttonRef} disabled={disabled} openDevice={() => input.current?.click()} /> : <Tooltip label={label}><Button icon buttonRef={buttonRef} label={label} variant="ghost" disabled={disabled} onClick={() => input.current?.click()}><Icon role="composer.addAttachment" /></Button></Tooltip>}</>;`);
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
    source = `import { NewFolder } from '../../../mocks/studio-298/Placements';\n${source}`;
    source = once(source, '  const [drawer, setDrawer] = useState(false);', '  const [drawer, setDrawer] = useState(false);\n  const [pathMockOpener, setPathMockOpener] = useState<HTMLButtonElement>();');
    source = once(source, 'onClick={() => { setDrawer(false); void model.createThread(); }}', `onClick={event => { if (${enabled}) setPathMockOpener(event.currentTarget); else { setDrawer(false); void model.createThread(); } }}`);
    return once(source, '          {statusFooter}', '          {pathMockOpener ? <NewFolder cwd={model.details.value?.cwd ?? ""} opener={pathMockOpener} onClose={() => setPathMockOpener(undefined)} /> : null}\n          {statusFooter}');
  }
}}] };
