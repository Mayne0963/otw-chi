const { packageManager } = require('../package.json');
const actual = process.env.npm_config_user_agent?.split(' ')[0];
if (actual !== packageManager.replace('@', '/')) {
  console.error(`Install OTW with ${packageManager} using Corepack and pnpm install --frozen-lockfile.`);
  process.exitCode = 1;
}
