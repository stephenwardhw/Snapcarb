import dns from 'node:dns/promises';
import net from 'node:net';
import { GoogleGenAI } from '@google/genai';
import { normalizeQuantityUnit, roundMacro } from './macros.ts';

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

export interface ExistingIngredientRef {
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

const ALLOWED_MEAL_CATS = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;
const ALLOWED_ING_CATS = [
  'Protein',
  'Vegetables',
  'Fats & Oils',
  'Dairy',
  'Nuts & Seeds',
  'Low-Carb Swaps',
  'Packaged / Quick',
  'Snacks',
  'Beverages',
] as const;
const ALLOWED_UNITS = new Set(['g', 'oz', 'tbsp', 'tsp', 'cup', 'l', 'piece', 'serving']);

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(normalized.slice(7));
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // link-local
    }
    if (normalized.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

export function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function validateExternalUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid http or https recipe URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const host = parsed.hostname.trim().toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    throw new Error('This hostname is not permitted.');
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error('Private or internal network addresses are not permitted.');
  }
  return parsed;
}

export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = validateExternalUrlSyntax(rawUrl);
  const host = parsed.hostname.trim();
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or internal network addresses are not permitted.');
    }
    return parsed;
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve host "${host}".`);
  }
  if (addresses.length === 0) {
    throw new Error(`Could not resolve host "${host}".`);
  }
  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error('Target host resolves to a restricted network address.');
    }
  }
  return parsed;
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
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function readBodyWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error('Remote response exceeded size limit.');
    }
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error('Remote response exceeded size limit.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

async function safeExternalFetch(
  rawUrl: string,
  options: { timeoutMs: number; maxBytes: number; accept: string; externalSignal?: AbortSignal }
): Promise<{ url: string; contentType: string; body: Buffer }> {
  let currentUrl = rawUrl;
  const { signal, cleanup } = createLinkedSignal(options.timeoutMs, options.externalSignal);
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const safeUrl = await assertSafeExternalUrl(currentUrl);
      const res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': 'SnapCarbRecipeBot/1.0 (+recipe-import)',
          Accept: options.accept,
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === 3) {
          throw new Error('Too many redirects while fetching the recipe page.');
        }
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!res.ok) {
        throw new Error(`Remote site returned HTTP ${res.status}.`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const body = await readBodyWithLimit(res, options.maxBytes);
      return { url: safeUrl.toString(), contentType, body };
    }
    throw new Error('Too many redirects while fetching the recipe page.');
  } finally {
    cleanup();
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'External recipe search requires GEMINI_API_KEY to be configured on the server.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

interface RawExtractedRecipe {
  name: string;
  description: string;
  servings: number;
  ingredientLines: string[];
  instructions: string;
  imageUrl: string | null;
  categoryHint: string;
}

function flattenInstructions(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').trim());
  if (Array.isArray(raw)) {
    const steps: string[] = [];
    for (const item of raw) {
      if (typeof item === 'string') {
        const cleaned = decodeHtmlEntities(item.replace(/<[^>]+>/g, ' ').trim());
        if (cleaned) steps.push(cleaned);
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (typeof obj.text === 'string' && obj.text.trim()) {
          steps.push(decodeHtmlEntities(obj.text.replace(/<[^>]+>/g, ' ').trim()));
        } else if (Array.isArray(obj.itemListElement)) {
          const sectionName = typeof obj.name === 'string' ? obj.name.trim() : '';
          if (sectionName) steps.push(`${sectionName}:`);
          const nested = flattenInstructions(obj.itemListElement);
          if (nested) steps.push(nested);
        }
      }
    }
    return steps
      .map((s, idx) => (s.endsWith(':') || /^\d+[.)]/.test(s) ? s : `${idx + 1}. ${s}`))
      .join('\n');
  }
  return '';
}

function extractImageUrl(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const url = extractImageUrl(item);
      if (url) return url;
    }
    return null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.url === 'string') return obj.url.trim() || null;
  }
  return null;
}

function parseYieldServings(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(1, Math.min(24, Math.round(raw)));
  }
  const text = Array.isArray(raw) ? String(raw[0] ?? '') : String(raw ?? '');
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (match) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > 0) {
      return Math.max(1, Math.min(24, Math.round(num)));
    }
  }
  return 2;
}

function findRecipeJsonLd(node: unknown): Record<string, unknown> | null {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeJsonLd(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const type = obj['@type'];
    const isRecipe =
      type === 'Recipe' ||
      (Array.isArray(type) && type.some((t) => String(t).toLowerCase() === 'recipe'));
    if (isRecipe) return obj;
    if (obj['@graph']) return findRecipeJsonLd(obj['@graph']);
  }
  return null;
}

function extractRecipeFromHtml(html: string): RawExtractedRecipe | null {
  const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const recipe = findRecipeJsonLd(parsed);
      if (!recipe) continue;
      const name = decodeHtmlEntities(String(recipe.name ?? '').trim());
      const ingredientLines = Array.isArray(recipe.recipeIngredient)
        ? recipe.recipeIngredient
            .map((line) => decodeHtmlEntities(String(line ?? '').replace(/<[^>]+>/g, ' ').trim()))
            .filter(Boolean)
        : [];
      const instructions = flattenInstructions(recipe.recipeInstructions);
      if (name && (ingredientLines.length > 0 || instructions)) {
        const categoryVal = Array.isArray(recipe.recipeCategory)
          ? String(recipe.recipeCategory[0] ?? '')
          : String(recipe.recipeCategory ?? '');
        return {
          name: name.slice(0, 90),
          description: decodeHtmlEntities(
            String(recipe.description ?? '').replace(/<[^>]+>/g, ' ').trim()
          ).slice(0, 300),
          servings: parseYieldServings(recipe.recipeYield),
          ingredientLines: ingredientLines.slice(0, 40),
          instructions: instructions.slice(0, 4000),
          imageUrl: extractImageUrl(recipe.image),
          categoryHint: categoryVal,
        };
      }
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }
  return null;
}

function extractJsonArrayFromText(text: string): unknown[] {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { recipes?: unknown }).recipes)) {
      return (parsed as { recipes: unknown[] }).recipes;
    }
  } catch {
    const arrStart = candidate.indexOf('[');
    const arrEnd = candidate.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      try {
        const parsed = JSON.parse(candidate.slice(arrStart, arrEnd + 1));
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // ignore
      }
    }
  }
  return [];
}

function extractJsonObjectFromText(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      try {
        const parsed = JSON.parse(candidate.slice(objStart, objEnd + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // ignore
      }
    }
  }
  return null;
}

export async function searchExternalRecipes(
  query: string,
  externalSignal?: AbortSignal
): Promise<{
  results: ExternalRecipeSearchResult[];
  sources: Array<{ title?: string; url: string }>;
}> {
  const cleanQuery = query.trim().slice(0, 160);
  if (cleanQuery.length < 2) {
    throw new Error('Enter at least 2 characters to search external recipe sites.');
  }
  const ai = getGeminiClient();

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    tools: [{ type: 'google_search' }],
    store: false,
    system_instruction:
      'You find real recipes published on external cooking websites using Google Search. Only include genuine URLs returned by search results. Return strictly a JSON array of up to 8 objects with keys: title (string), url (string), description (short 1-sentence string), servingsHint (number or null), netCarbsHint (short string like "6g net carbs" or empty string). Do not invent URLs.',
    input: `Find up to 8 recipes on external websites matching: "${cleanQuery}". Prefer sites with clear ingredients and instructions (such as AllRecipes, Wholesome Yum, Diet Doctor, Serious Eats, Love & Lemons, EatingWell, or similar recipe blogs). Return only the JSON array.`,
  });

  if (externalSignal?.aborted) {
    throw new DOMException('Request cancelled', 'AbortError');
  }

  // Extract grounded web citations from model_output steps
  const citedSources: Array<{ title?: string; url: string }> = [];
  const citedUrlSet = new Set<string>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              try {
                const safe = validateExternalUrlSyntax(ann.url).toString();
                if (!citedUrlSet.has(safe)) {
                  citedUrlSet.add(safe);
                  citedSources.push({ title: ann.title, url: safe });
                }
              } catch {
                // skip unsafe urls
              }
            }
          }
        }
      }
    }
  }

  const parsedArr = extractJsonArrayFromText(interaction.output_text ?? '');
  const results: ExternalRecipeSearchResult[] = [];
  const seenUrls = new Set<string>();

  for (const raw of parsedArr) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const rawUrl = String(obj.url ?? '').trim();
    const title = String(obj.title ?? '').trim().slice(0, 120);
    if (!rawUrl || !title) continue;
    try {
      const safeUrl = validateExternalUrlSyntax(rawUrl).toString();
      if (seenUrls.has(safeUrl)) continue;
      // Prefer grounded citations when citations are present
      if (citedUrlSet.size > 0 && !citedUrlSet.has(safeUrl)) {
        continue;
      }
      seenUrls.add(safeUrl);
      const servingsNum = Number(obj.servingsHint);
      results.push({
        title,
        url: safeUrl,
        sourceDomain: extractDomain(safeUrl),
        description: String(obj.description ?? '').trim().slice(0, 220),
        servingsHint:
          Number.isFinite(servingsNum) && servingsNum > 0
            ? Math.min(24, Math.round(servingsNum))
            : undefined,
        netCarbsHint: String(obj.netCarbsHint ?? '').trim().slice(0, 40) || undefined,
      });
    } catch {
      // skip invalid URLs
    }
  }

  // Fallback: populate from grounded url_citation entries if JSON output omitted URLs
  if (results.length === 0 && citedSources.length > 0) {
    for (const src of citedSources.slice(0, 8)) {
      if (seenUrls.has(src.url)) continue;
      seenUrls.add(src.url);
      results.push({
        title: (src.title || extractDomain(src.url) || 'Recipe').slice(0, 120),
        url: src.url,
        sourceDomain: extractDomain(src.url),
        description: 'Found via web search. Click Import to preview ingredients and instructions.',
      });
    }
  }

  return { results, sources: citedSources };
}

function matchExistingIngredient(
  name: string,
  existing: ExistingIngredientRef[]
): ExistingIngredientRef | null {
  const clean = name.trim().toLowerCase();
  if (!clean) return null;
  const exact = existing.find((e) => e.name.trim().toLowerCase() === clean);
  if (exact) return exact;
  return null;
}

function sanitizeMealCategory(raw: string): ImportedRecipeDraft['category'] {
  const lower = raw.toLowerCase();
  for (const cat of ALLOWED_MEAL_CATS) {
    if (lower.includes(cat.toLowerCase())) return cat;
  }
  return 'Dinner';
}

function sanitizeIngCategory(raw: string): string {
  const found = ALLOWED_ING_CATS.find((c) => c.toLowerCase() === raw.trim().toLowerCase());
  return found ?? 'Packaged / Quick';
}

async function fetchSafeImageDataUrl(
  rawUrl: string | null,
  externalSignal?: AbortSignal
): Promise<string | null> {
  if (!rawUrl) return null;
  try {
    const fetched = await safeExternalFetch(rawUrl, {
      timeoutMs: 6000,
      maxBytes: 2 * 1024 * 1024,
      accept: 'image/jpeg,image/png,image/webp',
      externalSignal,
    });
    let mime = '';
    if (fetched.contentType.includes('image/jpeg') || fetched.contentType.includes('image/jpg')) {
      mime = 'image/jpeg';
    } else if (fetched.contentType.includes('image/png')) {
      mime = 'image/png';
    } else if (fetched.contentType.includes('image/webp')) {
      mime = 'image/webp';
    }
    if (!mime || fetched.body.byteLength < 64) return null;
    return `data:${mime};base64,${fetched.body.toString('base64')}`;
  } catch {
    return null;
  }
}

async function normalizeRecipeWithGemini(
  rawRecipe: RawExtractedRecipe,
  sourceUrl: string | null,
  existingIngredients: ExistingIngredientRef[],
  externalSignal?: AbortSignal
): Promise<ImportedRecipeDraft> {
  const ai = getGeminiClient();

  const existingNamesHint = existingIngredients
    .slice(0, 120)
    .map((i) => i.name)
    .join(', ');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction:
      'You are a precise recipe parser and USDA-aligned nutritionist. Convert raw recipe ingredients into structured measurements and accurate per-100g macros. Always keep fiberPer100g <= totalCarbsPer100g. Allowed units: g, oz, tbsp, tsp, cup, l, piece, serving. Allowed ingredient categories: Protein, Vegetables, Fats & Oils, Dairy, Nuts & Seeds, Low-Carb Swaps, Packaged / Quick, Snacks, Beverages. Allowed meal categories: Breakfast, Lunch, Dinner, Snack, Dessert. If an ingredient matches one in the user database list closely, reuse that exact database name.',
    input: JSON.stringify({
      recipeName: rawRecipe.name,
      description: rawRecipe.description,
      servings: rawRecipe.servings,
      categoryHint: rawRecipe.categoryHint,
      ingredientLines: rawRecipe.ingredientLines,
      instructions: rawRecipe.instructions,
      existingDatabaseIngredientsSample: existingNamesHint,
    }),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          category: { type: 'string' },
          servings: { type: 'number' },
          instructions: { type: 'string' },
          ingredients: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                rawLine: { type: 'string' },
                quantity: { type: 'number' },
                unit: { type: 'string' },
                category: { type: 'string' },
                gramsPerUnit: { type: 'number' },
                caloriesPer100g: { type: 'number' },
                proteinPer100g: { type: 'number' },
                fatPer100g: { type: 'number' },
                totalCarbsPer100g: { type: 'number' },
                fiberPer100g: { type: 'number' },
              },
              required: [
                'name',
                'quantity',
                'unit',
                'category',
                'gramsPerUnit',
                'caloriesPer100g',
                'proteinPer100g',
                'fatPer100g',
                'totalCarbsPer100g',
                'fiberPer100g',
              ],
            },
          },
        },
        required: ['name', 'category', 'servings', 'instructions', 'ingredients'],
      },
    },
  });

  if (externalSignal?.aborted) {
    throw new DOMException('Request cancelled', 'AbortError');
  }

  const parsed = extractJsonObjectFromText(interaction.output_text ?? '');
  if (!parsed) {
    throw new Error('Could not parse structured recipe details.');
  }

  const rawIngs = Array.isArray(parsed.ingredients) ? parsed.ingredients : [];
  const ingredients: ImportedRecipeIngredientDraft[] = rawIngs
    .slice(0, 40)
    .map((item): ImportedRecipeIngredientDraft | null => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const name = String(obj.name ?? '').trim().slice(0, 90);
      if (!name) return null;
      const matched = matchExistingIngredient(name, existingIngredients);
      const normUnit = normalizeQuantityUnit(obj.unit);
      const unit: string = normUnit && ALLOWED_UNITS.has(normUnit) ? normUnit : 'g';
      const quantity = Math.max(0.05, Math.min(50000, roundMacro(Number(obj.quantity) || 1)));
      const totalCarbsPer100g = matched
        ? matched.totalCarbsPer100g
        : Math.max(0, roundMacro(Number(obj.totalCarbsPer100g) || 0));
      const fiberPer100g = matched
        ? matched.fiberPer100g
        : Math.max(0, Math.min(totalCarbsPer100g, roundMacro(Number(obj.fiberPer100g) || 0)));

      return {
        name: matched ? matched.name : name,
        rawLine: String(obj.rawLine ?? `${quantity} ${unit} ${name}`).trim().slice(0, 180),
        quantity,
        unit,
        category: matched ? matched.category : sanitizeIngCategory(String(obj.category ?? '')),
        gramsPerUnit: matched
          ? matched.gramsPerUnit
          : Math.max(0.1, roundMacro(Number(obj.gramsPerUnit) || (unit === 'g' ? 1 : 30))),
        caloriesPer100g: matched
          ? matched.caloriesPer100g
          : Math.max(0, roundMacro(Number(obj.caloriesPer100g) || 0)),
        proteinPer100g: matched
          ? matched.proteinPer100g
          : Math.max(0, roundMacro(Number(obj.proteinPer100g) || 0)),
        fatPer100g: matched
          ? matched.fatPer100g
          : Math.max(0, roundMacro(Number(obj.fatPer100g) || 0)),
        totalCarbsPer100g,
        fiberPer100g,
        matchedIngredientId: matched ? matched.id : null,
        matchedIngredientName: matched ? matched.name : null,
      };
    })
    .filter((x): x is ImportedRecipeIngredientDraft => x !== null);

  if (ingredients.length === 0) {
    throw new Error('No ingredients could be extracted from this recipe.');
  }

  const imageDataUrl = await fetchSafeImageDataUrl(rawRecipe.imageUrl, externalSignal);

  return {
    name: String(parsed.name || rawRecipe.name).trim().slice(0, 90),
    description: String(parsed.description || rawRecipe.description).trim().slice(0, 300),
    category: sanitizeMealCategory(String(parsed.category || rawRecipe.categoryHint || 'Dinner')),
    servings: Math.max(0.5, Math.min(24, roundMacro(Number(parsed.servings) || rawRecipe.servings || 2))),
    instructions: String(parsed.instructions || rawRecipe.instructions).trim().slice(0, 4000),
    sourceUrl,
    sourceDomain: sourceUrl ? extractDomain(sourceUrl) : null,
    imageDataUrl,
    ingredients,
  };
}

export async function importRecipeFromUrl(
  rawUrl: string,
  existingIngredients: ExistingIngredientRef[],
  externalSignal?: AbortSignal
): Promise<ImportedRecipeDraft> {
  const safeUrl = (await assertSafeExternalUrl(rawUrl)).toString();
  let extracted: RawExtractedRecipe | null = null;

  // Attempt fast direct HTML fetch + Schema.org JSON-LD parsing first
  try {
    const fetched = await safeExternalFetch(safeUrl, {
      timeoutMs: 9000,
      maxBytes: 2 * 1024 * 1024,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      externalSignal,
    });
    if (fetched.contentType.includes('html') || fetched.body.toString('utf8').includes('<html')) {
      extracted = extractRecipeFromHtml(fetched.body.toString('utf8'));
    }
  } catch (err) {
    if (externalSignal?.aborted) throw err;
    // Fall back to Gemini url_context below
  }

  if (!extracted) {
    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      tools: [{ type: 'url_context' }],
      store: false,
      system_instruction:
        'Extract the recipe from the provided webpage URL. Return strictly a JSON object with keys: name (string), description (string), servings (number), categoryHint (string), ingredientLines (array of strings, each including quantity/unit/ingredient), instructions (string with numbered steps separated by newlines), imageUrl (string or null). If no recipe is found on the page, return {"error":"No recipe found"}.',
      input: `Extract the full recipe from this URL: ${safeUrl}`,
    });

    if (externalSignal?.aborted) {
      throw new DOMException('Request cancelled', 'AbortError');
    }

    const obj = extractJsonObjectFromText(interaction.output_text ?? '');
    if (!obj || obj.error) {
      throw new Error(
        'Could not extract a recipe from that URL. Try another link or paste the recipe text directly.'
      );
    }

    const ingredientLines = Array.isArray(obj.ingredientLines)
      ? obj.ingredientLines.map((s) => String(s ?? '').trim()).filter(Boolean)
      : [];
    const name = String(obj.name ?? '').trim();
    if (!name || ingredientLines.length === 0) {
      throw new Error(
        'Could not find ingredients on that page. Try pasting the recipe text directly.'
      );
    }

    let imageUrl: string | null = null;
    if (typeof obj.imageUrl === 'string' && obj.imageUrl.trim()) {
      try {
        imageUrl = validateExternalUrlSyntax(obj.imageUrl.trim()).toString();
      } catch {
        imageUrl = null;
      }
    }

    extracted = {
      name: name.slice(0, 90),
      description: String(obj.description ?? '').trim().slice(0, 300),
      servings: parseYieldServings(obj.servings),
      ingredientLines: ingredientLines.slice(0, 40),
      instructions: String(obj.instructions ?? '').trim().slice(0, 4000),
      imageUrl,
      categoryHint: String(obj.categoryHint ?? 'Dinner'),
    };
  }

  return normalizeRecipeWithGemini(extracted, safeUrl, existingIngredients, externalSignal);
}

export async function importRecipeFromText(
  rawText: string,
  sourceUrl: string | null,
  existingIngredients: ExistingIngredientRef[],
  externalSignal?: AbortSignal
): Promise<ImportedRecipeDraft> {
  const cleaned = rawText.trim().slice(0, 12000);
  if (cleaned.length < 15) {
    throw new Error('Paste the recipe title, ingredients, and instructions.');
  }
  let validSourceUrl: string | null = null;
  if (sourceUrl && sourceUrl.trim()) {
    validSourceUrl = validateExternalUrlSyntax(sourceUrl.trim()).toString();
  }

  const ai = getGeminiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction:
      'Extract a recipe from pasted plain text. Return strictly a JSON object with keys: name, description, servings (number), categoryHint, ingredientLines (array of strings), instructions (numbered steps separated by newlines).',
    input: cleaned,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          servings: { type: 'number' },
          categoryHint: { type: 'string' },
          ingredientLines: { type: 'array', items: { type: 'string' } },
          instructions: { type: 'string' },
        },
        required: ['name', 'servings', 'ingredientLines', 'instructions'],
      },
    },
  });

  if (externalSignal?.aborted) {
    throw new DOMException('Request cancelled', 'AbortError');
  }

  const obj = extractJsonObjectFromText(interaction.output_text ?? '');
  if (!obj) {
    throw new Error('Could not read a recipe from the pasted text.');
  }

  const extracted: RawExtractedRecipe = {
    name: String(obj.name ?? 'Imported Recipe').trim().slice(0, 90),
    description: String(obj.description ?? '').trim().slice(0, 300),
    servings: parseYieldServings(obj.servings),
    ingredientLines: Array.isArray(obj.ingredientLines)
      ? obj.ingredientLines.map((s) => String(s ?? '').trim()).filter(Boolean).slice(0, 40)
      : [],
    instructions: String(obj.instructions ?? '').trim().slice(0, 4000),
    imageUrl: null,
    categoryHint: String(obj.categoryHint ?? 'Dinner'),
  };

  if (extracted.ingredientLines.length === 0) {
    throw new Error('No ingredients were detected in the pasted text.');
  }

  return normalizeRecipeWithGemini(extracted, validSourceUrl, existingIngredients, externalSignal);
}
