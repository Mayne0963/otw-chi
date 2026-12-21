import { verifyPreviewDeployment } from './stripe-invoice-guards.mjs';

export function browserViewport(name = 'mobile') {
  if (name === 'mobile') return { width: 390, height: 844 };
  if (name === 'desktop') return { width: 1440, height: 900 };
  throw new Error('unsupported_qa_viewport');
}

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

// Serialized into the browser; deliberately self-contained and free of secrets.
export function faqContrastSamples() {
  const rgba = value => {
    if (!/^rgba?\(/.test(value)) throw new Error('unsupported_computed_color');
    const parts = value.match(/[0-9.]+/g).map(Number);
    return [...parts.slice(0, 3), parts[3] ?? 1];
  };
  const over = (front, back) => front.slice(0, 3).map((value, index) => value * front[3] + back[index] * (1 - front[3]));
  const luminance = color => color.map(value => {
    value /= 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
  return [
    ['intro', document.querySelector('main header p')],
    ['service_link', document.querySelector('main details[open] a')],
  ].map(([name, element]) => {
    if (!element || !element.getClientRects().length) throw new Error('missing_contrast_sample');
    const ancestors = [];
    for (let node = element; node; node = node.parentElement) ancestors.push(node);
    const background = ancestors.reverse().reduce((back, node) => over(rgba(getComputedStyle(node).backgroundColor), back), [255, 255, 255]);
    const color = getComputedStyle(element).color;
    const foreground = over(rgba(color), background);
    const a = luminance(foreground), b = luminance(background);
    return { name, color, background, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  });
}
