import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq, and, ne } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { macroGoals, systemSettings, users } from '../db/schema.ts';
import { ensureSeedData } from '../db/seed.ts';
import { extractClientIp } from '../lib/networkGuard.ts';
import { logPm2, recordAuditEvent } from '../lib/logger.ts';
import {
  clearSessionCookie,
  extractSessionTokenFromCookies,
  setSessionCookie,
  verifyCookieCsrf,
  verifyLocalSessionToken,
} from '../lib/localAuth.ts';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: string;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: DbUser;
  authProvider?: 'local' | 'firebase';
}

export function getAuthMode(): 'local' | 'hybrid' {
  return process.env['AUTH_MODE'] === 'hybrid' ? 'hybrid' : 'local';
}

export async function createDefaultMacroGoalsForUser(userId: number): Promise<void> {
  let defaults = {
    netCarbsGoal: 25,
    proteinGoal: 110,
    fatGoal: 130,
    caloriesGoal: 1750,
  };
  const policyRows = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'app_policy'))
    .limit(1);
  if (policyRows.length > 0) {
    try {
      const parsed = JSON.parse(policyRows[0].valueJson);
      defaults = {
        netCarbsGoal: Number(parsed.defaultNetCarbsGoal) || 25,
        proteinGoal: Number(parsed.defaultProteinGoal) || 110,
        fatGoal: Number(parsed.defaultFatGoal) || 130,
        caloriesGoal: Number(parsed.defaultCaloriesGoal) || 1750,
      };
    } catch {
      // ignore malformed setting
    }
  }

  await db
    .insert(macroGoals)
    .values({
      userId,
      dietMode: 'keto',
      netCarbsGoal: defaults.netCarbsGoal,
      proteinGoal: defaults.proteinGoal,
      fatGoal: defaults.fatGoal,
      caloriesGoal: defaults.caloriesGoal,
      fiberGoal: 25,
    })
    .onConflictDoNothing();
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
  const cookieToken = !bearerToken ? extractSessionTokenFromCookies(req) : null;
  const token = bearerToken || cookieToken || '';
  const isCookieAuth = Boolean(!bearerToken && cookieToken);

  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Missing session' });
    return;
  }

  if (isCookieAuth && !verifyCookieCsrf(req)) {
    res.status(403).json({ error: 'Forbidden: Invalid request origin' });
    return;
  }

  try {
    await ensureSeedData();

    // 1. Primary path: PostgreSQL-backed local session token (sc_...)
    if (token.startsWith('sc_')) {
      const verified = await verifyLocalSessionToken(token);
      if (!verified) {
        if (isCookieAuth) clearSessionCookie(req, res);
        res.status(401).json({ error: 'Unauthorized: Session expired or invalid' });
        return;
      }

      const localUser = verified.user;
      if (verified.renewed && isCookieAuth) {
        setSessionCookie(req, res, token);
      }

      if (!localUser.isActive) {
        if (isCookieAuth) clearSessionCookie(req, res);
        logPm2('WARN', 'AUTH', `Suspended user attempted access: ${localUser.email}`, {
          ip: extractClientIp(req),
        });
        res.status(403).json({
          error: 'Your account has been suspended by an administrator.',
          code: 'ACCOUNT_SUSPENDED',
        });
        return;
      }

      await db
        .update(users)
        .set({ lastActiveAt: new Date() })
        .where(eq(users.id, localUser.id));

      req.authProvider = 'local';
      req.dbUser = {
        id: localUser.id,
        uid: localUser.uid,
        email: localUser.email,
        displayName: localUser.displayName,
        role: localUser.role,
        isActive: localUser.isActive,
      };
      next();
      return;
    }

    // 2. Optional hybrid Firebase Auth path (only enabled when AUTH_MODE=hybrid)
    if (getAuthMode() !== 'hybrid') {
      res.status(401).json({ error: 'Unauthorized: Local PostgreSQL session required' });
      return;
    }

    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.authProvider = 'firebase';

    const email = decoded.email ?? `${decoded.uid}@snapcarb.local`;
    const displayName =
      decoded.name ||
      (decoded.email ? decoded.email.split('@')[0] : 'Low-Carb Member');

    const existingAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), ne(users.uid, 'system-chef-snapcarb')))
      .limit(1);

    const bootstrapAdminEmail = process.env['ADMIN_EMAIL']?.trim().toLowerCase();
    const shouldBeAdmin =
      existingAdmins.length === 0 ||
      (bootstrapAdminEmail && email.toLowerCase() === bootstrapAdminEmail);

    const existingUser = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    let dbUserRow: typeof users.$inferSelect;

    if (existingUser.length === 0) {
      const [inserted] = await db
        .insert(users)
        .values({
          uid: decoded.uid,
          email,
          displayName,
          role: shouldBeAdmin ? 'admin' : 'user',
          isActive: true,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: { email, lastActiveAt: new Date() },
        })
        .returning();
      dbUserRow = inserted;

      await createDefaultMacroGoalsForUser(dbUserRow.id);

      await recordAuditEvent({
        level: 'INFO',
        category: 'AUTH',
        actorEmail: email,
        ipAddress: extractClientIp(req),
        message: `New user provisioned (${dbUserRow.role}): ${email}`,
      });
    } else {
      const targetRole =
        bootstrapAdminEmail && email.toLowerCase() === bootstrapAdminEmail
          ? 'admin'
          : existingUser[0].role;

      const [updated] = await db
        .update(users)
        .set({
          email,
          role: targetRole,
          lastActiveAt: new Date(),
        })
        .where(eq(users.uid, decoded.uid))
        .returning();
      dbUserRow = updated;
    }

    if (!dbUserRow.isActive) {
      res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
      return;
    }

    req.dbUser = {
      id: dbUserRow.id,
      uid: dbUserRow.uid,
      email: dbUserRow.email,
      displayName: dbUserRow.displayName,
      role: dbUserRow.role,
      isActive: dbUserRow.isActive,
    };

    next();
  } catch (error) {
    logPm2('WARN', 'AUTH', 'Auth token verification failed', {
      ip: extractClientIp(req),
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    await recordAuditEvent({
      level: 'SECURITY',
      category: 'ADMIN',
      actorEmail: req.dbUser?.email || 'anonymous',
      ipAddress: extractClientIp(req),
      message: `Unauthorized admin route attempt: ${req.method} ${req.path}`,
    });
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
};
