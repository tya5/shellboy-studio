import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Follow shell command positions, not line prefixes. Quotes are single
// tokens, so incidental text such as `echo 'then sleep 1'` is not a command.
function shellSleeps(text) {
  const tokens = /\\\r?\n|#[^\n]*|"(?:\\.|[^"\\])*"|'[^']*'|\r?\n|[;&|()]|[^\s;&|()"']+/g;
  const introducers = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'command', 'exec', 'env']);
  const lines = [];
  let command = true;
  let line = 1;
  for (const [word] of text.matchAll(tokens)) {
    if (word !== '\\\n' && word !== '\\\r\n' && !word.startsWith('#')) {
      if (/^[\r\n;&|()]$/.test(word) || word === '\r\n') command = true;
      else if (command && !introducers.has(word) && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
        if (/(?:^|\/)sleep$/.test(word.replace(/^(['"])(.*)\1$/, '$2'))) lines.push(line);
        command = false;
      }
    }
    line += word.split('\n').length - 1;
  }
  return lines;
}

export function scriptTimingProblems(file, text, language) {
  const lines = language === 'python'
    ? text.split(/\r?\n/).flatMap((line, index) => !/^\s*#/.test(line)
      && /\b(?:sleep|poll_until|wait_until)\s*\(|\bwhile\b[^:]*\.poll\s*\(/.test(line) ? [index + 1] : [])
    : shellSleeps(text);
  return lines.map(line => `${file}:${line}: wait for an exact event, not a timed poll or sleep`);
}

function* ownedFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* ownedFiles(path);
    else if (entry.isFile()) yield path;
  }
}

function languageOf(file, source) {
  const shebang = source.split('\n', 1)[0];
  if (file.endsWith('.py') || /^#!.*\bpython(?:[\d.]+)?\b/.test(shebang)) return 'python';
  if (file.endsWith('.sh') || /^#!.*\b(?:ba|da|z|k)?sh\b/.test(shebang)) return 'shell';
}

export function witnessTimingProblems(root, directories = ['tools', 'docs/design', 'web/mocks']) {
  return directories.flatMap(dir => [...ownedFiles(join(root, dir))].flatMap(file => {
    if (!/(?:\.(?:py|sh)$|(?:^|[/\\])[^./\\]+$)/.test(file)) return [];
    const source = readFileSync(file, 'utf8');
    const language = languageOf(file, source);
    return language ? scriptTimingProblems(relative(root, file), source, language) : [];
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const problems = witnessTimingProblems(root);
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
}
