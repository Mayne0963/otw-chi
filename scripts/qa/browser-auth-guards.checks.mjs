import test from 'node:test';
import assert from 'node:assert/strict';
import { browserViewport, protectedBrowserRequest, verifyBrowserDeployment } from './browser-auth-guards.mjs';

test('selects explicit mobile and desktop viewports and rejects unsupported modes', () => {
  assert.deepEqual(browserViewport(), { width: 390, height: 844 });
  assert.deepEqual(browserViewport('mobile'), browserViewport());
  assert.deepEqual(browserViewport('desktop'), { width: 1440, height: 900 });
  for (const name of ['', 'wide', 'Desktop', 'production']) assert.throws(() => browserViewport(name), /unsupported_qa_viewport/);
});

const env = { OTW_QA_PREVIEW_URL: 'https://otw-fixture.vercel.app', OTW_QA_DEPLOYMENT_ID: 'dpl_fixture', OTW_QA_EXPECTED_SHA: 'a'.repeat(40) };
const deployment = { id: 'dpl_fixture', name: 'otw-chi', target: 'preview', readyState: 'READY', url: 'otw-fixture.vercel.app', builds: [{ output: [{ path: '_middleware', lambda: { runtime: 'nodejs22.x' } }, { path: 'index', lambda: { runtime: 'nodejs22.x' } }] }] };
const metadata = { id: deployment.id, meta: { githubCommitSha: env.OTW_QA_EXPECTED_SHA, githubCommitRef: 'otw/customer-acquisition-build-001', githubOrg: 'Mayne0963', githubRepo: 'otw-chi' } };

test('binds exact Preview source and deployed middleware/application runtime', () => {
  assert.deepEqual(verifyBrowserDeployment(env, deployment, metadata), { origin: env.OTW_QA_PREVIEW_URL, runtimes: ['nodejs22.x'] });
  assert.throws(() => verifyBrowserDeployment(env, { ...deployment, target: 'production' }, metadata));
  for (const change of [{ githubCommitRef: 'main' }, { githubCommitSha: 'b'.repeat(40) }, { githubOrg: 'other' }, { githubRepo: 'other' }]) assert.throws(() => verifyBrowserDeployment(env, deployment, { ...metadata, meta: { ...metadata.meta, ...change } }));
});
test('requires the middleware artifact and rejects mixed or unsupported runtimes', () => {
  for (const output of [[], [{ path: 'index', lambda: { runtime: 'nodejs22.x' } }], [{ path: '_middleware', lambda: { runtime: 'nodejs24.x' } }]]) assert.throws(() => verifyBrowserDeployment(env, { ...deployment, builds: [{ output }] }, metadata));
});
test('adds protection credential only to the exact origin and refuses automatic redirects', async () => {
  let options, fulfilled;
  const response = { status: 307 };
  await protectedBrowserRequest({ request: () => ({ url: () => env.OTW_QA_PREVIEW_URL + '/dashboard', headers: () => ({ accept: 'text/html' }) }), fetch: async value => { options = value; return response; }, fulfill: async value => { fulfilled = value; } }, env.OTW_QA_PREVIEW_URL, 'fixture');
  assert.equal(options.maxRedirects, 0);
  assert.equal(options.headers['x-vercel-trusted-oidc-idp-token'], 'fixture');
  assert.equal(fulfilled.response, response);
});
test('external requests receive no credential or intercepted response', async () => {
  let continued = 0;
  await protectedBrowserRequest({ request: () => ({ url: () => 'https://external.example.invalid' }), continue: async (...args) => { assert.equal(args.length, 0); continued++; }, fetch: () => { throw Error('must_not_fetch_external'); } }, env.OTW_QA_PREVIEW_URL, 'fixture');
  assert.equal(continued, 1);
});

test('captures route shutdown failures without rejecting or returning sensitive diagnostics', async () => {
  let aborted = false;
  const result = await protectedBrowserRequest({ request: () => ({ url: () => env.OTW_QA_PREVIEW_URL, headers: () => ({}) }), fetch: async () => { throw Error('cookie=private; authorization=private'); }, abort: async () => { aborted = true; throw Error('cookie=private'); } }, env.OTW_QA_PREVIEW_URL, 'private');
  assert.deepEqual(result, { outcome: 'routing_failed' });
  assert.equal(aborted, true);
  assert.equal(JSON.stringify(result).includes('private'), false);
});
