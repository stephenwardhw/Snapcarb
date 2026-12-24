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

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string }).name;
  return name === 'AbortError' || name === 'CanceledError';
}

function createLinkedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

async function lookupWithGemini(
  query: string,
  externalSignal?: AbortSignal
): Promise<IngredientLookupResult> {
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
      ...(externalSignal ? { abortSignal: externalSignal } : {}),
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

interface OpenFoodFactsConfig {
  baseUrl: string;
  userAgent: string;
  userId: string;
  password: string;
  apiToken: string;
}

const DEFAULT_OFF_BASE_URL = 'https://world.openfoodfacts.org';
let cachedOffSession: {
  cacheKey: string;
  cookie: string;
  expiresAt: number;
} | null = null;

function getOpenFoodFactsConfig(): OpenFoodFactsConfig {
  const rawBase = process.env['OPENFOODFACTS_BASE_URL']?.trim();
  let baseUrl = DEFAULT_OFF_BASE_URL;
  if (rawBase) {
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol === 'https:') {
        baseUrl = parsed.origin;
      }
    } catch {
      baseUrl = DEFAULT_OFF_BASE_URL;
    }
  }

  return {
    baseUrl,
    userAgent:
      process.env['OPENFOODFACTS_USER_AGENT']?.trim() ||
      'SnapCarb/1.0 (openfoodfacts-lookup)',
    userId: (
      process.env['OPENFOODFACTS_USER_ID'] ||
      process.env['OPENFOODFACTS_USERNAME'] ||
      process.env['OPENFOOD_USER'] ||
      ''
    ).trim(),
    password: (
      process.env['OPENFOODFACTS_PASSWORD'] ||
      process.env['OPENFOOD_PASSWORD'] ||
      ''
    ).trim(),
    apiToken: (
      process.env['OPENFOODFACTS_API_TOKEN'] ||
      process.env['OPENFOOD_API_KEY'] ||
      ''
    ).trim(),
  };
}

