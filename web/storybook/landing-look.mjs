import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = /^[0-9a-f]{40}$/;

export function verifyLook(report, base, tip) {
  if (!sha.test(base) || !sha.test(tip) || base === tip) throw Error('Invalid landing batch coordinates');
  if (report.before !== base || report.after !== tip || report.catalogues?.[1] !== tip ||
      ![base, tip].includes(report.catalogues?.[0]) ||
      report.capturesPerSide?.length !== 2 || !report.capturesPerSide.every(n => Number.isSafeInteger(n) && n > 0) ||
      !Array.isArray(report.differences) || report.differences.some(entry => typeof entry?.blocking !== 'boolean' || typeof entry.id !== 'string' || !entry.id) ||
      !Array.isArray(report.blockingCaptureIds)) throw Error('Missing or wrong-cut Storybook comparison report');
  const ids = report.differences.filter(entry => entry.blocking).map(entry => entry.id);
  if (ids.length !== new Set(ids).size || ids.length !== report.blockingCaptureIds.length || ids.some((id, index) => id !== report.blockingCaptureIds[index])) {
    throw Error('Inconsistent Storybook capture IDs');
  }
  if (ids.length) throw Error(`Visual differences in ${ids.length} captures; see studio-storybook-look/comparison.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, base, tip] = process.argv.slice(2);
  verifyLook(JSON.parse(readFileSync(file, 'utf8')), base, tip);
  console.log('No blocking Storybook capture differences');
}
