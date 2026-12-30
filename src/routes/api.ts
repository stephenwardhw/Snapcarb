import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { and, asc, desc, eq, gte, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  dailyLogs,
  ingredientComponents,
  ingredients,
  macroGoals,
  mealIngredients,
  meals,
  quickItems,
  systemSettings,
  userIngredientFavorites,
  userServingPreferences,
  users,
  weightLogs,
} from '../db/schema.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  isPermissionDeniedError,
  tryGrantAppUserPrivileges,
} from '../db/permissions.ts';
import {
  computeIngredientMacros,
  computeMealMacrosForQuantity,
  formatUnitLabel,
  normalizeQuantityUnit,
  parseServingGrams,
  perServingToPer100g,
  roundMacro,
  sumMacros,
} from '../lib/macros.ts';
import { calculateBmi, roundMetric } from '../lib/bodyMetrics.ts';
import {
  extractClientIp,
  getEffectiveNetworkPolicy,
  isIpAllowed,
} from '../lib/networkGuard.ts';
import { logPm2, recordAuditEvent } from '../lib/logger.ts';
import {
  isAbortError,
  lookupIngredientByBarcode,
  lookupIngredientMacros,
  parseNutritionLabelImage,
} from '../lib/nutritionLookup.ts';
import {
  importRecipeFromText,
  importRecipeFromUrl,
  searchExternalRecipes,
} from '../lib/recipeImport.ts';

export const apiRouter = Router();

function generateShareCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function shiftDateIso(baseIso: string, deltaDays: number): string {
  const dt = new Date(`${baseIso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

const appVersion = (() => {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
    ) as { version?: string };
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'snapcarb',
    version: appVersion,
    timestamp: new Date().toISOString(),
  });
});

// Public read-only showcase of shared recipes (meals + composite recipes). No PII exposed.
apiRouter.get('/public/recipes', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const categoryFilter =
      typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const [sharedMealRows, sharedCompositeRows] = await Promise.all([
      db
        .select()
        .from(meals)
        .where(eq(meals.isShared, true))
        .orderBy(desc(meals.isFeatured), desc(meals.updatedAt))
        .limit(200),
      db
        .select({
          id: ingredients.id,
          createdByUserId: ingredients.createdByUserId,
          authorName: users.displayName,
          name: ingredients.name,
          category: ingredients.category,
          defaultUnit: ingredients.defaultUnit,
          gramsPerUnit: ingredients.gramsPerUnit,
          caloriesPer100g: ingredients.caloriesPer100g,
          proteinPer100g: ingredients.proteinPer100g,
          fatPer100g: ingredients.fatPer100g,
          totalCarbsPer100g: ingredients.totalCarbsPer100g,
          fiberPer100g: ingredients.fiberPer100g,
          isGlobal: ingredients.isGlobal,
          yieldServings: ingredients.yieldServings,
          instructions: ingredients.instructions,
          createdAt: ingredients.createdAt,
        })
        .from(ingredients)
        .leftJoin(users, eq(ingredients.createdByUserId, users.id))
        .where(
          and(
            eq(ingredients.isComposite, true),
            or(eq(ingredients.isShared, true), eq(ingredients.isGlobal, true))
          )
        )
        .orderBy(asc(ingredients.name))
        .limit(200),
    ]);

    const hydratedMeals = await hydrateMeals(sharedMealRows);
    const compMap = await fetchIngredientComponentsMap(sharedCompositeRows.map((c) => c.id));

    const publicMeals = hydratedMeals.map((m) => {
      const servings = Math.max(0.5, Number(m.servings) || 1);
      const totalGrams = roundMacro(
        m.items.reduce((sum, it) => sum + (Number(it.grams) || 0), 0)
      );
      return {
        key: `meal-${m.id}`,
        id: m.id,
        kind: 'meal' as const,
        name: m.name,
        description: m.description ?? '',
        category: m.category || 'Dinner',
        servings,
        imagePath: m.imagePath ?? null,
        instructions: m.instructions ?? '',
        authorName: m.authorName || 'SnapCarb Chef',
        isFeatured: Boolean(m.isFeatured),
        totalGrams,
        perServingCalories: Math.round((m.totalCalories || 0) / servings),
        perServingNetCarbs: roundMacro((m.totalNetCarbs || 0) / servings),
        perServingTotalCarbs: roundMacro((m.totalCarbs || 0) / servings),
        perServingFiber: roundMacro((m.totalFiber || 0) / servings),
        perServingProtein: roundMacro((m.totalProtein || 0) / servings),
        perServingFat: roundMacro((m.totalFat || 0) / servings),
        ingredients: m.items.map((it) => ({
          name: it.name,
          quantity: it.quantity,
          unit: it.unit,
          grams: roundMacro(it.grams || 0),
          isComposite: Boolean(it.isComposite),
        })),
        createdAt: m.createdAt ? String(m.createdAt) : undefined,
      };
    });

    const publicComposites = sharedCompositeRows.map((c) => {
      const comps = compMap.get(c.id) ?? [];
      const totalGrams = roundMacro(
        comps.reduce((sum, it) => sum + (Number(it.grams) || 0), 0)
      );
      const yieldServings = Math.max(0.5, Number(c.yieldServings) || 1);
      const servingGrams =
        totalGrams > 0 ? totalGrams / yieldServings : Math.max(1, Number(c.gramsPerUnit) || 100);
      const factor = servingGrams / 100;
      const totalCarbs = roundMacro((c.totalCarbsPer100g || 0) * factor);
      const fiber = roundMacro(Math.min(totalCarbs, (c.fiberPer100g || 0) * factor));
      return {
        key: `composite-${c.id}`,
        id: c.id,
        kind: 'composite' as const,
        name: c.name,
        description: '',
        category: c.category || 'Packaged / Quick',
        servings: yieldServings,
        imagePath: null,
        instructions: c.instructions ?? '',
        authorName: c.isGlobal ? 'SnapCarb' : c.authorName || 'Member',
        isFeatured: false,
        totalGrams,
        perServingCalories: Math.round((c.caloriesPer100g || 0) * factor),
        perServingNetCarbs: roundMacro(Math.max(0, totalCarbs - fiber)),
        perServingTotalCarbs: totalCarbs,
        perServingFiber: fiber,
        perServingProtein: roundMacro((c.proteinPer100g || 0) * factor),
        perServingFat: roundMacro((c.fatPer100g || 0) * factor),
        ingredients: comps.map((it) => ({
          name: it.name,
          quantity: it.quantity,
          unit: it.unit,
          grams: roundMacro(it.grams || 0),
          isComposite: Boolean(it.isComposite),
        })),
        createdAt: c.createdAt ? String(c.createdAt) : undefined,
      };
    });

    const combined = [...publicMeals, ...publicComposites].filter((item) => {
      if (categoryFilter && categoryFilter !== 'All' && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.ingredients.some((i) => i.name.toLowerCase().includes(q))
      );
    });

    res.json({ recipes: combined });
  } catch (error) {
    console.error('Failed to load public recipes:', error);
    res.status(500).json({ error: 'Unable to load recipes right now.' });
  }
});

apiRouter.use(requireAuth);

apiRouter.get('/me', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const [
      userRows,
      goalRows,
      policyRows,
      mealCountRows,
      logCountRows,
      createdIngredientCountRows,
      favoriteCountRows,
    ] = await Promise.all([
      db
        .select({
          id: users.id,
          uid: users.uid,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
          lastActiveAt: users.lastActiveAt,
          passwordHash: users.passwordHash,
        })
        .from(users)
        .where(eq(users.id, dbUser.id))
        .limit(1),
      db
        .select()
        .from(macroGoals)
        .where(eq(macroGoals.userId, dbUser.id))
        .limit(1),
      db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, 'app_policy'))
        .limit(1),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(meals)
        .where(eq(meals.userId, dbUser.id)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(dailyLogs)
        .where(eq(dailyLogs.userId, dbUser.id)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(ingredients)
        .where(eq(ingredients.createdByUserId, dbUser.id)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(userIngredientFavorites)
        .where(eq(userIngredientFavorites.userId, dbUser.id)),
    ]);

    const userRow = userRows[0];
    const safeUser = userRow
      ? {
          id: userRow.id,
          uid: userRow.uid,
          email: userRow.email,
          displayName: userRow.displayName,
          role: userRow.role,
          isActive: userRow.isActive,
          createdAt: userRow.createdAt?.toISOString() ?? null,
          lastActiveAt: userRow.lastActiveAt?.toISOString() ?? null,
          hasPassword: Boolean(userRow.passwordHash),
        }
      : {
          id: dbUser.id,
          uid: dbUser.uid,
          email: dbUser.email,
          displayName: dbUser.displayName,
          role: dbUser.role,
          isActive: dbUser.isActive,
          createdAt: null,
          lastActiveAt: null,
          hasPassword: false,
        };

    const goal = goalRows[0];

    let appPolicy = {
      allowCommunitySharing: true,
      announcement: '',
    };
    if (policyRows.length > 0) {
      try {
        const parsed = JSON.parse(policyRows[0].valueJson);
        appPolicy = {
          allowCommunitySharing: parsed.allowCommunitySharing !== false,
          announcement: typeof parsed.announcement === 'string' ? parsed.announcement : '',
        };
      } catch {
        // ignore
      }
    }

    const netPolicy = await getEffectiveNetworkPolicy();
    const clientIp = extractClientIp(req);
    const ipPermitted =
      netPolicy.mode === 'off' || isIpAllowed(clientIp, netPolicy.allowedCidrs);

    res.json({
      user: safeUser,
      accountStats: {
        mealCount: Number(mealCountRows[0]?.count ?? 0),
        logCount: Number(logCountRows[0]?.count ?? 0),
        createdIngredientCount: Number(createdIngredientCountRows[0]?.count ?? 0),
        favoriteCount: Number(favoriteCountRows[0]?.count ?? 0),
      },
      goals: goal ?? null,
      appPolicy,
      networkStatus: {
        clientIp,
        mode: netPolicy.mode,
        adminAccessPermitted:
          netPolicy.mode === 'off' ? true : ipPermitted,
      },
    });
  } catch (error) {
    console.error('Failed to fetch user profile:', error);
    res.status(500).json({ error: 'Unable to load your profile right now.' });
  }
});

apiRouter.patch('/me', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const rawDisplayName = String(req.body?.displayName ?? '').trim();
    if (!rawDisplayName) {
      res.status(400).json({ error: 'Display name is required.' });
      return;
    }
    if (rawDisplayName.length > 60) {
      res.status(400).json({ error: 'Display name must be 60 characters or fewer.' });
      return;
    }
    const displayName = rawDisplayName;

    const [updated] = await db
      .update(users)
      .set({ displayName })
      .where(eq(users.id, dbUser.id))
      .returning({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
        lastActiveAt: users.lastActiveAt,
        passwordHash: users.passwordHash,
      });

    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    logPm2('INFO', 'AUTH', `User updated display name: ${updated.email} -> ${displayName}`);
    res.json({
      user: {
        id: updated.id,
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        role: updated.role,
        isActive: updated.isActive,
        createdAt: updated.createdAt?.toISOString() ?? null,
        lastActiveAt: updated.lastActiveAt?.toISOString() ?? null,
        hasPassword: Boolean(updated.passwordHash),
      },
    });
  } catch (error) {
    console.error('Failed to update profile:', error);
    res.status(500).json({ error: 'Unable to update profile.' });
  }
});

apiRouter.get('/goals', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const [goal] = await db
      .select()
      .from(macroGoals)
      .where(eq(macroGoals.userId, dbUser.id))
      .limit(1);
    res.json({ goals: goal ?? null });
  } catch (error) {
    console.error('Failed to load macro goals:', error);
    res.status(500).json({ error: 'Unable to load macro goals.' });
  }
});

apiRouter.put('/goals', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const dietMode = ['keto', 'moderate', 'liberal', 'custom'].includes(req.body?.dietMode)
      ? String(req.body.dietMode)
      : 'custom';
    const goalStrategy = [
      'carb_control',
      'calorie_control',
      'high_protein',
      'balanced',
    ].includes(req.body?.goalStrategy)
      ? String(req.body.goalStrategy)
      : 'carb_control';

    const netCarbsGoal = Math.max(5, Math.min(400, Number(req.body?.netCarbsGoal) || 25));
    const proteinGoal = Math.max(20, Math.min(400, Number(req.body?.proteinGoal) || 110));
    const fatGoal = Math.max(20, Math.min(400, Number(req.body?.fatGoal) || 130));
    const caloriesGoal = Math.max(800, Math.min(6000, Number(req.body?.caloriesGoal) || 1750));
    const fiberGoal = Math.max(5, Math.min(100, Number(req.body?.fiberGoal) || 25));

    const sex = ['male', 'female', 'other'].includes(req.body?.sex)
      ? String(req.body.sex)
      : null;
    const rawAge = Number(req.body?.age);
    const age = Number.isFinite(rawAge) && rawAge >= 13 && rawAge <= 115 ? Math.round(rawAge) : null;
    const rawHeightCm = Number(req.body?.heightCm);
    const heightCm =
      Number.isFinite(rawHeightCm) && rawHeightCm >= 90 && rawHeightCm <= 250
        ? roundMetric(rawHeightCm, 1)
        : null;
    const weightUnit = req.body?.weightUnit === 'kg' ? 'kg' : 'lbs';
    const rawTargetWeightKg = Number(req.body?.targetWeightKg);
    const targetWeightKg =
      Number.isFinite(rawTargetWeightKg) && rawTargetWeightKg >= 25 && rawTargetWeightKg <= 400
        ? roundMetric(rawTargetWeightKg, 2)
        : null;
    const activityLevel = ['sedentary', 'light', 'moderate', 'active', 'very_active'].includes(
      req.body?.activityLevel
    )
      ? String(req.body.activityLevel)
      : 'moderate';
    const weightGoalPace = ['lose', 'maintain', 'gain'].includes(req.body?.weightGoalPace)
      ? String(req.body.weightGoalPace)
      : 'lose';

    const [updated] = await db
      .insert(macroGoals)
      .values({
        userId: dbUser.id,
        dietMode,
        goalStrategy,
        netCarbsGoal,
        proteinGoal,
        fatGoal,
        caloriesGoal,
        fiberGoal,
        sex,
        age,
        heightCm,
        weightUnit,
        targetWeightKg,
        activityLevel,
        weightGoalPace,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: macroGoals.userId,
        set: {
          dietMode,
          goalStrategy,
          netCarbsGoal,
          proteinGoal,
          fatGoal,
          caloriesGoal,
          fiberGoal,
          sex,
          age,
          heightCm,
          weightUnit,
          targetWeightKg,
          activityLevel,
          weightGoalPace,
          updatedAt: new Date(),
        },
      })
      .returning();

    logPm2('INFO', 'GOAL', `Updated macro goals for ${dbUser.email}`, {
      dietMode,
      goalStrategy,
      netCarbsGoal,
      proteinGoal,
      fatGoal,
      caloriesGoal,
    });

    res.json({ goals: updated });
  } catch (error) {
    console.error('Failed to update macro goals:', error);
    res.status(500).json({ error: 'Unable to save macro goals.' });
  }
});

const ALLOWED_INGREDIENT_UNITS = new Set(['g', 'oz', 'tbsp', 'tsp', 'cup', 'l', 'piece', 'serving']);

export function canManageAllIngredients(role: string): boolean {
  return role === 'admin' || role === 'creator';
}

export function normalizeIngredientInput(rawBody: Record<string, unknown>) {
  const name = String(rawBody?.name ?? '').trim().slice(0, 90);
  if (!name) {
    throw new Error('Ingredient name is required.');
  }
  const category = String(rawBody?.category ?? 'Packaged / Quick').trim().slice(0, 40) || 'Packaged / Quick';
  const normalizedUnit = normalizeQuantityUnit(rawBody?.defaultUnit);
  const inputMode = rawBody?.inputMode === 'serving' ? 'serving' : 'per100g';
  const defaultUnit =
    normalizedUnit && ALLOWED_INGREDIENT_UNITS.has(normalizedUnit)
      ? normalizedUnit
      : inputMode === 'serving'
        ? 'serving'
        : 'g';

  const rawBarcode = String(rawBody?.barcode ?? '').trim();
  if (rawBarcode && !/^\d{8,14}$/.test(rawBarcode)) {
    throw new Error('Barcode must be an 8 to 14 digit UPC/EAN number.');
  }
  const barcode = rawBarcode || null;

  const rawServingLabel = String(rawBody?.servingLabel ?? '').trim().slice(0, 80);
  const parsedFromLabel = parseServingGrams(rawServingLabel);

  const safeNonNeg = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  let gramsPerUnit: number;
  let caloriesPer100g: number;
  let proteinPer100g: number;
  let fatPer100g: number;
  let totalCarbsPer100g: number;
  let fiberPer100g: number;
  let servingLabel: string;

  if (inputMode === 'serving') {
    const explicitGrams = Number(rawBody?.gramsPerUnit);
    gramsPerUnit =
      Number.isFinite(explicitGrams) && explicitGrams > 0
        ? roundMacro(explicitGrams)
        : parsedFromLabel ?? 100;
    const converted = perServingToPer100g(
      {
        calories: safeNonNeg(rawBody?.calories ?? rawBody?.caloriesPer100g),
        protein: safeNonNeg(rawBody?.protein ?? rawBody?.proteinPer100g),
        fat: safeNonNeg(rawBody?.fat ?? rawBody?.fatPer100g),
        totalCarbs: safeNonNeg(rawBody?.totalCarbs ?? rawBody?.totalCarbsPer100g),
        fiber: safeNonNeg(rawBody?.fiber ?? rawBody?.fiberPer100g),
      },
      gramsPerUnit
    );
    caloriesPer100g = converted.caloriesPer100g;
    proteinPer100g = converted.proteinPer100g;
    fatPer100g = converted.fatPer100g;
    totalCarbsPer100g = converted.totalCarbsPer100g;
    fiberPer100g = converted.fiberPer100g;
    servingLabel = rawServingLabel || (gramsPerUnit === 100 ? '1 serving' : `1 serving (${gramsPerUnit} g)`);
  } else {
    const rawGrams = Number(rawBody?.gramsPerUnit);
    gramsPerUnit = Number.isFinite(rawGrams) && rawGrams > 0 ? roundMacro(rawGrams) : 1;
    caloriesPer100g = roundMacro(safeNonNeg(rawBody?.caloriesPer100g ?? rawBody?.calories));
    proteinPer100g = roundMacro(safeNonNeg(rawBody?.proteinPer100g ?? rawBody?.protein));
    fatPer100g = roundMacro(safeNonNeg(rawBody?.fatPer100g ?? rawBody?.fat));
    totalCarbsPer100g = roundMacro(safeNonNeg(rawBody?.totalCarbsPer100g ?? rawBody?.totalCarbs));
    fiberPer100g = roundMacro(
      Math.min(totalCarbsPer100g, safeNonNeg(rawBody?.fiberPer100g ?? rawBody?.fiber))
    );
    servingLabel =
      rawServingLabel ||
      (defaultUnit === 'serving' || defaultUnit === 'piece'
        ? `1 ${defaultUnit} (${gramsPerUnit} g)`
        : '100 g');
  }

  return {
    name,
    category,
    defaultUnit,
    gramsPerUnit,
    servingLabel,
    barcode,
    caloriesPer100g,
    proteinPer100g,
    fatPer100g,
    totalCarbsPer100g,
    fiberPer100g,
  };
}

async function fetchUserFavoriteIds(userId: number): Promise<Set<number>> {
  const run = () =>
    db
      .select({ ingredientId: userIngredientFavorites.ingredientId })
      .from(userIngredientFavorites)
      .where(eq(userIngredientFavorites.userId, userId));
  try {
    const favRows = await run();
    return new Set(favRows.map((r) => r.ingredientId));
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      const granted = await tryGrantAppUserPrivileges();
      if (granted) {
        const favRows = await run();
        return new Set(favRows.map((r) => r.ingredientId));
      }
    }
    console.error('Failed to load user ingredient favorites:', err);
    return new Set();
  }
}

interface ComponentInput {
  ingredientId: number;
  quantity: number;
  unit: string;
}

function roundPrecise(value: number): number {
  return Math.round(value * 100) / 100;
}

function validateMealImagePath(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new Error('Invalid meal photo format.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Allow existing local bundled/public assets without traversal
  if (
    (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/assets/')) &&
    !trimmed.includes('..') &&
    trimmed.length <= 300
  ) {
    return trimmed;
  }

  // Allow validated raster image data URLs (no SVG/HTML)
  const dataMatch = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(trimmed);
  if (dataMatch) {
    const decodedBytes = Buffer.from(dataMatch[2], 'base64').byteLength;
    if (decodedBytes < 16) {
      throw new Error('Meal photo data is empty or corrupted.');
    }
    if (decodedBytes > 2.5 * 1024 * 1024) {
      throw new Error('Meal photo must be under 2.5 MB.');
    }
    return trimmed;
  }

  throw new Error('Upload a valid JPEG, PNG, or WebP meal photo.');
}

export async function fetchIngredientComponentsMap(parentIds: number[]) {
  const uniqueIds = [...new Set(parentIds.filter((n) => Number.isInteger(n) && n > 0))];
  const map = new Map<
    number,
    Array<{
      id: number;
      componentIngredientId: number;
      name: string;
      category: string;
      isComposite: boolean;
      defaultUnit: string;
      gramsPerUnit: number;
      caloriesPer100g: number;
      proteinPer100g: number;
      fatPer100g: number;
      totalCarbsPer100g: number;
      fiberPer100g: number;
      quantity: number;
      unit: string;
      grams: number;
      macros: {
        grams: number;
        calories: number;
        protein: number;
        fat: number;
        totalCarbs: number;
        fiber: number;
        netCarbs: number;
      };
    }>
  >();
  if (uniqueIds.length === 0) return map;

  const runQuery = () =>
    db
      .select({
        id: ingredientComponents.id,
        parentIngredientId: ingredientComponents.parentIngredientId,
        componentIngredientId: ingredientComponents.componentIngredientId,
        quantity: ingredientComponents.quantity,
        unit: ingredientComponents.unit,
        grams: ingredientComponents.grams,
        name: ingredients.name,
        category: ingredients.category,
        isComposite: ingredients.isComposite,
        defaultUnit: ingredients.defaultUnit,
        gramsPerUnit: ingredients.gramsPerUnit,
        caloriesPer100g: ingredients.caloriesPer100g,
        proteinPer100g: ingredients.proteinPer100g,
        fatPer100g: ingredients.fatPer100g,
        totalCarbsPer100g: ingredients.totalCarbsPer100g,
        fiberPer100g: ingredients.fiberPer100g,
      })
      .from(ingredientComponents)
      .innerJoin(ingredients, eq(ingredientComponents.componentIngredientId, ingredients.id))
      .where(inArray(ingredientComponents.parentIngredientId, uniqueIds))
      .orderBy(asc(ingredientComponents.id));

  let rows;
  try {
    rows = await runQuery();
  } catch (err) {
    if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
      rows = await runQuery();
    } else {
      throw err;
    }
  }

  for (const row of rows) {
    const macros = computeIngredientMacros(
      {
        id: row.componentIngredientId,
        name: row.name,
        category: row.category,
        defaultUnit: row.defaultUnit,
        gramsPerUnit: row.gramsPerUnit,
        caloriesPer100g: row.caloriesPer100g,
        proteinPer100g: row.proteinPer100g,
        fatPer100g: row.fatPer100g,
        totalCarbsPer100g: row.totalCarbsPer100g,
        fiberPer100g: row.fiberPer100g,
      },
      row.quantity,
      row.unit
    );
    const list = map.get(row.parentIngredientId) ?? [];
    list.push({
      id: row.id,
      componentIngredientId: row.componentIngredientId,
      name: row.name,
      category: row.category,
      isComposite: Boolean(row.isComposite),
      defaultUnit: row.defaultUnit,
      gramsPerUnit: row.gramsPerUnit,
      caloriesPer100g: row.caloriesPer100g,
      proteinPer100g: row.proteinPer100g,
      fatPer100g: row.fatPer100g,
      totalCarbsPer100g: row.totalCarbsPer100g,
      fiberPer100g: row.fiberPer100g,
      quantity: row.quantity,
      unit: row.unit,
      grams: macros.grams,
      macros,
    });
    map.set(row.parentIngredientId, list);
  }
  return map;
}

async function wouldCreateCompositeCycle(
  parentId: number,
  proposedComponentIds: number[]
): Promise<boolean> {
  if (proposedComponentIds.includes(parentId)) return true;

  const visited = new Set<number>();
  let frontier = [...new Set(proposedComponentIds)];
  let depth = 0;

  while (frontier.length > 0 && depth < 25) {
    depth += 1;
    const toCheck = frontier.filter((id) => !visited.has(id));
    if (toCheck.length === 0) break;
    for (const id of toCheck) visited.add(id);

    const children = await db
      .select({
        componentIngredientId: ingredientComponents.componentIngredientId,
      })
      .from(ingredientComponents)
      .where(inArray(ingredientComponents.parentIngredientId, toCheck));

    const nextFrontier: number[] = [];
    for (const child of children) {
      if (child.componentIngredientId === parentId) {
        return true;
      }
      if (!visited.has(child.componentIngredientId)) {
        nextFrontier.push(child.componentIngredientId);
      }
    }
    frontier = nextFrontier;
  }

  return false;
}

async function resolveCompositeIngredientData(
  userId: number,
  rawBody: Record<string, unknown>,
  editingParentId?: number
) {
  const name = String(rawBody?.name ?? '').trim().slice(0, 90);
  if (!name) {
    throw new Error('Ingredient name is required.');
  }
  const category = String(rawBody?.category ?? 'Packaged / Quick').trim().slice(0, 40) || 'Packaged / Quick';
  const rawUnit = String(rawBody?.defaultUnit ?? '').trim().toLowerCase();
  const defaultUnit = rawUnit === 'piece' ? 'piece' : 'serving';
  const rawBarcode = String(rawBody?.barcode ?? '').trim();
  if (rawBarcode && !/^\d{8,14}$/.test(rawBarcode)) {
    throw new Error('Barcode must be an 8 to 14 digit UPC/EAN number.');
  }
  const barcode = rawBarcode || null;
  const yieldServings = Math.max(0.5, Math.min(200, roundMacro(Number(rawBody?.yieldServings) || 1)));
  const instructions = String(rawBody?.instructions ?? '').trim().slice(0, 4000);

  const rawComponents = rawBody?.components;
  if (!Array.isArray(rawComponents) || rawComponents.length === 0) {
    throw new Error('Add at least one component ingredient to create a composite ingredient.');
  }
  if (rawComponents.length > 50) {
    throw new Error('A composite ingredient can have up to 50 components.');
  }

  const normalizedInputs: ComponentInput[] = rawComponents.map((raw) => {
    const item = raw as Record<string, unknown>;
    const ingredientId = Number(item?.ingredientId);
    if (!Number.isInteger(ingredientId) || ingredientId <= 0) {
      throw new Error('Invalid component ingredient selection.');
    }
    const quantity = Number(item?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error('Component quantities must be greater than 0.');
    }
    const normalizedCompUnit = normalizeQuantityUnit(item?.unit);
    const unit =
      normalizedCompUnit && ALLOWED_INGREDIENT_UNITS.has(normalizedCompUnit)
        ? normalizedCompUnit
        : 'g';
    return { ingredientId, quantity: Math.min(50000, roundPrecise(quantity)), unit };
  });

  const componentIds = [...new Set(normalizedInputs.map((c) => c.ingredientId))];
  if (editingParentId && (await wouldCreateCompositeCycle(editingParentId, componentIds))) {
    throw new Error('A composite ingredient cannot include itself directly or indirectly.');
  }

  const dbIngs = await db
    .select()
    .from(ingredients)
    .where(
      and(
        inArray(ingredients.id, componentIds),
        or(
          eq(ingredients.isShared, true),
          eq(ingredients.isGlobal, true),
          eq(ingredients.createdByUserId, userId)
        )
      )
    );

  const ingMap = new Map(dbIngs.map((i) => [i.id, i]));
  const computedComponents = normalizedInputs.map((input) => {
    const ing = ingMap.get(input.ingredientId);
    if (!ing) {
      throw new Error('One or more selected component ingredients were not found.');
    }
    const macros = computeIngredientMacros(ing, input.quantity, input.unit);
    return {
      componentIngredientId: ing.id,
      quantity: input.quantity,
      unit: input.unit,
      grams: macros.grams,
      macros,
    };
  });

  const totals = sumMacros(computedComponents.map((c) => c.macros));
  if (totals.grams <= 0) {
    throw new Error('Total weight of component ingredients must be greater than 0 grams.');
  }

  const factor = 100 / totals.grams;
  const caloriesPer100g = roundPrecise(Math.max(0, totals.calories * factor));
  const proteinPer100g = roundPrecise(Math.max(0, totals.protein * factor));
  const fatPer100g = roundPrecise(Math.max(0, totals.fat * factor));
  const totalCarbsPer100g = roundPrecise(Math.max(0, totals.totalCarbs * factor));
  const fiberPer100g = roundPrecise(
    Math.max(0, Math.min(totalCarbsPer100g, totals.fiber * factor))
  );
  const gramsPerUnit = Math.max(0.1, roundMacro(totals.grams / yieldServings));
  const rawServingLabel = String(rawBody?.servingLabel ?? '').trim().slice(0, 80);
  const servingLabel = rawServingLabel || `1 ${defaultUnit} (${gramsPerUnit} g)`;

  return {
    fields: {
      name,
      category,
      defaultUnit,
      gramsPerUnit,
      servingLabel,
      barcode,
      caloriesPer100g,
      proteinPer100g,
      fatPer100g,
      totalCarbsPer100g,
      fiberPer100g,
      isComposite: true,
      yieldServings,
      instructions,
    },
    computedComponents,
  };
}

async function recalculateDependentCompositesAndMeals(changedIngredientId: number): Promise<void> {
  const affectedIds = new Set<number>([changedIngredientId]);
  let queue: number[] = [changedIngredientId];
  let iterations = 0;

  while (queue.length > 0 && iterations < 100) {
    iterations += 1;
    const parentLinks = await db
      .select({ parentIngredientId: ingredientComponents.parentIngredientId })
      .from(ingredientComponents)
      .where(inArray(ingredientComponents.componentIngredientId, queue));

    const parentIds = [...new Set(parentLinks.map((l) => l.parentIngredientId))].filter(
      (id) => !affectedIds.has(id)
    );
    if (parentIds.length === 0) break;

    const parentRows = await db
      .select({
        id: ingredients.id,
        defaultUnit: ingredients.defaultUnit,
        yieldServings: ingredients.yieldServings,
      })
      .from(ingredients)
      .where(inArray(ingredients.id, parentIds));
    const parentMap = new Map(parentRows.map((p) => [p.id, p]));

    const compMap = await fetchIngredientComponentsMap(parentIds);
    const updatedParents: number[] = [];

    for (const parentId of parentIds) {
      const parent = parentMap.get(parentId);
      const comps = compMap.get(parentId) ?? [];
      if (!parent || comps.length === 0) continue;

      const totals = sumMacros(comps.map((c) => c.macros));
      if (totals.grams <= 0) continue;

      const factor = 100 / totals.grams;
      const caloriesPer100g = roundPrecise(Math.max(0, totals.calories * factor));
      const proteinPer100g = roundPrecise(Math.max(0, totals.protein * factor));
      const fatPer100g = roundPrecise(Math.max(0, totals.fat * factor));
      const totalCarbsPer100g = roundPrecise(Math.max(0, totals.totalCarbs * factor));
      const fiberPer100g = roundPrecise(
        Math.max(0, Math.min(totalCarbsPer100g, totals.fiber * factor))
      );
      const yieldServings = Math.max(0.5, parent.yieldServings || 1);
      const gramsPerUnit = Math.max(0.1, roundMacro(totals.grams / yieldServings));
      const servingLabel = `1 ${parent.defaultUnit === 'piece' ? 'piece' : 'serving'} (${gramsPerUnit} g)`;

      await db
        .update(ingredients)
        .set({
          caloriesPer100g,
          proteinPer100g,
          fatPer100g,
          totalCarbsPer100g,
          fiberPer100g,
          gramsPerUnit,
          servingLabel,
          updatedAt: new Date(),
        })
        .where(eq(ingredients.id, parentId));

      affectedIds.add(parentId);
      updatedParents.push(parentId);
    }

    queue = updatedParents;
  }

  // Recompute total macros for any meal referencing an affected ingredient
  const allAffected = [...affectedIds];
  const mealLinks = await db
    .select({ mealId: mealIngredients.mealId })
    .from(mealIngredients)
    .where(inArray(mealIngredients.ingredientId, allAffected));

  const mealIds = [...new Set(mealLinks.map((m) => m.mealId))];
  if (mealIds.length === 0) return;

  const allMealItems = await db
    .select({
      id: mealIngredients.id,
      mealId: mealIngredients.mealId,
      ingredientId: mealIngredients.ingredientId,
      quantity: mealIngredients.quantity,
      unit: mealIngredients.unit,
      name: ingredients.name,
      category: ingredients.category,
      defaultUnit: ingredients.defaultUnit,
      gramsPerUnit: ingredients.gramsPerUnit,
      caloriesPer100g: ingredients.caloriesPer100g,
      proteinPer100g: ingredients.proteinPer100g,
      fatPer100g: ingredients.fatPer100g,
      totalCarbsPer100g: ingredients.totalCarbsPer100g,
      fiberPer100g: ingredients.fiberPer100g,
    })
    .from(mealIngredients)
    .innerJoin(ingredients, eq(mealIngredients.ingredientId, ingredients.id))
    .where(inArray(mealIngredients.mealId, mealIds));

  for (const mealId of mealIds) {
    const items = allMealItems.filter((it) => it.mealId === mealId);
    const macrosList = items.map((it) =>
      computeIngredientMacros(
        {
          id: it.ingredientId,
          name: it.name,
          category: it.category,
          defaultUnit: it.defaultUnit,
          gramsPerUnit: it.gramsPerUnit,
          caloriesPer100g: it.caloriesPer100g,
          proteinPer100g: it.proteinPer100g,
          fatPer100g: it.fatPer100g,
          totalCarbsPer100g: it.totalCarbsPer100g,
          fiberPer100g: it.fiberPer100g,
        },
        it.quantity,
        it.unit
      )
    );
    const totals = sumMacros(macrosList);

    await db
      .update(meals)
      .set({
        totalCalories: totals.calories,
        totalProtein: totals.protein,
        totalFat: totals.fat,
        totalCarbs: totals.totalCarbs,
        totalFiber: totals.fiber,
        totalNetCarbs: totals.netCarbs,
        updatedAt: new Date(),
      })
      .where(eq(meals.id, mealId));
  }
}

apiRouter.get('/ingredients', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const favoritesOnly = req.query.favorites === 'true';

    const baseFilter = or(
      eq(ingredients.isShared, true),
      eq(ingredients.isGlobal, true),
      eq(ingredients.createdByUserId, dbUser.id)
    );

    const whereClause = q
      ? and(
          baseFilter,
          or(ilike(ingredients.name, `%${q}%`), ilike(ingredients.category, `%${q}%`))
        )
      : baseFilter;

    const [rows, favSet] = await Promise.all([
      db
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
        .where(whereClause)
        .orderBy(asc(ingredients.name)),
      fetchUserFavoriteIds(dbUser.id),
    ]);

    const compositeIds = rows.filter((r) => r.isComposite).map((r) => r.id);
    const componentsMap = await fetchIngredientComponentsMap(compositeIds);

    const enriched = rows
      .map((row) => ({
        ...row,
        isComposite: Boolean(row.isComposite),
        yieldServings: row.yieldServings ?? 1,
        instructions: row.instructions ?? '',
        components: componentsMap.get(row.id) ?? [],
        authorName: row.authorName || (row.isGlobal ? 'SnapCarb' : 'Member'),
        isFavorite: favSet.has(row.id),
        isOwner:
          canManageAllIngredients(dbUser.role) ||
          (!row.isGlobal && row.createdByUserId === dbUser.id),
      }))
      .filter((row) => (!favoritesOnly ? true : row.isFavorite));

    res.json({ ingredients: enriched });
  } catch (error) {
    console.error('Failed to fetch ingredients:', error);
    res.status(500).json({ error: 'Unable to load ingredients.' });
  }
});

apiRouter.get('/ingredients/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid ingredient ID.' });
      return;
    }

    const canManageAll = canManageAllIngredients(dbUser.role);
    const whereClause = canManageAll
      ? eq(ingredients.id, id)
      : and(
          eq(ingredients.id, id),
          or(
            eq(ingredients.isShared, true),
            eq(ingredients.isGlobal, true),
            eq(ingredients.createdByUserId, dbUser.id)
          )
        );

    const [row] = await db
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
      .where(whereClause)
      .limit(1);

    if (!row) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    const [favSet, componentsMap] = await Promise.all([
      fetchUserFavoriteIds(dbUser.id),
      row.isComposite ? fetchIngredientComponentsMap([row.id]) : Promise.resolve(new Map()),
    ]);

    res.json({
      ingredient: {
        ...row,
        isComposite: Boolean(row.isComposite),
        yieldServings: row.yieldServings ?? 1,
        instructions: row.instructions ?? '',
        components: row.isComposite ? componentsMap.get(row.id) ?? [] : [],
        authorName: row.authorName || (row.isGlobal ? 'SnapCarb' : 'Member'),
        isFavorite: favSet.has(row.id),
        isOwner:
          canManageAll || (!row.isGlobal && row.createdByUserId === dbUser.id),
      },
    });
  } catch (error) {
    console.error('Failed to fetch ingredient details:', error);
    res.status(500).json({ error: 'Unable to load ingredient.' });
  }
});

function createRequestAbortController(res: import('express').Response) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      res.off('close', onClose);
    },
  };
}

apiRouter.post('/ingredients/lookup', async (req: AuthRequest, res) => {
  const reqAbort = createRequestAbortController(res);
  try {
    const dbUser = req.dbUser!;
    const query = String(req.body?.query ?? '').trim().slice(0, 100);
    if (query.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 characters for the ingredient name.' });
      return;
    }

    const result = await lookupIngredientMacros(query, reqAbort.signal);
    if (reqAbort.signal.aborted || res.writableEnded || res.destroyed) return;
    logPm2('INFO', 'MEAL', `Ingredient macro lookup by ${dbUser.email}: "${query}"`, {
      source: result.source,
      matchedName: result.matchedName,
    });
    res.json({ result });
  } catch (error) {
    if (reqAbort.signal.aborted || isAbortError(error) || res.writableEnded || res.destroyed) {
      logPm2('INFO', 'MEAL', 'Ingredient lookup cancelled by client');
      return;
    }
    const msg =
      error instanceof Error
        ? error.message
        : 'Unable to look up ingredient nutrition data.';
    logPm2('WARN', 'MEAL', `Ingredient lookup failed: ${msg}`);
    res.status(502).json({ error: msg });
  } finally {
    reqAbort.cleanup();
  }
});

apiRouter.get('/ingredients/barcode/:code', async (req: AuthRequest, res) => {
  const reqAbort = createRequestAbortController(res);
  try {
    const dbUser = req.dbUser!;
    const code = String(req.params.code ?? '').trim();
    if (!/^\d{8,14}$/.test(code)) {
      res.status(400).json({ error: 'Barcode must be an 8 to 14 digit UPC/EAN number.' });
      return;
    }

    const result = await lookupIngredientByBarcode(code, reqAbort.signal);
    if (reqAbort.signal.aborted || res.writableEnded || res.destroyed) return;
    logPm2('INFO', 'MEAL', `Barcode lookup by ${dbUser.email}: ${code}`, {
      matchedName: result.matchedName,
    });
    res.json({ result });
  } catch (error) {
    if (reqAbort.signal.aborted || isAbortError(error) || res.writableEnded || res.destroyed) {
      logPm2('INFO', 'MEAL', 'Barcode lookup cancelled by client');
      return;
    }
    const msg =
      error instanceof Error
        ? error.message
        : 'Unable to look up that barcode right now.';
    logPm2('WARN', 'MEAL', `Barcode lookup failed: ${msg}`);
    res.status(404).json({ error: msg });
  } finally {
    reqAbort.cleanup();
  }
});

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

async function handleParseNutritionLabel(req: AuthRequest, res: import('express').Response) {
  const reqAbort = createRequestAbortController(res);
  try {
    const dbUser = req.dbUser!;
    const rawBase64 = String(req.body?.imageBase64 ?? '').trim();
    let mimeType = String(req.body?.mimeType ?? 'image/jpeg').trim().toLowerCase();

    let cleanBase64 = rawBase64;
    const dataUrlMatch = /^data:([^;]+);base64,(.+)$/i.exec(rawBase64);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase();
      cleanBase64 = dataUrlMatch[2];
    }

    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      res.status(400).json({ error: 'Upload a JPEG, PNG, or WebP photo of a nutrition facts label.' });
      return;
    }

    if (!cleanBase64 || cleanBase64.length < 32) {
      res.status(400).json({ error: 'Image data is missing or empty.' });
      return;
    }

    const decodedBytes = Buffer.from(cleanBase64, 'base64').byteLength;
    if (decodedBytes > 6 * 1024 * 1024) {
      res.status(413).json({ error: 'Label photo must be under 6 MB.' });
      return;
    }

    const result = await parseNutritionLabelImage(cleanBase64, mimeType, reqAbort.signal);
    if (reqAbort.signal.aborted || res.writableEnded || res.destroyed) return;
    logPm2('INFO', 'LOG', `Nutrition label scanned by ${dbUser.email}: "${result.name}"`);
    res.json({ result });
  } catch (error) {
    if (reqAbort.signal.aborted || isAbortError(error) || res.writableEnded || res.destroyed) {
      logPm2('INFO', 'LOG', 'Nutrition label scan cancelled by client');
      return;
    }
    const msg =
      error instanceof Error
        ? error.message
        : 'Unable to read nutrition facts from that photo.';
    logPm2('WARN', 'LOG', `Nutrition label scan failed: ${msg}`);
    res.status(502).json({ error: msg });
  } finally {
    reqAbort.cleanup();
  }
}

apiRouter.post('/ingredients/parse-label', handleParseNutritionLabel);

apiRouter.post('/ingredients', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const isComposite = Boolean(req.body?.isComposite);
    const canCreateGlobal = canManageAllIngredients(dbUser.role);
    const isGlobal = canCreateGlobal && Boolean(req.body?.isGlobal);
    const isShared = isGlobal ? true : req.body?.isShared === false ? false : true;
    const markFavorite = Boolean(req.body?.isFavorite);

    let created: typeof ingredients.$inferSelect;
    let components: NonNullable<
      ReturnType<Awaited<ReturnType<typeof fetchIngredientComponentsMap>>['get']>
    > = [];

    if (isComposite) {
      const compositeData = await resolveCompositeIngredientData(dbUser.id, req.body ?? {});
      const [inserted] = await db
        .insert(ingredients)
        .values({
          createdByUserId: isGlobal ? null : dbUser.id,
          ...compositeData.fields,
          isGlobal,
          isShared,
          updatedAt: new Date(),
        })
        .returning();
      created = inserted;

      const insertComps = () =>
        db.insert(ingredientComponents).values(
          compositeData.computedComponents.map((c) => ({
            parentIngredientId: created.id,
            componentIngredientId: c.componentIngredientId,
            quantity: c.quantity,
            unit: c.unit,
            grams: c.grams,
          }))
        );
      try {
        await insertComps();
      } catch (err) {
        if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
          await insertComps();
        } else {
          await db.delete(ingredients).where(eq(ingredients.id, created.id)).catch(() => {});
          throw err;
        }
      }

      const compMap = await fetchIngredientComponentsMap([created.id]);
      components = compMap.get(created.id) ?? [];
    } else {
      const parsed = normalizeIngredientInput(req.body ?? {});
      const [inserted] = await db
        .insert(ingredients)
        .values({
          createdByUserId: isGlobal ? null : dbUser.id,
          ...parsed,
          isComposite: false,
          yieldServings: 1,
          instructions: String(req.body?.instructions ?? '').trim().slice(0, 4000),
          isGlobal,
          isShared,
          updatedAt: new Date(),
        })
        .returning();
      created = inserted;
    }

    let isFavorite = false;
    if (markFavorite) {
      const insertFav = () =>
        db
          .insert(userIngredientFavorites)
          .values({ userId: dbUser.id, ingredientId: created.id })
          .onConflictDoNothing();
      try {
        await insertFav();
        isFavorite = true;
      } catch (err) {
        if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
          await insertFav();
          isFavorite = true;
        }
      }
    }

    logPm2(
      'INFO',
      'MEAL',
      `${isComposite ? 'Composite ' : ''}${isGlobal ? 'Global' : 'Shared'} ingredient created by ${dbUser.email} (${dbUser.role}): ${created.name}`
    );
    res.status(201).json({
      ingredient: {
        ...created,
        components,
        authorName: isGlobal ? 'SnapCarb' : dbUser.displayName,
        isFavorite,
        isOwner: true,
      },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to create ingredient.';
    if (
      error instanceof Error &&
      /required|barcode|component|weight|quantities|itself|cycle|not found/i.test(msg)
    ) {
      res.status(400).json({ error: msg });
      return;
    }
    console.error('Failed to create ingredient:', error);
    res.status(500).json({ error: 'Unable to create ingredient.' });
  }
});

apiRouter.put('/ingredients/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid ingredient ID.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, id))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    const canManageAll = canManageAllIngredients(dbUser.role);
    const canEdit =
      canManageAll ||
      (!existing.isGlobal && existing.createdByUserId === dbUser.id);
    if (!canEdit) {
      res.status(403).json({
        error: 'Only the item creator, a Creator, or an Admin can edit this ingredient.',
      });
      return;
    }

    const nextIsComposite =
      typeof req.body?.isComposite === 'boolean'
        ? req.body.isComposite
        : Boolean(existing.isComposite);
    const nextIsGlobal =
      canManageAll && typeof req.body?.isGlobal === 'boolean'
        ? req.body.isGlobal
        : existing.isGlobal;
    const nextShared = nextIsGlobal
      ? true
      : typeof req.body?.isShared === 'boolean'
        ? req.body.isShared
        : existing.isShared;

    let updated: typeof ingredients.$inferSelect;
    let components: NonNullable<
      ReturnType<Awaited<ReturnType<typeof fetchIngredientComponentsMap>>['get']>
    > = [];

    if (nextIsComposite) {
      const compositeData = await resolveCompositeIngredientData(dbUser.id, req.body ?? {}, id);
      const [row] = await db
        .update(ingredients)
        .set({
          ...compositeData.fields,
          isGlobal: nextIsGlobal,
          isShared: nextShared,
          updatedAt: new Date(),
        })
        .where(eq(ingredients.id, id))
        .returning();
      updated = row;

      const replaceComps = async () => {
        await db.delete(ingredientComponents).where(eq(ingredientComponents.parentIngredientId, id));
        await db.insert(ingredientComponents).values(
          compositeData.computedComponents.map((c) => ({
            parentIngredientId: id,
            componentIngredientId: c.componentIngredientId,
            quantity: c.quantity,
            unit: c.unit,
            grams: c.grams,
          }))
        );
      };
      try {
        await replaceComps();
      } catch (err) {
        if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
          await replaceComps();
        } else {
          throw err;
        }
      }

      const compMap = await fetchIngredientComponentsMap([id]);
      components = compMap.get(id) ?? [];
    } else {
      const parsed = normalizeIngredientInput(req.body ?? {});
      const [row] = await db
        .update(ingredients)
        .set({
          ...parsed,
          isComposite: false,
          yieldServings: 1,
          instructions: String(req.body?.instructions ?? existing.instructions ?? '').trim().slice(0, 4000),
          isGlobal: nextIsGlobal,
          isShared: nextShared,
          updatedAt: new Date(),
        })
        .where(eq(ingredients.id, id))
        .returning();
      updated = row;

      if (existing.isComposite) {
        await db.delete(ingredientComponents).where(eq(ingredientComponents.parentIngredientId, id));
      }
    }

    // Recalculate any parent composite ingredients and meals that depend on this ingredient
    await recalculateDependentCompositesAndMeals(id).catch((err) => {
      console.error('Failed to recalculate dependent recipes after ingredient update:', err);
    });

    let isFavorite = (await fetchUserFavoriteIds(dbUser.id)).has(id);
    if (typeof req.body?.isFavorite === 'boolean') {
      if (req.body.isFavorite) {
        await db
          .insert(userIngredientFavorites)
          .values({ userId: dbUser.id, ingredientId: id })
          .onConflictDoNothing();
        isFavorite = true;
      } else {
        await db
          .delete(userIngredientFavorites)
          .where(
            and(
              eq(userIngredientFavorites.userId, dbUser.id),
              eq(userIngredientFavorites.ingredientId, id)
            )
          );
        isFavorite = false;
      }
    }

    let authorName = updated.isGlobal ? 'SnapCarb' : dbUser.displayName;
    if (updated.createdByUserId && updated.createdByUserId !== dbUser.id) {
      const [author] = await db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, updated.createdByUserId))
        .limit(1);
      authorName = author?.displayName || 'Member';
    }

    logPm2('INFO', 'MEAL', `Ingredient updated by ${dbUser.email}: ${updated.name}`);
    res.json({
      ingredient: {
        ...updated,
        components,
        authorName,
        isFavorite,
        isOwner: true,
      },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to update ingredient.';
    if (
      error instanceof Error &&
      /required|barcode|component|weight|quantities|itself|cycle|not found/i.test(msg)
    ) {
      res.status(400).json({ error: msg });
      return;
    }
    console.error('Failed to update ingredient:', error);
    res.status(500).json({ error: 'Unable to update ingredient.' });
  }
});

apiRouter.patch('/ingredients/:id/favorite', async (req: AuthRequest, res) => {
  const dbUser = req.dbUser!;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid ingredient ID.' });
    return;
  }

  const nextFav = Boolean(req.body?.isFavorite);

  const runToggle = async () => {
    const [ing] = await db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(
        and(
          eq(ingredients.id, id),
          or(
            eq(ingredients.isShared, true),
            eq(ingredients.isGlobal, true),
            eq(ingredients.createdByUserId, dbUser.id)
          )
        )
      )
      .limit(1);

    if (!ing) {
      return false;
    }

    if (nextFav) {
      await db
        .insert(userIngredientFavorites)
        .values({ userId: dbUser.id, ingredientId: id })
        .onConflictDoNothing();
    } else {
      await db
        .delete(userIngredientFavorites)
        .where(
          and(
            eq(userIngredientFavorites.userId, dbUser.id),
            eq(userIngredientFavorites.ingredientId, id)
          )
        );
    }
    return true;
  };

  try {
    const found = await runToggle();
    if (!found) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }
    res.json({ ingredientId: id, isFavorite: nextFav });
  } catch (error) {
    if (isPermissionDeniedError(error) && (await tryGrantAppUserPrivileges())) {
      const found = await runToggle();
      if (!found) {
        res.status(404).json({ error: 'Ingredient not found.' });
        return;
      }
      res.json({ ingredientId: id, isFavorite: nextFav });
      return;
    }
    console.error('Failed to toggle favorite ingredient:', error);
    res.status(500).json({ error: 'Unable to update favorite status.' });
  }
});

apiRouter.patch('/ingredients/:id/share', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid ingredient ID.' });
      return;
    }
    if (typeof req.body?.isShared !== 'boolean') {
      res.status(400).json({ error: 'isShared must be a boolean.' });
      return;
    }

    const nextShared = req.body.isShared;
    const isAdmin = dbUser.role === 'admin';

    const [existing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, id))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    const isOwner = existing.createdByUserId === dbUser.id;
    if (!isOwner && !isAdmin) {
      res.status(403).json({ error: 'Only the creator or an administrator can change sharing.' });
      return;
    }
    if (existing.isGlobal && !isAdmin) {
      res.status(403).json({
        error: 'Only an administrator can change sharing on global ingredients.',
      });
      return;
    }

    if (nextShared && !isAdmin) {
      const policyRows = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, 'app_policy'))
        .limit(1);
      if (policyRows.length > 0) {
        try {
          const parsed = JSON.parse(policyRows[0].valueJson);
          if (parsed.allowCommunitySharing === false) {
            res.status(403).json({
              error: 'Community sharing is currently disabled by an administrator.',
            });
            return;
          }
        } catch {
          // ignore malformed setting
        }
      }
    }

    const [updated] = await db
      .update(ingredients)
      .set({
        isShared: nextShared,
        ...(existing.isGlobal && !nextShared
          ? { isGlobal: false, createdByUserId: existing.createdByUserId ?? dbUser.id }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(ingredients.id, id))
      .returning();

    logPm2('INFO', 'MEAL', `Ingredient share toggled (${updated.isShared}) by ${dbUser.email}`, {
      ingredientId: id,
      name: updated.name,
    });
    res.json({
      ingredient: {
        ...updated,
        isOwner: updated.createdByUserId === dbUser.id,
      },
    });
  } catch (error) {
    console.error('Failed to toggle ingredient sharing:', error);
    res.status(500).json({ error: 'Unable to update ingredient sharing.' });
  }
});

apiRouter.delete('/ingredients/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid ingredient ID.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, id))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    const canDelete =
      canManageAllIngredients(dbUser.role) ||
      (!existing.isGlobal && existing.createdByUserId === dbUser.id);
    if (!canDelete) {
      res.status(403).json({
        error: 'Only the item creator, a Creator, or an Admin can delete this ingredient.',
      });
      return;
    }

    const usedInMeal = await db
      .select({ id: mealIngredients.id })
      .from(mealIngredients)
      .where(eq(mealIngredients.ingredientId, id))
      .limit(1);

    if (usedInMeal.length > 0) {
      res.status(409).json({
        error: 'This ingredient is used in one or more meals. Remove it from meals first.',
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
        error: 'This ingredient is used inside one or more composite ingredients. Remove it from them first.',
      });
      return;
    }

    await db.delete(ingredients).where(eq(ingredients.id, id));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete ingredient:', error);
    res.status(500).json({ error: 'Unable to delete ingredient.' });
  }
});

async function hydrateMeals(mealRows: (typeof meals.$inferSelect)[]) {
  if (mealRows.length === 0) return [];

  const mealIds = mealRows.map((m) => m.id);
  const allItems = await db
    .select({
      id: mealIngredients.id,
      mealId: mealIngredients.mealId,
      ingredientId: mealIngredients.ingredientId,
      quantity: mealIngredients.quantity,
      unit: mealIngredients.unit,
      grams: mealIngredients.grams,
      ingredientName: ingredients.name,
      category: ingredients.category,
      isComposite: ingredients.isComposite,
      defaultUnit: ingredients.defaultUnit,
      gramsPerUnit: ingredients.gramsPerUnit,
      caloriesPer100g: ingredients.caloriesPer100g,
      proteinPer100g: ingredients.proteinPer100g,
      fatPer100g: ingredients.fatPer100g,
      totalCarbsPer100g: ingredients.totalCarbsPer100g,
      fiberPer100g: ingredients.fiberPer100g,
    })
    .from(mealIngredients)
    .innerJoin(ingredients, eq(mealIngredients.ingredientId, ingredients.id))
    .where(sql`${mealIngredients.mealId} IN (${sql.join(mealIds.map((id) => sql`${id}`), sql`, `)})`);

  const compositeIngredientIds = allItems
    .filter((it) => it.isComposite)
    .map((it) => it.ingredientId);
  const compMap = await fetchIngredientComponentsMap(compositeIngredientIds);

  const authorIds = [...new Set(mealRows.map((m) => m.userId))];
  const authors = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(sql`${users.id} IN (${sql.join(authorIds.map((id) => sql`${id}`), sql`, `)})`);
  const authorMap = new Map(authors.map((a) => [a.id, a.displayName]));

  return mealRows.map((meal) => {
    const items = allItems
      .filter((it) => it.mealId === meal.id)
      .map((it) => {
        const macros = computeIngredientMacros(
          {
            id: it.ingredientId,
            name: it.ingredientName,
            category: it.category,
            defaultUnit: it.defaultUnit,
            gramsPerUnit: it.gramsPerUnit,
            caloriesPer100g: it.caloriesPer100g,
            proteinPer100g: it.proteinPer100g,
            fatPer100g: it.fatPer100g,
            totalCarbsPer100g: it.totalCarbsPer100g,
            fiberPer100g: it.fiberPer100g,
          },
          it.quantity,
          it.unit
        );
        const componentList = compMap.get(it.ingredientId) ?? [];
        return {
          id: it.id,
          ingredientId: it.ingredientId,
          name: it.ingredientName,
          category: it.category,
          isComposite: Boolean(it.isComposite),
          componentSummary: componentList.map((c) => c.name),
          quantity: it.quantity,
          unit: it.unit,
          grams: macros.grams,
          macros,
        };
      });

    return {
      ...meal,
      instructions: meal.instructions ?? '',
      authorName: authorMap.get(meal.userId) ?? 'SnapCarb Chef',
      items,
    };
  });
}

apiRouter.get('/meals', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const rows = await db
      .select()
      .from(meals)
      .where(eq(meals.userId, dbUser.id))
      .orderBy(desc(meals.updatedAt));

    const hydrated = await hydrateMeals(rows);
    res.json({ meals: hydrated });
  } catch (error) {
    console.error('Failed to load meals:', error);
    res.status(500).json({ error: 'Unable to load meals.' });
  }
});

apiRouter.get('/meals/shared', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(meals)
      .where(eq(meals.isShared, true))
      .orderBy(desc(meals.isFeatured), desc(meals.cloneCount), desc(meals.createdAt));

    const hydrated = await hydrateMeals(rows);
    res.json({ meals: hydrated });
  } catch (error) {
    console.error('Failed to load shared meals:', error);
    res.status(500).json({ error: 'Unable to load shared community meals.' });
  }
});

apiRouter.get('/meals/share-lookup/:code', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const code = String(req.params.code ?? '').trim().toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'Share code is required.' });
      return;
    }

    const rows = await db
      .select()
      .from(meals)
      .where(
        and(
          eq(meals.shareCode, code),
          or(eq(meals.isShared, true), eq(meals.userId, dbUser.id))
        )
      )
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Shared meal not found for that code.' });
      return;
    }

    const hydrated = await hydrateMeals(rows);
    res.json({ meal: hydrated[0] });
  } catch (error) {
    console.error('Failed to look up share code:', error);
    res.status(500).json({ error: 'Unable to look up shared meal.' });
  }
});

interface MealItemInput {
  ingredientId: number;
  quantity: number;
  unit: string;
}

async function resolveMealIngredients(
  userId: number,
  rawItems: MealItemInput[]
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error('Add at least one ingredient to calculate macros.');
  }

  const ids = [...new Set(rawItems.map((i) => Number(i.ingredientId)).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) {
    throw new Error('Invalid ingredient selection.');
  }

  const dbIngs = await db
    .select()
    .from(ingredients)
    .where(
      and(
        sql`${ingredients.id} IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`,
        or(
          eq(ingredients.isShared, true),
          eq(ingredients.isGlobal, true),
          eq(ingredients.createdByUserId, userId)
        )
      )
    );

  const ingMap = new Map(dbIngs.map((i) => [i.id, i]));
  const computed = rawItems.map((item) => {
    const ing = ingMap.get(Number(item.ingredientId));
    if (!ing) {
      throw new Error('One or more selected ingredients were not found.');
    }
    const quantity = Math.max(0.01, Number(item.quantity) || 0);
    const unit = String(item.unit || ing.defaultUnit || 'g');
    const macros = computeIngredientMacros(ing, quantity, unit);
    return { ingredientId: ing.id, quantity, unit, macros };
  });

  const totals = sumMacros(computed.map((c) => c.macros));
  return { computed, totals };
}

apiRouter.post('/meals', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const name = String(req.body?.name ?? '').trim().slice(0, 90);
    if (!name) {
      res.status(400).json({ error: 'Meal name is required.' });
      return;
    }

    const description = String(req.body?.description ?? '').trim().slice(0, 300);
    const instructions = String(req.body?.instructions ?? '').trim().slice(0, 4000);
    const imagePath = validateMealImagePath(req.body?.imagePath);
    const category = String(req.body?.category ?? 'Lunch').trim().slice(0, 30);
    const servings = Math.max(0.5, Math.min(20, Number(req.body?.servings) || 1));
    const isShared = Boolean(req.body?.isShared);

    const { computed, totals } = await resolveMealIngredients(
      dbUser.id,
      req.body?.items ?? []
    );

    const [created] = await db
      .insert(meals)
      .values({
        userId: dbUser.id,
        name,
        description,
        instructions,
        imagePath,
        category,
        servings,
        isShared,
        shareCode: generateShareCode(),
        totalCalories: totals.calories,
        totalProtein: totals.protein,
        totalFat: totals.fat,
        totalCarbs: totals.totalCarbs,
        totalFiber: totals.fiber,
        totalNetCarbs: totals.netCarbs,
      })
      .returning();

    await db.insert(mealIngredients).values(
      computed.map((c) => ({
        mealId: created.id,
        ingredientId: c.ingredientId,
        quantity: c.quantity,
        unit: c.unit,
        grams: c.macros.grams,
      }))
    );

    logPm2('INFO', 'MEAL', `Meal created by ${dbUser.email}: "${name}"`, {
      mealId: created.id,
      netCarbs: totals.netCarbs,
      isShared,
    });

    const hydrated = await hydrateMeals([created]);
    res.status(201).json({ meal: hydrated[0] });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to save meal.';
    res.status(400).json({ error: message });
  }
});

apiRouter.put('/meals/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const mealId = Number(req.params.id);
    if (!Number.isInteger(mealId) || mealId <= 0) {
      res.status(400).json({ error: 'Invalid meal ID.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(meals)
      .where(and(eq(meals.id, mealId), eq(meals.userId, dbUser.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Meal not found.' });
      return;
    }

    const name = String(req.body?.name ?? existing.name).trim().slice(0, 90);
    if (!name) {
      res.status(400).json({ error: 'Meal name is required.' });
      return;
    }
    const description = String(req.body?.description ?? existing.description).trim().slice(0, 300);
    const instructions =
      req.body?.instructions !== undefined
        ? String(req.body.instructions ?? '').trim().slice(0, 4000)
        : existing.instructions ?? '';
    const imagePath =
      req.body?.imagePath !== undefined
        ? validateMealImagePath(req.body.imagePath)
        : existing.imagePath;
    const category = String(req.body?.category ?? existing.category).trim().slice(0, 30);
    const servings = Math.max(0.5, Math.min(20, Number(req.body?.servings) || existing.servings));
    const isShared = typeof req.body?.isShared === 'boolean' ? req.body.isShared : existing.isShared;

    const { computed, totals } = await resolveMealIngredients(
      dbUser.id,
      req.body?.items ?? []
    );

    const [updated] = await db
      .update(meals)
      .set({
        name,
        description,
        instructions,
        imagePath,
        category,
        servings,
        isShared,
        totalCalories: totals.calories,
        totalProtein: totals.protein,
        totalFat: totals.fat,
        totalCarbs: totals.totalCarbs,
        totalFiber: totals.fiber,
        totalNetCarbs: totals.netCarbs,
        updatedAt: new Date(),
      })
      .where(eq(meals.id, mealId))
      .returning();

    await db.delete(mealIngredients).where(eq(mealIngredients.mealId, mealId));
    await db.insert(mealIngredients).values(
      computed.map((c) => ({
        mealId: updated.id,
        ingredientId: c.ingredientId,
        quantity: c.quantity,
        unit: c.unit,
        grams: c.macros.grams,
      }))
    );

    logPm2('INFO', 'MEAL', `Meal updated by ${dbUser.email}: "${name}"`, { mealId });
    const hydrated = await hydrateMeals([updated]);
    res.json({ meal: hydrated[0] });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to update meal.';
    res.status(400).json({ error: message });
  }
});

apiRouter.patch('/meals/:id/share', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const isAdmin = dbUser.role === 'admin';
    const mealId = Number(req.params.id);
    if (!Number.isInteger(mealId) || mealId <= 0) {
      res.status(400).json({ error: 'Invalid meal ID.' });
      return;
    }

    if (!isAdmin && req.body?.isShared === true) {
      const policyRows = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, 'app_policy'))
        .limit(1);
      if (policyRows.length > 0) {
        try {
          const parsed = JSON.parse(policyRows[0].valueJson);
          if (parsed.allowCommunitySharing === false) {
            res.status(403).json({
              error: 'Community meal sharing is currently disabled by an administrator.',
            });
            return;
          }
        } catch {
          // ignore
        }
      }
    }

    const whereCond = isAdmin
      ? eq(meals.id, mealId)
      : and(eq(meals.id, mealId), eq(meals.userId, dbUser.id));

    const [updated] = await db
      .update(meals)
      .set({ isShared: Boolean(req.body?.isShared), updatedAt: new Date() })
      .where(whereCond)
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Meal not found.' });
      return;
    }

    logPm2('INFO', 'MEAL', `Meal share toggled (${updated.isShared}) by ${dbUser.email}`, {
      mealId,
      shareCode: updated.shareCode,
    });
    res.json({ meal: updated });
  } catch (error) {
    console.error('Failed to toggle meal sharing:', error);
    res.status(500).json({ error: 'Unable to update sharing status.' });
  }
});

apiRouter.post('/meals/:id/clone', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const sourceId = Number(req.params.id);
    if (!Number.isInteger(sourceId) || sourceId <= 0) {
      res.status(400).json({ error: 'Invalid meal ID.' });
      return;
    }

    const [source] = await db
      .select()
      .from(meals)
      .where(and(eq(meals.id, sourceId), eq(meals.isShared, true)))
      .limit(1);

    if (!source) {
      res.status(404).json({ error: 'Shared meal not found.' });
      return;
    }

    const sourceItems = await db
      .select()
      .from(mealIngredients)
      .where(eq(mealIngredients.mealId, source.id));

    const [cloned] = await db
      .insert(meals)
      .values({
        userId: dbUser.id,
        name: source.name,
        description: source.description,
        category: source.category,
        servings: source.servings,
        isShared: false,
        isFeatured: false,
        shareCode: generateShareCode(),
        imagePath: source.imagePath,
        instructions: source.instructions ?? '',
        totalCalories: source.totalCalories,
        totalProtein: source.totalProtein,
        totalFat: source.totalFat,
        totalCarbs: source.totalCarbs,
        totalFiber: source.totalFiber,
        totalNetCarbs: source.totalNetCarbs,
      })
      .returning();

    if (sourceItems.length > 0) {
      await db.insert(mealIngredients).values(
        sourceItems.map((it) => ({
          mealId: cloned.id,
          ingredientId: it.ingredientId,
          quantity: it.quantity,
          unit: it.unit,
          grams: it.grams,
        }))
      );
    }

    await db
      .update(meals)
      .set({ cloneCount: sql`${meals.cloneCount} + 1` })
      .where(eq(meals.id, source.id));

    logPm2('INFO', 'MEAL', `User ${dbUser.email} cloned shared meal "${source.name}"`, {
      sourceId: source.id,
      newMealId: cloned.id,
    });

    const hydrated = await hydrateMeals([cloned]);
    res.status(201).json({ meal: hydrated[0] });
  } catch (error) {
    console.error('Failed to clone meal:', error);
    res.status(500).json({ error: 'Unable to clone meal.' });
  }
});

apiRouter.delete('/meals/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const mealId = Number(req.params.id);
    if (!Number.isInteger(mealId) || mealId <= 0) {
      res.status(400).json({ error: 'Invalid meal ID.' });
      return;
    }

    const [deleted] = await db
      .delete(meals)
      .where(and(eq(meals.id, mealId), eq(meals.userId, dbUser.id)))
      .returning();

    if (!deleted) {
      res.status(404).json({ error: 'Meal not found.' });
      return;
    }

    logPm2('INFO', 'MEAL', `Meal deleted by ${dbUser.email}: "${deleted.name}"`, { mealId });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete meal:', error);
    res.status(500).json({ error: 'Unable to delete meal.' });
  }
});

const ALLOWED_MEAL_CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

async function hydrateIngredientForUser(
  ingredientId: number,
  dbUser: { id: number; role: string }
) {
  const [row] = await db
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
    .where(eq(ingredients.id, ingredientId))
    .limit(1);

  if (!row) return null;

  const [favSet, componentsMap] = await Promise.all([
    fetchUserFavoriteIds(dbUser.id),
    row.isComposite ? fetchIngredientComponentsMap([row.id]) : Promise.resolve(new Map()),
  ]);

  return {
    ...row,
    isComposite: Boolean(row.isComposite),
    yieldServings: row.yieldServings ?? 1,
    instructions: row.instructions ?? '',
    components: componentsMap.get(row.id) ?? [],
    authorName: row.authorName || (row.isGlobal ? 'SnapCarb' : 'Member'),
    isFavorite: favSet.has(row.id),
    isOwner:
      canManageAllIngredients(dbUser.role) ||
      (!row.isGlobal && row.createdByUserId === dbUser.id),
  };
}

// Convert/move a Meal to a Composite Ingredient or Single Ingredient
apiRouter.post('/meals/:id/convert', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const mealId = Number(req.params.id);
    if (!Number.isInteger(mealId) || mealId <= 0) {
      res.status(400).json({ error: 'Invalid meal ID.' });
      return;
    }

    const rawTarget = String(req.body?.targetType ?? '').trim().toLowerCase();
    if (rawTarget !== 'composite' && rawTarget !== 'ingredient') {
      res.status(400).json({ error: 'Target type must be "composite" or "ingredient".' });
      return;
    }
    const targetType = rawTarget as 'composite' | 'ingredient';
    const keepOriginal = Boolean(req.body?.keepOriginal);
    const requestedCategory = String(req.body?.category ?? '').trim().slice(0, 40);
    const category = requestedCategory || 'Packaged / Quick';

    const [existingMeal] = await db
      .select()
      .from(meals)
      .where(eq(meals.id, mealId))
      .limit(1);

    if (!existingMeal) {
      res.status(404).json({ error: 'Meal not found.' });
      return;
    }
    if (existingMeal.userId !== dbUser.id && dbUser.role !== 'admin') {
      res.status(403).json({ error: 'You do not have permission to convert this meal.' });
      return;
    }

    const mealItemRows = await db
      .select({
        ingredientId: mealIngredients.ingredientId,
        quantity: mealIngredients.quantity,
        unit: mealIngredients.unit,
        grams: mealIngredients.grams,
        name: ingredients.name,
        category: ingredients.category,
        defaultUnit: ingredients.defaultUnit,
        gramsPerUnit: ingredients.gramsPerUnit,
        caloriesPer100g: ingredients.caloriesPer100g,
        proteinPer100g: ingredients.proteinPer100g,
        fatPer100g: ingredients.fatPer100g,
        totalCarbsPer100g: ingredients.totalCarbsPer100g,
        fiberPer100g: ingredients.fiberPer100g,
      })
      .from(mealIngredients)
      .innerJoin(ingredients, eq(mealIngredients.ingredientId, ingredients.id))
      .where(eq(mealIngredients.mealId, existingMeal.id))
      .orderBy(asc(mealIngredients.id));

    if (targetType === 'composite' && mealItemRows.length === 0) {
      res.status(400).json({
        error: 'This meal has no ingredients to move into a composite ingredient.',
      });
      return;
    }

    const computedItems = mealItemRows.map((row) => {
      const macros = computeIngredientMacros(
        {
          id: row.ingredientId,
          name: row.name,
          category: row.category,
          defaultUnit: row.defaultUnit,
          gramsPerUnit: row.gramsPerUnit,
          caloriesPer100g: row.caloriesPer100g,
          proteinPer100g: row.proteinPer100g,
          fatPer100g: row.fatPer100g,
          totalCarbsPer100g: row.totalCarbsPer100g,
          fiberPer100g: row.fiberPer100g,
        },
        row.quantity,
        row.unit
      );
      return {
        ingredientId: row.ingredientId,
        quantity: row.quantity,
        unit: normalizeQuantityUnit(row.unit) || 'g',
        grams: macros.grams,
        macros,
      };
    });

    const totals = sumMacros(computedItems.map((c) => c.macros));
    if (totals.grams <= 0) {
      res.status(400).json({
        error: 'This meal has no weighted ingredients, so per-100g macros cannot be calculated.',
      });
      return;
    }

    const factor = 100 / totals.grams;
    const caloriesPer100g = roundPrecise(Math.max(0, totals.calories * factor));
    const proteinPer100g = roundPrecise(Math.max(0, totals.protein * factor));
    const fatPer100g = roundPrecise(Math.max(0, totals.fat * factor));
    const totalCarbsPer100g = roundPrecise(Math.max(0, totals.totalCarbs * factor));
    const fiberPer100g = roundPrecise(
      Math.max(0, Math.min(totalCarbsPer100g, totals.fiber * factor))
    );
    const yieldServings = Math.max(0.5, Math.min(200, roundMacro(existingMeal.servings || 1)));
    const gramsPerUnit = Math.max(0.1, roundMacro(totals.grams / yieldServings));
    const servingLabel = `1 serving (${gramsPerUnit} g)`;

    const combinedInstructions = [
      existingMeal.description?.trim() ?? '',
      existingMeal.instructions?.trim() ?? '',
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 4000);

    const createdId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(ingredients)
        .values({
          createdByUserId: dbUser.id,
          name: existingMeal.name.slice(0, 90),
          category,
          defaultUnit: 'serving',
          gramsPerUnit,
          servingLabel,
          barcode: null,
          caloriesPer100g,
          proteinPer100g,
          fatPer100g,
          totalCarbsPer100g,
          fiberPer100g,
          isGlobal: false,
          isShared: existingMeal.isShared,
          isComposite: targetType === 'composite',
          yieldServings,
          instructions: combinedInstructions,
        })
        .returning({ id: ingredients.id });

      if (targetType === 'composite' && computedItems.length > 0) {
        await tx.insert(ingredientComponents).values(
          computedItems.map((item) => ({
            parentIngredientId: created.id,
            componentIngredientId: item.ingredientId,
            quantity: item.quantity,
            unit: item.unit,
            grams: item.grams,
          }))
        );
      }

      if (!keepOriginal) {
        await tx
          .update(dailyLogs)
          .set({ mealId: null, ingredientId: created.id })
          .where(eq(dailyLogs.mealId, existingMeal.id));

        const prefsToMove = await tx
          .select({
            userId: userServingPreferences.userId,
            quantity: userServingPreferences.quantity,
            unit: userServingPreferences.unit,
          })
          .from(userServingPreferences)
          .where(eq(userServingPreferences.mealId, existingMeal.id));

        if (prefsToMove.length > 0) {
          await tx
            .delete(userServingPreferences)
            .where(eq(userServingPreferences.mealId, existingMeal.id));
          await tx.insert(userServingPreferences).values(
            prefsToMove.map((p) => ({
              userId: p.userId,
              mealId: null,
              ingredientId: created.id,
              quantity: p.quantity,
              unit: p.unit,
            }))
          );
        }

        await tx.delete(meals).where(eq(meals.id, existingMeal.id));
      }

      return created.id;
    });

    const hydrated = await hydrateIngredientForUser(createdId, dbUser);

    logPm2(
      'INFO',
      'MEAL',
      `${keepOriginal ? 'Copied' : 'Moved'} meal "${existingMeal.name}" to ${targetType} ingredient by ${dbUser.email}`,
      { sourceMealId: existingMeal.id, newIngredientId: createdId, keepOriginal }
    );

    res.status(201).json({
      ingredient: hydrated,
      targetType,
      removedSourceId: keepOriginal ? null : existingMeal.id,
      keptSource: keepOriginal,
    });
  } catch (error) {
    console.error('Failed to convert meal:', error);
    const message = error instanceof Error ? error.message : 'Unable to convert meal.';
    res.status(500).json({ error: message });
  }
});

// Convert/move a Composite Ingredient or Single Ingredient to Meal / Composite / Single Ingredient
apiRouter.post('/ingredients/:id/convert', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const ingredientId = Number(req.params.id);
    if (!Number.isInteger(ingredientId) || ingredientId <= 0) {
      res.status(400).json({ error: 'Invalid ingredient ID.' });
      return;
    }

    const rawTarget = String(req.body?.targetType ?? '').trim().toLowerCase();
    if (rawTarget !== 'meal' && rawTarget !== 'composite' && rawTarget !== 'ingredient') {
      res
        .status(400)
        .json({ error: 'Target type must be "meal", "composite", or "ingredient".' });
      return;
    }
    const targetType = rawTarget as 'meal' | 'composite' | 'ingredient';
    const keepOriginal = Boolean(req.body?.keepOriginal);
    const requestedCategory = String(req.body?.category ?? '').trim().slice(0, 40);

    const [existing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, ingredientId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Ingredient not found.' });
      return;
    }

    const isOwner =
      canManageAllIngredients(dbUser.role) ||
      (!existing.isGlobal && existing.createdByUserId === dbUser.id);
    if (!isOwner) {
      res.status(403).json({ error: 'You do not have permission to convert this ingredient.' });
      return;
    }

    const isCurrentlyComposite = Boolean(existing.isComposite);

    if (isCurrentlyComposite && targetType === 'composite') {
      res.status(400).json({ error: 'This item is already a composite ingredient.' });
      return;
    }
    if (!isCurrentlyComposite && targetType === 'ingredient') {
      res.status(400).json({ error: 'This item is already a single ingredient.' });
      return;
    }

    // Case A & B: Composite <-> Single Ingredient
    if (targetType === 'ingredient' || targetType === 'composite') {
      const nextIsComposite = targetType === 'composite';
      const nextCategory = requestedCategory || existing.category;

      if (keepOriginal) {
        const [created] = await db
          .insert(ingredients)
          .values({
            createdByUserId: dbUser.id,
            name: existing.name.slice(0, 90),
            category: nextCategory,
            defaultUnit: existing.defaultUnit,
            gramsPerUnit: existing.gramsPerUnit,
            servingLabel: existing.servingLabel,
            barcode: null,
            caloriesPer100g: existing.caloriesPer100g,
            proteinPer100g: existing.proteinPer100g,
            fatPer100g: existing.fatPer100g,
            totalCarbsPer100g: existing.totalCarbsPer100g,
            fiberPer100g: existing.fiberPer100g,
            isGlobal: false,
            isShared: existing.isShared,
            isComposite: nextIsComposite,
            yieldServings: Math.max(0.5, existing.yieldServings || 1),
            instructions: existing.instructions ?? '',
          })
          .returning({ id: ingredients.id });

        const hydrated = await hydrateIngredientForUser(created.id, dbUser);
        logPm2(
          'INFO',
          'MEAL',
          `Copied ingredient "${existing.name}" to ${targetType} by ${dbUser.email}`,
          { sourceIngredientId: existing.id, newIngredientId: created.id }
        );
        res.status(201).json({
          ingredient: hydrated,
          targetType,
          removedSourceId: null,
          keptSource: true,
        });
        return;
      }

      // In-place conversion preserves all meal links, favorites, logs, and serving prefs
      await db.transaction(async (tx) => {
        if (!nextIsComposite) {
          await tx
            .delete(ingredientComponents)
            .where(eq(ingredientComponents.parentIngredientId, existing.id));
        }
        await tx
          .update(ingredients)
          .set({
            isComposite: nextIsComposite,
            category: nextCategory,
            yieldServings: Math.max(0.5, existing.yieldServings || 1),
            updatedAt: new Date(),
          })
          .where(eq(ingredients.id, existing.id));
      });

      const hydrated = await hydrateIngredientForUser(existing.id, dbUser);
      logPm2(
        'INFO',
        'MEAL',
        `Converted ingredient "${existing.name}" to ${targetType} (in-place) by ${dbUser.email}`,
        { ingredientId: existing.id }
      );
      res.status(200).json({
        ingredient: hydrated,
        targetType,
        removedSourceId: null,
        inPlace: true,
        keptSource: false,
      });
      return;
    }

    // Case C & D: Ingredient (composite or single) -> Meal
    const mealCategory = (ALLOWED_MEAL_CATEGORIES as readonly string[]).includes(
      requestedCategory
    )
      ? requestedCategory
      : 'Lunch';

    if (isCurrentlyComposite) {
      const compRows = await db
        .select({
          componentIngredientId: ingredientComponents.componentIngredientId,
          quantity: ingredientComponents.quantity,
          unit: ingredientComponents.unit,
          grams: ingredientComponents.grams,
          name: ingredients.name,
          category: ingredients.category,
          defaultUnit: ingredients.defaultUnit,
          gramsPerUnit: ingredients.gramsPerUnit,
          caloriesPer100g: ingredients.caloriesPer100g,
          proteinPer100g: ingredients.proteinPer100g,
          fatPer100g: ingredients.fatPer100g,
          totalCarbsPer100g: ingredients.totalCarbsPer100g,
          fiberPer100g: ingredients.fiberPer100g,
        })
        .from(ingredientComponents)
        .innerJoin(
          ingredients,
          eq(ingredientComponents.componentIngredientId, ingredients.id)
        )
        .where(eq(ingredientComponents.parentIngredientId, existing.id))
        .orderBy(asc(ingredientComponents.id));

      if (compRows.length === 0) {
        res.status(400).json({
          error: 'This composite ingredient has no components to move into a meal.',
        });
        return;
      }

      if (!keepOriginal) {
        const [mealRefs, parentCompRefs] = await Promise.all([
          db
            .select({ mealName: meals.name, ownerId: meals.userId })
            .from(mealIngredients)
            .innerJoin(meals, eq(mealIngredients.mealId, meals.id))
            .where(eq(mealIngredients.ingredientId, existing.id)),
          db
            .select({
              parentName: ingredients.name,
              ownerId: ingredients.createdByUserId,
              isGlobal: ingredients.isGlobal,
            })
            .from(ingredientComponents)
            .innerJoin(
              ingredients,
              eq(ingredientComponents.parentIngredientId, ingredients.id)
            )
            .where(eq(ingredientComponents.componentIngredientId, existing.id)),
        ]);

        if (mealRefs.length > 0 || parentCompRefs.length > 0) {
          const ownNames: string[] = [];
          let otherCount = 0;

          for (const ref of mealRefs) {
            if (ref.ownerId === dbUser.id) ownNames.push(ref.mealName);
            else otherCount += 1;
          }
          for (const ref of parentCompRefs) {
            if (!ref.isGlobal && ref.ownerId === dbUser.id) ownNames.push(ref.parentName);
            else otherCount += 1;
          }

          const uniqueOwn = [...new Set(ownNames)];
          const parts: string[] = [];
          if (uniqueOwn.length > 0) {
            parts.push(uniqueOwn.slice(0, 4).join(', '));
          }
          if (otherCount > 0) {
            parts.push(`${otherCount} other ${otherCount === 1 ? 'recipe' : 'recipes'}`);
          }

          res.status(409).json({
            error: `Cannot remove "${existing.name}" because it is currently used in: ${parts.join(' and ')}. Remove it from those recipes first, or enable "Keep original copy" to create the meal.`,
          });
          return;
        }
      }

      const computedItems = compRows.map((row) => {
        const macros = computeIngredientMacros(
          {
            id: row.componentIngredientId,
            name: row.name,
            category: row.category,
            defaultUnit: row.defaultUnit,
            gramsPerUnit: row.gramsPerUnit,
            caloriesPer100g: row.caloriesPer100g,
            proteinPer100g: row.proteinPer100g,
            fatPer100g: row.fatPer100g,
            totalCarbsPer100g: row.totalCarbsPer100g,
            fiberPer100g: row.fiberPer100g,
          },
          row.quantity,
          row.unit
        );
        return {
          ingredientId: row.componentIngredientId,
          quantity: row.quantity,
          unit: normalizeQuantityUnit(row.unit) || 'g',
          grams: macros.grams,
          macros,
        };
      });

      const totals = sumMacros(computedItems.map((c) => c.macros));
      const servings = Math.max(0.5, Math.min(20, roundMacro(existing.yieldServings || 1)));

      const createdMeal = await db.transaction(async (tx) => {
        const [mealRow] = await tx
          .insert(meals)
          .values({
            userId: dbUser.id,
            name: existing.name.slice(0, 90),
            description: '',
            instructions: (existing.instructions ?? '').slice(0, 4000),
            imagePath: null,
            category: mealCategory,
            servings,
            isShared: existing.isShared,
            shareCode: generateShareCode(),
            totalCalories: totals.calories,
            totalProtein: totals.protein,
            totalFat: totals.fat,
            totalCarbs: totals.totalCarbs,
            totalFiber: totals.fiber,
            totalNetCarbs: totals.netCarbs,
          })
          .returning();

        await tx.insert(mealIngredients).values(
          computedItems.map((c) => ({
            mealId: mealRow.id,
            ingredientId: c.ingredientId,
            quantity: c.quantity,
            unit: c.unit,
            grams: c.grams,
          }))
        );

        if (!keepOriginal) {
          await tx
            .update(dailyLogs)
            .set({ ingredientId: null, mealId: mealRow.id })
            .where(eq(dailyLogs.ingredientId, existing.id));

          const prefsToMove = await tx
            .select({
              userId: userServingPreferences.userId,
              quantity: userServingPreferences.quantity,
              unit: userServingPreferences.unit,
            })
            .from(userServingPreferences)
            .where(eq(userServingPreferences.ingredientId, existing.id));

          if (prefsToMove.length > 0) {
            await tx
              .delete(userServingPreferences)
              .where(eq(userServingPreferences.ingredientId, existing.id));
            await tx.insert(userServingPreferences).values(
              prefsToMove.map((p) => ({
                userId: p.userId,
                mealId: mealRow.id,
                ingredientId: null,
                quantity: p.quantity,
                unit: p.unit,
              }))
            );
          }

          await tx.delete(ingredients).where(eq(ingredients.id, existing.id));
        }

        return mealRow;
      });

      const [hydratedMeal] = await hydrateMeals([createdMeal]);
      logPm2(
        'INFO',
        'MEAL',
        `${keepOriginal ? 'Copied' : 'Moved'} composite ingredient "${existing.name}" to meal by ${dbUser.email}`,
        { sourceIngredientId: existing.id, newMealId: createdMeal.id, keepOriginal }
      );

      res.status(201).json({
        meal: hydratedMeal,
        targetType: 'meal',
        removedSourceId: keepOriginal ? null : existing.id,
        keptSource: keepOriginal,
      });
      return;
    }

    // Case D: Single Ingredient -> Meal (must retain base ingredient since meal references it)
    const normalizedDefault = normalizeQuantityUnit(existing.defaultUnit);
    let itemUnit =
      normalizedDefault && ALLOWED_INGREDIENT_UNITS.has(normalizedDefault)
        ? normalizedDefault
        : 'serving';
    let itemQuantity = itemUnit === 'g' ? Math.max(1, roundMacro(existing.gramsPerUnit || 100)) : 1;
    let itemMacros = computeIngredientMacros(existing, itemQuantity, itemUnit);
    if (itemMacros.grams <= 0) {
      itemUnit = 'g';
      itemQuantity = 100;
      itemMacros = computeIngredientMacros(existing, itemQuantity, itemUnit);
    }

    const createdMeal = await db.transaction(async (tx) => {
      const [mealRow] = await tx
        .insert(meals)
        .values({
          userId: dbUser.id,
          name: existing.name.slice(0, 90),
          description: '',
          instructions: (existing.instructions ?? '').slice(0, 4000),
          imagePath: null,
          category: mealCategory,
          servings: 1,
          isShared: existing.isShared,
          shareCode: generateShareCode(),
          totalCalories: itemMacros.calories,
          totalProtein: itemMacros.protein,
          totalFat: itemMacros.fat,
          totalCarbs: itemMacros.totalCarbs,
          totalFiber: itemMacros.fiber,
          totalNetCarbs: itemMacros.netCarbs,
        })
        .returning();

      await tx.insert(mealIngredients).values({
        mealId: mealRow.id,
        ingredientId: existing.id,
        quantity: itemQuantity,
        unit: itemUnit,
        grams: itemMacros.grams,
      });

      return mealRow;
    });

    const [hydratedMeal] = await hydrateMeals([createdMeal]);
    logPm2(
      'INFO',
      'MEAL',
      `Created meal from single ingredient "${existing.name}" by ${dbUser.email}`,
      { sourceIngredientId: existing.id, newMealId: createdMeal.id }
    );

    res.status(201).json({
      meal: hydratedMeal,
      targetType: 'meal',
      removedSourceId: null,
      keptSource: true,
      note: 'The base ingredient stayed in your Ingredients list because the new meal references it.',
    });
  } catch (error) {
    console.error('Failed to convert ingredient:', error);
    const message = error instanceof Error ? error.message : 'Unable to convert ingredient.';
    res.status(500).json({ error: message });
  }
});

// Search external websites for recipes (Gemini Google Search grounding)
apiRouter.post('/recipes/external-search', async (req: AuthRequest, res) => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const query = String(req.body?.query ?? '').trim();
    if (query.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 characters to search external sites.' });
      return;
    }

    const data = await searchExternalRecipes(query, controller.signal);
    res.json(data);
  } catch (error) {
    if (isAbortError(error) || controller.signal.aborted) {
      if (!res.writableEnded) {
        res.status(499).json({ error: 'Search cancelled.' });
      }
      return;
    }
    const message =
      error instanceof Error ? error.message : 'Unable to search external recipe sites.';
    res.status(502).json({ error: message });
  }
});

// Parse & preview a recipe from an external URL or pasted text
apiRouter.post('/recipes/external-import', async (req: AuthRequest, res) => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const dbUser = req.dbUser!;
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';

    if (!rawUrl && !rawText) {
      res.status(400).json({ error: 'Provide either a recipe URL or pasted recipe text.' });
      return;
    }

    const visibleIngs = await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        category: ingredients.category,
        defaultUnit: ingredients.defaultUnit,
        gramsPerUnit: ingredients.gramsPerUnit,
        caloriesPer100g: ingredients.caloriesPer100g,
        proteinPer100g: ingredients.proteinPer100g,
        fatPer100g: ingredients.fatPer100g,
        totalCarbsPer100g: ingredients.totalCarbsPer100g,
        fiberPer100g: ingredients.fiberPer100g,
      })
      .from(ingredients)
      .where(
        or(
          eq(ingredients.isShared, true),
          eq(ingredients.isGlobal, true),
          eq(ingredients.createdByUserId, dbUser.id)
        )
      )
      .orderBy(asc(ingredients.name));

    const draft = rawUrl
      ? await importRecipeFromUrl(rawUrl, visibleIngs, controller.signal)
      : await importRecipeFromText(rawText, null, visibleIngs, controller.signal);

    res.json({ draft });
  } catch (error) {
    if (isAbortError(error) || controller.signal.aborted) {
      if (!res.writableEnded) {
        res.status(499).json({ error: 'Import cancelled.' });
      }
      return;
    }
    const message = error instanceof Error ? error.message : 'Unable to import recipe.';
    const isClientInputErr = /valid http|only http|not allowed|not permitted|restricted network|at least|no ingredients|could not extract|paste the recipe/i.test(
      message
    );
    res.status(isClientInputErr ? 400 : 502).json({ error: message });
  }
});

// Commit an imported recipe draft (creates any new ingredients + meal or composite in a single transaction)
apiRouter.post('/recipes/commit-import', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const saveAs =
      String(req.body?.saveAs ?? 'meal').trim().toLowerCase() === 'composite'
        ? 'composite'
        : 'meal';
    const name = String(req.body?.name ?? '').trim().slice(0, 90);
    if (!name) {
      res.status(400).json({ error: 'Recipe name is required.' });
      return;
    }
    const description = String(req.body?.description ?? '').trim().slice(0, 300);
    const instructions = String(req.body?.instructions ?? '').trim().slice(0, 4000);
    const rawCat = String(req.body?.category ?? '').trim().slice(0, 40);
    const category =
      saveAs === 'meal'
        ? (ALLOWED_MEAL_CATEGORIES as readonly string[]).includes(rawCat)
          ? rawCat
          : 'Dinner'
        : rawCat || 'Packaged / Quick';
    const servings = Math.max(0.5, Math.min(24, roundMacro(Number(req.body?.servings) || 2)));
    const isShared = Boolean(req.body?.isShared);

    let imagePath: string | null = null;
    try {
      imagePath = validateMealImagePath(req.body?.imageDataUrl);
    } catch {
      imagePath = null;
    }

    const rawIngs = Array.isArray(req.body?.ingredients) ? req.body.ingredients : [];
    if (rawIngs.length === 0) {
      res.status(400).json({ error: 'Add at least one ingredient before saving.' });
      return;
    }
    if (rawIngs.length > 40) {
      res.status(400).json({ error: 'A recipe can include up to 40 ingredients.' });
      return;
    }

    // Check community sharing setting if user tries to share
    let finalShared = isShared;
    if (finalShared) {
      const [setting] = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, 'app_policy'))
        .limit(1);
      if (setting?.valueJson) {
        try {
          const parsed = JSON.parse(setting.valueJson) as { allowCommunitySharing?: boolean };
          if (parsed.allowCommunitySharing === false) {
            finalShared = false;
          }
        } catch {
          // ignore
        }
      }
    }

    const result = await db.transaction(async (tx) => {
      const resolvedItems: Array<{
        ingredientId: number;
        quantity: number;
        unit: string;
        macros: ReturnType<typeof computeIngredientMacros>;
      }> = [];
      let createdIngredientCount = 0;

      for (const raw of rawIngs) {
        const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const ingName = String(obj.name ?? '').trim().slice(0, 90);
        if (!ingName) continue;

        const normUnit = normalizeQuantityUnit(obj.unit);
        const unit = normUnit && ALLOWED_INGREDIENT_UNITS.has(normUnit) ? normUnit : 'g';
        const quantity = Math.max(0.05, Math.min(50000, roundPrecise(Number(obj.quantity) || 1)));

        let dbIng: typeof ingredients.$inferSelect | undefined;
        const matchedId = Number(obj.matchedIngredientId);
        if (Number.isInteger(matchedId) && matchedId > 0) {
          const [found] = await tx
            .select()
            .from(ingredients)
            .where(
              and(
                eq(ingredients.id, matchedId),
                or(
                  eq(ingredients.isShared, true),
                  eq(ingredients.isGlobal, true),
                  eq(ingredients.createdByUserId, dbUser.id)
                )
              )
            )
            .limit(1);
          dbIng = found;
        }

        if (!dbIng) {
          const [existingByName] = await tx
            .select()
            .from(ingredients)
            .where(
              and(
                ilike(ingredients.name, ingName),
                or(
                  eq(ingredients.isShared, true),
                  eq(ingredients.isGlobal, true),
                  eq(ingredients.createdByUserId, dbUser.id)
                )
              )
            )
            .limit(1);
          dbIng = existingByName;
        }

        if (!dbIng) {
          const totalCarbsPer100g = Math.max(0, roundPrecise(Number(obj.totalCarbsPer100g) || 0));
          const fiberPer100g = Math.max(
            0,
            Math.min(totalCarbsPer100g, roundPrecise(Number(obj.fiberPer100g) || 0))
          );
          const gramsPerUnit = Math.max(
            0.1,
            roundMacro(Number(obj.gramsPerUnit) || (unit === 'g' ? 1 : 30))
          );
          const ingCat = String(obj.category ?? 'Packaged / Quick').trim().slice(0, 40) || 'Packaged / Quick';
          const [inserted] = await tx
            .insert(ingredients)
            .values({
              createdByUserId: dbUser.id,
              name: ingName,
              category: ingCat,
              defaultUnit: unit,
              gramsPerUnit,
              servingLabel: unit === 'g' ? '100 g' : `1 ${unit} (${gramsPerUnit} g)`,
              caloriesPer100g: Math.max(0, roundPrecise(Number(obj.caloriesPer100g) || 0)),
              proteinPer100g: Math.max(0, roundPrecise(Number(obj.proteinPer100g) || 0)),
              fatPer100g: Math.max(0, roundPrecise(Number(obj.fatPer100g) || 0)),
              totalCarbsPer100g,
              fiberPer100g,
              isGlobal: false,
              isShared: finalShared,
              isComposite: false,
              yieldServings: 1,
              instructions: '',
            })
            .returning();
          dbIng = inserted;
          createdIngredientCount += 1;
        }

        const macros = computeIngredientMacros(dbIng, quantity, unit);
        resolvedItems.push({
          ingredientId: dbIng.id,
          quantity,
          unit,
          macros,
        });
      }

      if (resolvedItems.length === 0) {
        throw new Error('Add at least one valid ingredient before saving.');
      }

      const totals = sumMacros(resolvedItems.map((r) => r.macros));

      if (saveAs === 'composite') {
        if (totals.grams <= 0) {
          throw new Error('Total weight must be greater than 0 grams for a composite recipe.');
        }
        const factor = 100 / totals.grams;
        const totalCarbsPer100g = roundPrecise(Math.max(0, totals.totalCarbs * factor));
        const fiberPer100g = roundPrecise(
          Math.max(0, Math.min(totalCarbsPer100g, totals.fiber * factor))
        );
        const gramsPerUnit = Math.max(0.1, roundMacro(totals.grams / servings));

        const [createdIng] = await tx
          .insert(ingredients)
          .values({
            createdByUserId: dbUser.id,
            name,
            category,
            defaultUnit: 'serving',
            gramsPerUnit,
            servingLabel: `1 serving (${gramsPerUnit} g)`,
            caloriesPer100g: roundPrecise(Math.max(0, totals.calories * factor)),
            proteinPer100g: roundPrecise(Math.max(0, totals.protein * factor)),
            fatPer100g: roundPrecise(Math.max(0, totals.fat * factor)),
            totalCarbsPer100g,
            fiberPer100g,
            isGlobal: false,
            isShared: finalShared,
            isComposite: true,
            yieldServings: servings,
            instructions: [description, instructions].filter(Boolean).join('\n\n').slice(0, 4000),
          })
          .returning();

        await tx.insert(ingredientComponents).values(
          resolvedItems.map((r) => ({
            parentIngredientId: createdIng.id,
            componentIngredientId: r.ingredientId,
            quantity: r.quantity,
            unit: r.unit,
            grams: r.macros.grams,
          }))
        );

        return { saveAs: 'composite' as const, id: createdIng.id, createdIngredientCount };
      }

      const [createdMeal] = await tx
        .insert(meals)
        .values({
          userId: dbUser.id,
          name,
          description,
          instructions,
          imagePath,
          category,
          servings: Math.max(0.5, Math.min(20, servings)),
          isShared: finalShared,
          shareCode: generateShareCode(),
          totalCalories: totals.calories,
          totalProtein: totals.protein,
          totalFat: totals.fat,
          totalCarbs: totals.totalCarbs,
          totalFiber: totals.fiber,
          totalNetCarbs: totals.netCarbs,
        })
        .returning();

      await tx.insert(mealIngredients).values(
        resolvedItems.map((r) => ({
          mealId: createdMeal.id,
          ingredientId: r.ingredientId,
          quantity: r.quantity,
          unit: r.unit,
          grams: r.macros.grams,
        }))
      );

      return { saveAs: 'meal' as const, mealRow: createdMeal, createdIngredientCount };
    });

    logPm2(
      'INFO',
      'MEAL',
      `Imported external ${result.saveAs} recipe "${name}" by ${dbUser.email}`,
      { createdIngredientCount: result.createdIngredientCount }
    );

    if (result.saveAs === 'composite') {
      const hydratedIng = await hydrateIngredientForUser(result.id, dbUser);
      res.status(201).json({
        saveAs: 'composite',
        ingredient: hydratedIng,
        createdIngredientCount: result.createdIngredientCount,
      });
      return;
    }

    const [hydratedMeal] = await hydrateMeals([result.mealRow]);
    res.status(201).json({
      saveAs: 'meal',
      meal: hydratedMeal,
      createdIngredientCount: result.createdIngredientCount,
    });
  } catch (error) {
    console.error('Failed to commit imported recipe:', error);
    const message = error instanceof Error ? error.message : 'Unable to save imported recipe.';
    res.status(400).json({ error: message });
  }
});

// Per-user serving size preferences for meals & ingredients
apiRouter.get('/serving-preferences', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const runQuery = () =>
      db
        .select({
          id: userServingPreferences.id,
          mealId: userServingPreferences.mealId,
          ingredientId: userServingPreferences.ingredientId,
          quantity: userServingPreferences.quantity,
          unit: userServingPreferences.unit,
          updatedAt: userServingPreferences.updatedAt,
        })
        .from(userServingPreferences)
        .where(eq(userServingPreferences.userId, dbUser.id));

    let rows;
    try {
      rows = await runQuery();
    } catch (err) {
      if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
        rows = await runQuery();
      } else {
        throw err;
      }
    }

    res.json({ preferences: rows });
  } catch (error) {
    console.error('Failed to load serving preferences:', error);
    res.status(500).json({ error: 'Unable to load serving preferences.' });
  }
});

apiRouter.put('/serving-preferences', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const hasMeal = req.body?.mealId !== undefined && req.body?.mealId !== null && req.body?.mealId !== '';
    const hasIng =
      req.body?.ingredientId !== undefined &&
      req.body?.ingredientId !== null &&
      req.body?.ingredientId !== '';

    if (hasMeal === hasIng) {
      res.status(400).json({ error: 'Specify either a mealId or an ingredientId.' });
      return;
    }

    const quantity = Number(req.body?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 50000) {
      res.status(400).json({ error: 'Serving quantity must be between 0.01 and 50,000.' });
      return;
    }
    const cleanQty = Math.round(quantity * 100) / 100;

    const unit = normalizeQuantityUnit(req.body?.unit);
    if (!unit || !ALLOWED_INGREDIENT_UNITS.has(unit)) {
      res.status(400).json({ error: 'Select a valid serving unit (g, oz, tbsp, tsp, cup, L, piece, serving).' });
      return;
    }

    let mealId: number | null = null;
    let ingredientId: number | null = null;

    if (hasMeal) {
      const targetMealId = Number(req.body.mealId);
      if (!Number.isInteger(targetMealId) || targetMealId <= 0) {
        res.status(400).json({ error: 'Invalid meal ID.' });
        return;
      }
      const [meal] = await db
        .select({ id: meals.id })
        .from(meals)
        .where(
          and(
            eq(meals.id, targetMealId),
            or(eq(meals.userId, dbUser.id), eq(meals.isShared, true))
          )
        )
        .limit(1);
      if (!meal) {
        res.status(404).json({ error: 'Meal not found.' });
        return;
      }
      // If user picks a weight/volume unit for a meal, ensure the meal has weighted ingredients
      if (unit !== 'serving' && unit !== 'piece') {
        const weightRows = await db
          .select({ total: sql<number>`coalesce(sum(${mealIngredients.grams}), 0)::float` })
          .from(mealIngredients)
          .where(eq(mealIngredients.mealId, meal.id));
        const totalGrams = Number(weightRows[0]?.total ?? 0);
        if (totalGrams <= 0) {
          res.status(400).json({
            error: 'This meal has no weighted ingredients, so use servings instead of weight or volume.',
          });
          return;
        }
      }
      mealId = meal.id;
    } else {
      const targetIngId = Number(req.body.ingredientId);
      if (!Number.isInteger(targetIngId) || targetIngId <= 0) {
        res.status(400).json({ error: 'Invalid ingredient ID.' });
        return;
      }
      const [ing] = await db
        .select({ id: ingredients.id })
        .from(ingredients)
        .where(
          and(
            eq(ingredients.id, targetIngId),
            or(
              eq(ingredients.isShared, true),
              eq(ingredients.isGlobal, true),
              eq(ingredients.createdByUserId, dbUser.id)
            )
          )
        )
        .limit(1);
      if (!ing) {
        res.status(404).json({ error: 'Ingredient not found.' });
        return;
      }
      ingredientId = ing.id;
    }

    const upsertPref = async () => {
      const existing = await db
        .select({ id: userServingPreferences.id })
        .from(userServingPreferences)
        .where(
          mealId !== null
            ? and(
                eq(userServingPreferences.userId, dbUser.id),
                eq(userServingPreferences.mealId, mealId)
              )
            : and(
                eq(userServingPreferences.userId, dbUser.id),
                eq(userServingPreferences.ingredientId, ingredientId!)
              )
        )
        .limit(1);

      if (existing.length > 0) {
        const [updated] = await db
          .update(userServingPreferences)
          .set({ quantity: cleanQty, unit, updatedAt: new Date() })
          .where(eq(userServingPreferences.id, existing[0].id))
          .returning({
            id: userServingPreferences.id,
            mealId: userServingPreferences.mealId,
            ingredientId: userServingPreferences.ingredientId,
            quantity: userServingPreferences.quantity,
            unit: userServingPreferences.unit,
            updatedAt: userServingPreferences.updatedAt,
          });
        return updated;
      }

      const [inserted] = await db
        .insert(userServingPreferences)
        .values({
          userId: dbUser.id,
          mealId,
          ingredientId,
          quantity: cleanQty,
          unit,
          updatedAt: new Date(),
        })
        .returning({
          id: userServingPreferences.id,
          mealId: userServingPreferences.mealId,
          ingredientId: userServingPreferences.ingredientId,
          quantity: userServingPreferences.quantity,
          unit: userServingPreferences.unit,
          updatedAt: userServingPreferences.updatedAt,
        });
      return inserted;
    };

    let preference;
    try {
      preference = await upsertPref();
    } catch (err) {
      if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
        preference = await upsertPref();
      } else {
        throw err;
      }
    }

    res.json({ preference });
  } catch (error) {
    console.error('Failed to save serving preference:', error);
    res.status(500).json({ error: 'Unable to save serving preference.' });
  }
});

apiRouter.delete('/serving-preferences', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const rawMealId = req.query.mealId ?? req.body?.mealId;
    const rawIngId = req.query.ingredientId ?? req.body?.ingredientId;
    const hasMeal = rawMealId !== undefined && rawMealId !== null && rawMealId !== '';
    const hasIng = rawIngId !== undefined && rawIngId !== null && rawIngId !== '';

    if (hasMeal === hasIng) {
      res.status(400).json({ error: 'Specify either a mealId or an ingredientId to reset.' });
      return;
    }

    const cond = hasMeal
      ? and(
          eq(userServingPreferences.userId, dbUser.id),
          eq(userServingPreferences.mealId, Number(rawMealId))
        )
      : and(
          eq(userServingPreferences.userId, dbUser.id),
          eq(userServingPreferences.ingredientId, Number(rawIngId))
        );

    const runDelete = () => db.delete(userServingPreferences).where(cond);
    try {
      await runDelete();
    } catch (err) {
      if (isPermissionDeniedError(err) && (await tryGrantAppUserPrivileges())) {
        await runDelete();
      } else {
        throw err;
      }
    }

    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to reset serving preference:', error);
    res.status(500).json({ error: 'Unable to reset serving preference.' });
  }
});

apiRouter.get('/logs', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const dateParam =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getTodayIso();

    const rows = await db
      .select()
      .from(dailyLogs)
      .where(and(eq(dailyLogs.userId, dbUser.id), eq(dailyLogs.logDate, dateParam)))
      .orderBy(desc(dailyLogs.createdAt));

    const totals = rows.reduce(
      (acc, r) => ({
        calories: roundMacro(acc.calories + r.calories),
        protein: roundMacro(acc.protein + r.protein),
        fat: roundMacro(acc.fat + r.fat),
        totalCarbs: roundMacro(acc.totalCarbs + r.totalCarbs),
        fiber: roundMacro(acc.fiber + r.fiber),
        netCarbs: roundMacro(acc.netCarbs + r.netCarbs),
      }),
      { calories: 0, protein: 0, fat: 0, totalCarbs: 0, fiber: 0, netCarbs: 0 }
    );

    res.json({ date: dateParam, entries: rows, totals });
  } catch (error) {
    console.error('Failed to fetch daily logs:', error);
    res.status(500).json({ error: 'Unable to load daily logs.' });
  }
});

apiRouter.post('/logs', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const logDate =
      typeof req.body?.logDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.logDate)
        ? req.body.logDate
        : getTodayIso();
    const mealSlot = ['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(req.body?.mealSlot)
      ? String(req.body.mealSlot)
      : 'Lunch';
    const notes = String(req.body?.notes ?? '').trim().slice(0, 200);

    let entryName = '';
    let servings = Math.max(0.01, Math.min(100, Number(req.body?.servings) || 1));
    let mealId: number | null = null;
    let ingredientId: number | null = null;
    let calories = 0;
    let protein = 0;
    let fat = 0;
    let totalCarbs = 0;
    let fiber = 0;
    let netCarbs = 0;

    if (req.body?.mealId) {
      const targetMealId = Number(req.body.mealId);
      const [meal] = await db
        .select()
        .from(meals)
        .where(
          and(
            eq(meals.id, targetMealId),
            or(eq(meals.userId, dbUser.id), eq(meals.isShared, true))
          )
        )
        .limit(1);

      if (!meal) {
        res.status(404).json({ error: 'Selected meal not found.' });
        return;
      }

      const hasCustomUnit =
        req.body?.unit !== undefined &&
        req.body?.unit !== null &&
        String(req.body.unit).trim() !== '';
      const hasCustomQty =
        req.body?.quantity !== undefined &&
        req.body?.quantity !== null &&
        Number.isFinite(Number(req.body.quantity)) &&
        Number(req.body.quantity) > 0;

      if (hasCustomUnit && hasCustomQty) {
        const unit = normalizeQuantityUnit(req.body.unit);
        if (!unit || !ALLOWED_INGREDIENT_UNITS.has(unit)) {
          res.status(400).json({ error: 'Select a valid serving unit.' });
          return;
        }
        const quantity = Math.max(0.01, Math.min(50000, Number(req.body.quantity)));
        const weightRows = await db
          .select({ total: sql<number>`coalesce(sum(${mealIngredients.grams}), 0)::float` })
          .from(mealIngredients)
          .where(eq(mealIngredients.mealId, meal.id));
        const mealTotalGrams = Number(weightRows[0]?.total ?? 0);

        const macros = computeMealMacrosForQuantity(
          {
            calories: meal.totalCalories,
            protein: meal.totalProtein,
            fat: meal.totalFat,
            totalCarbs: meal.totalCarbs,
            fiber: meal.totalFiber,
            netCarbs: meal.totalNetCarbs,
          },
          mealTotalGrams,
          meal.servings,
          quantity,
          unit
        );
        if (!macros) {
          res.status(400).json({
            error: 'This meal has no weighted ingredients, so log it by servings instead.',
          });
          return;
        }

        mealId = meal.id;
        servings = quantity;
        entryName = `${meal.name} (${quantity} ${formatUnitLabel(unit, quantity)})`;
        calories = macros.calories;
        protein = macros.protein;
        fat = macros.fat;
        totalCarbs = macros.totalCarbs;
        fiber = macros.fiber;
        netCarbs = macros.netCarbs;
      } else {
        const ratio = servings / Math.max(0.5, meal.servings);
        mealId = meal.id;
        entryName = meal.name;
        calories = roundMacro(meal.totalCalories * ratio);
        protein = roundMacro(meal.totalProtein * ratio);
        fat = roundMacro(meal.totalFat * ratio);
        totalCarbs = roundMacro(meal.totalCarbs * ratio);
        fiber = roundMacro(meal.totalFiber * ratio);
        netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));
      }
    } else if (req.body?.ingredientId) {
      const targetIngId = Number(req.body.ingredientId);
      const [ing] = await db
        .select()
        .from(ingredients)
        .where(
          and(
            eq(ingredients.id, targetIngId),
            or(
              eq(ingredients.isShared, true),
              eq(ingredients.isGlobal, true),
              eq(ingredients.createdByUserId, dbUser.id)
            )
          )
        )
        .limit(1);

      if (!ing) {
        res.status(404).json({ error: 'Selected ingredient not found.' });
        return;
      }

      const quantity = Math.max(0.01, Math.min(50000, Number(req.body?.quantity) || 1));
      const unit = normalizeQuantityUnit(req.body?.unit) ?? normalizeQuantityUnit(ing.defaultUnit) ?? 'g';
      const macros = computeIngredientMacros(ing, quantity, unit);
      ingredientId = ing.id;
      servings = quantity;
      entryName = `${ing.name} (${quantity} ${formatUnitLabel(unit, quantity)})`;
      calories = macros.calories;
      protein = macros.protein;
      fat = macros.fat;
      totalCarbs = macros.totalCarbs;
      fiber = macros.fiber;
      netCarbs = macros.netCarbs;
    } else {
      entryName = String(req.body?.entryName ?? '').trim().slice(0, 90);
      if (!entryName) {
        res.status(400).json({ error: 'Select a meal, ingredient, or enter a food name.' });
        return;
      }
      calories = roundMacro(Math.max(0, Number(req.body?.calories) || 0));
      protein = roundMacro(Math.max(0, Number(req.body?.protein) || 0));
      fat = roundMacro(Math.max(0, Number(req.body?.fat) || 0));
      totalCarbs = roundMacro(Math.max(0, Number(req.body?.totalCarbs) || 0));
      fiber = roundMacro(Math.max(0, Math.min(totalCarbs, Number(req.body?.fiber) || 0)));
      netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));
    }

    const [created] = await db
      .insert(dailyLogs)
      .values({
        userId: dbUser.id,
        logDate,
        mealSlot,
        mealId,
        ingredientId,
        entryName,
        servings,
        calories,
        protein,
        fat,
        totalCarbs,
        fiber,
        netCarbs,
        notes,
      })
      .returning();

    logPm2('INFO', 'LOG', `Logged "${entryName}" for ${dbUser.email} on ${logDate}`, {
      netCarbs,
      calories,
      mealSlot,
    });

    res.status(201).json({ entry: created });
  } catch (error) {
    console.error('Failed to create daily log:', error);
    res.status(500).json({ error: 'Unable to log entry.' });
  }
});

apiRouter.patch('/logs/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const logId = Number(req.params.id);
    if (!Number.isInteger(logId) || logId <= 0) {
      res.status(400).json({ error: 'Invalid log ID.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(dailyLogs)
      .where(and(eq(dailyLogs.id, logId), eq(dailyLogs.userId, dbUser.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Log entry not found.' });
      return;
    }

    const rawDate = req.body?.logDate;
    let nextLogDate = existing.logDate;
    if (rawDate !== undefined) {
      if (typeof rawDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        res.status(400).json({ error: 'Target date must be in YYYY-MM-DD format.' });
        return;
      }
      const parsedDate = new Date(`${rawDate}T12:00:00Z`);
      if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== rawDate) {
        res.status(400).json({ error: 'Invalid target calendar date.' });
        return;
      }
      nextLogDate = rawDate;
    }

    const rawSlot = req.body?.mealSlot;
    let nextMealSlot = existing.mealSlot;
    if (rawSlot !== undefined) {
      if (!['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(String(rawSlot))) {
        res.status(400).json({ error: 'Invalid meal slot.' });
        return;
      }
      nextMealSlot = String(rawSlot);
    }

    let nextEntryName = existing.entryName;
    if (req.body?.entryName !== undefined) {
      const cleanName = String(req.body.entryName).trim().slice(0, 90);
      if (!cleanName) {
        res.status(400).json({ error: 'Food name cannot be empty.' });
        return;
      }
      nextEntryName = cleanName;
    }

    let nextServings = existing.servings;
    if (req.body?.servings !== undefined) {
      const parsedServings = Number(req.body.servings);
      if (!Number.isFinite(parsedServings) || parsedServings <= 0) {
        res.status(400).json({ error: 'Servings must be greater than 0.' });
        return;
      }
      nextServings = Math.max(0.01, Math.min(100, roundMacro(parsedServings)));
    }

    const parseNonNegativeMacro = (raw: unknown, label: string): number | null => {
      const val = Number(raw);
      if (!Number.isFinite(val) || val < 0) {
        res.status(400).json({ error: `${label} must be 0 or greater.` });
        return null;
      }
      return roundMacro(val);
    };

    let nextCalories = existing.calories;
    if (req.body?.calories !== undefined) {
      const val = parseNonNegativeMacro(req.body.calories, 'Calories');
      if (val === null) return;
      nextCalories = val;
    }

    let nextProtein = existing.protein;
    if (req.body?.protein !== undefined) {
      const val = parseNonNegativeMacro(req.body.protein, 'Protein');
      if (val === null) return;
      nextProtein = val;
    }

    let nextFat = existing.fat;
    if (req.body?.fat !== undefined) {
      const val = parseNonNegativeMacro(req.body.fat, 'Fat');
      if (val === null) return;
      nextFat = val;
    }

    let nextTotalCarbs = existing.totalCarbs;
    if (req.body?.totalCarbs !== undefined) {
      const val = parseNonNegativeMacro(req.body.totalCarbs, 'Total carbs');
      if (val === null) return;
      nextTotalCarbs = val;
    }

    let nextFiber = existing.fiber;
    if (req.body?.fiber !== undefined) {
      const val = parseNonNegativeMacro(req.body.fiber, 'Fiber');
      if (val === null) return;
      nextFiber = val;
    }

    nextFiber = roundMacro(Math.max(0, Math.min(nextTotalCarbs, nextFiber)));
    const nextNetCarbs = roundMacro(Math.max(0, nextTotalCarbs - nextFiber));

    const nextNotes =
      req.body?.notes !== undefined
        ? String(req.body.notes ?? '').trim().slice(0, 200)
        : existing.notes;

    const [updated] = await db
      .update(dailyLogs)
      .set({
        logDate: nextLogDate,
        mealSlot: nextMealSlot,
        entryName: nextEntryName,
        servings: nextServings,
        calories: nextCalories,
        protein: nextProtein,
        fat: nextFat,
        totalCarbs: nextTotalCarbs,
        fiber: nextFiber,
        netCarbs: nextNetCarbs,
        notes: nextNotes,
      })
      .where(and(eq(dailyLogs.id, logId), eq(dailyLogs.userId, dbUser.id)))
      .returning();

    logPm2(
      'INFO',
      'LOG',
      `Updated log entry "${updated.entryName}" for ${dbUser.email} on ${updated.logDate} (${updated.mealSlot})`,
      {
        netCarbs: updated.netCarbs,
        calories: updated.calories,
      }
    );
    res.json({ entry: updated });
  } catch (error) {
    console.error('Failed to update daily log:', error);
    res.status(500).json({ error: 'Unable to update log entry.' });
  }
});

apiRouter.delete('/logs/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const logId = Number(req.params.id);
    if (!Number.isInteger(logId) || logId <= 0) {
      res.status(400).json({ error: 'Invalid log ID.' });
      return;
    }

    const [deleted] = await db
      .delete(dailyLogs)
      .where(and(eq(dailyLogs.id, logId), eq(dailyLogs.userId, dbUser.id)))
      .returning();

    if (!deleted) {
      res.status(404).json({ error: 'Log entry not found.' });
      return;
    }

    logPm2('INFO', 'LOG', `Deleted log entry "${deleted.entryName}" for ${dbUser.email}`);
    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete daily log:', error);
    res.status(500).json({ error: 'Unable to delete log entry.' });
  }
});

apiRouter.get('/analytics', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const requestedDays = Number(req.query.days) || 14;
    const days = [7, 14, 30].includes(requestedDays) ? requestedDays : 14;
    const today = getTodayIso();
    const startDate = shiftDateIso(today, -(days - 1));

    const [goal] = await db
      .select()
      .from(macroGoals)
      .where(eq(macroGoals.userId, dbUser.id))
      .limit(1);

    const netCarbsGoal = goal?.netCarbsGoal ?? 25;
    const caloriesGoal = goal?.caloriesGoal ?? 1750;
    const goalStrategy = goal?.goalStrategy ?? 'carb_control';

    const logs = await db
      .select()
      .from(dailyLogs)
      .where(and(eq(dailyLogs.userId, dbUser.id), gte(dailyLogs.logDate, startDate)));

    const byDate = new Map<
      string,
      {
        netCarbs: number;
        totalCarbs: number;
        fiber: number;
        protein: number;
        fat: number;
        calories: number;
        count: number;
      }
    >();

    for (const row of logs) {
      const cur = byDate.get(row.logDate) ?? {
        netCarbs: 0,
        totalCarbs: 0,
        fiber: 0,
        protein: 0,
        fat: 0,
        calories: 0,
        count: 0,
      };
      cur.netCarbs = roundMacro(cur.netCarbs + row.netCarbs);
      cur.totalCarbs = roundMacro(cur.totalCarbs + row.totalCarbs);
      cur.fiber = roundMacro(cur.fiber + row.fiber);
      cur.protein = roundMacro(cur.protein + row.protein);
      cur.fat = roundMacro(cur.fat + row.fat);
      cur.calories = roundMacro(cur.calories + row.calories);
      cur.count += 1;
      byDate.set(row.logDate, cur);
    }

    const dailySeries = [];
    for (let i = 0; i < days; i++) {
      const date = shiftDateIso(startDate, i);
      const agg = byDate.get(date);
      const hasLogs = (agg?.count ?? 0) > 0;
      const withinCarbGoal = hasLogs && (agg?.netCarbs ?? 0) <= netCarbsGoal;
      const withinCalorieGoal = hasLogs && (agg?.calories ?? 0) <= caloriesGoal;
      dailySeries.push({
        date,
        netCarbs: agg?.netCarbs ?? 0,
        totalCarbs: agg?.totalCarbs ?? 0,
        fiber: agg?.fiber ?? 0,
        protein: agg?.protein ?? 0,
        fat: agg?.fat ?? 0,
        calories: agg?.calories ?? 0,
        entryCount: agg?.count ?? 0,
        hasLogs,
        withinCarbGoal,
        withinCalorieGoal,
      });
    }

    const loggedDays = dailySeries.filter((d) => d.hasLogs);
    const loggedDaysCount = loggedDays.length;
    const isCalorieFocus = goalStrategy === 'calorie_control';
    const daysOnTarget = loggedDays.filter((d) =>
      isCalorieFocus ? d.withinCalorieGoal : d.withinCarbGoal
    ).length;
    const adherenceRate =
      loggedDaysCount > 0 ? Math.round((daysOnTarget / loggedDaysCount) * 100) : 0;

    const avgNetCarbs =
      loggedDaysCount > 0
        ? roundMacro(loggedDays.reduce((s, d) => s + d.netCarbs, 0) / loggedDaysCount)
        : 0;
    const avgCalories =
      loggedDaysCount > 0
        ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / loggedDaysCount)
        : 0;
    const avgProtein =
      loggedDaysCount > 0
        ? roundMacro(loggedDays.reduce((s, d) => s + d.protein, 0) / loggedDaysCount)
        : 0;
    const avgFat =
      loggedDaysCount > 0
        ? roundMacro(loggedDays.reduce((s, d) => s + d.fat, 0) / loggedDaysCount)
        : 0;

    let streakDays = 0;
    const todayAgg = byDate.get(today);
    const streakStartOffset = todayAgg ? 0 : 1;
    for (let offset = streakStartOffset; offset < days; offset++) {
      const d = shiftDateIso(today, -offset);
      const agg = byDate.get(d);
      const hitGoal = isCalorieFocus
        ? Boolean(agg && agg.count > 0 && agg.calories <= caloriesGoal)
        : Boolean(agg && agg.count > 0 && agg.netCarbs <= netCarbsGoal);
      if (hitGoal) {
        streakDays += 1;
      } else {
        break;
      }
    }

    const totalProteinKcal = loggedDays.reduce((s, d) => s + d.protein * 4, 0);
    const totalFatKcal = loggedDays.reduce((s, d) => s + d.fat * 9, 0);
    const totalCarbKcal = loggedDays.reduce((s, d) => s + d.netCarbs * 4, 0);
    const totalMacroKcal = totalProteinKcal + totalFatKcal + totalCarbKcal;

    const macroEnergySplit =
      totalMacroKcal > 0
        ? {
            fatPct: Math.round((totalFatKcal / totalMacroKcal) * 100),
            proteinPct: Math.round((totalProteinKcal / totalMacroKcal) * 100),
            carbPct: Math.max(
              0,
              100 -
                Math.round((totalFatKcal / totalMacroKcal) * 100) -
                Math.round((totalProteinKcal / totalMacroKcal) * 100)
            ),
          }
        : { fatPct: 0, proteinPct: 0, carbPct: 0 };

    const itemCounts = new Map<string, { name: string; count: number; avgNetCarbs: number }>();
    for (const row of logs) {
      const existing = itemCounts.get(row.entryName);
      if (existing) {
        existing.count += 1;
        existing.avgNetCarbs = roundMacro(
          (existing.avgNetCarbs * (existing.count - 1) + row.netCarbs) / existing.count
        );
      } else {
        itemCounts.set(row.entryName, {
          name: row.entryName,
          count: 1,
          avgNetCarbs: row.netCarbs,
        });
      }
    }
    const topFoods = [...itemCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    res.json({
      days,
      netCarbsGoal,
      caloriesGoal,
      goalStrategy,
      summary: {
        streakDays,
        loggedDaysCount,
        daysOnTarget,
        adherenceRate,
        avgNetCarbs,
        avgCalories,
        avgProtein,
        avgFat,
        macroEnergySplit,
      },
      dailySeries,
      topFoods,
    });
  } catch (error) {
    console.error('Failed to compute analytics:', error);
    res.status(500).json({ error: 'Unable to compute analytics.' });
  }
});

// ============================================================================
// Saved Quick Items (Reusable Non-Meal Foods + Nutrition Label AI Parser)
// ============================================================================

function generateQuickItemShareCode(): string {
  return `QI-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function isCommunitySharingAllowed(): Promise<boolean> {
  const policyRows = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'app_policy'))
    .limit(1);
  if (policyRows.length === 0) return true;
  try {
    const parsed = JSON.parse(policyRows[0].valueJson);
    return parsed.allowCommunitySharing !== false;
  } catch {
    return true;
  }
}

