import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  ingredients,
  mealIngredients,
  meals,
  passwordResetTokens,
  quickItems,
  systemSettings,
  users,
  weightLogs,
} from './schema.ts';
import { computeIngredientMacros, sumMacros } from '../lib/macros.ts';
import { logPm2 } from '../lib/logger.ts';
import { DEFAULT_LOCAL_VPN_CIDRS } from '../lib/networkGuard.ts';
import { isPermissionDeniedError, tryGrantAppUserPrivileges } from './permissions.ts';

let seedPromise: Promise<void> | null = null;

const STARTER_INGREDIENTS = [
  { name: 'Hass Avocado', category: 'Healthy Fats', defaultUnit: 'piece', gramsPerUnit: 150, caloriesPer100g: 160, proteinPer100g: 2.0, fatPer100g: 14.7, totalCarbsPer100g: 8.5, fiberPer100g: 6.7 },
  { name: 'Pasture-Raised Egg', category: 'Dairy & Eggs', defaultUnit: 'piece', gramsPerUnit: 50, caloriesPer100g: 143, proteinPer100g: 12.6, fatPer100g: 9.5, totalCarbsPer100g: 0.7, fiberPer100g: 0 },
  { name: 'Wild Atlantic Salmon', category: 'Protein', defaultUnit: 'oz', gramsPerUnit: 28.35, caloriesPer100g: 208, proteinPer100g: 20.4, fatPer100g: 13.4, totalCarbsPer100g: 0, fiberPer100g: 0 },
  { name: 'Ribeye Steak', category: 'Protein', defaultUnit: 'oz', gramsPerUnit: 28.35, caloriesPer100g: 291, proteinPer100g: 24.0, fatPer100g: 21.0, totalCarbsPer100g: 0, fiberPer100g: 0 },
  { name: 'Chicken Thigh (Skin-On)', category: 'Protein', defaultUnit: 'oz', gramsPerUnit: 28.35, caloriesPer100g: 229, proteinPer100g: 24.0, fatPer100g: 14.2, totalCarbsPer100g: 0, fiberPer100g: 0 },
  { name: 'Crisp Bacon', category: 'Protein', defaultUnit: 'piece', gramsPerUnit: 12, caloriesPer100g: 541, proteinPer100g: 37.0, fatPer100g: 42.0, totalCarbsPer100g: 1.4, fiberPer100g: 0 },
  { name: 'Extra Virgin Olive Oil', category: 'Pantry & Oils', defaultUnit: 'tbsp', gramsPerUnit: 15, caloriesPer100g: 884, proteinPer100g: 0, fatPer100g: 100.0, totalCarbsPer100g: 0, fiberPer100g: 0 },
  { name: 'Grass-Fed Butter', category: 'Healthy Fats', defaultUnit: 'tbsp', gramsPerUnit: 14, caloriesPer100g: 717, proteinPer100g: 0.9, fatPer100g: 81.1, totalCarbsPer100g: 0.1, fiberPer100g: 0 },
  { name: 'Virgin Coconut Oil', category: 'Pantry & Oils', defaultUnit: 'tbsp', gramsPerUnit: 14, caloriesPer100g: 862, proteinPer100g: 0, fatPer100g: 100.0, totalCarbsPer100g: 0, fiberPer100g: 0 },
  { name: 'Baby Spinach', category: 'Low-Carb Veggies', defaultUnit: 'cup', gramsPerUnit: 30, caloriesPer100g: 23, proteinPer100g: 2.9, fatPer100g: 0.4, totalCarbsPer100g: 3.6, fiberPer100g: 2.2 },
  { name: 'Broccoli Florets', category: 'Low-Carb Veggies', defaultUnit: 'cup', gramsPerUnit: 90, caloriesPer100g: 34, proteinPer100g: 2.8, fatPer100g: 0.4, totalCarbsPer100g: 6.6, fiberPer100g: 2.6 },
  { name: 'Riced Cauliflower', category: 'Low-Carb Veggies', defaultUnit: 'cup', gramsPerUnit: 107, caloriesPer100g: 25, proteinPer100g: 1.9, fatPer100g: 0.3, totalCarbsPer100g: 5.0, fiberPer100g: 2.0 },
  { name: 'Zucchini Noodles', category: 'Low-Carb Veggies', defaultUnit: 'cup', gramsPerUnit: 120, caloriesPer100g: 17, proteinPer100g: 1.2, fatPer100g: 0.3, totalCarbsPer100g: 3.1, fiberPer100g: 1.0 },
  { name: 'Asparagus Spears', category: 'Low-Carb Veggies', defaultUnit: 'g', gramsPerUnit: 1, caloriesPer100g: 20, proteinPer100g: 2.2, fatPer100g: 0.1, totalCarbsPer100g: 3.9, fiberPer100g: 2.1 },
  { name: 'Sharp Cheddar Cheese', category: 'Dairy & Eggs', defaultUnit: 'oz', gramsPerUnit: 28.35, caloriesPer100g: 403, proteinPer100g: 24.9, fatPer100g: 33.1, totalCarbsPer100g: 1.3, fiberPer100g: 0 },
  { name: 'Cream Cheese', category: 'Dairy & Eggs', defaultUnit: 'oz', gramsPerUnit: 28.35, caloriesPer100g: 342, proteinPer100g: 5.9, fatPer100g: 34.2, totalCarbsPer100g: 4.1, fiberPer100g: 0 },
  { name: 'Full-Fat Greek Yogurt', category: 'Dairy & Eggs', defaultUnit: 'g', gramsPerUnit: 1, caloriesPer100g: 97, proteinPer100g: 9.0, fatPer100g: 5.0, totalCarbsPer100g: 4.0, fiberPer100g: 0 },
  { name: 'Heavy Whipping Cream', category: 'Dairy & Eggs', defaultUnit: 'tbsp', gramsPerUnit: 15, caloriesPer100g: 340, proteinPer100g: 2.8, fatPer100g: 36.1, totalCarbsPer100g: 2.8, fiberPer100g: 0 },
  { name: 'Chia Seeds', category: 'Nuts & Seeds', defaultUnit: 'tbsp', gramsPerUnit: 12, caloriesPer100g: 486, proteinPer100g: 16.5, fatPer100g: 30.7, totalCarbsPer100g: 42.1, fiberPer100g: 34.4 },
  { name: 'Blanched Almond Flour', category: 'Nuts & Seeds', defaultUnit: 'cup', gramsPerUnit: 112, caloriesPer100g: 571, proteinPer100g: 21.4, fatPer100g: 50.0, totalCarbsPer100g: 21.4, fiberPer100g: 10.7 },
  { name: 'Raw Walnuts', category: 'Nuts & Seeds', defaultUnit: 'oz', gramsPerUnit: 28.35, caloriesPer100g: 654, proteinPer100g: 15.2, fatPer100g: 65.2, totalCarbsPer100g: 13.7, fiberPer100g: 6.7 },
  { name: 'Unsweetened Almond Milk', category: 'Pantry & Oils', defaultUnit: 'cup', gramsPerUnit: 240, caloriesPer100g: 13, proteinPer100g: 0.4, fatPer100g: 1.1, totalCarbsPer100g: 0.6, fiberPer100g: 0.3 },
  { name: 'Fresh Raspberries', category: 'Berries', defaultUnit: 'g', gramsPerUnit: 1, caloriesPer100g: 52, proteinPer100g: 1.2, fatPer100g: 0.7, totalCarbsPer100g: 11.9, fiberPer100g: 6.5 },
  { name: 'Unsweetened Coconut Flakes', category: 'Nuts & Seeds', defaultUnit: 'tbsp', gramsPerUnit: 7, caloriesPer100g: 660, proteinPer100g: 6.9, fatPer100g: 64.5, totalCarbsPer100g: 23.7, fiberPer100g: 16.3 },
];

