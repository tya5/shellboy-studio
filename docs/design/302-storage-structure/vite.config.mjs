import { fileURLToPath } from 'node:url';
import base from '../../../web/vite.config.ts';

const webEntry = fileURLToPath(new URL('../../../web/app/index.html', import.meta.url));
const preview = fileURLToPath(new URL('./Structure.tsx', import.meta.url));
export default {
  root: fileURLToPath(new URL('../../..', import.meta.url)),
  resolve: { alias: { '302-storage-structure': preview } },
  oxc: base.oxc,
  publicDir: false,
  plugins: [{
    name: '302-mock-only-storage-comparison',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer?.includes('/302-storage-structure/') && /^(preact|@preact\/signals)(\/|$|-core$)/.test(source))
        return this.resolve(source, webEntry, { skipSelf: true });
    },
    transform(code, id) {
      if (process.env.STORAGE_PRODUCT_PREVIEW === '1' || !id.endsWith('/screens/Resources.tsx')) return;
      const start = code.indexOf('        {s ? (');
      const end = code.indexOf(' : null}', code.indexOf('          </>\n        )', start));
      if (start < 0 || end < start) throw new Error('Storage baseline changed');
      const before = code.slice(start, end + ' : null}'.length);
      return `import { Structure } from '302-storage-structure';\n${code.replace(before, `{s && new URLSearchParams(location.search).get('view') === 'after' ? <Structure lang={model.lang.value} /> : (${before.trim().slice(1, -1)})}`)}`;
    },
  }],
};
