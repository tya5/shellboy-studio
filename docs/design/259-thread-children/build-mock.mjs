import { readFile, writeFile } from 'node:fs/promises';
const host = new URL('../../../web/app/259-thread-children-preview.html', import.meta.url);
const output = new URL('./mock.html', import.meta.url);
const html = (await readFile(host, 'utf8')).replace('../designs/console/test/fixtures/259-thread-children-preview.tsx', '/designs/console/test/fixtures/259-thread-children-preview.tsx');
await writeFile(output, html);
