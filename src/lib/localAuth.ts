import crypto from 'crypto';
import { promisify } from 'util';
import type { Request, Response } from 'express';
import { and, desc, eq, gt, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { userSessions, users } from '../db/schema.ts';

const scryptAsync = promisify(crypto.scrypt);

export const SESSION_COOKIE_NAME = 'snapcarb_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_RENEW_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000;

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

// Deterministic SHA-256 digest of a 256-bit CSPRNG token so sessions survive
// server restarts, PM2 reloads, and application updates without invalidating DB rows.
function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function extractSessionTokenFromCookies(req: Request): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      const rawVal = pair.slice(idx + 1).trim();
      try {
        const decoded = decodeURIComponent(rawVal);
        return decoded.startsWith('sc_') ? decoded : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function verifyCookieCsrf(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.get('x-requested-with')) {
    return true;
  }
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const requestHost = host.split(',')[0].trim().toLowerCase();
      if (originHost === requestHost) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export async function createLocalSession(
  userId: number,
  ipAddress: string,
  userAgent: string
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(userSessions).values({
    userId,
    tokenHash,
    ipAddress: ipAddress.slice(0, 64),
    userAgent: userAgent.slice(0, 200),
    expiresAt,
  });

  return `sc_${rawToken}`;
}

export async function verifyLocalSessionToken(sessionToken: string) {
  if (!sessionToken.startsWith('sc_')) return null;
  const rawToken = sessionToken.slice(3).trim();
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: userSessions.id,
      expiresAt: userSessions.expiresAt,
      user: users,
    })
    .from(userSessions)
    .innerJoin(users, eq(userSessions.userId, users.id))
    .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;

  // Sliding expiration: extend active sessions automatically so returning users stay signed in
  const remainingMs = rows[0].expiresAt.getTime() - now.getTime();
  let renewed = false;
  if (remainingMs < SESSION_RENEW_THRESHOLD_MS) {
    const nextExpiry = new Date(Date.now() + SESSION_TTL_MS);
    await db
      .update(userSessions)
      .set({ expiresAt: nextExpiry })
      .where(eq(userSessions.id, rows[0].sessionId))
      .catch(() => {});
    renewed = true;
  }

  return { user: rows[0].user, renewed };
}

export async function revokeLocalSession(sessionToken: string): Promise<void> {
  if (!sessionToken.startsWith('sc_')) return;
  const rawToken = sessionToken.slice(3).trim();
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash));
}

export function extractRequestSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
  if (bearerToken.startsWith('sc_')) {
    return bearerToken;
  }
  return extractSessionTokenFromCookies(req);
}

function getTokenHashFromSessionToken(sessionToken: string | null | undefined): string | null {
  if (!sessionToken || !sessionToken.startsWith('sc_')) return null;
  const rawToken = sessionToken.slice(3).trim();
  if (!rawToken) return null;
  return hashSessionToken(rawToken);
}

export async function listActiveUserSessions(
  userId: number,
  currentToken?: string | null
): Promise<
  Array<{
    id: number;
    ipAddress: string;
    userAgent: string;
    createdAt: Date | null;
    expiresAt: Date;
    isCurrent: boolean;
  }>
> {
  const now = new Date();
  const currentHash = getTokenHashFromSessionToken(currentToken);

  const rows = await db
    .select({
      id: userSessions.id,
      tokenHash: userSessions.tokenHash,
      ipAddress: userSessions.ipAddress,
      userAgent: userSessions.userAgent,
      createdAt: userSessions.createdAt,
      expiresAt: userSessions.expiresAt,
    })
    .from(userSessions)
    .where(and(eq(userSessions.userId, userId), gt(userSessions.expiresAt, now)))
    .orderBy(desc(userSessions.createdAt));

  return rows.map((row) => ({
    id: row.id,
    ipAddress: row.ipAddress || '',
    userAgent: row.userAgent || '',
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    isCurrent: Boolean(currentHash && row.tokenHash === currentHash),
  }));
}

export async function revokeUserSessionById(
  userId: number,
  sessionId: number,
  currentToken?: string | null
): Promise<{ revoked: boolean; isCurrent: boolean }> {
  const currentHash = getTokenHashFromSessionToken(currentToken);

  const deleted = await db
    .delete(userSessions)
    .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, userId)))
    .returning({
      id: userSessions.id,
      tokenHash: userSessions.tokenHash,
    });

  if (deleted.length === 0) {
    return { revoked: false, isCurrent: false };
  }

  return {
    revoked: true,
    isCurrent: Boolean(currentHash && deleted[0].tokenHash === currentHash),
  };
}

export async function revokeOtherUserSessions(
  userId: number,
  currentToken: string
): Promise<number> {
  const currentHash = getTokenHashFromSessionToken(currentToken);
  if (!currentHash) return 0;

  const deleted = await db
    .delete(userSessions)
    .where(
      and(
        eq(userSessions.userId, userId),
        ne(userSessions.tokenHash, currentHash)
      )
    )
    .returning({ id: userSessions.id });

  return deleted.length;
}

export async function revokeAllUserSessions(userId: number): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.userId, userId));
}

const RESET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generatePasswordResetCode(length = 8): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += RESET_ALPHABET[bytes[i] % RESET_ALPHABET.length];
  }
  return out;
}

export function hashResetCode(code: string): string {
  return crypto
    .createHash('sha256')
    .update(code.trim().toUpperCase())
    .digest('hex');
}