apiRouter.get('/quick-items', async (req: AuthRequest, res) => {
  const dbUser = req.dbUser!;
  const runQuery = () =>
    db
      .select()
      .from(quickItems)
      .where(eq(quickItems.userId, dbUser.id))
      .orderBy(asc(quickItems.name));

  try {
    const items = await runQuery();
    res.json({ quickItems: items });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const granted = await tryGrantAppUserPrivileges();
      if (granted) {
        const items = await runQuery();
        res.json({ quickItems: items });
        return;
      }
      const appUser = process.env['SQL_USER'] || 'snapcarb';
      res.status(500).json({
        error: `Database user "${appUser}" lacks permissions on table "quick_items". Run "npm run db:grant" as a PostgreSQL admin.`,
      });
      return;
    }
    console.error('Failed to fetch quick items:', error);
    res.status(500).json({ error: 'Unable to load quick items.' });
  }
});

apiRouter.get('/quick-items/shared', async (_req: AuthRequest, res) => {
  const runQuery = () =>
    db
      .select({
        id: quickItems.id,
        userId: quickItems.userId,
        authorName: users.displayName,
        name: quickItems.name,
        servingNote: quickItems.servingNote,
        calories: quickItems.calories,
        protein: quickItems.protein,
        fat: quickItems.fat,
        totalCarbs: quickItems.totalCarbs,
        fiber: quickItems.fiber,
        netCarbs: quickItems.netCarbs,
        isShared: quickItems.isShared,
        shareCode: quickItems.shareCode,
        cloneCount: quickItems.cloneCount,
        createdAt: quickItems.createdAt,
        updatedAt: quickItems.updatedAt,
      })
      .from(quickItems)
      .innerJoin(users, eq(quickItems.userId, users.id))
      .where(eq(quickItems.isShared, true))
      .orderBy(desc(quickItems.cloneCount), asc(quickItems.name));

  try {
    const items = await runQuery();
    res.json({ quickItems: items });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const granted = await tryGrantAppUserPrivileges();
      if (granted) {
        const items = await runQuery();
        res.json({ quickItems: items });
        return;
      }
    }
    console.error('Failed to fetch shared quick items:', error);
    res.status(500).json({ error: 'Unable to load shared quick items.' });
  }
});

