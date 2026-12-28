import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('user'), // 'user' | 'admin'
  isActive: boolean('is_active').notNull().default(true),
  lastActiveAt: timestamp('last_active_at').defaultNow(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const userSessions = pgTable('user_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  ipAddress: text('ip_address').notNull().default(''),
  userAgent: text('user_agent').notNull().default(''),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const macroGoals = pgTable('macro_goals', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  dietMode: text('diet_mode').notNull().default('keto'),
  goalStrategy: text('goal_strategy').notNull().default('carb_control'),
  netCarbsGoal: doublePrecision('net_carbs_goal').notNull().default(25),
  proteinGoal: doublePrecision('protein_goal').notNull().default(110),
  fatGoal: doublePrecision('fat_goal').notNull().default(130),
  caloriesGoal: doublePrecision('calories_goal').notNull().default(1750),
  fiberGoal: doublePrecision('fiber_goal').notNull().default(25),
  sex: text('sex'),
  age: integer('age'),
  heightCm: doublePrecision('height_cm'),
  weightUnit: text('weight_unit').notNull().default('lbs'),
  targetWeightKg: doublePrecision('target_weight_kg'),
  activityLevel: text('activity_level').notNull().default('moderate'),
  weightGoalPace: text('weight_goal_pace').notNull().default('lose'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const ingredients = pgTable('ingredients', {
  id: serial('id').primaryKey(),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  category: text('category').notNull().default('Protein'),
  defaultUnit: text('default_unit').notNull().default('g'),
  gramsPerUnit: doublePrecision('grams_per_unit').notNull().default(1),
  servingLabel: text('serving_label').notNull().default('100 g'),
  barcode: text('barcode'),
  caloriesPer100g: doublePrecision('calories_per_100g').notNull(),
  proteinPer100g: doublePrecision('protein_per_100g').notNull(),
  fatPer100g: doublePrecision('fat_per_100g').notNull(),
  totalCarbsPer100g: doublePrecision('total_carbs_per_100g').notNull(),
  fiberPer100g: doublePrecision('fiber_per_100g').notNull().default(0),
  isGlobal: boolean('is_global').notNull().default(false),
  isShared: boolean('is_shared').notNull().default(true),
  isComposite: boolean('is_composite').notNull().default(false),
  yieldServings: doublePrecision('yield_servings').notNull().default(1),
  instructions: text('instructions').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const ingredientComponents = pgTable('ingredient_components', {
  id: serial('id').primaryKey(),
  parentIngredientId: integer('parent_ingredient_id')
    .references(() => ingredients.id, { onDelete: 'cascade' })
    .notNull(),
  componentIngredientId: integer('component_ingredient_id')
    .references(() => ingredients.id, { onDelete: 'restrict' })
    .notNull(),
  quantity: doublePrecision('quantity').notNull(),
  unit: text('unit').notNull().default('g'),
  grams: doublePrecision('grams').notNull(),
});

export const userIngredientFavorites = pgTable(
  'user_ingredient_favorites',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    ingredientId: integer('ingredient_id')
      .references(() => ingredients.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (t) => [uniqueIndex('user_ing_fav_unique_idx').on(t.userId, t.ingredientId)]
);

export const userServingPreferences = pgTable(
  'user_serving_preferences',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    mealId: integer('meal_id').references(() => meals.id, {
      onDelete: 'cascade',
    }),
    ingredientId: integer('ingredient_id').references(() => ingredients.id, {
      onDelete: 'cascade',
    }),
    quantity: doublePrecision('quantity').notNull(),
    unit: text('unit').notNull().default('g'),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (t) => [
    uniqueIndex('user_serving_pref_meal_idx').on(t.userId, t.mealId),
    uniqueIndex('user_serving_pref_ing_idx').on(t.userId, t.ingredientId),
  ]
);

export const meals = pgTable('meals', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('Lunch'),
  servings: doublePrecision('servings').notNull().default(1),
  isShared: boolean('is_shared').notNull().default(false),
  isFeatured: boolean('is_featured').notNull().default(false),
  shareCode: text('share_code').notNull().unique(),
  imagePath: text('image_path'),
  instructions: text('instructions').notNull().default(''),
  totalCalories: doublePrecision('total_calories').notNull().default(0),
  totalProtein: doublePrecision('total_protein').notNull().default(0),
  totalFat: doublePrecision('total_fat').notNull().default(0),
  totalCarbs: doublePrecision('total_carbs').notNull().default(0),
  totalFiber: doublePrecision('total_fiber').notNull().default(0),
  totalNetCarbs: doublePrecision('total_net_carbs').notNull().default(0),
  cloneCount: integer('clone_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const mealIngredients = pgTable('meal_ingredients', {
  id: serial('id').primaryKey(),
  mealId: integer('meal_id')
    .references(() => meals.id, { onDelete: 'cascade' })
    .notNull(),
  ingredientId: integer('ingredient_id')
    .references(() => ingredients.id, { onDelete: 'restrict' })
    .notNull(),
  quantity: doublePrecision('quantity').notNull(),
  unit: text('unit').notNull().default('g'),
  grams: doublePrecision('grams').notNull(),
});

export const dailyLogs = pgTable('daily_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  logDate: text('log_date').notNull(),
  mealSlot: text('meal_slot').notNull().default('Lunch'),
  mealId: integer('meal_id').references(() => meals.id, {
    onDelete: 'set null',
  }),
  ingredientId: integer('ingredient_id').references(() => ingredients.id, {
    onDelete: 'set null',
  }),
  entryName: text('entry_name').notNull(),
  servings: doublePrecision('servings').notNull().default(1),
  calories: doublePrecision('calories').notNull(),
  protein: doublePrecision('protein').notNull(),
  fat: doublePrecision('fat').notNull(),
  totalCarbs: doublePrecision('total_carbs').notNull(),
  fiber: doublePrecision('fiber').notNull(),
  netCarbs: doublePrecision('net_carbs').notNull(),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const quickItems = pgTable('quick_items', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  servingNote: text('serving_note').notNull().default('1 serving'),
  calories: doublePrecision('calories').notNull().default(0),
  protein: doublePrecision('protein').notNull().default(0),
  fat: doublePrecision('fat').notNull().default(0),
  totalCarbs: doublePrecision('total_carbs').notNull().default(0),
  fiber: doublePrecision('fiber').notNull().default(0),
  netCarbs: doublePrecision('net_carbs').notNull().default(0),
  isShared: boolean('is_shared').notNull().default(false),
  shareCode: text('share_code').unique(),
  cloneCount: integer('clone_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const weightLogs = pgTable('weight_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  logDate: text('log_date').notNull(),
  weightKg: doublePrecision('weight_kg').notNull(),
  bmi: doublePrecision('bmi'),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdBy: text('created_by').notNull().default('self'),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  valueJson: text('value_json').notNull(),
  updatedBy: text('updated_by').notNull().default('system'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  level: text('level').notNull().default('INFO'),
  category: text('category').notNull(),
  actorEmail: text('actor_email').notNull().default('anonymous'),
  ipAddress: text('ip_address').notNull().default(''),
  message: text('message').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const usersRelations = relations(users, ({ one, many }) => ({
  macroGoal: one(macroGoals, {
    fields: [users.id],
    references: [macroGoals.userId],
  }),
  meals: many(meals),
  dailyLogs: many(dailyLogs),
  ingredients: many(ingredients),
  quickItems: many(quickItems),
  weightLogs: many(weightLogs),
}));

export const mealsRelations = relations(meals, ({ one, many }) => ({
  author: one(users, {
    fields: [meals.userId],
    references: [users.id],
  }),
  items: many(mealIngredients),
}));

export const mealIngredientsRelations = relations(mealIngredients, ({ one }) => ({
  meal: one(meals, {
    fields: [mealIngredients.mealId],
    references: [meals.id],
  }),
  ingredient: one(ingredients, {
    fields: [mealIngredients.ingredientId],
    references: [ingredients.id],
  }),
}));

export const dailyLogsRelations = relations(dailyLogs, ({ one }) => ({
  user: one(users, {
    fields: [dailyLogs.userId],
    references: [users.id],
  }),
  meal: one(meals, {
    fields: [dailyLogs.mealId],
    references: [meals.id],
  }),
}));

export const ingredientComponentsRelations = relations(ingredientComponents, ({ one }) => ({
  parentIngredient: one(ingredients, {
    fields: [ingredientComponents.parentIngredientId],
    references: [ingredients.id],
    relationName: 'composite_parent',
  }),
  componentIngredient: one(ingredients, {
    fields: [ingredientComponents.componentIngredientId],
    references: [ingredients.id],
    relationName: 'composite_component',
  }),
}));
