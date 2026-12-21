import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

const env = process.env;
const runId = randomUUID();
let childFailed = false, exitCode, signal, report;
try {
  if (process.versions.node.split('.')[0] !== '22' || !isAbsolute(env.OTW_QA_RESULT_FILE ?? '') || !env.OTW_QA_VERCEL_SCOPE) throw new Error('invalid_runner_configuration');
  await promisify(execFile)(env.OTW_QA_VERCEL_CLI || 'vercel', [
    'env', 'run', '-e', 'preview', '--git-branch', 'otw/customer-acquisition-build-001',
    '--project', 'otw-chi', '--scope', env.OTW_QA_VERCEL_SCOPE,
    '--', process.execPath, 'scripts/qa/browser-auth.mjs',
  ], { env: { ...env, OTW_QA_RUN_ID: runId }, timeout: 240000, maxBuffer: 2 * 1024 * 1024 });
} catch (error) {
  childFailed = true;
  // Child diagnostics can contain complete auth headers. Never print stdout,
  // stderr, command text or the exception. Read only the runner's own artifact.
  exitCode = Number.isInteger(error.code) ? error.code : undefined;
  signal = /^SIG[A-Z]+$/.test(error.signal ?? '') ? error.signal : undefined;
}
try {
  const candidate = JSON.parse(readFileSync(env.OTW_QA_RESULT_FILE, 'utf8'));
  if (candidate.runId === runId) report = candidate;
} catch {}
const bookingComplete = env.OTW_QA_BOOKING_JOURNEY !== 'true' ||
  (report?.booking?.receipt?.count === 1 && report.booking.receipt.livemode === false &&
    report.booking.receipt.paidCents > 0 && report.booking.receipt.paidCents === report.booking.receipt.capturedCents);
const complete = bookingComplete && !childFailed && report?.outcome === 'passed' && Boolean(report.completedAt) &&
  report.deployment?.id === env.OTW_QA_DEPLOYMENT_ID && report.deployment?.sourceSha === env.OTW_QA_EXPECTED_SHA &&
  report.checks?.length > 0 && report.checks.every(check => check.passed === true);
console.log(JSON.stringify({ outcome: complete ? 'passed' : 'failed', exitCode, signal, report: report ?? { outcome: 'missing_current_result' } }));
if (!complete) process.exitCode = 1;
