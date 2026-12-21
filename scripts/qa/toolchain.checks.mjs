import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../check-package-manager.cjs', import.meta.url), 'utf8');
function check(node, agent) {
  const messages = [];
  const process = { versions: { node }, env: { npm_config_user_agent: agent } };
  runInNewContext(source, {
    require: () => ({ packageManager: 'pnpm@10.30.2' }), process,
    console: { error: value => messages.push(value), log: value => messages.push(value) },
  });
  return { code: process.exitCode ?? 0, messages };
}

test('permits pinned major and pnpm and reports actual nonsecret versions', () => {
  const result = check('22.16.0', 'pnpm/10.30.2 npm/? node/v22.16.0');
  assert.equal(result.code, 0);
  assert.match(result.messages[0], /Node 22\.16\.0, pnpm\/10\.30\.2/);
});
test('rejects unsupported Node majors, including with the correct package manager', () => {
  for (const version of ['20.19.0', '24.1.0', '26.0.0']) {
    const result = check(version, 'pnpm/10.30.2');
    assert.equal(result.code, 1);
    assert.match(result.messages[0], /requires Node 22/);
    assert.ok(result.messages.every(message => !message.includes('installation toolchain:')));
  }
});
test('rejects missing, npm, and incorrect pnpm agents on supported Node', () => {
  for (const agent of [undefined, 'npm/11.0.0', 'pnpm/12.29.0']) assert.equal(check('22.16.0', agent).code, 1);
});