apiRouter.get('/quick-items/share-lookup/:code', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const code = String(req.params.code ?? '').trim().toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'Share code is required.' });
      return;
    }

    const rows = await db
      .select({
        id: quickItems.id,
        userId: quickItems.userId,
        authorName: users.displayName,
        name: quickItems.name,
        servingNote: quickItems.servingNote,
        calories: quickItems.calories,
        protein: quickItems.protein,
        fat: quickItems.fat,
        totalCarbs: quickItems.totalCarbs,
        fiber: quickItems.fiber,
        netCarbs: quickItems.netCarbs,
        isShared: quickItems.isShared,
        shareCode: quickItems.shareCode,
        cloneCount: quickItems.cloneCount,
        createdAt: quickItems.createdAt,
        updatedAt: quickItems.updatedAt,
      })
      .from(quickItems)
      .innerJoin(users, eq(quickItems.userId, users.id))
      .where(
        and(
          eq(quickItems.shareCode, code),
          or(eq(quickItems.isShared, true), eq(quickItems.userId, dbUser.id))
        )
      )
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Shared quick entry not found for that code.' });
      return;
    }

    res.json({ quickItem: rows[0] });
  } catch (error) {
    console.error('Failed to look up quick item share code:', error);
    res.status(500).json({ error: 'Unable to look up shared quick entry.' });
  }
});