async function getOpenFoodFactsSessionCookie(
  cfg: OpenFoodFactsConfig,
  externalSignal?: AbortSignal
): Promise<string | null> {
  if (!cfg.userId || !cfg.password) return null;
  let hostname = '';
  try {
    hostname = new URL(cfg.baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!hostname.endsWith('openfoodfacts.org')) {
    return null;
  }

  const cacheKey = `${cfg.baseUrl}|${cfg.userId}`;
  if (cachedOffSession && cachedOffSession.cacheKey === cacheKey && cachedOffSession.expiresAt > Date.now()) {
    return cachedOffSession.cookie;
  }

  const linked = createLinkedSignal(6000, externalSignal);
  try {
    const body = new URLSearchParams({
      user_id: cfg.userId,
      password: cfg.password,
      jqm: '1',
    });
    const res = await fetch(`${cfg.baseUrl}/cgi/session.pl`, {
      method: 'POST',
      headers: {
        'User-Agent': cfg.userAgent,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: linked.signal,
    });

    const rawCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie') || ''].filter(Boolean);

    const sessionCookie = rawCookies
      .map((entry) => entry.split(';')[0]?.trim() || '')
      .find((pair) => pair.startsWith('session='));

    if (sessionCookie) {
      cachedOffSession = {
        cacheKey,
        cookie: sessionCookie,
        expiresAt: Date.now() + 6 * 60 * 60 * 1000,
      };
      return sessionCookie;
    }
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err;
    }
    // Non-fatal: fall back to Basic Auth / User-Agent headers
  } finally {
    linked.cleanup();
  }
  return null;
}

async function buildOpenFoodFactsRequest(
  pathAndQuery: string,
  externalSignal?: AbortSignal
): Promise<{
  url: string;
  headers: Record<string, string>;
}> {
  const cfg = getOpenFoodFactsConfig();
  const headers: Record<string, string> = {
    'User-Agent': cfg.userAgent,
    Accept: 'application/json',
  };

  if (cfg.apiToken) {
    headers['Authorization'] = `Bearer ${cfg.apiToken}`;
  } else if (cfg.userId && cfg.password) {
    const encoded = Buffer.from(`${cfg.userId}:${cfg.password}`).toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
    const sessionCookie = await getOpenFoodFactsSessionCookie(cfg, externalSignal);
    if (sessionCookie) {
      headers['Cookie'] = sessionCookie;
    }
  }

  return {
    url: `${cfg.baseUrl}${pathAndQuery}`,
    headers,
  };
}

async function lookupWithOpenFoodFacts(
  query: string,
  externalSignal?: AbortSignal
): Promise<IngredientLookupResult> {
  const { url, headers } = await buildOpenFoodFactsRequest(
    `/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=5`,
    externalSignal
  );
  const linked = createLinkedSignal(10000, externalSignal);
  let res: Response;
  try {
    res = await fetch(url, {
      headers,
      signal: linked.signal,
    });
  } finally {
    linked.cleanup();
  }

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
  query: string,
  externalSignal?: AbortSignal
): Promise<IngredientLookupResult> {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
    return lookupWithGemini(query, externalSignal);
  }
  return lookupWithOpenFoodFacts(query, externalSignal);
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

export async function parseNutritionLabelImage(
  base64Data: string,
  mimeType: string,
  externalSignal?: AbortSignal
): Promise<NutritionLabelResult> {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is required on the server to read nutrition fact labels from photos.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: [
      {
        type: 'image',
        mime_type: mimeType,
        data: base64Data,
      },
      {
        type: 'text',
        text: 'Read the Nutrition Facts panel (and product name if visible) from this image. Extract per-serving values for calories, protein (g), total fat (g), total carbohydrate (g), dietary fiber (g), serving size text, and best short food name.',
      },
    ],
    system_instruction:
      'You extract structured nutrition facts per serving from product label photos. If a numeric value is missing or unclear, return 0. Fiber must never exceed totalCarbs.',
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short product or food name if visible, else "Label Scan Item".' },
          servingSize: { type: 'string', description: 'Serving size description, e.g. "1 bar (45g)" or "2 tbsp".' },
          calories: { type: 'number' },
          protein: { type: 'number' },
          fat: { type: 'number' },
          totalCarbs: { type: 'number' },
          fiber: { type: 'number' },
        },
        required: ['name', 'servingSize', 'calories', 'protein', 'fat', 'totalCarbs', 'fiber'],
      },
    },
  }, externalSignal ? { signal: externalSignal } : undefined);

  const jsonText = (interaction.output_text ?? '').trim();
  if (!jsonText) {
    throw new Error('Could not extract nutrition facts from that image. Try a clearer photo.');
  }

  const parsed = JSON.parse(jsonText) as Partial<NutritionLabelResult>;
  const calories = Math.max(0, roundMacro(Number(parsed.calories) || 0));
  const protein = Math.max(0, roundMacro(Number(parsed.protein) || 0));
  const fat = Math.max(0, roundMacro(Number(parsed.fat) || 0));
  const totalCarbs = Math.max(0, roundMacro(Number(parsed.totalCarbs) || 0));
  const fiber = Math.max(0, Math.min(totalCarbs, roundMacro(Number(parsed.fiber) || 0)));
  const netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));

  return {
    name: String(parsed.name || 'Label Scan Item').trim().slice(0, 90) || 'Label Scan Item',
    servingSize: String(parsed.servingSize || '1 serving').trim().slice(0, 60) || '1 serving',
    calories,
    protein,
    fat,
    totalCarbs,
    fiber,
    netCarbs,
    source: 'Nutrition Label AI Scan',
  };
}

function inferCategoryFromTags(tags?: string[]): string {
  if (!Array.isArray(tags)) return 'Other';
  const joined = tags.join(' ').toLowerCase();
  if (/(meat|poultry|fish|seafood|chicken|beef|pork|salmon|tuna|turkey)/.test(joined)) {
    return 'Protein';
  }
  if (/(cheese|dairy|milk|yogurt|egg|butter|cream)/.test(joined)) {
    return 'Dairy & Eggs';
  }
  if (/(nut|seed|almond|walnut|pecan|chia|flax)/.test(joined)) {
    return 'Nuts & Seeds';
  }
  if (/(oil|sauce|condiment|dressing|vinegar|olive)/.test(joined)) {
    return 'Pantry & Oils';
  }
  if (/(berry|berries|strawberry|blueberry|raspberry)/.test(joined)) {
    return 'Berries';
  }
  if (/(vegetable|greens|salad|broccoli|spinach|cauliflower)/.test(joined)) {
    return 'Low-Carb Veggies';
  }
  if (/(avocado|coconut)/.test(joined)) {
    return 'Healthy Fats';
  }
  return 'Other';
}

function parseNutrimentNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export async function lookupIngredientByBarcode(
  barcode: string,
  externalSignal?: AbortSignal
): Promise<IngredientLookupResult & { barcode: string }> {
  const cleanCode = barcode.trim();
  if (!/^\d{8,14}$/.test(cleanCode)) {
    throw new Error('Barcode must be 8 to 14 digits (EAN/UPC).');
  }

  const { url, headers } = await buildOpenFoodFactsRequest(
    `/api/v2/product/${encodeURIComponent(cleanCode)}.json`,
    externalSignal
  );
  const linked = createLinkedSignal(10000, externalSignal);
  let res: Response;
  try {
    res = await fetch(url, {
      headers,
      signal: linked.signal,
    });
  } finally {
    linked.cleanup();
  }

  if (!res.ok) {
    throw new Error(`Barcode database returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as {
    status?: number;
    product?: {
      product_name?: string;
      brands?: string;
      categories_tags?: string[];
      serving_size?: string;
      serving_quantity?: number | string;
      nutriments?: Record<string, unknown>;
    };
  };

  if (data.status !== 1 || !data.product) {
    throw new Error(`No product found for barcode ${cleanCode}.`);
  }

  const p = data.product;
  const n = p.nutriments ?? {};
  const kcal100 =
    parseNutrimentNumber(n['energy-kcal_100g']) ??
    (() => {
      const kj = parseNutrimentNumber(n['energy_100g']);
      return kj !== null ? kj / 4.184 : 0;
    })();

  const rawName = [p.brands?.split(',')[0]?.trim(), p.product_name?.trim()]
    .filter(Boolean)
    .join(' ')
    .trim();

  const normalized = normalizeResult(
    {
      matchedName: rawName || `Product ${cleanCode}`,
      category: inferCategoryFromTags(p.categories_tags),
      defaultUnit: 'g',
      gramsPerUnit: 1,
      caloriesPer100g: kcal100,
      proteinPer100g: parseNutrimentNumber(n['proteins_100g']) ?? 0,
      fatPer100g: parseNutrimentNumber(n['fat_100g']) ?? 0,
      totalCarbsPer100g: parseNutrimentNumber(n['carbohydrates_100g']) ?? 0,
      fiberPer100g: parseNutrimentNumber(n['fiber_100g']) ?? 0,
    },
    `Product ${cleanCode}`,
    `Open Food Facts (${cleanCode})`
  );

  const servingQtyNum = parseNutrimentNumber(p.serving_quantity);
  const rawServingLabel = typeof p.serving_size === 'string' ? p.serving_size.trim() : '';

  const kcalServ =
    parseNutrimentNumber(n['energy-kcal_serving']) ??
    (() => {
      const kj = parseNutrimentNumber(n['energy_serving']);
      return kj !== null ? kj / 4.184 : null;
    })();
  const protServ = parseNutrimentNumber(n['proteins_serving']);
  const fatServ = parseNutrimentNumber(n['fat_serving']);
  const carbsServ = parseNutrimentNumber(n['carbohydrates_serving']);
  const fiberServ = parseNutrimentNumber(n['fiber_serving']);

  const hasServingNutriments =
    kcalServ !== null ||
    protServ !== null ||
    fatServ !== null ||
    carbsServ !== null;

  let servingSize = rawServingLabel || '100 g';
  let servingMacros = {
    calories: normalized.caloriesPer100g,
    protein: normalized.proteinPer100g,
    fat: normalized.fatPer100g,
    totalCarbs: normalized.totalCarbsPer100g,
    fiber: normalized.fiberPer100g,
    netCarbs: normalized.netCarbsPer100g,
  };

  if (hasServingNutriments) {
    const tc = roundMacro(Math.max(0, carbsServ ?? 0));
    const fb = roundMacro(Math.max(0, Math.min(tc, fiberServ ?? 0)));
    servingSize =
      rawServingLabel ||
      (servingQtyNum && servingQtyNum > 0 ? `${servingQtyNum} g` : '1 serving');
    servingMacros = {
      calories: roundMacro(Math.max(0, kcalServ ?? 0)),
      protein: roundMacro(Math.max(0, protServ ?? 0)),
      fat: roundMacro(Math.max(0, fatServ ?? 0)),
      totalCarbs: tc,
      fiber: fb,
      netCarbs: roundMacro(Math.max(0, tc - fb)),
    };
  } else if (servingQtyNum && servingQtyNum > 0) {
    const scale = servingQtyNum / 100;
    const tc = roundMacro(normalized.totalCarbsPer100g * scale);
    const fb = roundMacro(Math.min(tc, normalized.fiberPer100g * scale));
    servingSize = rawServingLabel || `${servingQtyNum} g`;
    servingMacros = {
      calories: roundMacro(normalized.caloriesPer100g * scale),
      protein: roundMacro(normalized.proteinPer100g * scale),
      fat: roundMacro(normalized.fatPer100g * scale),
      totalCarbs: tc,
      fiber: fb,
      netCarbs: roundMacro(Math.max(0, tc - fb)),
    };
  }

  return {
    ...normalized,
    barcode: cleanCode,
    servingSize,
    servingMacros,
  };
}
