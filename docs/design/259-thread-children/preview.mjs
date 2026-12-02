import { spawn } from 'node:child_process';
import { access, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../../../web/', import.meta.url));
const entry = resolve(web, 'app/259-thread-children-preview.tsx');
const html = resolve(web, 'app/259-thread-children-preview.html');
const fixture = resolve(web, 'designs/console/test/fixtures/259-thread-children-preview.tsx');
const saved = new Map();
const save = async path => { try { saved.set(path, await readFile(path)); } catch { saved.set(path, null); } };
const restore = async () => {
  for (const [path, value] of saved) {
    if (value === null) await rm(path, { force: true });
    else await writeFile(path, value);
  }
};
let server;
try {
  await save(entry);
  await save(html);
  await access(fixture);
  await writeFile(entry, 'import "../designs/console/test/fixtures/259-thread-children-preview";\n');
  await writeFile(html, '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Studio #259 preview</title></head><body><div id="root"></div><script type="module" src="./259-thread-children-preview.tsx"></script></body></html>');
  server = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', '5183', '--strictPort'], { cwd: web, stdio: 'inherit' });
  server.on('exit', code => { if (code !== null && code !== 0) process.exitCode = code; });
  console.log('Preview: http://127.0.0.1:5183/259-thread-children-preview.html?state=collapsed&version=current&theme=light');
  await new Promise(resolvePromise => {
    process.once('SIGINT', resolvePromise);
    process.once('SIGTERM', resolvePromise);
    server.once('exit', resolvePromise);
  });
} finally {
  if (server && server.exitCode === null) server.kill('SIGTERM');
  await restore();
}