apiRouter.post('/quick-items', async (req: AuthRequest, res) => {
  const dbUser = req.dbUser!;
  const name = String(req.body?.name ?? '').trim().slice(0, 90);
  if (!name) {
    res.status(400).json({ error: 'Item name is required.' });
    return;
  }
  const wantShared = Boolean(req.body?.isShared);
  if (wantShared && !(await isCommunitySharingAllowed())) {
    res.status(403).json({ error: 'Community sharing is currently disabled by an administrator.' });
    return;
  }

  const servingNote = String(req.body?.servingNote ?? '1 serving').trim().slice(0, 60) || '1 serving';
  const calories = roundMacro(Math.max(0, Number(req.body?.calories) || 0));
  const protein = roundMacro(Math.max(0, Number(req.body?.protein) || 0));
  const fat = roundMacro(Math.max(0, Number(req.body?.fat) || 0));
  const totalCarbs = roundMacro(Math.max(0, Number(req.body?.totalCarbs) || 0));
  const fiber = roundMacro(Math.max(0, Math.min(totalCarbs, Number(req.body?.fiber) || 0)));
  const netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));

  const runInsert = async () => {
    const [created] = await db
      .insert(quickItems)
      .values({
        userId: dbUser.id,
        name,
        servingNote,
        calories,
        protein,
        fat,
        totalCarbs,
        fiber,
        netCarbs,
        isShared: wantShared,
        shareCode: generateQuickItemShareCode(),
        cloneCount: 0,
      })
      .returning();
    return created;
  };

  try {
    const created = await runInsert();
    logPm2('INFO', 'LOG', `Quick item saved by ${dbUser.email}: "${name}" (shared=${wantShared})`);
    res.status(201).json({ quickItem: created });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const granted = await tryGrantAppUserPrivileges();
      if (granted) {
        const created = await runInsert();
        logPm2('INFO', 'LOG', `Quick item saved by ${dbUser.email}: "${name}"`);
        res.status(201).json({ quickItem: created });
        return;
      }
      const appUser = process.env['SQL_USER'] || 'snapcarb';
      res.status(500).json({
        error: `Database user "${appUser}" lacks permissions on table "quick_items". Run "npm run db:grant" as a PostgreSQL admin.`,
      });
      return;
    }
    console.error('Failed to save quick item:', error);
    res.status(500).json({ error: 'Unable to save quick item.' });
  }
});

