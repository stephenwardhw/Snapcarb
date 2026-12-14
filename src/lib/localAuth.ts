import crypto from 'crypto';
import { promisify } from 'util';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { userSessions, users } from '../db/schema.ts';

const scryptAsync = promisify(crypto.scrypt);

declare global {
  var _snapcarbSessionSecret: string | undefined;
}

function getSessionSecret(): string {
  if (process.env['SESSION_SECRET'] && process.env['SESSION_SECRET'].length >= 16) {
    return process.env['SESSION_SECRET'];
  }
  if (!global._snapcarbSessionSecret) {
    global._snapcarbSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return global._snapcarbSessionSecret;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;

  const expectedBuf = Buffer.from(hashHex, 'hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  if (expectedBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derived);
}

function hashSessionToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawToken)
    .digest('hex');
}

export async function createLocalSession(
  userId: number,
  ipAddress: string,
  userAgent: string
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  await db.insert(userSessions).values({
    userId,
    tokenHash,
    ipAddress: ipAddress.slice(0, 64),
    userAgent: userAgent.slice(0, 200),
    expiresAt,
  });

  return `sc_${rawToken}`;
}

export async function verifyLocalSessionToken(bearerToken: string) {
  if (!bearerToken.startsWith('sc_')) return null;
  const rawToken = bearerToken.slice(3).trim();
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: userSessions.id,
      user: users,
    })
    .from(userSessions)
    .innerJoin(users, eq(userSessions.userId, users.id))
    .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  return rows[0].user;
}

export async function revokeLocalSession(bearerToken: string): Promise<void> {
  if (!bearerToken.startsWith('sc_')) return;
  const rawToken = bearerToken.slice(3).trim();
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash));
}

export async function revokeAllUserSessions(userId: number): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.userId, userId));
}
