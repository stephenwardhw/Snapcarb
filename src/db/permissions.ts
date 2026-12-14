import { Pool, type PoolConfig } from 'pg';
import { logPm2 } from '../lib/logger.ts';

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
  if (record.code === '42501' || record.cause?.code === '42501') {
    return true;
  }
  return typeof record.message === 'string' && record.message.includes('permission denied');
}

export async function tryGrantAppUserPrivileges(): Promise<boolean> {
  const appUser = process.env['SQL_USER']?.trim();
  const adminUser = process.env['SQL_ADMIN_USER']?.trim();
  const adminPassword = process.env['SQL_ADMIN_PASSWORD'];

  if (!appUser || !adminUser || !adminPassword || adminUser === appUser) {
    return false;
  }

  if (!/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(appUser)) {
    return false;
  }

  const host = process.env['SQL_HOST'] || '127.0.0.1';
  const isUnixSocket = host.startsWith('/');
  const port = !isUnixSocket && process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
  const sslEnabled = process.env['SQL_SSL'] === 'true';

  const config: PoolConfig = {
    host,
    user: adminUser,
    password: adminPassword,
    database: process.env['SQL_DB_NAME'],
    max: 1,
    connectionTimeoutMillis: 10000,
  };

  if (port && Number.isFinite(port)) {
    config.port = port;
  }
  if (!isUnixSocket && sslEnabled) {
    config.ssl = { rejectUnauthorized: false };
  }

  const adminPool = new Pool(config);
  const quotedRole = `"${appUser.replace(/"/g, '""')}"`;

  try {
    await adminPool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${quotedRole}`);
    await adminPool.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quotedRole}`
    );
    await adminPool.query(
      `GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${quotedRole}`
    );
    await adminPool.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quotedRole}`
    );
    await adminPool.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${quotedRole}`
    );

    logPm2('INFO', 'SERVER', `Granted PostgreSQL table and sequence privileges to ${appUser}`);
    return true;
  } catch (grantErr) {
    logPm2('WARN', 'SERVER', `Auto-grant failed for PostgreSQL role ${appUser}`, {
      error: grantErr instanceof Error ? grantErr.message : String(grantErr),
    });
    return false;
  } finally {
    await adminPool.end().catch(() => {});
  }
}
