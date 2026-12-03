import { expect, it } from 'vitest';
import { startupProgress } from '../src/startup-progress';

const record = { version: 1, instance_id: 'c340dfa9-1fc6-4031-9bb0-aaa42a10a17f', stage: 'database_quick_check',
  stage_started_at_ms: 1000, last_progress_at_ms: 2000, interruption: 'restart_read_only_check', work: { unit: 'cache_misses', done: 1840 } };

it('discards unsupported versions and non-record frame payloads', () => {
  expect(startupProgress({ ...record, version: 2 })).toBeNull();
  expect(startupProgress(null)).toBeNull();
});