export async function ensureSeedData(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      try {
        await runSeed();
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          const granted = await tryGrantAppUserPrivileges();
          if (granted) {
            await runSeed();
            return;
          }
          const appUser = process.env['SQL_USER'] || 'snapcarb';
          logPm2('WARN', 'SERVER', `PostgreSQL user "${appUser}" lacks permissions on schema/tables. Run "npm run db:grant" or grant privileges as postgres.`, {
            code: '42501',
          });
        }
        throw err;
      }
    })().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  // Probe core & recently added tables so missing GRANTs on new tables are detected early
  await db.select({ id: quickItems.id }).from(quickItems).limit(1);
  await db.select({ id: weightLogs.id }).from(weightLogs).limit(1);
  await db.select({ id: passwordResetTokens.id }).from(passwordResetTokens).limit(1);

  const existingSettings = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'network_policy'))
    .limit(1);

  if (existingSettings.length === 0) {
    await db
      .insert(systemSettings)
      .values([
        {
          key: 'network_policy',
          valueJson: JSON.stringify({
            mode: process.env['RESTRICT_TO_LOCAL_NETWORK'] === 'true' ? 'all_routes' : 'admin_only',
            allowedCidrs: DEFAULT_LOCAL_VPN_CIDRS,
          }),
          updatedBy: 'system',
        },
        {
          key: 'app_policy',
          valueJson: JSON.stringify({
            allowCommunitySharing: true,
            defaultNetCarbsGoal: 25,
            defaultProteinGoal: 110,
            defaultFatGoal: 130,
            defaultCaloriesGoal: 1750,
            announcement: '',
          }),
          updatedBy: 'system',
        },
      ])
      .onConflictDoNothing();
  }

  const [{ value: ingCount }] = await db.select({ value: count() }).from(ingredients);
  if (ingCount === 0) {
    const inserted = await db
      .insert(ingredients)
      .values(
        STARTER_INGREDIENTS.map((item) => ({
          ...item,
          isGlobal: true,
          createdByUserId: null,
        }))
      )
      .returning();

    logPm2('INFO', 'SERVER', `Seeded ${inserted.length} global low-carb ingredients`);

    // Create a system chef profile if no users exist so community has 2 featured starter recipes
    const [{ value: userCount }] = await db.select({ value: count() }).from(users);
    if (userCount === 0) {
      const [chef] = await db
        .insert(users)
        .values({
          uid: 'system-chef-snapcarb',
          email: 'kitchen@snapcarb.local',
          displayName: 'SnapCarb Kitchen',
          role: 'user',
          isActive: true,
        })
        .onConflictDoNothing()
        .returning();

      if (chef) {
        await createSeedMeal(chef.id, inserted, {
          name: 'Ribeye & Avocado Power Bowl',
          description: 'Seared ribeye over crisp baby spinach with half a Hass avocado and olive oil drizzle.',
          category: 'Dinner',
          servings: 1,
          shareCode: 'KETO-BOWL-01',
          imagePath: '/src/assets/images/meal_keto_bowl_1797274289625.jpg',
          items: [
            { name: 'Ribeye Steak', quantity: 6, unit: 'oz' },
            { name: 'Hass Avocado', quantity: 0.5, unit: 'piece' },
            { name: 'Baby Spinach', quantity: 2, unit: 'cup' },
            { name: 'Extra Virgin Olive Oil', quantity: 1, unit: 'tbsp' },
          ],
        });

        await createSeedMeal(chef.id, inserted, {
          name: 'Raspberry Coconut Chia Bowl',
          description: 'High-fiber chia seed pudding soaked in almond milk with fresh raspberries and toasted coconut.',
          category: 'Breakfast',
          servings: 1,
          shareCode: 'CHIA-BERRY-02',
          imagePath: '/src/assets/images/meal_berry_chia_1797274289458.jpg',
          items: [
            { name: 'Chia Seeds', quantity: 3, unit: 'tbsp' },
            { name: 'Unsweetened Almond Milk', quantity: 1, unit: 'cup' },
            { name: 'Fresh Raspberries', quantity: 40, unit: 'g' },
            { name: 'Unsweetened Coconut Flakes', quantity: 1, unit: 'tbsp' },
          ],
        });
      }
    }
  }
}