apiRouter.put('/quick-items/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid quick item ID.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(quickItems)
      .where(and(eq(quickItems.id, id), eq(quickItems.userId, dbUser.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Quick item not found.' });
      return;
    }

    const name = String(req.body?.name ?? '').trim().slice(0, 90);
    if (!name) {
      res.status(400).json({ error: 'Item name is required.' });
      return;
    }

    const nextShared =
      typeof req.body?.isShared === 'boolean' ? req.body.isShared : existing.isShared;
    if (nextShared && !(await isCommunitySharingAllowed())) {
      res.status(403).json({ error: 'Community sharing is currently disabled by an administrator.' });
      return;
    }

    const servingNote = String(req.body?.servingNote ?? '1 serving').trim().slice(0, 60) || '1 serving';
    const calories = roundMacro(Math.max(0, Number(req.body?.calories) || 0));
    const protein = roundMacro(Math.max(0, Number(req.body?.protein) || 0));
    const fat = roundMacro(Math.max(0, Number(req.body?.fat) || 0));
    const totalCarbs = roundMacro(Math.max(0, Number(req.body?.totalCarbs) || 0));
    const fiber = roundMacro(Math.max(0, Math.min(totalCarbs, Number(req.body?.fiber) || 0)));
    const netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));

    const [updated] = await db
      .update(quickItems)
      .set({
        name,
        servingNote,
        calories,
        protein,
        fat,
        totalCarbs,
        fiber,
        netCarbs,
        isShared: nextShared,
        shareCode: existing.shareCode || generateQuickItemShareCode(),
        updatedAt: new Date(),
      })
      .where(and(eq(quickItems.id, id), eq(quickItems.userId, dbUser.id)))
      .returning();

    res.json({ quickItem: updated });
  } catch (error) {
    console.error('Failed to update quick item:', error);
    res.status(500).json({ error: 'Unable to update quick item.' });
  }
});

