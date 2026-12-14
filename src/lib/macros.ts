export type QuantityUnit = 'g' | 'oz' | 'tbsp' | 'tsp' | 'cup' | 'piece' | 'serving';

export interface IngredientNutrition {
  id: number;
  name: string;
  category: string;
  defaultUnit: string;
  gramsPerUnit: number;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  totalCarbsPer100g: number;
  fiberPer100g: number;
}

export interface MacroSummary {
  grams: number;
  calories: number;
  protein: number;
  fat: number;
  totalCarbs: number;
  fiber: number;
  netCarbs: number;
}

export const UNIT_GRAM_MULTIPLIERS: Record<QuantityUnit, number> = {
  g: 1,
  oz: 28.3495,
  tbsp: 15,
  tsp: 5,
  cup: 240,
  piece: 1,
  serving: 1,
};

export function roundMacro(value: number): number {
  return Math.round(value * 10) / 10;
}

export function resolveGrams(
  quantity: number,
  unit: string,
  gramsPerUnit: number
): number {
  const safeQty = Math.max(0, Number.isFinite(quantity) ? quantity : 0);
  if (unit === 'piece' || unit === 'serving') {
    const unitWeight = gramsPerUnit > 0 ? gramsPerUnit : 100;
    return roundMacro(safeQty * unitWeight);
  }
  const multiplier = UNIT_GRAM_MULTIPLIERS[unit as QuantityUnit] ?? 1;
  return roundMacro(safeQty * multiplier);
}

export function computeIngredientMacros(
  ingredient: IngredientNutrition,
  quantity: number,
  unit: string
): MacroSummary {
  const grams = resolveGrams(quantity, unit, ingredient.gramsPerUnit);
  const factor = grams / 100;
  const calories = roundMacro(ingredient.caloriesPer100g * factor);
  const protein = roundMacro(ingredient.proteinPer100g * factor);
  const fat = roundMacro(ingredient.fatPer100g * factor);
  const totalCarbs = roundMacro(ingredient.totalCarbsPer100g * factor);
  const fiber = roundMacro(ingredient.fiberPer100g * factor);
  const netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));

  return {
    grams,
    calories,
    protein,
    fat,
    totalCarbs,
    fiber,
    netCarbs,
  };
}

export function sumMacros(items: MacroSummary[]): MacroSummary {
  const raw = items.reduce(
    (acc, item) => ({
      grams: acc.grams + item.grams,
      calories: acc.calories + item.calories,
      protein: acc.protein + item.protein,
      fat: acc.fat + item.fat,
      totalCarbs: acc.totalCarbs + item.totalCarbs,
      fiber: acc.fiber + item.fiber,
      netCarbs: acc.netCarbs + item.netCarbs,
    }),
    { grams: 0, calories: 0, protein: 0, fat: 0, totalCarbs: 0, fiber: 0, netCarbs: 0 }
  );

  return {
    grams: roundMacro(raw.grams),
    calories: roundMacro(raw.calories),
    protein: roundMacro(raw.protein),
    fat: roundMacro(raw.fat),
    totalCarbs: roundMacro(raw.totalCarbs),
    fiber: roundMacro(raw.fiber),
    netCarbs: roundMacro(Math.max(0, raw.totalCarbs - raw.fiber)),
  };
}
