import { Router } from 'express';
import crypto from 'crypto';
import { and, eq, gt, ilike, isNull, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { passwordResetTokens, users } from '../db/schema.ts';
import { ensureSeedData } from '../db/seed.ts';
import { isPermissionDeniedError } from '../db/permissions.ts';
import { extractClientIp } from '../lib/networkGuard.ts';
import { logPm2, recordAuditEvent } from '../lib/logger.ts';
import { isSmtpConfigured, sendPasswordResetEmail } from '../lib/mailer.ts';
import {
  clearSessionCookie,
  createLocalSession,
  extractRequestSessionToken,
  extractSessionTokenFromCookies,
  generatePasswordResetCode,
  hashPassword,
  hashResetCode,
  listActiveUserSessions,
  revokeAllUserSessions,
  revokeLocalSession,
  revokeOtherUserSessions,
  revokeUserSessionById,
  setSessionCookie,
  verifyCookieCsrf,
  verifyLocalSessionToken,
  verifyPassword,
} from '../lib/localAuth.ts';
import {
  createDefaultMacroGoalsForUser,
  getAuthMode,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';

export const authRouter = Router();

authRouter.get('/config', async (_req, res) => {
  try {
    await ensureSeedData();
    const admins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), ne(users.uid, 'system-chef-snapcarb')))
      .limit(1);

    res.json({
      authMode: getAuthMode(),
      hasAdmin: admins.length > 0,
      allowRegistration: process.env['ALLOW_REGISTRATION'] !== 'false',
    });
  } catch (error) {
    logPm2('WARN', 'AUTH', 'Auth config check failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    res.json({
      authMode: getAuthMode(),
      hasAdmin: true,
      allowRegistration: process.env['ALLOW_REGISTRATION'] !== 'false',
    });
  }
});

authRouter.get('/session', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const cookieToken = !bearerToken ? extractSessionTokenFromCookies(req) : null;
    const token = bearerToken || cookieToken || '';
    const isCookieAuth = Boolean(!bearerToken && cookieToken);

    if (!token || !token.startsWith('sc_')) {
      res.json({ authenticated: false });
      return;
    }

    const verified = await verifyLocalSessionToken(token);
    if (!verified || !verified.user.isActive) {
      if (isCookieAuth) clearSessionCookie(req, res);
      res.json({ authenticated: false });
      return;
    }

    if (verified.renewed && isCookieAuth) {
      setSessionCookie(req, res, token);
    }

    res.json({
      authenticated: true,
      user: {
        id: verified.user.id,
        uid: verified.user.uid,
        email: verified.user.email,
        displayName: verified.user.displayName,
        role: verified.user.role,
        isActive: verified.user.isActive,
      },
    });
  } catch (error) {
    logPm2('WARN', 'AUTH', 'Session check failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    res.json({ authenticated: false });
  }
});

