import { verifyPreviewDeployment } from './stripe-invoice-guards.mjs';

export function verifyBrowserDeployment(env, deployment, metadata) {
  const origin = verifyPreviewDeployment(env, deployment);
  if (!/^[a-f0-9]{40}$/.test(env.OTW_QA_EXPECTED_SHA ?? '') || metadata.id !== deployment.id ||
      metadata.meta?.githubCommitSha !== env.OTW_QA_EXPECTED_SHA ||
      metadata.meta?.githubCommitRef !== 'otw/customer-acquisition-build-001' ||
      metadata.meta?.githubOrg !== 'Mayne0963' || metadata.meta?.githubRepo !== 'otw-chi') throw new Error('source_not_bound_to_deployment');
  const functions = (deployment.builds ?? []).flatMap(build => build.output ?? []).filter(output => output.lambda);
  if (!functions.some(output => output.path === '_middleware') ||
      !functions.every(output => output.lambda.runtime === 'nodejs22.x')) throw new Error('unexpected_deployed_runtime');
  return { origin, runtimes: [...new Set(functions.map(output => output.lambda.runtime))] };
}

export async function protectedBrowserRequest(route, origin, token) {
  try {
    if (new URL(route.request().url()).origin !== origin) {
      await route.continue();
      return { outcome: 'continued' };
    }
    // Fetch only one same-origin response. The browser handles any redirect as a
    // new request, so the Vercel credential cannot follow it to an external host.
    const response = await route.fetch({ maxRedirects: 0, headers: { ...route.request().headers(), 'x-vercel-trusted-oidc-idp-token': token } });
    await route.fulfill({ response });
    return { outcome: 'forwarded' };
  } catch {
    // Playwright exceptions can include complete authentication headers. Never
    // let a route callback reject into the event emitter or print that exception.
    try { await route.abort('failed'); } catch {}
    return { outcome: 'routing_failed' };
  }
}