apiRouter.patch('/quick-items/:id/share', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid quick item ID.' });
      return;
    }

    const nextShared = Boolean(req.body?.isShared);
    if (nextShared && !(await isCommunitySharingAllowed())) {
      res.status(403).json({ error: 'Community sharing is currently disabled by an administrator.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(quickItems)
      .where(and(eq(quickItems.id, id), eq(quickItems.userId, dbUser.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Quick item not found.' });
      return;
    }

    const [updated] = await db
      .update(quickItems)
      .set({
        isShared: nextShared,
        shareCode: existing.shareCode || generateQuickItemShareCode(),
        updatedAt: new Date(),
      })
      .where(and(eq(quickItems.id, id), eq(quickItems.userId, dbUser.id)))
      .returning();

    logPm2('INFO', 'LOG', `Quick item share toggled (${updated.isShared}) by ${dbUser.email}: "${updated.name}"`, {
      quickItemId: id,
      shareCode: updated.shareCode,
    });
    res.json({ quickItem: updated });
  } catch (error) {
    console.error('Failed to toggle quick item sharing:', error);
    res.status(500).json({ error: 'Unable to update sharing status.' });
  }
});

apiRouter.post('/quick-items/:id/clone', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const sourceId = Number(req.params.id);
    if (!Number.isInteger(sourceId) || sourceId <= 0) {
      res.status(400).json({ error: 'Invalid quick item ID.' });
      return;
    }

    const [source] = await db
      .select()
      .from(quickItems)
      .where(and(eq(quickItems.id, sourceId), eq(quickItems.isShared, true)))
      .limit(1);

    if (!source) {
      res.status(404).json({ error: 'Shared quick entry not found.' });
      return;
    }

    const [cloned] = await db
      .insert(quickItems)
      .values({
        userId: dbUser.id,
        name: source.name,
        servingNote: source.servingNote,
        calories: source.calories,
        protein: source.protein,
        fat: source.fat,
        totalCarbs: source.totalCarbs,
        fiber: source.fiber,
        netCarbs: source.netCarbs,
        isShared: false,
        shareCode: generateQuickItemShareCode(),
        cloneCount: 0,
      })
      .returning();

    await db
      .update(quickItems)
      .set({ cloneCount: sql`${quickItems.cloneCount} + 1` })
      .where(eq(quickItems.id, source.id));

    logPm2('INFO', 'LOG', `User ${dbUser.email} cloned shared quick item "${source.name}"`, {
      sourceId: source.id,
      newQuickItemId: cloned.id,
    });

    res.status(201).json({ quickItem: cloned });
  } catch (error) {
    console.error('Failed to clone quick item:', error);
    res.status(500).json({ error: 'Unable to clone quick entry.' });
  }
});