authRouter.post('/register', async (req, res) => {
  try {
    await ensureSeedData();

    if (process.env['ALLOW_REGISTRATION'] === 'false') {
      res.status(403).json({ error: 'Self-registration is disabled by the administrator.' });
      return;
    }

    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const displayName = String(req.body?.displayName ?? '').trim().slice(0, 60);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(ilike(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const existingAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), ne(users.uid, 'system-chef-snapcarb')))
      .limit(1);

    const bootstrapAdminEmail = process.env['ADMIN_EMAIL']?.trim().toLowerCase();
    const shouldBeAdmin =
      existingAdmins.length === 0 ||
      (bootstrapAdminEmail && email === bootstrapAdminEmail);

    const passwordHash = await hashPassword(password);
    const uid = `local_${crypto.randomUUID()}`;
    const resolvedName = displayName || email.split('@')[0];

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: resolvedName,
        passwordHash,
        role: shouldBeAdmin ? 'admin' : 'user',
        isActive: true,
      })
      .returning();

    await createDefaultMacroGoalsForUser(created.id);

    const ip = extractClientIp(req);
    const ua = String(req.headers['user-agent'] ?? '');
    const token = await createLocalSession(created.id, ip, ua);

    await recordAuditEvent({
      level: 'INFO',
      category: 'AUTH',
      actorEmail: created.email,
      ipAddress: ip,
      message: `Local PostgreSQL account registered (${created.role}): ${created.email}`,
    });

    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: {
        id: created.id,
        uid: created.uid,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
        isActive: created.isActive,
      },
    });
  } catch (error) {
    console.error('Registration failed:', error);
    if (isPermissionDeniedError(error)) {
      const appUser = process.env['SQL_USER'] || 'snapcarb';
      res.status(500).json({
        error: `Database user "${appUser}" lacks table permissions. Run "npm run db:grant" or grant privileges as a PostgreSQL admin.`,
      });
      return;
    }
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

authRouter.post('/login', async (req, res) => {
  try {
    await ensureSeedData();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const ip = extractClientIp(req);

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(ilike(users.email, email))
      .limit(1);

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      await recordAuditEvent({
        level: 'WARN',
        category: 'AUTH',
        actorEmail: email,
        ipAddress: ip,
        message: `Failed local sign-in attempt for ${email}`,
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
      return;
    }

    await db
      .update(users)
      .set({ lastActiveAt: new Date() })
      .where(eq(users.id, user.id));

    const ua = String(req.headers['user-agent'] ?? '');
    const token = await createLocalSession(user.id, ip, ua);

    await recordAuditEvent({
      level: 'INFO',
      category: 'AUTH',
      actorEmail: user.email,
      ipAddress: ip,
      message: `Local PostgreSQL sign-in succeeded: ${user.email}`,
    });

    setSessionCookie(req, res, token);

    res.json({
      token,
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        isActive: user.isActive,
      },
    });
  } catch (error) {
    console.error('Login failed:', error);
    if (isPermissionDeniedError(error)) {
      const appUser = process.env['SQL_USER'] || 'snapcarb';
      res.status(500).json({
        error: `Database user "${appUser}" lacks table permissions. Run "npm run db:grant" or grant privileges as a PostgreSQL admin.`,
      });
      return;
    }
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

authRouter.post('/logout', async (req, res) => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
  const cookieToken = extractSessionTokenFromCookies(req);

  if (!bearerToken && cookieToken && !verifyCookieCsrf(req)) {
    res.status(403).json({ error: 'Forbidden: Invalid request origin' });
    return;
  }

  if (bearerToken) {
    await revokeLocalSession(bearerToken);
  }
  if (cookieToken && cookieToken !== bearerToken) {
    await revokeLocalSession(cookieToken);
  }
  clearSessionCookie(req, res);
  res.json({ loggedOut: true });
});

authRouter.post('/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }
    if (newPassword.length > 200) {
      res.status(400).json({ error: 'New password must be 200 characters or fewer.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, dbUser.id))
      .limit(1);

    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (user.passwordHash) {
      const ok = await verifyPassword(currentPassword, user.passwordHash);
      if (!ok) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
    }

    const nextHash = await hashPassword(newPassword);
    await db
      .update(users)
      .set({ passwordHash: nextHash })
      .where(eq(users.id, dbUser.id));

    await revokeAllUserSessions(dbUser.id);
    const token = await createLocalSession(
      dbUser.id,
      extractClientIp(req),
      String(req.headers['user-agent'] ?? '')
    );

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'AUTH',
      actorEmail: dbUser.email,
      ipAddress: extractClientIp(req),
      message: `User changed PostgreSQL password: ${dbUser.email}`,
    });

    setSessionCookie(req, res, token);

    res.json({ updated: true, token });
  } catch (error) {
    console.error('Password change failed:', error);
    res.status(500).json({ error: 'Unable to update password.' });
  }
});

authRouter.get('/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const currentToken = extractRequestSessionToken(req);
    const sessions = await listActiveUserSessions(dbUser.id, currentToken);
    res.json({
      sessions: sessions.map((s) => ({
        id: s.id,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        createdAt: s.createdAt ? s.createdAt.toISOString() : null,
        expiresAt: s.expiresAt.toISOString(),
        isCurrent: s.isCurrent,
      })),
    });
  } catch (error) {
    console.error('Failed to list sessions:', error);
    res.status(500).json({ error: 'Unable to load active sessions.' });
  }
});

