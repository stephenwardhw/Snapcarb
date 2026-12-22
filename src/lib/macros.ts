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

function roundPrecise(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Extracts a serving weight in grams from labels like "1 bar (45 g)",
 * "2 tbsp (30g)", "240 ml", or "1 oz". Returns null if no weight unit is found.
 */
export function parseServingGrams(servingLabel?: string | null): number | null {
  if (!servingLabel) return null;
  const text = String(servingLabel);
  const gramMatch = /(\d+(?:\.\d+)?)\s*(?:g|gr|gram|grams|ml)\b/i.exec(text);
  if (gramMatch) {
    const val = Number(gramMatch[1]);
    if (Number.isFinite(val) && val > 0) return roundMacro(val);
  }
  const ozMatch = /(\d+(?:\.\d+)?)\s*(?:fl\s*)?oz\b/i.exec(text);
  if (ozMatch) {
    const val = Number(ozMatch[1]);
    if (Number.isFinite(val) && val > 0) return roundMacro(val * 28.3495);
  }
  return null;
}

export function perServingToPer100g(
  servingMacros: {
    calories: number;
    protein: number;
    fat: number;
    totalCarbs: number;
    fiber: number;
  },
  gramsPerServing: number
) {
  const weight = gramsPerServing > 0 ? gramsPerServing : 100;
  const factor = 100 / weight;
  const caloriesPer100g = roundPrecise(Math.max(0, servingMacros.calories) * factor);
  const proteinPer100g = roundPrecise(Math.max(0, servingMacros.protein) * factor);
  const fatPer100g = roundPrecise(Math.max(0, servingMacros.fat) * factor);
  const totalCarbsPer100g = roundPrecise(Math.max(0, servingMacros.totalCarbs) * factor);
  const fiberPer100g = roundPrecise(
    Math.max(0, Math.min(totalCarbsPer100g, Math.max(0, servingMacros.fiber) * factor))
  );
  return {
    gramsPerUnit: roundMacro(weight),
    caloriesPer100g,
    proteinPer100g,
    fatPer100g,
    totalCarbsPer100g,
    fiberPer100g,
  };
}

export function getIngredientServingMacros(
  ingredient: IngredientNutrition,
  servings = 1
): MacroSummary {
  const unit =
    ingredient.defaultUnit === 'serving' || ingredient.defaultUnit === 'piece'
      ? ingredient.defaultUnit
      : ingredient.gramsPerUnit > 1
        ? 'serving'
        : 'g';
  const qty = unit === 'g' ? 100 * servings : servings;
  return computeIngredientMacros(ingredient, qty, unit);
}

export function formatIngredientServing(
  ingredient: Pick<IngredientNutrition, 'defaultUnit' | 'gramsPerUnit'> & {
    servingLabel?: string;
  }
): string {
  const clean = ingredient.servingLabel?.trim();
  if (clean && clean !== '100 g') return clean;
  if (ingredient.defaultUnit === 'serving' && ingredient.gramsPerUnit > 0) {
    return ingredient.gramsPerUnit === 100
      ? '1 serving'
      : `1 serving (${roundMacro(ingredient.gramsPerUnit)} g)`;
  }
  if (ingredient.defaultUnit === 'piece' && ingredient.gramsPerUnit > 0) {
    return `1 piece (${roundMacro(ingredient.gramsPerUnit)} g)`;
  }
  return '100 g';
}
