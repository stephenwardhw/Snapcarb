import { Router } from 'express';
import { and, count, desc, eq, ilike, isNull, ne } from 'drizzle-orm';
import crypto from 'crypto';
import { db } from '../db/index.ts';
import {
  auditLogs,
  dailyLogs,
  ingredientComponents,
  ingredients,
  mealIngredients,
  meals,
  passwordResetTokens,
  systemSettings,
  userSessions,
  users,
} from '../db/schema.ts';
import {
  createDefaultMacroGoalsForUser,
  getAuthMode,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';
import {
  DEFAULT_LOCAL_VPN_CIDRS,
  extractClientIp,
  getEffectiveNetworkPolicy,
  isValidCidrOrIp,
} from '../lib/networkGuard.ts';
import { recordAuditEvent } from '../lib/logger.ts';
import {
  generatePasswordResetCode,
  hashPassword,
  hashResetCode,
  revokeAllUserSessions,
} from '../lib/localAuth.ts';
import { fetchIngredientComponentsMap, normalizeIngredientInput } from './api.ts';

const ALLOWED_ROLES = new Set(['user', 'creator', 'admin']);

export const adminRouter = Router();

adminRouter.use(requireAuth);
adminRouter.use(requireAdmin);

adminRouter.get('/overview', async (_req: AuthRequest, res) => {
  try {
    const [{ value: totalUsers }] = await db
      .select({ value: count() })
      .from(users)
      .where(ne(users.uid, 'system-chef-snapcarb'));
    const [{ value: activeUsers }] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.isActive, true));
    const [{ value: totalMeals }] = await db.select({ value: count() }).from(meals);
    const [{ value: sharedMeals }] = await db
      .select({ value: count() })
      .from(meals)
      .where(eq(meals.isShared, true));
    const today = new Date().toISOString().slice(0, 10);
    const [{ value: logsToday }] = await db
      .select({ value: count() })
      .from(dailyLogs)
      .where(eq(dailyLogs.logDate, today));

    const networkPolicy = await getEffectiveNetworkPolicy();

    res.json({
      stats: {
        totalUsers,
        activeUsers,
        totalMeals,
        sharedMeals,
        logsToday,
      },
      networkPolicy,
    });
  } catch (error) {
    console.error('Admin overview failed:', error);
    res.status(500).json({ error: 'Unable to load admin overview.' });
  }
});

adminRouter.get('/users', async (_req: AuthRequest, res) => {
  try {
    const allUsers = await db
      .select()
      .from(users)
      .where(ne(users.uid, 'system-chef-snapcarb'))
      .orderBy(desc(users.createdAt));

    const mealCounts = await db
      .select({ userId: meals.userId, total: count() })
      .from(meals)
      .groupBy(meals.userId);
    const logCounts = await db
      .select({ userId: dailyLogs.userId, total: count() })
      .from(dailyLogs)
      .groupBy(dailyLogs.userId);

    const mealMap = new Map(mealCounts.map((m) => [m.userId, m.total]));
    const logMap = new Map(logCounts.map((l) => [l.userId, l.total]));

    res.json({
      users: allUsers.map(({ passwordHash: _ph, ...u }) => ({
        ...u,
        mealCount: mealMap.get(u.id) ?? 0,
        logCount: logMap.get(u.id) ?? 0,
      })),
    });
  } catch (error) {
    console.error('Admin users list failed:', error);
    res.status(500).json({ error: 'Unable to load users.' });
  }
});

