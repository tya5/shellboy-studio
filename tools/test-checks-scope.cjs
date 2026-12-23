const assert = require('node:assert/strict');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { scope, linuxAppImage } = require('./checks-scope.cjs');

const all = ['ubuntu-22.04', 'macos-15', 'windows-latest'];
const review = { eventName: 'workflow_dispatch', ref: 'refs/heads/task/example' };
const push = { eventName: 'push', ref: 'refs/heads/main', sha: 'current', runId: 1,
  repo: { owner: 'owner', repo: 'studio' }, payload: { repository: { id: 42 } } };
const fullRun = { id: 2, head_sha: push.sha, status: 'completed', conclusion: 'success',
  run_attempt: 1, head_repository: { id: 42 }, event: 'workflow_dispatch', html_url: 'batch-run' };
const jobs = all.flatMap(os => [`Checks on ${os}`, `Required exact-pair owner acceptance (${os}) / owner`])
  .map(name => ({ name, status: 'completed', conclusion: 'success' }));
function api(runs, byRun) {
  const actions = { listWorkflowRuns() {}, listJobsForWorkflowRun() {} };
  return { rest: { actions }, paginate(method, params) {
    if (method === actions.listWorkflowRuns) {
      assert.equal(params.workflow_id, 'ci.yml');
      assert.equal(params.head_sha, push.sha);
      return runs;
    }
    return byRun[params.run_id];
  } };
}

test('review is Linux-only and batch explicitly requests all OSes without reuse', async () => {
  assert.deepEqual(await scope({ context: review }), { oses: all.slice(0, 1) });
  assert.deepEqual(await scope({ context: review, allOses: true }), { oses: all });
});
test('main push reuses only an exact successful full run', async () => {
  const linux = { ...fullRun, id: 3, html_url: 'linux-run' };
  const github = api([linux, fullRun], { 2: jobs, 3: jobs.slice(0, 2) });
  assert.deepEqual(await scope({ github, context: push }), { oses: all, reused: 'batch-run' });
});
test('a run completed by a rerun qualifies through its latest jobs only', async () => {
  const rerun = { ...fullRun, run_attempt: 3 };
  assert.deepEqual(await scope({ github: api([rerun], { 2: jobs }), context: push }), { oses: all, reused: 'batch-run' });
  assert.deepEqual(await scope({ github: api([rerun], { 2: jobs.map((job, i) => i ? job : { ...job, conclusion: 'cancelled' }) }), context: push }), { oses: all });
});
test('missing, skipped or ambiguous jobs and wrong-run evidence never qualify', async () => {
  for (const evidence of [jobs.slice(0, -1), [...jobs, jobs[0]],
    jobs.map(job => ({ ...job, conclusion: 'skipped' }))]) {
    assert.deepEqual(await scope({ github: api([fullRun], { 2: evidence }), context: push }), { oses: all });
  }
  for (const override of [{ head_sha: 'old' }, { id: 1 },
    { head_repository: { id: 43 } }, { conclusion: 'failure' }]) {
    assert.deepEqual(await scope({ github: api([{ ...fullRun, ...override }], { 2: jobs, 1: jobs }), context: push }), { oses: all });
  }
});
test('lookup failure falls back to all OSes', async () => {
  const github = api([], {});
  github.paginate = () => { throw Error('unavailable'); };
  assert.deepEqual(await scope({ github, context: push }), { oses: all, evidenceUnavailable: true });
});


test('Linux AppImage smoke uses the full push range or branch delta; all-OS always includes it', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'studio-checks-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  function commit(path) {
    mkdirSync(join(cwd, dirname(path)), { recursive: true });
    writeFileSync(join(cwd, path), path);
    git('add', path);
    git('-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'commit', '-m', path);
    return git('rev-parse', 'HEAD');
  }
  git('init', '-q');
  const base = commit('initial');
  git('update-ref', 'refs/remotes/origin/main', base);
  const plain = commit('unrelated');
  const dispatch = sha => ({ ...review, sha });
  const mainPush = (before, sha) => ({ ...push, sha, payload: { before } });
  assert.equal(linuxAppImage({ context: dispatch(plain), cwd }), false);
  assert.equal(linuxAppImage({ context: dispatch(plain), allOses: true, cwd }), true);
  assert.equal(linuxAppImage({ context: mainPush(base, plain), cwd }), false);
  let before = plain;
  for (const path of ['tools/package-linux.py', '.github/workflows/release.yml',
    'tools/services-pin.toml', 'tools/services-SHA256SUMS', 'Cargo.toml', 'Cargo.lock']) {
    const sha = commit(path);
    assert.equal(linuxAppImage({ context: mainPush(before, sha), cwd }), true, path);
    before = sha;
  }
  const tip = commit('unrelated-last-commit');
  assert.equal(linuxAppImage({ context: mainPush(plain, tip), cwd }), true);
  assert.equal(linuxAppImage({ context: dispatch(tip), cwd }), true);
  assert.equal(linuxAppImage({ context: mainPush('0'.repeat(40), tip), cwd }), true);
});
