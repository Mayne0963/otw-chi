import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['tests/**/*.integration.ts'],
      server: { deps: { inline: ['@neondatabase/auth'] } },
      env: {
        NEON_AUTH_BASE_URL: 'https://auth.invalid/test',
        NEON_AUTH_COOKIE_SECRET: 'isolated-integration-tests-only-never-deploy',
        STRIPE_WEBHOOK_SECRET: 'whsec_local_integration_only',
        STRIPE_SECRET_KEY: 'sk_test_fixture',
      },
    },
  }),
);
