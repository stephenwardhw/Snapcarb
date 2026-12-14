export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin' | string;
  isActive: boolean;
}

export interface MacroGoals {
  id?: number;
  userId?: number;
  dietMode: 'keto' | 'moderate' | 'liberal' | 'custom' | string;
  netCarbsGoal: number;
  proteinGoal: number;
  fatGoal: number;
  caloriesGoal: number;
  fiberGoal: number;
}

export interface Ingredient {
  id: number;
  createdByUserId: number | null;
  name: string;
  category: string;
  defaultUnit: string;
  gramsPerUnit: number;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  totalCarbsPer100g: number;
  fiberPer100g: number;
  isGlobal: boolean;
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
}

export interface MealIngredientItem {
  id?: number;
  ingredientId: number;
  name: string;
  category: string;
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
