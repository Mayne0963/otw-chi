const { packageManager } = require('../package.json');
const actual = process.env.npm_config_user_agent?.split(' ')[0];
const nodeVersion = process.versions.node;
if (nodeVersion.split('.')[0] !== '22') {
  console.error(`OTW requires Node 22.x; found ${nodeVersion}. Use the repository .nvmrc before installing.`);
  process.exitCode = 1;
}
if (actual !== packageManager.replace('@', '/')) {
  console.error(`Install OTW with ${packageManager} using Corepack and pnpm install --frozen-lockfile.`);
  process.exitCode = 1;
}
if (!process.exitCode) console.log(`OTW installation toolchain: Node ${nodeVersion}, ${actual}.`);
