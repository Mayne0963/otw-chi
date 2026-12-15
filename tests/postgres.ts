import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
// Never consume application connection strings. Only the disposable CI service
// or the dedicated local socket can receive these synthetic records.
export const db = new PrismaClient({
  adapter: new PrismaPg(process.env.GITHUB_ACTIONS === 'true'
    ? { host: '127.0.0.1', port: 5432, database: 'otw_ci', user: 'postgres', password: 'test_only' }
    : { host: '/tmp/otw-v2-db', port: 55482, database: 'otw_ci', user: process.env.USER }),
});