async function createSeedMeal(
  userId: number,
  allIngredients: (typeof ingredients.$inferSelect)[],
  spec: {
    name: string;
    description: string;
    category: string;
    servings: number;
    shareCode: string;
    imagePath: string;
    items: { name: string; quantity: number; unit: string }[];
  }
) {
  const resolvedItems = spec.items
    .map((it) => {
      const ing = allIngredients.find((i) => i.name === it.name);
      if (!ing) return null;
      const macros = computeIngredientMacros(ing, it.quantity, it.unit);
      return { ing, quantity: it.quantity, unit: it.unit, macros };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (resolvedItems.length === 0) return;

  const totals = sumMacros(resolvedItems.map((r) => r.macros));
  const [meal] = await db
    .insert(meals)
    .values({
      userId,
      name: spec.name,
      description: spec.description,
      category: spec.category,
      servings: spec.servings,
      isShared: true,
      isFeatured: true,
      shareCode: spec.shareCode,
      imagePath: spec.imagePath,
      totalCalories: totals.calories,
      totalProtein: totals.protein,
      totalFat: totals.fat,
      totalCarbs: totals.totalCarbs,
      totalFiber: totals.fiber,
      totalNetCarbs: totals.netCarbs,
    })
    .returning();

  await db.insert(mealIngredients).values(
    resolvedItems.map((r) => ({
      mealId: meal.id,
      ingredientId: r.ing.id,
      quantity: r.quantity,
      unit: r.unit,
      grams: r.macros.grams,
    }))
  );
}
