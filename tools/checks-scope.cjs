const { spawnSync } = require('node:child_process');
const oses = ['ubuntu-22.04', 'macos-15', 'windows-latest'];
const requiredJobs = oses.flatMap(os => [
  `Checks on ${os}`,
  `Required exact-pair owner acceptance (${os}) / owner`,
]);

async function scope({ github, context, allOses }) {
  if (context.eventName !== 'push' || context.ref !== 'refs/heads/main') {
    return { oses: allOses ? oses : oses.slice(0, 1) };
  }
  try {
    const { actions } = github.rest;
    const runs = await github.paginate(actions.listWorkflowRuns, {
      ...context.repo, workflow_id: 'ci.yml', head_sha: context.sha, status: 'success', per_page: 100,
    });
    for (const run of runs) {
      if (run.id === context.runId || run.head_sha !== context.sha || run.status !== 'completed' ||
          run.conclusion !== 'success' ||
          run.head_repository?.id !== context.payload.repository.id ||
          !['push', 'workflow_dispatch'].includes(run.event)) continue;
      const jobs = await github.paginate(actions.listJobsForWorkflowRun, {
        ...context.repo, run_id: run.id, filter: 'latest', per_page: 100,
      });
      if (requiredJobs.every(name => {
        const matches = jobs.filter(job => job.name === name);
        return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success';
      })) return { oses, reused: run.html_url };
    }
    return { oses };
  } catch {
    return { oses, evidenceUnavailable: true };
  }
}

const appImageInputs = [
  'tools/package-linux.py', 'tools/build-linux-appimage.sh', 'tools/test-linux-desktop.py',
  'tools/linux-ws-client.mjs', 'tools/fixtures/xdg-open', 'tools/desktop_services.py', 'tools/notice_payload.py', 'tools/notice_packages.py',
  'tools/test-notice-payload.py', 'tools/build-release-studio.sh', '.github/studio-release-targets.json',
  'tools/services-pin.toml', 'tools/services-SHA256SUMS', 'Cargo.toml', 'Cargo.lock',
  '.github/workflows/release.yml', '.github/workflows/ci.yml', '.github/workflows/exact-owner.yml',
];

function linuxAppImage({ context, allOses, cwd }) {
  if (allOses) return true;
  // A main push needs the whole push range; a branch dispatch needs its delta from main.
  const base = context.eventName === 'push' ? context.payload.before : 'origin/main';
  if (!base) return true;
  const args = context.eventName === 'push' ? [base, context.sha] : [`${base}...${context.sha}`];
  const { status } = spawnSync('git', ['diff', '--quiet', ...args, '--', ...appImageInputs], { cwd });
  // Missing history or an unresolvable base must not silently skip the smoke.
  return status !== 0;
}

module.exports = { scope, linuxAppImage };
