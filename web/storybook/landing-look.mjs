import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = /^[0-9a-f]{40}$/;
const issueList = /^[1-9][0-9]*(,[1-9][0-9]*)*$/;

function reasons(text) {
  const result = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([1-9][0-9]*)\s+(\S.*)$/.exec(line);
    if (!match || result.has(match[1])) throw Error(`Invalid or duplicate look-changes entry: ${line}`);
    result.set(match[1], match[2]);
  }
  return result;
}

export function decide(report, base, tip, issueInput, allowlist) {
  if (!sha.test(base) || !sha.test(tip) || base === tip || !issueList.test(issueInput)) throw Error('Invalid landing batch coordinates');
  const issues = issueInput.split(',');
  if (issues.length !== new Set(issues).size) throw Error('Duplicate landing batch Issue');
  if (report.before !== base || report.after !== tip || report.catalogues?.[1] !== tip ||
      ![base, tip].includes(report.catalogues?.[0]) ||
      report.capturesPerSide?.length !== 2 || !report.capturesPerSide.every(n => Number.isSafeInteger(n) && n > 0) ||
      (!Array.isArray(report.differences) || report.differences.some(entry => typeof entry?.blocking !== 'boolean'))) throw Error('Missing or wrong-cut Storybook comparison report');
  const approved = reasons(allowlist);
  const differences = report.differences.filter(entry => entry.blocking).length;
  if (!differences) return { differences, approvals: [] };
  const missing = issues.filter(issue => !approved.has(issue));
  if (missing.length) throw Error(`${differences} Storybook differences require a recorded reason for ${missing.map(issue => `#${issue}`).join(', ')}`);
  return { differences, approvals: issues.map(issue => ({ issue, reason: approved.get(issue) })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, base, tip, issues] = process.argv.slice(2);
  if (!file || !sha.test(tip ?? '')) throw Error('Expected a report path, exact base and tip, and batch Issues');
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const allowlist = execFileSync('git', ['show', `${tip}:web/storybook/look-changes.txt`], { encoding: 'utf8' });
  console.log(JSON.stringify(decide(report, base, tip, issues, allowlist)));
}
