import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { writeFileSync, chmodSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { stagingEnvironmentErrors } from '../staging-env.mjs';
import { browserViewport, faqContrastSamples, protectedBrowserRequest, verifyBrowserDeployment } from './browser-auth-guards.mjs';

const env = process.env;
const exec = promisify(execFile);
const require = createRequire(import.meta.url);
const report = { runId: env.OTW_QA_RUN_ID, checks: [], outcome: 'started', viewport: { width: 390, height: 844 } };
let browser, context, page, origin;
let bookingState, bookingModule;
let routingFailures = 0;
let closing = false;
process.on('unhandledRejection', () => {
  report.unhandledAsyncFailure = true;
  report.outcome = 'failed';
  process.exitCode = 1;
  save();
});
const check = (name, passed) => {
  report.checks.push({ name, passed });
  report.lastCheck = name;
  if (!save()) throw new Error('qa_artifact_write_failed');
  if (!passed) throw new Error(name);
};
const account = async () => page.evaluate(async () => (await fetch('/api/auth/me', { cache: 'no-store' })).json());
function save() {
  if (!env.OTW_QA_RESULT_FILE) return true;
  try {
    writeFileSync(env.OTW_QA_RESULT_FILE, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    chmodSync(env.OTW_QA_RESULT_FILE, 0o600);
    return true;
  } catch (error) {
    report.outcome = 'failed';
    report.artifactErrorCode = /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'ARTIFACT_WRITE_FAILED';
    process.exitCode = 1;
    return false;
  }
}

async function run() {
  if (process.versions.node.split('.')[0] !== '22') throw new Error('node_22_required');
  report.viewport = browserViewport(env.OTW_QA_VIEWPORT);
  if (!isAbsolute(env.OTW_QA_RESULT_FILE ?? '')) throw new Error('absolute_result_file_required');
  report.stage = 'inspect_preview';
  if (!save()) throw new Error('qa_artifact_write_failed');
  const { stdout } = await exec(env.OTW_QA_VERCEL_CLI || 'vercel', [
    'inspect', env.OTW_QA_PREVIEW_URL, '--scope', env.OTW_QA_VERCEL_SCOPE, '--json',
  ], { timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
  const deployment = JSON.parse(stdout);
  if (!/^[a-f0-9]{40}$/.test(env.OTW_QA_EXPECTED_SHA ?? '')) throw new Error('expected_source_required');
  report.stage = 'verify_source_metadata';
  save();
  const source = await exec(env.OTW_QA_VERCEL_CLI || 'vercel', [
    'api', `/v13/deployments/${deployment.id}`, '--scope', env.OTW_QA_VERCEL_SCOPE,
  ], { timeout: 20000, maxBuffer: 1024 * 1024 });
  const metadata = JSON.parse(source.stdout);
  const verified = verifyBrowserDeployment(env, deployment, metadata);
  origin = verified.origin;
  check('source_bound_to_deployment', true);
  check('middleware_and_functions_node_22', true);
  report.deployment = { id: deployment.id, url: deployment.url, sourceSha: env.OTW_QA_EXPECTED_SHA, runtimes: verified.runtimes };
  if (!env.VERCEL_OIDC_TOKEN || env.OTW_SYNTHETIC_STAGING !== 'true' || env.OTW_STAGING_DB_NAME !== 'otw_synthetic_staging' ||
      (env.VERCEL_ENV && env.VERCEL_ENV !== 'preview') ||
      stagingEnvironmentErrors({ ...env, VERCEL_ENV: 'preview', VERCEL_URL: deployment.url, VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001' }).length) throw new Error('unsafe_staging_bindings');
  if (env.OTW_QA_BOOKING_JOURNEY === 'true') {
    report.stage = 'booking_preflight';
    bookingModule = await import('./browser-booking.mjs');
    bookingState = await bookingModule.prepareBooking(env, deployment, report, check);
  }
  if (!isAbsolute(env.OTW_QA_PLAYWRIGHT_MODULE ?? '')) throw new Error('pinned_browser_tool_required');
  const version = require(join(env.OTW_QA_PLAYWRIGHT_MODULE, 'package.json')).version;
  if (version !== '1.60.0') throw new Error('unexpected_playwright_version');
  const { chromium } = require(env.OTW_QA_PLAYWRIGHT_MODULE);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  report.browser = { playwright: version, chromium: browser.version(), channel: 'chrome' };
  context = await browser.newContext({ viewport: report.viewport });
  await context.route('**/*', async route => {
    const result = await protectedBrowserRequest(route, origin, env.VERCEL_OIDC_TOKEN);
    if (result.outcome === 'routing_failed') {
      if (closing) report.cancelledBackgroundRoutes = (report.cancelledBackgroundRoutes ?? 0) + 1;
      else routingFailures++;
    }
  });
  page = await context.newPage();
  report.stage = 'public_pages';
  page.setDefaultTimeout(15000);
  for (const path of ['/pricing', '/pricing/compare', '/faq']) {
    const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    check('anonymous_http_' + path, response.status() === 200);
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    check('anonymous_page_' + path, response.status() === 200 && !/Something went wrong/i.test(await page.locator('body').innerText()));
  }
  await page.locator('summary').first().focus();
  await page.keyboard.press('Enter');
  check('faq_keyboard_disclosure', await page.locator('details').first().getAttribute('open') !== null);
  check('faq_viewport_width', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const initialDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  report.contrast = {};
  for (const mode of ['light', 'dark']) {
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), mode === 'dark');
    await page.waitForTimeout(500);
    report.contrast[mode] = await page.evaluate(faqContrastSamples);
    check('faq_' + mode + '_text_contrast', report.contrast[mode].every(sample => sample.ratio >= 4.5));
  }
  await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), initialDark);
  await page.waitForTimeout(500);
  if (env.OTW_QA_SCREENSHOT_FILE) await page.screenshot({ path: env.OTW_QA_SCREENSHOT_FILE, fullPage: true });
  await page.goto(origin + '/dashboard', { waitUntil: 'domcontentloaded' });
  check('anonymous_dashboard_denied', new URL(page.url()).pathname.includes('sign-in'));
  await page.goto(origin + '/auth/sign-up', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).waitFor();
  // The streamed form may appear before its React event handlers hydrate.
  await page.waitForTimeout(1500);
  const consent = page.getByRole('button', { name: 'Accept', exact: true });
  if (await consent.isVisible()) await consent.click();
  const email = 'qa-auth-' + Date.now() + '-' + randomBytes(5).toString('hex') + '@example.invalid';
  report.stage = 'registration';
  const password = 'Otw-' + randomBytes(22).toString('base64url') + '!9';
  report.fixtureEmail = email;
  await page.getByLabel('Name', { exact: true }).fill('Synthetic Runtime Customer');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  let response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sign-up/email')).catch(() => null);
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  check('browser_registration', (await response)?.status() === 200);
  await page.waitForTimeout(1200);
  check('new_session_customer', (await account()).user?.email === email && (await account()).user?.role === 'CUSTOMER');
  await page.reload({ waitUntil: 'domcontentloaded' });
  check('reload_restores_session', (await account()).user?.email === email);
  const admin = await page.evaluate(async () => (await fetch('/api/admin/otw/analytics/summary')).status);
  check('customer_admin_denied', admin === 403);
  check('dashboard_viewport_width', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const logout = async () => {
    await page.goto(origin + '/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    if (await menu.isVisible()) await menu.click();
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sign-out')).catch(() => null);
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    check('browser_logout', (await response)?.status() === 200);
    check('logout_clears_session', (await account()).user === null);
  };
  await logout();
  report.stage = 'password_login';
  await page.goto(origin + '/auth/sign-in', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).waitFor();
  await page.waitForTimeout(1000);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('wrong-' + password);
  response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sign-in/email')).catch(() => null);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  report.wrongPasswordStatus = (await response)?.status() ?? 'no_response';
  check('wrong_password_rejected', report.wrongPasswordStatus === 401);
  check('wrong_password_no_session', (await account()).user === null);
  await page.getByLabel('Password', { exact: true }).fill(password);
  response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sign-in/email')).catch(() => null);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  check('correct_password_login', (await response)?.status() === 200);
  await page.waitForTimeout(1000);
  check('login_restores_owner', (await account()).user?.email === email);
  if (bookingState) await bookingModule.runBooking({ state: bookingState, page, origin, report, check });
  await logout();
  report.stage = 'completed_journey';
  check('no_routing_failures', routingFailures === 0 && !report.unhandledAsyncFailure);
  report.outcome = 'passed';
}

try { await run(); }
catch (error) {
  report.outcome = 'failed';
  // Browser exceptions can include filled input values, URLs and credentials.
  report.error = /^[a-z0-9_]+$/.test(error.message ?? '') ? error.message : 'browser_runtime_failure';
  process.exitCode = 1;
} finally {
  report.stage = 'teardown';
  save();
  if (report.outcome !== 'passed' && context && origin) {
    // Best-effort cleanup through normal logout; no session files are saved.
    try {
      const response = await context.request.post(origin + '/api/auth/sign-out', { headers: { origin, 'content-type': 'application/json', 'x-vercel-trusted-oidc-idp-token': env.VERCEL_OIDC_TOKEN }, data: {}, maxRedirects: 0 });
      report.failureLogoutStatus = response.status();
    } catch { report.failureLogoutStatus = 'unavailable'; }
  }
  try {
    // Detach first: background resources can remain active after the journey.
    // Their callbacks catch errors locally, including cancellation on close.
    closing = true;
    report.stage = 'detach_routes';
    save();
    if (context) await context.unrouteAll({ behavior: 'ignoreErrors' });
    report.stage = 'close_browser';
    save();
    if (browser) await browser.close();
  } catch { report.teardownFailed = true; }
  try { if (bookingState) await bookingState.db.$disconnect(); }
  catch { report.teardownFailed = true; }
  if (routingFailures || report.unhandledAsyncFailure || report.teardownFailed) {
    report.outcome = 'failed';
    report.routingFailures = routingFailures;
    process.exitCode = 1;
  }
  report.completedAt = new Date().toISOString();
  save();
  console.log(JSON.stringify(report));
}
