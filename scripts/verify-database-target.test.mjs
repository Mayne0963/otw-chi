import { expect, it, vi } from 'vitest';
import { verifyDatabaseTarget } from './verify-database-target.mjs';

const env = {
  OTW_VERIFY_DATABASE_URL: 'postgresql://fixture:synthetic-secret@ep-fixture-pooler.region.aws.neon.tech/otw',
  OTW_EXPECTED_DATABASE_HOST: 'ep-fixture.region.aws.neon.tech',
  OTW_EXPECTED_DATABASE_NAME: 'otw',
};

it.each([
  'postgresql://fixture:synthetic-secret@ep-other.region.aws.neon.tech/otw',
  'postgresql://fixture:synthetic-secret@ep-fixture.region.aws.neon.tech/wrong',
  'postgresql://fixture:synthetic-secret@ep-fixture.region.aws.neon.tech/otw?host=another.invalid',
])('rejects the unexpected target before connecting', async (url) => {
  const connect = vi.fn();
  expect(await verifyDatabaseTarget({ ...env, OTW_VERIFY_DATABASE_URL: url }, connect))
    .toEqual({ ok: false, reason: 'unexpected_target' });
  expect(connect).not.toHaveBeenCalled();
});

it('checks the returned database and detects a missing or unreadable MembershipPlan', async () => {
  const sql = vi.fn(async (_query, names) =>
    names.map((name) => ({ database: 'otw', name, readable: name !== 'MembershipPlan' })),
  );
  expect(await verifyDatabaseTarget(env, () => sql))
    .toEqual({ ok: false, missingOrUnreadableTables: ['MembershipPlan'] });
  sql.mockImplementation(async (_query, names) =>
    names.map((name) => ({ database: 'otw', name, readable: true })),
  );
  expect(await verifyDatabaseTarget(env, () => sql)).toEqual({ ok: true, missingOrUnreadableTables: [] });
  sql.mockImplementation(async (_query, names) =>
    names.map((name) => ({ database: 'shadow', name, readable: true })),
  );
  expect(await verifyDatabaseTarget(env, () => sql))
    .toEqual({ ok: false, reason: 'unexpected_database_identity' });
});

it('omits credentials from provider errors', async () => {
  const result = await verifyDatabaseTarget(env, () => {
    throw new Error(env.OTW_VERIFY_DATABASE_URL);
  });
  expect(result).toEqual({ ok: false, reason: 'connection_or_query_failed' });
});