adminRouter.patch('/users/:id', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    if (targetId === actor.id) {
      res.status(400).json({ error: 'You cannot demote or suspend your own active admin account.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const nextRole =
      typeof req.body?.role === 'string' && ALLOWED_ROLES.has(req.body.role)
        ? req.body.role
        : existing.role;
    const nextIsActive =
      typeof req.body?.isActive === 'boolean' ? req.body.isActive : existing.isActive;

    const [updated] = await db
      .update(users)
      .set({ role: nextRole, isActive: nextIsActive })
      .where(eq(users.id, targetId))
      .returning();

    if (!nextIsActive) {
      await revokeAllUserSessions(targetId);
    }

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin updated user ${updated.email}: role=${nextRole}, active=${nextIsActive}`,
    });

    const { passwordHash: _ph, ...safeUpdated } = updated;
    res.json({ user: safeUpdated });
  } catch (error) {
    console.error('Admin user update failed:', error);
    res.status(500).json({ error: 'Unable to update user.' });
  }
});

adminRouter.post('/users', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const displayName = String(req.body?.displayName ?? '').trim().slice(0, 60);
    const password = String(req.body?.password ?? '');
    const role =
      typeof req.body?.role === 'string' && ALLOWED_ROLES.has(req.body.role)
        ? req.body.role
        : 'user';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(ilike(users.email, email))
      .limit(1);
    if (existing.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const passwordHash = await hashPassword(password);
    const [created] = await db
      .insert(users)
      .values({
        uid: `local_${crypto.randomUUID()}`,
        email,
        displayName: displayName || email.split('@')[0],
        passwordHash,
        role,
        isActive: true,
      })
      .returning();

    await createDefaultMacroGoalsForUser(created.id);

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin created local PostgreSQL user ${created.email} (${role})`,
    });

    const { passwordHash: _ph, ...safeCreated } = created;
    res.status(201).json({ user: safeCreated });
  } catch (error) {
    console.error('Admin user creation failed:', error);
    res.status(500).json({ error: 'Unable to create user.' });
  }
});

adminRouter.patch('/users/:id/password', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const targetId = Number(req.params.id);
    const newPassword = String(req.body?.password ?? '');

    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }

    const passwordHash = await hashPassword(newPassword);
    const [updated] = await db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, targetId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    await revokeAllUserSessions(targetId);

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin reset PostgreSQL password for ${updated.email}`,
    });

    res.json({ updated: true });
  } catch (error) {
    console.error('Admin password reset failed:', error);
    res.status(500).json({ error: 'Unable to reset password.' });
  }
});

adminRouter.post('/users/:id/reset-code', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1);

    if (!targetUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const code = generatePasswordResetCode(8);
    const tokenHash = hashResetCode(code);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    await db
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResetTokens.userId, targetId),
          isNull(passwordResetTokens.usedAt)
        )
      );

    await db.insert(passwordResetTokens).values({
      userId: targetId,
      tokenHash,
      createdBy: actor.email,
      expiresAt,
    });

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin generated single-use password reset code for ${targetUser.email}`,
    });

    res.json({
      code,
      email: targetUser.email,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (error) {
    console.error('Admin reset code generation failed:', error);
    res.status(500).json({ error: 'Unable to generate reset code.' });
  }
});

adminRouter.get('/content', async (_req: AuthRequest, res) => {
  try {
    const sharedMeals = await db
      .select({
        id: meals.id,
        name: meals.name,
        category: meals.category,
        isShared: meals.isShared,
        isFeatured: meals.isFeatured,
        totalNetCarbs: meals.totalNetCarbs,
        totalCalories: meals.totalCalories,
        cloneCount: meals.cloneCount,
        shareCode: meals.shareCode,
        authorName: users.displayName,
        authorEmail: users.email,
        createdAt: meals.createdAt,
      })
      .from(meals)
      .innerJoin(users, eq(meals.userId, users.id))
      .orderBy(desc(meals.isShared), desc(meals.createdAt));

    const allIngredients = await db
      .select({
        id: ingredients.id,
        createdByUserId: ingredients.createdByUserId,
        authorName: users.displayName,
        name: ingredients.name,
        category: ingredients.category,
        defaultUnit: ingredients.defaultUnit,
        gramsPerUnit: ingredients.gramsPerUnit,
        servingLabel: ingredients.servingLabel,
        barcode: ingredients.barcode,
        caloriesPer100g: ingredients.caloriesPer100g,
        proteinPer100g: ingredients.proteinPer100g,
        fatPer100g: ingredients.fatPer100g,
        totalCarbsPer100g: ingredients.totalCarbsPer100g,
        fiberPer100g: ingredients.fiberPer100g,
        isGlobal: ingredients.isGlobal,
        isShared: ingredients.isShared,
        isComposite: ingredients.isComposite,
        yieldServings: ingredients.yieldServings,
        instructions: ingredients.instructions,
        createdAt: ingredients.createdAt,
        updatedAt: ingredients.updatedAt,
      })
      .from(ingredients)
      .leftJoin(users, eq(ingredients.createdByUserId, users.id))
      .orderBy(desc(ingredients.isGlobal), ingredients.name);

    const compositeIds = allIngredients
      .filter((row) => row.isComposite)
      .map((row) => row.id);
    const componentsMap = await fetchIngredientComponentsMap(compositeIds);

    res.json({
      meals: sharedMeals,
      ingredients: allIngredients.map((row) => ({
        ...row,
        authorName: row.authorName || (row.isGlobal ? 'SnapCarb' : 'Member'),
        isOwner: true,
        components: row.isComposite ? componentsMap.get(row.id) ?? [] : [],
      })),
    });
  } catch (error) {
    console.error('Admin content load failed:', error);
    res.status(500).json({ error: 'Unable to load content.' });
  }
});

