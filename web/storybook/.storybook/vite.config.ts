import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { releaseVersions } from '../../release-versions.ts';

export default defineConfig({
  publicDir: false,
  define: releaseVersions,
  server: { fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] } },
  resolve: { dedupe: ['preact'] },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
});