authRouter.delete('/sessions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const sessionId = Number(req.params.id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }

    const currentToken = extractRequestSessionToken(req);
    const result = await revokeUserSessionById(dbUser.id, sessionId, currentToken);
    if (!result.revoked) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    if (result.isCurrent) {
      clearSessionCookie(req, res);
    }

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'AUTH',
      actorEmail: dbUser.email,
      ipAddress: extractClientIp(req),
      message: result.isCurrent
        ? `User signed out current session #${sessionId}: ${dbUser.email}`
        : `User revoked session #${sessionId}: ${dbUser.email}`,
    });

    res.json({ revoked: true, isCurrent: result.isCurrent });
  } catch (error) {
    console.error('Failed to revoke session:', error);
    res.status(500).json({ error: 'Unable to revoke session.' });
  }
});

authRouter.post('/sessions/revoke-others', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const currentToken = extractRequestSessionToken(req);
    if (!currentToken) {
      res.status(400).json({ error: 'Active session token is required.' });
      return;
    }

    const revokedCount = await revokeOtherUserSessions(dbUser.id, currentToken);

    if (revokedCount > 0) {
      await recordAuditEvent({
        level: 'SECURITY',
        category: 'AUTH',
        actorEmail: dbUser.email,
        ipAddress: extractClientIp(req),
        message: `User revoked ${revokedCount} other active session(s): ${dbUser.email}`,
      });
    }

    res.json({ revokedCount });
  } catch (error) {
    console.error('Failed to revoke other sessions:', error);
    res.status(500).json({ error: 'Unable to sign out other devices.' });
  }
});

authRouter.post('/forgot-password', async (req, res) => {
  try {
    await ensureSeedData();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const ip = extractClientIp(req);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    const smtpEnabled = isSmtpConfigured();
    const [user] = await db
      .select()
      .from(users)
      .where(ilike(users.email, email))
      .limit(1);

    if (user && user.isActive) {
      const code = generatePasswordResetCode(8);
      const tokenHash = hashResetCode(code);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

      await db
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            isNull(passwordResetTokens.usedAt)
          )
        );

      await db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash,
        createdBy: 'self',
        expiresAt,
      });

      if (smtpEnabled) {
        await sendPasswordResetEmail({
          toEmail: user.email,
          displayName: user.displayName,
          code,
          expiresMinutes: 30,
        });
      }

      await recordAuditEvent({
        level: 'SECURITY',
        category: 'AUTH',
        actorEmail: user.email,
        ipAddress: ip,
        message: `Password reset requested for ${user.email} (${smtpEnabled ? 'email dispatched' : 'awaiting admin recovery code'})`,
      });
    }

    res.json({
      requested: true,
      smtpConfigured: smtpEnabled,
      message: smtpEnabled
        ? 'If an active account matches that email, a single-use reset code has been emailed (valid for 30 minutes).'
        : 'If an active account matches that email, a reset request was recorded. Because SMTP email is not configured on this server, ask an administrator for a one-time Reset Code from the Admin Users panel.',
    });
  } catch (error) {
    console.error('Forgot password request failed:', error);
    res.status(500).json({ error: 'Unable to process password reset request right now.' });
  }
});

authRouter.post('/reset-password', async (req, res) => {
  try {
    await ensureSeedData();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const code = String(req.body?.code ?? '').trim().toUpperCase();
    const newPassword = String(req.body?.newPassword ?? '');
    const ip = extractClientIp(req);

    if (!email || !code) {
      res.status(400).json({ error: 'Email and reset code are required.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(ilike(users.email, email))
      .limit(1);

    if (!user || !user.isActive) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const codeHash = hashResetCode(code);
    const now = new Date();
    const [tokenRow] = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          eq(passwordResetTokens.tokenHash, codeHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now)
        )
      )
      .limit(1);

    if (!tokenRow) {
      await recordAuditEvent({
        level: 'WARN',
        category: 'AUTH',
        actorEmail: email,
        ipAddress: ip,
        message: `Invalid or expired password reset attempt for ${email}`,
      });
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const nextHash = await hashPassword(newPassword);
    await db
      .update(users)
      .set({ passwordHash: nextHash })
      .where(eq(users.id, user.id));

    await db
      .update(passwordResetTokens)
      .set({ usedAt: now })
      .where(eq(passwordResetTokens.id, tokenRow.id));

    await revokeAllUserSessions(user.id);

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'AUTH',
      actorEmail: user.email,
      ipAddress: ip,
      message: `Password successfully reset via single-use recovery code: ${user.email}`,
    });

    res.json({ reset: true });
  } catch (error) {
    console.error('Reset password failed:', error);
    res.status(500).json({ error: 'Unable to reset password.' });
  }
});

