import { fileURLToPath } from 'node:url';
import product from '../../vite.config.ts';
const root = fileURLToPath(new URL('./', import.meta.url));
const replace = (text, anchor, next) => {
  if (text.split(anchor).length !== 2) throw Error(`Studio #315 mock anchor changed: ${anchor}`);
  return text.replace(anchor, next);
};
export default { ...product, root, plugins:[...product.plugins, { name:'studio-315-mock-only', enforce:'pre', transform(text,id) {
  if (id.endsWith('/screens/Apps.tsx')) {
    text = `import { AppsSections } from '../../../mocks/studio-315/AppsSections';\nimport { enabled } from '../../../mocks/studio-315/SectionNavCollapse';\n${text}`;
    text = replace(text, '  return (\n    <div class={showing', '  const sections = enabled();\n  return (\n    <div class={showing');
    text = replace(text, '{showing && open ? <AppTabs', '{showing && open && !sections ? <AppTabs');
    text = replace(text, '      {open && apps.openError', '      <div class={sections ? "apps-section-layout" : undefined} style={sections ? undefined : {display:"contents"}}>\n      {sections ? <div class="subview-nav"><AppsSections model={model}/></div> : null}\n      <div class={sections ? "apps-section-content" : undefined} style={sections ? undefined : {display:"contents"}}>\n      {open && apps.openError');
    return replace(text, '      ))}\n    </div>\n  );\n}', '      ))}\n      </div>\n      </div>\n    </div>\n  );\n}');
  }
  if (id.endsWith('/components/SectionNav/index.tsx')) {
    text = `import { SectionNavCollapse, enabled } from '../../../../../mocks/studio-315/SectionNavCollapse';\nimport { IconButton } from '../Button';\n${text}`;
    text = replace(text, '  description?: string;', '  status?: string; close?: ()=>void; closeLabel?:string;\n  description?: string;');
    text = replace(text, '  return (\n    <nav', '  const view = new URLSearchParams(location.search).get("view") === "settings" ? "settings" : "apps";\n  const content = (\n    <nav');
    text = replace(text, 'items.map((item) => <a', 'items.map((item) => item.close ? <div class="mock-section-row" key={item.key}><a class="secnav-item" href={item.href} aria-current={item.current ? "page" : undefined}><span class="mock-section-status">{item.status ? <span class="st bad" role="img" aria-label={item.status}><span class="mark"><span class="dot" /></span></span> : null}</span><span>{item.label}</span></a><IconButton glyph="tab.close" label={item.closeLabel!} onClick={item.close} /></div> : <a');
    return replace(text, '    </nav>\n  );', '    </nav>\n  );\n  return enabled() && (view === "settings" || items.some(item => item.key === "all")) ? <SectionNavCollapse title={title} view={view}>{content}</SectionNavCollapse> : content;');
  }
}}]};
