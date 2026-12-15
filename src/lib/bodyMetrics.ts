export type GoalStrategyId =
  | 'carb_control'
  | 'calorie_control'
  | 'high_protein'
  | 'balanced';

export type SexOption = 'male' | 'female' | 'other';
export type WeightUnit = 'lbs' | 'kg';
export type ActivityLevelId =
  | 'sedentary'
  | 'light'
  | 'moderate'
  | 'active'
  | 'very_active';
export type WeightGoalPaceId = 'lose' | 'maintain' | 'gain';

export function roundMetric(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round((Number(value) || 0) * factor) / factor;
}

export function lbsToKg(lbs: number): number {
  return roundMetric(lbs * 0.45359237, 2);
}

export function kgToLbs(kg: number): number {
  return roundMetric(kg / 0.45359237, 1);
}

export function ftInToCm(feet: number, inches: number): number {
  const totalInches = Math.max(0, feet) * 12 + Math.max(0, inches);
  return roundMetric(totalInches * 2.54, 1);
}

export function cmToFtIn(cm: number): { feet: number; inches: number } {
  const totalInches = Math.round((Number(cm) || 0) / 2.54);
  return {
    feet: Math.floor(totalInches / 12),
    inches: totalInches % 12,
  };
}

export interface BmiResult {
  bmi: number;
  category: 'Underweight' | 'Normal' | 'Overweight' | 'Obesity';
  accentColor: string;
}

export function calculateBmi(weightKg: number, heightCm: number): BmiResult | null {
  if (!Number.isFinite(weightKg) || !Number.isFinite(heightCm) || weightKg <= 0 || heightCm <= 0) {
    return null;
  }
  const heightM = heightCm / 100;
  const bmi = roundMetric(weightKg / (heightM * heightM), 1);

  if (bmi < 18.5) {
    return { bmi, category: 'Underweight', accentColor: '#0284C7' };
  }
  if (bmi < 25) {
    return { bmi, category: 'Normal', accentColor: '#15803D' };
  }
  if (bmi < 30) {
    return { bmi, category: 'Overweight', accentColor: '#D97706' };
  }
  return { bmi, category: 'Obesity', accentColor: '#EA580C' };
}

const ACTIVITY_MULTIPLIERS: Record<ActivityLevelId, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export interface IntakeSuggestionInput {
  sex: SexOption;
  age: number;
  weightKg: number;
  heightCm: number;
  activityLevel: ActivityLevelId;
  weightGoalPace: WeightGoalPaceId;
  goalStrategy: GoalStrategyId;
}

export interface IntakeSuggestionResult {
  bmi: BmiResult;
  bmr: number;
  tdee: number;
  dietMode: 'keto' | 'moderate' | 'liberal' | 'custom';
  caloriesGoal: number;
  netCarbsGoal: number;
  proteinGoal: number;
  fatGoal: number;
  fiberGoal: number;
  rationale: string;
}

export function suggestDailyIntake(
  input: IntakeSuggestionInput
): IntakeSuggestionResult | null {
  const bmiResult = calculateBmi(input.weightKg, input.heightCm);
  if (!bmiResult) return null;

  const safeAge = Math.max(13, Math.min(110, Math.round(input.age || 35)));
  const sexOffset = input.sex === 'male' ? 5 : input.sex === 'female' ? -161 : -78;
  const bmr = Math.round(10 * input.weightKg + 6.25 * input.heightCm - 5 * safeAge + sexOffset);
  const multiplier = ACTIVITY_MULTIPLIERS[input.activityLevel] ?? 1.55;
  const tdee = Math.round(bmr * multiplier);

  const minFloor = input.sex === 'male' ? 1400 : 1200;
  let caloriesGoal = tdee;
  if (input.weightGoalPace === 'lose') {
    caloriesGoal = Math.max(minFloor, tdee - 450);
  } else if (input.weightGoalPace === 'gain') {
    caloriesGoal = Math.min(5000, tdee + 300);
  }

  let netCarbsGoal = 25;
  let proteinGoal = Math.max(55, Math.round(input.weightKg * 1.6));
  let fiberGoal = 25;
  let dietMode: IntakeSuggestionResult['dietMode'] = 'keto';
  let rationale = '';

  if (input.goalStrategy === 'carb_control') {
    netCarbsGoal = input.weightGoalPace === 'gain' ? 35 : 25;
    proteinGoal = Math.max(60, Math.round(input.weightKg * 1.65));
    fiberGoal = 25;
    dietMode = 'keto';
    rationale = `Mifflin-St Jeor TDEE is ${tdee} kcal. Carb Control locks net carbs at ${netCarbsGoal}g/day with ${proteinGoal}g protein to protect lean mass.`;
  } else if (input.goalStrategy === 'calorie_control') {
    netCarbsGoal = Math.min(130, Math.max(50, Math.round((caloriesGoal * 0.25) / 4)));
    proteinGoal = Math.max(65, Math.round(input.weightKg * 1.7));
    fiberGoal = 28;
    dietMode = 'custom';
    rationale = `Calorie Control targets ${caloriesGoal} kcal/day (${input.weightGoalPace === 'lose' ? '450 kcal deficit from' : input.weightGoalPace === 'gain' ? '300 kcal surplus over' : 'matched to'} your ${tdee} kcal TDEE) with balanced moderate carbs.`;
  } else if (input.goalStrategy === 'high_protein') {
    proteinGoal = Math.max(75, Math.round(input.weightKg * 2.0));
    netCarbsGoal = Math.min(85, Math.max(30, Math.round((caloriesGoal * 0.16) / 4)));
    fiberGoal = 28;
    dietMode = 'moderate';
    rationale = `High-Protein prioritizes ${proteinGoal}g protein/day (~2.0g/kg) within ${caloriesGoal} kcal to support muscle retention and satiety.`;
  } else {
    netCarbsGoal = 50;
    proteinGoal = Math.max(60, Math.round(input.weightKg * 1.5));
    fiberGoal = 28;
    dietMode = 'moderate';
    rationale = `Balanced Low-Carb pairs a steady ${netCarbsGoal}g net carb cap with ${caloriesGoal} kcal and ${proteinGoal}g protein.`;
  }

  const proteinCarbKcal = proteinGoal * 4 + netCarbsGoal * 4;
  const fatGoal = Math.max(35, Math.round(Math.max(315, caloriesGoal - proteinCarbKcal) / 9));

  return {
    bmi: bmiResult,
    bmr,
    tdee,
    dietMode,
    caloriesGoal,
    netCarbsGoal,
    proteinGoal,
    fatGoal,
    fiberGoal,
    rationale,
  };
}

export const GOAL_STRATEGIES: {
  id: GoalStrategyId;
  title: string;
  subtitle: string;
  badge: string;
}[] = [
  {
    id: 'carb_control',
    title: 'Carb Control',
    subtitle: 'Prioritize staying under your daily net carb ceiling (keto & strict low-carb).',
    badge: 'Net Carb Focus',
  },
  {
    id: 'calorie_control',
    title: 'Calorie Control',
    subtitle: 'Center your daily dashboard around total calories for steady fat loss or maintenance.',
    badge: 'Calorie Focus',
  },
  {
    id: 'high_protein',
    title: 'High-Protein Lean',
    subtitle: 'Maximize satiety & lean muscle retention with ~2g protein/kg and moderate carbs.',
    badge: 'Protein Focus',
  },
  {
    id: 'balanced',
    title: 'Balanced Low-Carb',
    subtitle: 'Sustainable 50g net carb allowance paired with balanced fats and protein.',
    badge: 'Balanced',
  },
];
