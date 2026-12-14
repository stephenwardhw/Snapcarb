import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

const envPath = path.resolve(process.cwd(), '.env');
dotenv.config({ path: envPath, override: fs.existsSync(envPath) });

const sqlHost = process.env['SQL_HOST'] || '127.0.0.1';
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'] || process.env['SQL_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD'];
const isUnixSocket = sqlHost.startsWith('/');
const port = !isUnixSocket && process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;

if (!sqlHost) throw new Error('SQL_HOST must be set in environment variables.');
if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
if (!user) throw new Error('SQL_ADMIN_USER or SQL_USER must be set in environment variables.');
if (!password) throw new Error('SQL_ADMIN_PASSWORD or SQL_PASSWORD must be set in environment variables.');

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost,
    ...(port && Number.isFinite(port) ? { port } : {}),
    user,
    password,
    database: sqlDbName,
    ssl: process.env['SQL_SSL'] === 'true' ? { rejectUnauthorized: false } : false,
  },
  verbose: true,
});
