import { neon } from '@neondatabase/serverless';
import { pathToFileURL } from 'node:url';

const requiredTables = [
  '_prisma_migrations',
  'User',
  'MembershipPlan',
  'MembershipSubscription',
  'DeliveryRequest',
  'BookingAcknowledgement',
  'PaymentTransaction',
  'StripeWebhookEvent',
];

const endpointHost = (host) => host.toLowerCase().replace(/^(ep-[^.]+)-pooler\./, '$1.');

export async function verifyDatabaseTarget(env, connect = neon) {
  const { OTW_VERIFY_DATABASE_URL: connectionString, OTW_EXPECTED_DATABASE_HOST: host,
    OTW_EXPECTED_DATABASE_NAME: database } = env;
  if (!connectionString || !host || !database) {
    return { ok: false, reason: 'missing_configuration' };
  }

  let url;
  let urlDatabase;
  try {
    url = new URL(connectionString);
    urlDatabase = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return { ok: false, reason: 'invalid_connection_url' };
  }

  const redirectsConnection = [...url.searchParams.keys()].some(
    (key) => ['host', 'hostaddr', 'port', 'dbname', 'service', 'options'].includes(key.toLowerCase()),
  );
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !url.hostname.endsWith('.neon.tech') ||
    (url.port && url.port !== '5432') ||
    redirectsConnection ||
    endpointHost(url.hostname) !== endpointHost(host) ||
    urlDatabase !== database
  ) {
    return { ok: false, reason: 'unexpected_target' };
  }

  try {
    const sql = connect(connectionString, { fetchOptions: { signal: AbortSignal.timeout(10000) } });
    const rows = await sql`
      SELECT current_database() AS database, expected.name,
             COALESCE(has_table_privilege(relation.oid, 'SELECT'), false) AS readable
      FROM unnest(${requiredTables}::text[]) AS expected(name)
      LEFT JOIN pg_namespace AS namespace ON namespace.nspname = 'public'
      LEFT JOIN pg_class AS relation ON relation.relnamespace = namespace.oid
        AND relation.relname = expected.name AND relation.relkind IN ('r', 'p')
      ORDER BY expected.name
    `;
    if (rows.length !== requiredTables.length || rows.some((row) => row.database !== database)) {
      return { ok: false, reason: 'unexpected_database_identity' };
    }
    const missingOrUnreadableTables = requiredTables.filter(
      (name) => !rows.some((row) => row.name === name && row.readable === true),
    );
    return { ok: missingOrUnreadableTables.length === 0, missingOrUnreadableTables };
  } catch {
    // Provider errors may contain credentials or query internals. Keep CLI output safe to share.
    return { ok: false, reason: 'connection_or_query_failed' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await verifyDatabaseTarget(process.env);
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}
