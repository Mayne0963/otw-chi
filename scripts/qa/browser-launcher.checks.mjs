import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('./run-browser-auth.mjs', import.meta.url));
function scenario(mode, extraEnv = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'otw-launcher-check-'));
  try {
    const result = join(directory, 'result.json');
    const cli = join(directory, 'fake-vercel.cjs');
    writeFileSync(cli, `#!${process.execPath}\nconst fs=require('node:fs');
process.stderr.write('fake-sensitive-diagnostic');
fs.writeFileSync(process.env.OTW_QA_RESULT_FILE,JSON.stringify({
runId:${mode === 'stale' ? "'old-run'" : 'process.env.OTW_QA_RUN_ID'},outcome:'passed',completedAt:new Date().toISOString(),
deployment:{id:process.env.OTW_QA_DEPLOYMENT_ID,sourceSha:process.env.OTW_QA_EXPECTED_SHA},checks:[{name:'mocked-child',passed:true}]}));
process.exitCode=${mode === 'failed' ? 1 : 0};\n`, { mode: 0o700 });
    return spawnSync(process.execPath, [launcher], { env: { ...process.env, OTW_QA_BOOKING_JOURNEY: 'false', ...extraEnv, OTW_QA_RESULT_FILE: result, OTW_QA_VERCEL_CLI: cli, OTW_QA_VERCEL_SCOPE: 'fixture', OTW_QA_DEPLOYMENT_ID: 'dpl_fixture', OTW_QA_EXPECTED_SHA: 'a'.repeat(40) }, encoding: 'utf8', timeout: 10000 });
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

test('contains raw child diagnostics and accepts its fresh successful artifact', () => {
  const result = scenario('passed');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout.includes('fake-sensitive-diagnostic'), false);
  assert.equal(JSON.parse(result.stdout).outcome, 'passed');
});
test('rejects a stale artifact even when the child exits successfully', () => {
  const result = scenario('stale');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).report.outcome, 'missing_current_result');
});
test('child failure cannot be hidden by a passed-looking artifact', () => {
  const result = scenario('failed');
  assert.equal(result.status, 1);
  assert.equal(result.stdout.includes('fake-sensitive-diagnostic'), false);
  assert.equal(JSON.parse(result.stdout).outcome, 'failed');
});
test('requested booking journey cannot pass with auth-only evidence', () => {
  const result = scenario('passed', { OTW_QA_BOOKING_JOURNEY: 'true' });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).outcome, 'failed');
});
