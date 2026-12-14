import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { Pool } from 'pg';

const envPath = path.resolve(process.cwd(), '.env');
dotenv.config({ path: envPath, override: fs.existsSync(envPath) });

const appUser = process.env['SQL_USER']?.trim();
const adminUser = process.env['SQL_ADMIN_USER']?.trim() || appUser;
const adminPassword = process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD'];
const host = process.env['SQL_HOST'] || '127.0.0.1';
const isUnixSocket = host.startsWith('/');
const port = !isUnixSocket && process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
const database = process.env['SQL_DB_NAME'];

if (!appUser || !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(appUser)) {
  console.error('Invalid or missing SQL_USER in .env');
  process.exit(1);
}
if (!database || !adminUser || !adminPassword) {
  console.error('SQL_DB_NAME, SQL_ADMIN_USER (or SQL_USER), and password must be set in .env');
  process.exit(1);
}

const pool = new Pool({
  host,
  ...(port && Number.isFinite(port) ? { port } : {}),
  user: adminUser,
  password: adminPassword,
  database,
  ssl: process.env['SQL_SSL'] === 'true' ? { rejectUnauthorized: false } : undefined,
});

const quotedRole = `"${appUser.replace(/"/g, '""')}"`;

try {
  await pool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${quotedRole}`);
  await pool.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quotedRole}`
  );
  await pool.query(
    `GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${quotedRole}`
  );
  await pool.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quotedRole}`
  );
  await pool.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${quotedRole}`
  );
  console.log(`Granted schema, table, and sequence privileges on "${database}" to ${appUser}.`);
} catch (err) {
  console.error(
    `Failed to grant privileges using ${adminUser}. Run as PostgreSQL superuser (e.g. sudo -u postgres psql -d ${database}):`
  );
  console.error(
    `  GRANT USAGE, CREATE ON SCHEMA public TO ${quotedRole}; GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${quotedRole}; GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${quotedRole};`
  );
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  await pool.end();
}
