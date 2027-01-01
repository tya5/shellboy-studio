import { fileURLToPath } from 'node:url';
import base from '../../../web/vite.config.ts';

const webEntry = fileURLToPath(new URL('../../../web/app/index.html', import.meta.url));
export default {
  root: fileURLToPath(new URL('../../..', import.meta.url)),
  define: base.define,
  oxc: base.oxc,
  publicDir: false,
  plugins: [{
    name: '302-implemented-storage-preview',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer?.includes('/302-storage-structure/') && /^(preact|@preact\/signals)(\/|$|-core$)/.test(source))
        return this.resolve(source, webEntry, { skipSelf: true });
    },
  }],
};
