import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const host = process.env['SQL_HOST'] || '127.0.0.1';
    const isUnixSocket = host.startsWith('/');
    const port = !isUnixSocket && process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
    const sslEnabled = process.env['SQL_SSL'] === 'true';

    const config: PoolConfig = {
      host,
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      connectionTimeoutMillis: 15000,
    };

    if (port && Number.isFinite(port)) {
      config.port = port;
    }
    if (!isUnixSocket && sslEnabled) {
      config.ssl = { rejectUnauthorized: false };
    }

    global._postgresPool = new Pool(config);

    global._postgresPool.on('error', (err) => {
      console.error('[PM2:ERROR] Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
