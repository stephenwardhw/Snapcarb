import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { roundMacro } from './macros.ts';

export interface IngredientLookupResult {
  matchedName: string;
  category: string;
  defaultUnit: 'g' | 'oz' | 'tbsp' | 'cup' | 'piece';
  gramsPerUnit: number;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  totalCarbsPer100g: number;
  fiberPer100g: number;
  netCarbsPer100g: number;
  source: string;
}

const ALLOWED_CATEGORIES = [
  'Protein',
  'Healthy Fats',
  'Low-Carb Veggies',
  'Dairy & Eggs',
  'Nuts & Seeds',
  'Pantry & Oils',
  'Berries',
  'Other',
] as const;

const ALLOWED_UNITS = ['g', 'oz', 'tbsp', 'cup', 'piece'] as const;

function normalizeResult(
  raw: Partial<IngredientLookupResult>,
  fallbackName: string,
  source: string
): IngredientLookupResult {
  const category = ALLOWED_CATEGORIES.includes(
    raw.category as (typeof ALLOWED_CATEGORIES)[number]
  )
    ? (raw.category as string)
    : 'Other';

  const defaultUnit = ALLOWED_UNITS.includes(
    raw.defaultUnit as (typeof ALLOWED_UNITS)[number]
  )
    ? (raw.defaultUnit as IngredientLookupResult['defaultUnit'])
    : 'g';

  const gramsPerUnit =
    defaultUnit === 'g'
      ? 1
      : Math.max(0.1, roundMacro(Number(raw.gramsPerUnit) || (defaultUnit === 'oz' ? 28.35 : defaultUnit === 'tbsp' ? 15 : defaultUnit === 'cup' ? 120 : 50)));

  const caloriesPer100g = Math.max(0, roundMacro(Number(raw.caloriesPer100g) || 0));
  const proteinPer100g = Math.max(0, roundMacro(Number(raw.proteinPer100g) || 0));
  const fatPer100g = Math.max(0, roundMacro(Number(raw.fatPer100g) || 0));
  const totalCarbsPer100g = Math.max(0, roundMacro(Number(raw.totalCarbsPer100g) || 0));
  const fiberPer100g = Math.max(
    0,
    Math.min(totalCarbsPer100g, roundMacro(Number(raw.fiberPer100g) || 0))
  );
  const netCarbsPer100g = roundMacro(Math.max(0, totalCarbsPer100g - fiberPer100g));

  return {
    matchedName: String(raw.matchedName || fallbackName).trim() || fallbackName,
    category,
    defaultUnit,
    gramsPerUnit,
    caloriesPer100g,
    proteinPer100g,
    fatPer100g,
    totalCarbsPer100g,
    fiberPer100g,
    netCarbsPer100g,
    source,
  };
}

async function lookupWithGemini(query: string): Promise<IngredientLookupResult> {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY_UNSET');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Provide standard USDA-aligned nutrition values per 100 grams for the food ingredient: "${query}".
Return accurate values for calories, protein (g), fat (g), total carbohydrates (g), and dietary fiber (g) per 100g, plus the best-matching category and default household unit.`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      systemInstruction:
        'You are a precise nutrition database assistant. Return standard per-100g macronutrient data for whole foods, pantry items, and packaged ingredients. Fiber must never exceed total carbohydrates.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          matchedName: { type: Type.STRING, description: 'Canonical ingredient name.' },
          category: {
            type: Type.STRING,
            description:
              'One of: Protein, Healthy Fats, Low-Carb Veggies, Dairy & Eggs, Nuts & Seeds, Pantry & Oils, Berries, Other.',
          },
          defaultUnit: {
            type: Type.STRING,
            description: 'One of: g, oz, tbsp, cup, piece.',
          },
          gramsPerUnit: {
            type: Type.NUMBER,
            description: 'Grams in 1 defaultUnit (1 if g, 28.35 if oz, etc.).',
          },
          caloriesPer100g: { type: Type.NUMBER },
          proteinPer100g: { type: Type.NUMBER },
          fatPer100g: { type: Type.NUMBER },
          totalCarbsPer100g: { type: Type.NUMBER },
          fiberPer100g: { type: Type.NUMBER },
        },
        required: [
          'matchedName',
          'category',
          'defaultUnit',
          'gramsPerUnit',
          'caloriesPer100g',
          'proteinPer100g',
          'fatPer100g',
          'totalCarbsPer100g',
          'fiberPer100g',
        ],
      },
    },
  });

  const jsonText = (response.text ?? '').trim();
  if (!jsonText) {
    throw new Error('Nutrition lookup returned an empty response.');
  }

  const parsed = JSON.parse(jsonText) as Partial<IngredientLookupResult>;
  return normalizeResult(parsed, query, 'Nutrition AI Lookup');
}

interface OffProduct {
  product_name?: string;
  nutriments?: Record<string, unknown>;
}

async function lookupWithOpenFoodFacts(query: string): Promise<IngredientLookupResult> {
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=5`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'SnapCarb/1.0 (nutrition lookup)' },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`Nutrition database returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as { products?: OffProduct[] };
  const products = Array.isArray(data.products) ? data.products : [];

  const match = products.find((p) => {
    const n = p.nutriments;
    if (!n) return false;
    return (
      typeof n['energy-kcal_100g'] === 'number' ||
      typeof n['carbohydrates_100g'] === 'number' ||
      typeof n['proteins_100g'] === 'number'
    );
  });

  if (!match || !match.nutriments) {
    throw new Error(
      `No nutrition entry found for "${query}". Try a simpler name or enter macros manually.`
    );
  }

  const n = match.nutriments;
  const kcal =
    typeof n['energy-kcal_100g'] === 'number'
      ? n['energy-kcal_100g']
      : typeof n['energy_100g'] === 'number'
        ? Number(n['energy_100g']) / 4.184
        : 0;

  return normalizeResult(
    {
      matchedName: match.product_name || query,
      category: 'Other',
      defaultUnit: 'g',
      gramsPerUnit: 1,
      caloriesPer100g: kcal,
      proteinPer100g: Number(n['proteins_100g']) || 0,
      fatPer100g: Number(n['fat_100g']) || 0,
      totalCarbsPer100g: Number(n['carbohydrates_100g']) || 0,
      fiberPer100g: Number(n['fiber_100g']) || 0,
    },
    query,
    'Open Food Facts'
  );
}

export async function lookupIngredientMacros(
  query: string
): Promise<IngredientLookupResult> {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
    return lookupWithGemini(query);
  }
  return lookupWithOpenFoodFacts(query);
}
