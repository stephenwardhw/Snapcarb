export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'user' | 'creator' | 'admin' | string;
  isActive: boolean;
  createdAt?: string | null;
  lastActiveAt?: string | null;
  hasPassword?: boolean;
}

export interface AccountStats {
  mealCount: number;
  logCount: number;
  createdIngredientCount: number;
  favoriteCount: number;
}

export interface ActiveSessionInfo {
  id: number;
  ipAddress: string;
  userAgent: string;
  createdAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface MacroGoals {
  id?: number;
  userId?: number;
  dietMode: 'keto' | 'moderate' | 'liberal' | 'custom' | string;
  goalStrategy?: 'carb_control' | 'calorie_control' | 'high_protein' | 'balanced' | string;
  netCarbsGoal: number;
  proteinGoal: number;
  fatGoal: number;
  caloriesGoal: number;
  fiberGoal: number;
  sex?: 'male' | 'female' | 'other' | string | null;
  age?: number | null;
  heightCm?: number | null;
  weightUnit?: 'lbs' | 'kg' | string;
  targetWeightKg?: number | null;
  activityLevel?: 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active' | string;
  weightGoalPace?: 'lose' | 'maintain' | 'gain' | string;
}

export interface IngredientComponentItem {
  id?: number;
  componentIngredientId: number;
  name: string;
  category: string;
  isComposite?: boolean;
  defaultUnit?: string;
  gramsPerUnit?: number;
  caloriesPer100g?: number;
  proteinPer100g?: number;
  fatPer100g?: number;
  totalCarbsPer100g?: number;
  fiberPer100g?: number;
  quantity: number;
  unit: string;
  grams: number;
  macros?: {
    grams: number;
    calories: number;
    protein: number;
    fat: number;
    totalCarbs: number;
    fiber: number;
    netCarbs: number;
  };
}

export interface IngredientComponentInput {
  ingredientId: number;
  quantity: number;
  unit: string;
}

export interface Ingredient {
  id: number;
  createdByUserId: number | null;
  name: string;
  category: string;
  defaultUnit: string;
  gramsPerUnit: number;
  servingLabel?: string;
  barcode?: string | null;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  totalCarbsPer100g: number;
  fiberPer100g: number;
  isGlobal: boolean;
  isShared?: boolean;
  isComposite?: boolean;
  yieldServings?: number;
  instructions?: string;
  components?: IngredientComponentItem[];
  isFavorite?: boolean;
  isOwner?: boolean;
  authorName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface IngredientPayload {
  name: string;
  category: string;
  defaultUnit: string;
  gramsPerUnit: number;
  servingLabel?: string;
  barcode?: string | null;
  inputMode?: 'per100g' | 'serving';
  caloriesPer100g?: number;
  proteinPer100g?: number;
  fatPer100g?: number;
  totalCarbsPer100g?: number;
  fiberPer100g?: number;
  calories?: number;
  protein?: number;
  fat?: number;
  totalCarbs?: number;
  fiber?: number;
  isFavorite?: boolean;
  isShared?: boolean;
  isGlobal?: boolean;
  isComposite?: boolean;
  yieldServings?: number;
  instructions?: string;
  components?: IngredientComponentInput[];
}

export interface IngredientLookupResult {
  matchedName: string;
  category: string;
  defaultUnit: string;
  gramsPerUnit: number;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  totalCarbsPer100g: number;
  fiberPer100g: number;
  netCarbsPer100g: number;
  source: string;
  barcode?: string;
  servingSize?: string;
  servingMacros?: {
    calories: number;
    protein: number;
    fat: number;
    totalCarbs: number;
    fiber: number;
    netCarbs: number;
  };
}

export interface QuickItem {
  id: number;
  userId: number;
  authorName?: string;
  name: string;
  servingNote: string;
  calories: number;
  protein: number;
  fat: number;
  totalCarbs: number;
  fiber: number;
  netCarbs: number;
  isShared?: boolean;
  shareCode?: string | null;
  cloneCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface NutritionLabelResult {
  name: string;
  servingSize: string;
  calories: number;
  protein: number;
  fat: number;
  totalCarbs: number;
  fiber: number;
  netCarbs: number;
  source: string;
}

export interface WeightLogEntry {
  id: number;
  userId: number;
  logDate: string;
  weightKg: number;
  bmi: number | null;
  notes: string;
  createdAt?: string;
}

export interface MealIngredientItem {
  id?: number;
  ingredientId: number;
  name: string;
  category: string;
  isComposite?: boolean;
  componentSummary?: string[];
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
}

export interface Meal {
  id: number;
  userId: number;
  authorName: string;
  name: string;
  description: string;
  category: string;
  servings: number;
  isShared: boolean;
  isFeatured: boolean;
  shareCode: string;
  imagePath: string | null;
  instructions?: string;
  totalCalories: number;
  totalProtein: number;
  totalFat: number;
  totalCarbs: number;
  totalFiber: number;
  totalNetCarbs: number;
  cloneCount: number;
  items: MealIngredientItem[];
  createdAt?: string;
}

export interface UserServingPreference {
  id?: number;
  mealId: number | null;
  ingredientId: number | null;
  quantity: number;
  unit: string;
  updatedAt?: string;
}

export type ConvertTargetType = 'meal' | 'composite' | 'ingredient';

export interface ConvertFoodResult {
  targetType: ConvertTargetType;
  meal?: Meal;
  ingredient?: Ingredient;
  removedSourceId?: number | null;
  keptSource?: boolean;
  inPlace?: boolean;
  note?: string;
}

export interface PublicRecipeIngredientLine {
  name: string;
  quantity: number;
  unit: string;
  grams: number;
  isComposite?: boolean;
}

export interface PublicRecipeItem {
  key: string;
  id: number;
  kind: 'meal' | 'composite';
  name: string;
  description: string;
  category: string;
  servings: number;
  imagePath: string | null;
  instructions: string;
  authorName: string;
  isFeatured: boolean;
  totalGrams: number;
  perServingCalories: number;
  perServingNetCarbs: number;
  perServingTotalCarbs: number;
  perServingFiber: number;
  perServingProtein: number;
  perServingFat: number;
  ingredients: PublicRecipeIngredientLine[];
  createdAt?: string;
}

export interface ExternalRecipeSearchResult {
  title: string;
  url: string;
  sourceDomain: string;
  description: string;
  servingsHint?: number;
  netCarbsHint?: string;
}

export interface ImportedRecipeIngredientDraft {
  name: string;
  rawLine: string;
  quantity: number;
  unit: string;
  category: string;
  gramsPerUnit: number;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  totalCarbsPer100g: number;
  fiberPer100g: number;
  matchedIngredientId: number | null;
  matchedIngredientName: string | null;
}

export interface ImportedRecipeDraft {
  name: string;
  description: string;
  category: 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack' | 'Dessert';
  servings: number;
  instructions: string;
  sourceUrl: string | null;
  sourceDomain: string | null;
  imageDataUrl: string | null;
  ingredients: ImportedRecipeIngredientDraft[];
}

export interface DailyLogEntry {
  id: number;
  userId: number;
  logDate: string;
  mealSlot: string;
  mealId: number | null;
  ingredientId: number | null;
  entryName: string;
  servings: number;
  calories: number;
  protein: number;
  fat: number;
  totalCarbs: number;
  fiber: number;
  netCarbs: number;
  notes: string;
  createdAt?: string;
}

export interface MacroTotals {
  calories: number;
  protein: number;
  fat: number;
  totalCarbs: number;
  fiber: number;
  netCarbs: number;
}

export interface AnalyticsResponse {
  days: number;
  netCarbsGoal: number;
  caloriesGoal?: number;
  goalStrategy?: string;
  summary: {
    streakDays: number;
    loggedDaysCount: number;
    daysOnTarget: number;
    adherenceRate: number;
    avgNetCarbs: number;
    avgCalories: number;
    avgProtein: number;
    avgFat: number;
    macroEnergySplit: {
      fatPct: number;
      proteinPct: number;
      carbPct: number;
    };
  };
  dailySeries: {
    date: string;
    netCarbs: number;
    totalCarbs: number;
    fiber: number;
    protein: number;
    fat: number;
    calories: number;
    entryCount: number;
    hasLogs: boolean;
    withinCarbGoal: boolean;
    withinCalorieGoal?: boolean;
  }[];
  topFoods: {
    name: string;
    count: number;
    avgNetCarbs: number;
  }[];
}

export interface NetworkPolicy {
  mode: 'off' | 'admin_only' | 'all_routes';
  allowedCidrs: string[];
}

export interface AppPolicy {
  allowCommunitySharing: boolean;
  defaultNetCarbsGoal: number;
  defaultProteinGoal: number;
  defaultFatGoal: number;
  defaultCaloriesGoal: number;
  announcement: string;
}

export interface AuditLogRow {
  id: number;
  level: string;
  category: string;
  actorEmail: string;
  ipAddress: string;
  message: string;
  createdAt: string;
}