adminRouter.patch('/meals/:id', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const mealId = Number(req.params.id);
    const [existing] = await db
      .select()
      .from(meals)
      .where(eq(meals.id, mealId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Meal not found.' });
      return;
    }

    const isShared =
      typeof req.body?.isShared === 'boolean' ? req.body.isShared : existing.isShared;
    const isFeatured =
      typeof req.body?.isFeatured === 'boolean' ? req.body.isFeatured : existing.isFeatured;

    const [updated] = await db
      .update(meals)
      .set({ isShared, isFeatured, updatedAt: new Date() })
      .where(eq(meals.id, mealId))
      .returning();

    await recordAuditEvent({
      level: 'INFO',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin moderated meal "${updated.name}" (shared=${isShared}, featured=${isFeatured})`,
    });

    res.json({ meal: updated });
  } catch (error) {
    console.error('Admin meal moderation failed:', error);
    res.status(500).json({ error: 'Unable to update meal.' });
  }
});

adminRouter.delete('/meals/:id', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const mealId = Number(req.params.id);
    const [deleted] = await db.delete(meals).where(eq(meals.id, mealId)).returning();
    if (!deleted) {
      res.status(404).json({ error: 'Meal not found.' });
      return;
    }

    await recordAuditEvent({
      level: 'WARN',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin deleted meal "${deleted.name}" (#${mealId})`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Admin meal delete failed:', error);
    res.status(500).json({ error: 'Unable to delete meal.' });
  }
});

adminRouter.post('/ingredients', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const parsed = normalizeIngredientInput(req.body ?? {});

    const [created] = await db
      .insert(ingredients)
      .values({
        createdByUserId: null,
        ...parsed,
        isGlobal: true,
        isShared: true,
        updatedAt: new Date(),
      })
      .returning();

    await recordAuditEvent({
      level: 'INFO',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin added global ingredient "${created.name}"`,
    });

    res.status(201).json({
      ingredient: {
        ...created,
        authorName: 'SnapCarb',
        isOwner: true,
      },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to create global ingredient.';
    if (error instanceof Error && /required|barcode/i.test(msg)) {
      res.status(400).json({ error: msg });
      return;
    }
    console.error('Admin ingredient create failed:', error);
    res.status(500).json({ error: 'Unable to create global ingredient.' });
  }
});

adminRouter.delete('/ingredients/:id', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;
    const id = Number(req.params.id);
    const used = await db
      .select({ id: mealIngredients.id })
      .from(mealIngredients)
      .where(eq(mealIngredients.ingredientId, id))
      .limit(1);

    if (used.length > 0) {
      res.status(409).json({
        error: 'Cannot delete an ingredient currently referenced by existing meals.',
      });
      return;
    }

    const usedInComposite = await db
      .select({ id: ingredientComponents.id })
      .from(ingredientComponents)
      .where(eq(ingredientComponents.componentIngredientId, id))
      .limit(1);

    if (usedInComposite.length > 0) {
      res.status(409).json({
        error: 'Cannot delete an ingredient currently used inside a composite ingredient.',
      });
      return;
    }

    const [deleted] = await db
      .delete(ingredients)
      .where(eq(ingredients.id, id))
      .returning();

    if (!deleted) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    await recordAuditEvent({
      level: 'WARN',
      category: 'ADMIN',
      actorEmail: actor.email,
      ipAddress: extractClientIp(req),
      message: `Admin deleted ingredient "${deleted.name}"`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Admin ingredient delete failed:', error);
    res.status(500).json({ error: 'Unable to delete ingredient.' });
  }
});

adminRouter.get('/settings', async (req: AuthRequest, res) => {
  try {
    const networkPolicy = await getEffectiveNetworkPolicy();
    const policyRows = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'app_policy'))
      .limit(1);

    let appPolicy = {
      allowCommunitySharing: true,
      defaultNetCarbsGoal: 25,
      defaultProteinGoal: 110,
      defaultFatGoal: 130,
      defaultCaloriesGoal: 1750,
      announcement: '',
    };
    if (policyRows.length > 0) {
      try {
        appPolicy = { ...appPolicy, ...JSON.parse(policyRows[0].valueJson) };
      } catch {
        // ignore
      }
    }

    const [{ value: activeSessions }] = await db.select({ value: count() }).from(userSessions);
    const sqlHost = process.env['SQL_HOST'] || '127.0.0.1';

    res.json({
      networkPolicy,
      appPolicy,
      detectedClientIp: extractClientIp(req),
      defaultCidrs: DEFAULT_LOCAL_VPN_CIDRS,
      runtimeConfig: {
        authMode: getAuthMode(),
        connectionType: sqlHost.startsWith('/') ? 'Unix Socket' : 'TCP/IP',
        sqlHostLabel: sqlHost.startsWith('/') ? 'Cloud SQL Socket' : `${sqlHost}:${process.env['SQL_PORT'] || '5432'}`,
        databaseName: process.env['SQL_DB_NAME'] || 'snapcarb',
        activeSessions,
      },
    });
  } catch (error) {
    console.error('Admin settings load failed:', error);
    res.status(500).json({ error: 'Unable to load system settings.' });
  }
});

adminRouter.put('/settings', async (req: AuthRequest, res) => {
  try {
    const actor = req.dbUser!;

    if (req.body?.networkPolicy) {
      const np = req.body.networkPolicy;
      const mode = ['off', 'admin_only', 'all_routes'].includes(np.mode)
        ? np.mode
        : 'off';
      const rawCidrs = Array.isArray(np.allowedCidrs) ? np.allowedCidrs : [];
      const cleanCidrs = rawCidrs
        .map((c: unknown) => String(c).trim())
        .filter((c: string) => c.length > 0);

      for (const cidr of cleanCidrs) {
        if (!isValidCidrOrIp(cidr)) {
          res.status(400).json({ error: `Invalid IP or CIDR entry: "${cidr}"` });
          return;
        }
      }

      if (mode !== 'off' && cleanCidrs.length === 0) {
        res.status(400).json({
          error: 'At least one allowed IP or CIDR range is required when network restriction is enabled.',
        });
        return;
      }

      await db
        .insert(systemSettings)
        .values({
          key: 'network_policy',
          valueJson: JSON.stringify({ mode, allowedCidrs: cleanCidrs }),
          updatedBy: actor.email,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: {
            valueJson: JSON.stringify({ mode, allowedCidrs: cleanCidrs }),
            updatedBy: actor.email,
            updatedAt: new Date(),
          },
        });

      await recordAuditEvent({
        level: 'SECURITY',
        category: 'NETWORK',
        actorEmail: actor.email,
        ipAddress: extractClientIp(req),
        message: `Admin updated network restriction policy to "${mode}" (${cleanCidrs.length} CIDR rules)`,
      });
    }

    if (req.body?.appPolicy) {
      const ap = req.body.appPolicy;
      const cleanPolicy = {
        allowCommunitySharing: ap.allowCommunitySharing !== false,
        defaultNetCarbsGoal: Math.max(5, Math.min(200, Number(ap.defaultNetCarbsGoal) || 25)),
        defaultProteinGoal: Math.max(20, Math.min(350, Number(ap.defaultProteinGoal) || 110)),
        defaultFatGoal: Math.max(20, Math.min(350, Number(ap.defaultFatGoal) || 130)),
        defaultCaloriesGoal: Math.max(800, Math.min(5000, Number(ap.defaultCaloriesGoal) || 1750)),
        announcement: String(ap.announcement ?? '').trim().slice(0, 240),
      };

      await db
        .insert(systemSettings)
        .values({
          key: 'app_policy',
          valueJson: JSON.stringify(cleanPolicy),
          updatedBy: actor.email,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: {
            valueJson: JSON.stringify(cleanPolicy),
            updatedBy: actor.email,
            updatedAt: new Date(),
          },
        });

      await recordAuditEvent({
        level: 'INFO',
        category: 'ADMIN',
        actorEmail: actor.email,
        ipAddress: extractClientIp(req),
        message: `Admin updated application defaults & sharing policy`,
      });
    }

    res.json({ saved: true });
  } catch (error) {
    console.error('Admin settings update failed:', error);
    res.status(500).json({ error: 'Unable to save system settings.' });
  }
});

adminRouter.get('/logs', async (_req: AuthRequest, res) => {
  try {
    const logs = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(80);
    res.json({ logs });
  } catch (error) {
    console.error('Admin audit log fetch failed:', error);
    res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});