apiRouter.delete('/quick-items/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid quick item ID.' });
      return;
    }

    const [deleted] = await db
      .delete(quickItems)
      .where(and(eq(quickItems.id, id), eq(quickItems.userId, dbUser.id)))
      .returning();

    if (!deleted) {
      res.status(404).json({ error: 'Quick item not found.' });
      return;
    }

    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete quick item:', error);
    res.status(500).json({ error: 'Unable to delete quick item.' });
  }
});

apiRouter.post('/quick-items/parse-label', handleParseNutritionLabel);

// ============================================================================
// Body Weight & BMI Progress Tracking
// ============================================================================

apiRouter.get('/weight-logs', async (req: AuthRequest, res) => {
  const dbUser = req.dbUser!;
  const runQuery = () =>
    db
      .select()
      .from(weightLogs)
      .where(eq(weightLogs.userId, dbUser.id))
      .orderBy(asc(weightLogs.logDate), asc(weightLogs.createdAt));

  try {
    const rows = await runQuery();
    res.json({ weightLogs: rows });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const granted = await tryGrantAppUserPrivileges();
      if (granted) {
        const rows = await runQuery();
        res.json({ weightLogs: rows });
        return;
      }
      const appUser = process.env['SQL_USER'] || 'snapcarb';
      res.status(500).json({
        error: `Database user "${appUser}" lacks permissions on table "weight_logs". Run "npm run db:grant" as a PostgreSQL admin.`,
      });
      return;
    }
    console.error('Failed to fetch weight logs:', error);
    res.status(500).json({ error: 'Unable to load weight progress.' });
  }
});

apiRouter.post('/weight-logs', async (req: AuthRequest, res) => {
  const dbUser = req.dbUser!;
  const logDate =
    typeof req.body?.logDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.logDate)
      ? req.body.logDate
      : getTodayIso();
  const weightKg = Number(req.body?.weightKg);
  if (!Number.isFinite(weightKg) || weightKg < 20 || weightKg > 450) {
    res.status(400).json({ error: 'Enter a valid weight.' });
    return;
  }

  const runInsert = async () => {
    const [goal] = await db
      .select()
      .from(macroGoals)
      .where(eq(macroGoals.userId, dbUser.id))
      .limit(1);

    const heightCm = Number(req.body?.heightCm) || goal?.heightCm || 0;
    const bmiObj = heightCm > 0 ? calculateBmi(weightKg, heightCm) : null;
    const notes = String(req.body?.notes ?? '').trim().slice(0, 160);

    const [created] = await db
      .insert(weightLogs)
      .values({
        userId: dbUser.id,
        logDate,
        weightKg: roundMetric(weightKg, 2),
        bmi: bmiObj ? bmiObj.bmi : null,
        notes,
      })
      .returning();
    return created;
  };

  try {
    const created = await runInsert();
    logPm2('INFO', 'GOAL', `Weight logged by ${dbUser.email} on ${logDate}: ${created.weightKg}kg`);
    res.status(201).json({ weightLog: created });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const granted = await tryGrantAppUserPrivileges();
      if (granted) {
        const created = await runInsert();
        logPm2('INFO', 'GOAL', `Weight logged by ${dbUser.email} on ${logDate}: ${created.weightKg}kg`);
        res.status(201).json({ weightLog: created });
        return;
      }
      const appUser = process.env['SQL_USER'] || 'snapcarb';
      res.status(500).json({
        error: `Database user "${appUser}" lacks permissions on table "weight_logs". Run "npm run db:grant" as a PostgreSQL admin.`,
      });
      return;
    }
    console.error('Failed to save weight log:', error);
    res.status(500).json({ error: 'Unable to save weight entry.' });
  }
});

apiRouter.delete('/weight-logs/:id', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid weight log ID.' });
      return;
    }

    const [deleted] = await db
      .delete(weightLogs)
      .where(and(eq(weightLogs.id, id), eq(weightLogs.userId, dbUser.id)))
      .returning();

    if (!deleted) {
      res.status(404).json({ error: 'Weight entry not found.' });
      return;
    }

    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete weight log:', error);
    res.status(500).json({ error: 'Unable to delete weight entry.' });
  }
});
