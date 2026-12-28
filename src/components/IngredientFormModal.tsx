import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Layers,
  Loader2,
  Plus,
  ScanBarcode,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import {
  computeIngredientMacros,
  formatIngredientServing,
  parseServingGrams,
  perServingToPer100g,
  roundMacro,
  sumMacros,
} from '../lib/macros.ts';
import { authFetch } from '../lib/firebase.ts';
import type {
  Ingredient,
  IngredientComponentItem,
  IngredientLookupResult,
  IngredientPayload,
  NutritionLabelResult,
} from '../types.ts';

const CATEGORIES = [
  'Protein',
  'Vegetables',
  'Fats & Oils',
  'Dairy',
  'Nuts & Seeds',
  'Low-Carb Swaps',
  'Packaged / Quick',
  'Snacks',
  'Beverages',
];

const UNITS = [
  { value: 'serving', label: 'serving' },
  { value: 'piece', label: 'piece' },
  { value: 'g', label: 'g' },
  { value: 'oz', label: 'oz' },
  { value: 'tbsp', label: 'tbsp' },
  { value: 'tsp', label: 'tsp' },
  { value: 'cup', label: 'cup' },
  { value: 'l', label: 'litre (L)' },
];

interface IngredientFormModalProps {
  open: boolean;
  onClose: () => void;
  editingIngredient?: Ingredient | null;
  defaultFavorite?: boolean;
  defaultGlobal?: boolean;
  canMarkGlobal?: boolean;
  showFavoriteToggle?: boolean;
  initialMode?: 'barcode' | 'label' | 'composite' | null;
  availableIngredients?: Ingredient[];
  onSave: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
}

interface DraftComponent {
  ingredient: Ingredient;
  quantity: number;
  unit: string;
}

function buildDraftComponent(
  c: IngredientComponentItem,
  byId: Map<number, Ingredient>
): DraftComponent {
  const compId = Number(c.componentIngredientId);
  const found = byId.get(compId);
  if (found) {
    return {
      ingredient: found,
      quantity: Number(c.quantity) > 0 ? Number(c.quantity) : 1,
      unit: c.unit || found.defaultUnit || 'g',
    };
  }

  // Reconstruct a fallback ingredient so saved components are never silently dropped
  // when missing from the viewer's current availableIngredients array.
  const grams = Number(c.grams) || Number(c.macros?.grams) || 0;
  const qty = Number(c.quantity) > 0 ? Number(c.quantity) : 1;
  const factor = grams > 0 ? 100 / grams : 0;
  const fallbackUnit = c.defaultUnit || c.unit || 'g';
  const fallbackGramsPerUnit =
    c.gramsPerUnit && c.gramsPerUnit > 0
      ? c.gramsPerUnit
      : c.unit === 'g'
        ? 1
        : grams > 0
          ? roundMacro(grams / qty)
          : 1;

  const fallbackIngredient: Ingredient = {
    id: compId,
    createdByUserId: null,
    name: c.name || `Ingredient #${compId}`,
    category: c.category || 'Packaged / Quick',
    defaultUnit: fallbackUnit,
    gramsPerUnit: fallbackGramsPerUnit,
    caloriesPer100g:
      typeof c.caloriesPer100g === 'number'
        ? c.caloriesPer100g
        : roundMacro((c.macros?.calories ?? 0) * factor),
    proteinPer100g:
      typeof c.proteinPer100g === 'number'
        ? c.proteinPer100g
        : roundMacro((c.macros?.protein ?? 0) * factor),
    fatPer100g:
      typeof c.fatPer100g === 'number'
        ? c.fatPer100g
        : roundMacro((c.macros?.fat ?? 0) * factor),
    totalCarbsPer100g:
      typeof c.totalCarbsPer100g === 'number'
        ? c.totalCarbsPer100g
        : roundMacro((c.macros?.totalCarbs ?? 0) * factor),
    fiberPer100g:
      typeof c.fiberPer100g === 'number'
        ? c.fiberPer100g
        : roundMacro((c.macros?.fiber ?? 0) * factor),
    isGlobal: false,
    isShared: true,
    isComposite: Boolean(c.isComposite),
  };

  return {
    ingredient: fallbackIngredient,
    quantity: qty,
    unit: c.unit || fallbackUnit,
  };
}

function collectReachableComponentIds(
  startId: number,
  allIngredients: Ingredient[]
): Set<number> {
  const byId = new Map(allIngredients.map((i) => [i.id, i]));
  const reachable = new Set<number>([startId]);
  const stack = [startId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const ing = byId.get(current);
    if (!ing?.components) continue;
    for (const c of ing.components) {
      if (!reachable.has(c.componentIngredientId)) {
        reachable.add(c.componentIngredientId);
        stack.push(c.componentIngredientId);
      }
    }
  }
  return reachable;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string }).name;
  return name === 'AbortError' || name === 'CanceledError';
}

const MAX_LABEL_DIMENSION = 1400;

function readFileAsRawDataUrl(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const match = /^data:([^;]+);base64,(.+)$/i.exec(result);
      if (!match) {
        reject(new Error('Could not read the selected image.'));
        return;
      }
      resolve({ mimeType: match[1].toLowerCase(), base64: match[2] });
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
}

async function prepareImageForUpload(
  file: File
): Promise<{ base64: string; mimeType: string }> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Please choose a JPEG, PNG, or WebP photo of a nutrition label.');
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const largest = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
        const scale = largest > MAX_LABEL_DIMENSION ? MAX_LABEL_DIMENSION / largest : 1;
        const targetW = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
        const targetH = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          readFileAsRawDataUrl(file).then(resolve, reject);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
        if (!match) {
          readFileAsRawDataUrl(file).then(resolve, reject);
          return;
        }
        resolve({ mimeType: 'image/jpeg', base64: match[2] });
      } catch {
        readFileAsRawDataUrl(file).then(resolve, reject);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      readFileAsRawDataUrl(file).then(resolve, reject);
    };
    img.src = objectUrl;
  });
}

export function IngredientFormModal({
  open,
  onClose,
  editingIngredient,
  defaultFavorite = false,
  defaultGlobal = false,
  canMarkGlobal = false,
  showFavoriteToggle = true,
  initialMode = null,
  availableIngredients = [],
  onSave,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
}: IngredientFormModalProps) {
  const [itemKind, setItemKind] = useState<'simple' | 'composite'>('simple');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Packaged / Quick');
  const [inputMode, setInputMode] = useState<'serving' | 'per100g'>('serving');
  const [defaultUnit, setDefaultUnit] = useState('serving');
  const [servingLabel, setServingLabel] = useState('1 serving');
  const [gramsPerUnit, setGramsPerUnit] = useState('100');
  const [barcode, setBarcode] = useState('');
  const [calories, setCalories] = useState('0');
  const [protein, setProtein] = useState('0');
  const [fat, setFat] = useState('0');
  const [totalCarbs, setTotalCarbs] = useState('0');
  const [fiber, setFiber] = useState('0');
  const [isFavorite, setIsFavorite] = useState(defaultFavorite);
  const [isGlobal, setIsGlobal] = useState(defaultGlobal);

  // Composite recipe state
  const [components, setComponents] = useState<DraftComponent[]>([]);
  const [yieldServings, setYieldServings] = useState('1');
  const [compositeUnit, setCompositeUnit] = useState<'piece' | 'serving'>('serving');
  const [instructions, setInstructions] = useState('');
  const [compSearch, setCompSearch] = useState('');
  const [loadingComponents, setLoadingComponents] = useState(false);

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const [labelBusy, setLabelBusy] = useState(false);
  const [activeLookupLabel, setActiveLookupLabel] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const activeLookupAbortRef = useRef<AbortController | null>(null);
  const userModifiedComponentsRef = useRef(false);
  const availableIngredientsRef = useRef<Ingredient[]>(availableIngredients);
  availableIngredientsRef.current = availableIngredients;

  const cancelActiveLookup = (showNote = true) => {
    const controller = activeLookupAbortRef.current;
    if (!controller) return;
    activeLookupAbortRef.current = null;
    controller.abort();
    setLookupBusy(false);
    setBarcodeBusy(false);
    setLabelBusy(false);
    setActiveLookupLabel(null);
    if (labelInputRef.current) labelInputRef.current.value = '';
    if (showNote) {
      setError(null);
      setInfoNote('Lookup cancelled.');
    }
  };

  useEffect(() => {
    if (!open) {
      cancelActiveLookup(false);
      setLoadingComponents(false);
      return;
    }
    cancelActiveLookup(false);
    userModifiedComponentsRef.current = false;
    setLoadingComponents(false);
    setError(null);
    setInfoNote(null);
    setLookupQuery('');
    setCompSearch('');

    let compFetchController: AbortController | null = null;

    if (editingIngredient) {
      setName(editingIngredient.name);
      setCategory(editingIngredient.category || 'Packaged / Quick');
      setBarcode(editingIngredient.barcode || '');
      setIsFavorite(Boolean(editingIngredient.isFavorite));
      setIsGlobal(Boolean(editingIngredient.isGlobal));
      setInstructions(editingIngredient.instructions || '');

      if (editingIngredient.isComposite) {
        setItemKind('composite');
        setYieldServings(String(editingIngredient.yieldServings || 1));
        setCompositeUnit(editingIngredient.defaultUnit === 'piece' ? 'piece' : 'serving');
        setServingLabel(editingIngredient.servingLabel || '');
        const byId = new Map(availableIngredientsRef.current.map((i) => [Number(i.id), i]));
        const initialComps = (editingIngredient.components ?? []).map((c) =>
          buildDraftComponent(c, byId)
        );
        setComponents(initialComps);

        // Fetch the latest saved component list from the server so edits always
        // recall the authoritative components even if the caller passed a stale or partial object.
        compFetchController = new AbortController();
        const signal = compFetchController.signal;
        setLoadingComponents(initialComps.length === 0);
        authFetch(`/api/ingredients/${editingIngredient.id}`, { signal })
          .then(async (res) => {
            if (!res.ok) return;
            const data = await res.json();
            const fresh: Ingredient | undefined = data?.ingredient;
            if (!fresh || signal.aborted || userModifiedComponentsRef.current) return;
            if (fresh.isComposite) {
              const latestById = new Map(
                availableIngredientsRef.current.map((i) => [Number(i.id), i])
              );
              const freshComps = (fresh.components ?? []).map((c) =>
                buildDraftComponent(c, latestById)
              );
              if (freshComps.length > 0 || initialComps.length === 0) {
                setComponents(freshComps);
              }
              setYieldServings(String(fresh.yieldServings || 1));
              setCompositeUnit(fresh.defaultUnit === 'piece' ? 'piece' : 'serving');
              setServingLabel(fresh.servingLabel || '');
              setInstructions(fresh.instructions || '');
            }
          })
          .catch(() => {
            // Keep locally hydrated components on transient fetch errors / abort
          })
          .finally(() => {
            if (!signal.aborted) {
              setLoadingComponents(false);
            }
          });
      } else {
        setItemKind('simple');
        setComponents([]);
        setYieldServings('1');
        setCompositeUnit('serving');
        const isServingUnit =
          editingIngredient.defaultUnit === 'serving' ||
          editingIngredient.defaultUnit === 'piece';
        if (isServingUnit && editingIngredient.gramsPerUnit > 0) {
          const servingMacros = computeIngredientMacros(
            editingIngredient,
            1,
            editingIngredient.defaultUnit
          );
          setInputMode('serving');
          setDefaultUnit(editingIngredient.defaultUnit);
          setServingLabel(formatIngredientServing(editingIngredient));
          setGramsPerUnit(String(roundMacro(editingIngredient.gramsPerUnit)));
          setCalories(String(servingMacros.calories));
          setProtein(String(servingMacros.protein));
          setFat(String(servingMacros.fat));
          setTotalCarbs(String(servingMacros.totalCarbs));
          setFiber(String(servingMacros.fiber));
        } else {
          setInputMode('per100g');
          setDefaultUnit(editingIngredient.defaultUnit || 'g');
          setServingLabel(editingIngredient.servingLabel || '100 g');
          setGramsPerUnit(String(roundMacro(editingIngredient.gramsPerUnit || 1)));
          setCalories(String(roundMacro(editingIngredient.caloriesPer100g)));
          setProtein(String(roundMacro(editingIngredient.proteinPer100g)));
          setFat(String(roundMacro(editingIngredient.fatPer100g)));
          setTotalCarbs(String(roundMacro(editingIngredient.totalCarbsPer100g)));
          setFiber(String(roundMacro(editingIngredient.fiberPer100g)));
        }
      }
      setBarcodeOpen(false);
    } else {
      setItemKind(initialMode === 'composite' ? 'composite' : 'simple');
      setComponents([]);
      setYieldServings('1');
      setCompositeUnit('serving');
      setInstructions('');
      setName('');
      setCategory('Packaged / Quick');
      setInputMode('serving');
      setDefaultUnit('serving');
      setServingLabel('1 serving');
      setGramsPerUnit('100');
      setBarcode('');
      setCalories('0');
      setProtein('0');
      setFat('0');
      setTotalCarbs('0');
      setFiber('0');
      setIsFavorite(defaultFavorite);
      setIsGlobal(defaultGlobal && canMarkGlobal);

      if (initialMode === 'barcode') {
        setBarcodeOpen(true);
      } else {
        setBarcodeOpen(false);
      }
      if (initialMode === 'label') {
        setTimeout(() => {
          labelInputRef.current?.click();
        }, 120);
      }
    }
    return () => {
      if (compFetchController) {
        compFetchController.abort();
      }
    };
  }, [open, editingIngredient, defaultFavorite, defaultGlobal, canMarkGlobal, initialMode]);

  useEffect(() => {
    if (!open || !editingIngredient?.isComposite || userModifiedComponentsRef.current) return;
    if (availableIngredients.length === 0) return;
    const byId = new Map(availableIngredients.map((i) => [Number(i.id), i]));
    setComponents((prev) => {
      if (prev.length === 0) {
        if (!editingIngredient.components || editingIngredient.components.length === 0) return prev;
        return editingIngredient.components.map((c) => buildDraftComponent(c, byId));
      }
      let changed = false;
      const upgraded = prev.map((row) => {
        const match = byId.get(Number(row.ingredient.id));
        if (match && match !== row.ingredient) {
          changed = true;
          return { ...row, ingredient: match };
        }
        return row;
      });
      return changed ? upgraded : prev;
    });
  }, [open, editingIngredient, availableIngredients]);

  useEffect(() => {
    return () => {
      if (activeLookupAbortRef.current) {
        activeLookupAbortRef.current.abort();
        activeLookupAbortRef.current = null;
      }
    };
  }, []);

  const compositeTotals = useMemo(() => {
    return sumMacros(
      components.map((c) => computeIngredientMacros(c.ingredient, c.quantity, c.unit))
    );
  }, [components]);

  const yieldVal = Math.max(0.5, Number(yieldServings) || 1);
  const compGramsPerUnit =
    compositeTotals.grams > 0 ? roundMacro(compositeTotals.grams / yieldVal) : 0;
  const compPer100g =
    compositeTotals.grams > 0
      ? perServingToPer100g(
          {
            calories: compositeTotals.calories,
            protein: compositeTotals.protein,
            fat: compositeTotals.fat,
            totalCarbs: compositeTotals.totalCarbs,
            fiber: compositeTotals.fiber,
          },
          compositeTotals.grams
        )
      : { caloriesPer100g: 0, proteinPer100g: 0, fatPer100g: 0, totalCarbsPer100g: 0, fiberPer100g: 0 };

  const blockedComponentIds = useMemo(() => {
    if (!editingIngredient) return new Set<number>();
    const blocked = new Set<number>([editingIngredient.id]);
    for (const candidate of availableIngredients) {
      if (candidate.id === editingIngredient.id) continue;
      if (
        candidate.isComposite &&
        collectReachableComponentIds(candidate.id, availableIngredients).has(
          editingIngredient.id
        )
      ) {
        blocked.add(candidate.id);
      }
    }
    return blocked;
  }, [editingIngredient, availableIngredients]);

  const filteredComponentChoices = useMemo(() => {
    const q = compSearch.trim().toLowerCase();
    return availableIngredients
      .filter((ing) => !blockedComponentIds.has(ing.id))
      .filter((ing) => {
        if (!q) return true;
        return (
          ing.name.toLowerCase().includes(q) ||
          ing.category.toLowerCase().includes(q)
        );
      })
      .slice(0, 40);
  }, [availableIngredients, blockedComponentIds, compSearch]);

  if (!open) return null;

  const addComponent = (ing: Ingredient) => {
    userModifiedComponentsRef.current = true;
    setComponents((prev) => {
      const idx = prev.findIndex((c) => c.ingredient.id === ing.id);
      if (idx >= 0) {
        return prev.map((c, i) =>
          i === idx
            ? { ...c, quantity: roundMacro(c.quantity + (c.unit === 'g' ? 50 : 1)) }
            : c
        );
      }
      return [
        ...prev,
        {
          ingredient: ing,
          quantity: ing.defaultUnit === 'g' ? 100 : 1,
          unit: ing.defaultUnit || 'g',
        },
      ];
    });
  };

  const num = (v: string) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const netCarbsPreview = roundMacro(Math.max(0, num(totalCarbs) - num(fiber)));
  const gramsVal = num(gramsPerUnit) > 0 ? num(gramsPerUnit) : 100;

  const secondaryPreview =
    inputMode === 'serving'
      ? perServingToPer100g(
          {
            calories: num(calories),
            protein: num(protein),
            fat: num(fat),
            totalCarbs: num(totalCarbs),
            fiber: num(fiber),
          },
          gramsVal
        )
      : {
          calories: roundMacro((num(calories) * gramsVal) / 100),
          protein: roundMacro((num(protein) * gramsVal) / 100),
          fat: roundMacro((num(fat) * gramsVal) / 100),
          totalCarbs: roundMacro((num(totalCarbs) * gramsVal) / 100),
          fiber: roundMacro((num(fiber) * gramsVal) / 100),
        };

  const switchInputMode = (nextMode: 'serving' | 'per100g') => {
    if (nextMode === inputMode) return;
    const weight =
      inputMode === 'serving'
        ? num(gramsPerUnit) || parseServingGrams(servingLabel) || 100
        : num(gramsPerUnit) > 1
          ? num(gramsPerUnit)
          : 100;

    if (nextMode === 'per100g') {
      const converted = perServingToPer100g(
        {
          calories: num(calories),
          protein: num(protein),
          fat: num(fat),
          totalCarbs: num(totalCarbs),
          fiber: num(fiber),
        },
        weight
      );
      setCalories(String(roundMacro(converted.caloriesPer100g)));
      setProtein(String(roundMacro(converted.proteinPer100g)));
      setFat(String(roundMacro(converted.fatPer100g)));
      setTotalCarbs(String(roundMacro(converted.totalCarbsPer100g)));
      setFiber(String(roundMacro(converted.fiberPer100g)));
      setInputMode('per100g');
    } else {
      const factor = weight / 100;
      setCalories(String(roundMacro(num(calories) * factor)));
      setProtein(String(roundMacro(num(protein) * factor)));
      setFat(String(roundMacro(num(fat) * factor)));
      setTotalCarbs(String(roundMacro(num(totalCarbs) * factor)));
      setFiber(String(roundMacro(num(fiber) * factor)));
      setGramsPerUnit(String(roundMacro(weight)));
      if (defaultUnit === 'g') setDefaultUnit('serving');
      setInputMode('serving');
    }
  };

  const handleLookupByName = async () => {
    const query = lookupQuery.trim();
    if (query.length < 2) return;
    cancelActiveLookup(false);
    const controller = new AbortController();
    activeLookupAbortRef.current = controller;
    setLookupBusy(true);
    setActiveLookupLabel(`Looking up nutrition for "${query}"...`);
    setError(null);
    setInfoNote(null);
    try {
      const res = await onLookupIngredient(query, controller.signal);
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted) return;
      setName(res.matchedName);
      setCategory(CATEGORIES.includes(res.category) ? res.category : 'Packaged / Quick');
      setDefaultUnit(res.defaultUnit || 'g');
      setGramsPerUnit(String(res.gramsPerUnit || 1));
      setServingLabel(res.servingSize || (res.defaultUnit === 'g' ? '100 g' : `1 ${res.defaultUnit} (${res.gramsPerUnit} g)`));
      setInputMode('per100g');
      setCalories(String(roundMacro(res.caloriesPer100g)));
      setProtein(String(roundMacro(res.proteinPer100g)));
      setFat(String(roundMacro(res.fatPer100g)));
      setTotalCarbs(String(roundMacro(res.totalCarbsPer100g)));
      setFiber(String(roundMacro(res.fiberPer100g)));
      setInfoNote(`Loaded per-100g nutrition via ${res.source}. Review before saving.`);
    } catch (err) {
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted || isAbortError(err)) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Lookup failed.');
    } finally {
      if (activeLookupAbortRef.current === controller) {
        activeLookupAbortRef.current = null;
        setLookupBusy(false);
        setActiveLookupLabel(null);
      }
    }
  };

  const handleBarcodeDetected = async (code: string) => {
    setBarcodeOpen(false);
    cancelActiveLookup(false);
    const controller = new AbortController();
    activeLookupAbortRef.current = controller;
    setBarcodeBusy(true);
    setActiveLookupLabel(`Looking up barcode ${code}...`);
    setError(null);
    setInfoNote(null);
    try {
      const res = await onLookupBarcode(code, controller.signal);
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted) return;
      setName(res.matchedName);
      setCategory(CATEGORIES.includes(res.category) ? res.category : 'Packaged / Quick');
      setBarcode(res.barcode || code);

      const parsedGrams =
        parseServingGrams(res.servingSize) ??
        (res.gramsPerUnit > 1 ? res.gramsPerUnit : 100);

      if (res.servingMacros) {
        setInputMode('serving');
        setDefaultUnit('serving');
        setServingLabel(res.servingSize || `1 serving (${parsedGrams} g)`);
        setGramsPerUnit(String(roundMacro(parsedGrams)));
        setCalories(String(roundMacro(res.servingMacros.calories)));
        setProtein(String(roundMacro(res.servingMacros.protein)));
        setFat(String(roundMacro(res.servingMacros.fat)));
        setTotalCarbs(String(roundMacro(res.servingMacros.totalCarbs)));
        setFiber(String(roundMacro(res.servingMacros.fiber)));
      } else {
        setInputMode('per100g');
        setDefaultUnit(res.defaultUnit || 'g');
        setServingLabel(res.servingSize || '100 g');
        setGramsPerUnit(String(roundMacro(res.gramsPerUnit || 100)));
        setCalories(String(roundMacro(res.caloriesPer100g)));
        setProtein(String(roundMacro(res.proteinPer100g)));
        setFat(String(roundMacro(res.fatPer100g)));
        setTotalCarbs(String(roundMacro(res.totalCarbsPer100g)));
        setFiber(String(roundMacro(res.fiberPer100g)));
      }
      setInfoNote(`Scanned barcode ${code} via ${res.source}. Verify serving size & macros.`);
    } catch (err) {
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted || isAbortError(err)) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Barcode not found.');
    } finally {
      if (activeLookupAbortRef.current === controller) {
        activeLookupAbortRef.current = null;
        setBarcodeBusy(false);
        setActiveLookupLabel(null);
      }
    }
  };

  const handleLabelFileSelected = async (file: File | undefined) => {
    if (!file) return;
    cancelActiveLookup(false);
    const controller = new AbortController();
    activeLookupAbortRef.current = controller;
    setLabelBusy(true);
    setActiveLookupLabel('Reading nutrition facts label photo...');
    setError(null);
    setInfoNote(null);
    try {
      const { base64, mimeType } = await prepareImageForUpload(file);
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted) return;
      const parsed = await onParseNutritionLabel(base64, mimeType, controller.signal);
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted) return;
      if (parsed.name) setName(parsed.name);
      const sLabel = parsed.servingSize || '1 serving';
      const parsedGrams = parseServingGrams(sLabel) ?? 100;
      setInputMode('serving');
      setDefaultUnit('serving');
      setServingLabel(sLabel);
      setGramsPerUnit(String(roundMacro(parsedGrams)));
      setCalories(String(roundMacro(parsed.calories)));
      setProtein(String(roundMacro(parsed.protein)));
      setFat(String(roundMacro(parsed.fat)));
      setTotalCarbs(String(roundMacro(parsed.totalCarbs)));
      setFiber(String(roundMacro(parsed.fiber)));
      setInfoNote(
        `Read label via ${parsed.source}. Confirm the gram weight per serving for accurate meal scaling.`
      );
    } catch (err) {
      if (activeLookupAbortRef.current !== controller || controller.signal.aborted || isAbortError(err)) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Could not read nutrition label photo.');
    } finally {
      if (activeLookupAbortRef.current === controller) {
        activeLookupAbortRef.current = null;
        setLabelBusy(false);
        setActiveLookupLabel(null);
        if (labelInputRef.current) labelInputRef.current.value = '';
      }
    }
  };

  const handleServingLabelBlur = () => {
    if (inputMode === 'serving') {
      const parsed = parseServingGrams(servingLabel);
      if (parsed && (!gramsPerUnit || Number(gramsPerUnit) === 100)) {
        setGramsPerUnit(String(parsed));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Food / ingredient name is required.');
      return;
    }
    const cleanBarcode = barcode.trim();
    if (cleanBarcode && !/^\d{8,14}$/.test(cleanBarcode)) {
      setError('Barcode must be an 8 to 14 digit UPC/EAN number.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (itemKind === 'composite') {
        if (components.length === 0) {
          setError('Add at least one component ingredient to build this composite item.');
          setSaving(false);
          return;
        }
        if (compositeTotals.grams <= 0) {
          setError('Component ingredient quantities must total more than 0 g.');
          setSaving(false);
          return;
        }
        const payload: IngredientPayload = {
          name: name.trim(),
          category,
          defaultUnit: compositeUnit,
          gramsPerUnit: Math.max(0.1, compGramsPerUnit),
          servingLabel:
            servingLabel.trim() || `1 ${compositeUnit} (${Math.max(0.1, compGramsPerUnit)} g)`,
          barcode: cleanBarcode || null,
          isComposite: true,
          yieldServings: yieldVal,
          instructions: instructions.trim(),
          components: components.map((c) => ({
            ingredientId: c.ingredient.id,
            quantity: Math.max(0.01, Number(c.quantity) || 1),
            unit: c.unit,
          })),
          isFavorite: showFavoriteToggle ? isFavorite : undefined,
          isShared: true,
          ...(canMarkGlobal ? { isGlobal } : {}),
        };
        await onSave(payload, editingIngredient?.id);
        onClose();
        return;
      }

      const payload: IngredientPayload =
        inputMode === 'serving'
          ? {
              name: name.trim(),
              category,
              defaultUnit,
              gramsPerUnit: gramsVal,
              servingLabel: servingLabel.trim() || `1 ${defaultUnit} (${gramsVal} g)`,
              barcode: cleanBarcode || null,
              inputMode: 'serving',
              calories: num(calories),
              protein: num(protein),
              fat: num(fat),
              totalCarbs: num(totalCarbs),
              fiber: Math.min(num(totalCarbs), num(fiber)),
              isComposite: false,
              isFavorite: showFavoriteToggle ? isFavorite : undefined,
              isShared: true,
              ...(canMarkGlobal ? { isGlobal } : {}),
            }
          : {
              name: name.trim(),
              category,
              defaultUnit,
              gramsPerUnit: num(gramsPerUnit) > 0 ? num(gramsPerUnit) : 1,
              servingLabel: servingLabel.trim() || '100 g',
              barcode: cleanBarcode || null,
              inputMode: 'per100g',
              caloriesPer100g: num(calories),
              proteinPer100g: num(protein),
              fatPer100g: num(fat),
              totalCarbsPer100g: num(totalCarbs),
              fiberPer100g: Math.min(num(totalCarbs), num(fiber)),
              isComposite: false,
              isFavorite: showFavoriteToggle ? isFavorite : undefined,
              isShared: true,
              ...(canMarkGlobal ? { isGlobal } : {}),
            };

      await onSave(payload, editingIngredient?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save ingredient.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-[#132A20]/50 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl w-full max-w-xl max-h-[92vh] overflow-y-auto border border-[#E2EBE4] shadow-xl">
          <div className="sticky top-0 bg-white border-b border-[#EDF5EF] px-6 py-4 flex items-center justify-between z-10">
            <div>
              <h2 className="font-display text-lg font-bold text-[#132A20]">
                {editingIngredient ? 'Edit Shared Ingredient' : 'Add Shared Ingredient'}
              </h2>
              <p className="text-xs text-[#527062]">
                {editingIngredient
                  ? 'Scan a barcode or label photo to quickly update macros for this item'
                  : 'Shared with all users for meals, logging & Quick Entry favorites'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close ingredient modal"
              className="min-h-[38px] min-w-[38px] rounded-full hover:bg-[#F6FAF7] flex items-center justify-center text-[#527062] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {/* Simple vs Composite toggle */}
            <div className="grid grid-cols-2 p-1 rounded-xl bg-[#F1F5F2] border border-[#E2EBE4]">
              <button
                type="button"
                onClick={() => {
                  setItemKind('simple');
                  setError(null);
                }}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  itemKind === 'simple'
                    ? 'bg-white text-[#132A20] shadow-xs'
                    : 'text-[#527062] hover:text-[#132A20]'
                }`}
              >
                Single / Packaged Item
              </button>
              <button
                type="button"
                onClick={() => {
                  cancelActiveLookup(false);
                  setItemKind('composite');
                  setError(null);
                }}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  itemKind === 'composite'
                    ? 'bg-white text-[#132A20] shadow-xs'
                    : 'text-[#527062] hover:text-[#132A20]'
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-[#15803D]" />
                <span>Composite Recipe</span>
              </button>
            </div>

            {itemKind === 'simple' && (
              <>
                {/* Scan / Lookup Methods */}
                <div className="rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4] p-3.5 space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBarcodeOpen(true)}
                      disabled={barcodeBusy || labelBusy}
                      className="min-h-[42px] px-3 rounded-xl bg-white border border-[#D4E2D8] hover:border-[#15803D] text-xs font-semibold text-[#132A20] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {barcodeBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#15803D]" />
                      ) : (
                        <ScanBarcode className="w-4 h-4 text-[#15803D]" />
                      )}
                      <span>Scan Barcode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => labelInputRef.current?.click()}
                      disabled={labelBusy || barcodeBusy}
                      className="min-h-[42px] px-3 rounded-xl bg-white border border-[#D4E2D8] hover:border-[#15803D] text-xs font-semibold text-[#132A20] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {labelBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#15803D]" />
                      ) : (
                        <Camera className="w-4 h-4 text-[#15803D]" />
                      )}
                      <span>Read Label Photo</span>
                    </button>
                    <input
                      ref={labelInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => handleLabelFileSelected(e.target.files?.[0])}
                    />
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={lookupQuery}
                      onChange={(e) => setLookupQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLookupByName();
                        }
                      }}
                      disabled={lookupBusy || barcodeBusy || labelBusy}
                      placeholder="Or look up nutrition by food name..."
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-white border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D] disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={handleLookupByName}
                      disabled={lookupBusy || barcodeBusy || labelBusy || lookupQuery.trim().length < 2}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#132A20] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {lookupBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{lookupBusy ? 'Looking Up' : 'Look Up'}</span>
                    </button>
                  </div>

                  {(lookupBusy || barcodeBusy || labelBusy) && (
                    <div className="rounded-xl bg-white border border-[#D4E2D8] px-3 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 text-xs font-medium text-[#132A20]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#15803D] shrink-0" />
                        <span className="truncate">
                          {activeLookupLabel || 'Looking up ingredient...'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => cancelActiveLookup(true)}
                        className="shrink-0 min-h-[28px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[11px] font-semibold text-[#B91C1C] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {infoNote && (
              <div className="rounded-xl bg-[#EDF5EF] border border-[#A7D7B8] px-3.5 py-2.5 text-xs font-medium text-[#166534]">
                {infoNote}
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
                {error}
              </div>
            )}

            {/* Core details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  {itemKind === 'composite' ? 'Composite Ingredient Name' : 'Food / Ingredient Name'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={90}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    itemKind === 'composite'
                      ? 'e.g., Pork & Cabbage Dumplings, Garlic Herb Butter'
                      : 'e.g., Quest Protein Bar, Chicken Breast'
                  }
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {itemKind === 'composite' ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-[#EDF5EF] border border-[#CBE4D3] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#166534]">
                      Auto-calculated from {components.length} component{components.length === 1 ? '' : 's'}
                    </span>
                    <span className="font-mono text-[#132A20] font-semibold tabular-nums">
                      Batch: {compositeTotals.grams} g
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-[#D4E2D7]">
                      <div className="text-[10px] font-sans text-[#527062]">Per {compositeUnit} ({compGramsPerUnit}g)</div>
                      <div className="font-bold text-[#15803D]">
                        {roundMacro(compositeTotals.netCarbs / yieldVal)}g net
                      </div>
                    </div>
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-[#D4E2D7]">
                      <div className="text-[10px] font-sans text-[#527062]">Calories / {compositeUnit}</div>
                      <div className="font-bold text-[#132A20]">
                        {Math.round(compositeTotals.calories / yieldVal)} kcal
                      </div>
                    </div>
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-[#D4E2D7]">
                      <div className="text-[10px] font-sans text-[#527062]">Protein / {compositeUnit}</div>
                      <div className="font-bold text-[#7C3AED]">
                        {roundMacro(compositeTotals.protein / yieldVal)}g
                      </div>
                    </div>
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-[#D4E2D7]">
                      <div className="text-[10px] font-sans text-[#527062]">Per 100g</div>
                      <div className="font-bold text-[#132A20]">
                        {roundMacro(compPer100g.caloriesPer100g)} kcal
                      </div>
                    </div>
                  </div>
                </div>

                {/* Yield & Unit */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Batch Yield
                    </label>
                    <input
                      type="number"
                      min={0.5}
                      max={200}
                      step="any"
                      value={yieldServings}
                      onChange={(e) => setYieldServings(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Yield Unit
                    </label>
                    <select
                      value={compositeUnit}
                      onChange={(e) =>
                        setCompositeUnit(e.target.value === 'piece' ? 'piece' : 'serving')
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    >
                      <option value="serving">serving</option>
                      <option value="piece">piece (e.g., dumpling)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Serving Label (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={servingLabel}
                      onChange={(e) => setServingLabel(e.target.value)}
                      placeholder={`1 ${compositeUnit} (${compGramsPerUnit || 0} g)`}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                  </div>
                </div>

                {/* Selected Components */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#476355]">
                    Component Ingredients ({components.length})
                  </div>
                  {loadingComponents && components.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#D4E2D7] bg-[#F6FAF7] p-4 text-center text-xs text-[#527062] flex items-center justify-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#15803D]" />
                      <span>Loading saved component ingredients...</span>
                    </div>
                  ) : components.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#D4E2D7] bg-[#F6FAF7] p-4 text-center text-xs text-[#527062]">
                      Search and add ingredients below to build this composite recipe.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EDF5EF] border border-[#E2EBE4] rounded-xl bg-white px-3">
                      {components.map((comp, idx) => {
                        const m = computeIngredientMacros(comp.ingredient, comp.quantity, comp.unit);
                        return (
                          <div
                            key={`${comp.ingredient.id}-${idx}`}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-semibold text-[#132A20] truncate">
                                  {comp.ingredient.name}
                                </span>
                                {comp.ingredient.isComposite && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold shrink-0">
                                    Composite
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-[#527062] tabular-nums">
                                {m.netCarbs}g net · {m.protein}g P · {m.calories} kcal ({m.grams}g)
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0.01}
                                step="any"
                                value={comp.quantity}
                                onChange={(e) => {
                                  userModifiedComponentsRef.current = true;
                                  const val = Number(e.target.value) || 0;
                                  setComponents((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, quantity: val } : row
                                    )
                                  );
                                }}
                                className="w-18 min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] text-xs font-mono tabular-nums"
                              />
                              <select
                                value={comp.unit}
                                onChange={(e) => {
                                  userModifiedComponentsRef.current = true;
                                  const unit = e.target.value;
                                  setComponents((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, unit } : row))
                                  );
                                }}
                                className="min-h-[34px] px-1.5 rounded-lg border border-[#D4E2D7] bg-white text-xs"
                              >
                                {UNITS.map((u) => (
                                  <option key={u.value} value={u.value}>
                                    {u.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => {
                                  userModifiedComponentsRef.current = true;
                                  setComponents((prev) => prev.filter((_, i) => i !== idx));
                                }}
                                aria-label={`Remove ${comp.ingredient.name}`}
                                className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Add Component Picker */}
                <div className="rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4] p-3 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={compSearch}
                      onChange={(e) => setCompSearch(e.target.value)}
                      placeholder="Search shared ingredients to add..."
                      className="w-full min-h-[38px] pl-8 pr-3 rounded-xl bg-white border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                  </div>
                  <div className="max-h-44 overflow-y-auto divide-y divide-[#EDF5EF] rounded-xl bg-white border border-[#E2EBE4]">
                    {filteredComponentChoices.length === 0 ? (
                      <div className="p-3 text-center text-xs text-[#527062]">
                        {availableIngredients.length === 0
                          ? 'No ingredients available yet.'
                          : 'No matching ingredients found.'}
                      </div>
                    ) : (
                      filteredComponentChoices.map((ing) => (
                        <button
                          key={ing.id}
                          type="button"
                          onClick={() => addComponent(ing)}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#F6FAF7] cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-[#132A20] truncate">
                                {ing.name}
                              </span>
                              {ing.isComposite && (
                                <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold shrink-0">
                                  Composite
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-[#527062] font-mono">
                              {ing.category} · {roundMacro(Math.max(0, ing.totalCarbsPer100g - ing.fiberPer100g))}g net / 100g
                            </span>
                          </div>
                          <Plus className="w-4 h-4 text-[#15803D] shrink-0" />
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {/* Optional Preparation Instructions */}
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Preparation Instructions (optional)
                  </label>
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="e.g., Mix filling, scoop 1 tbsp into each wrapper, fold and pan-fry 4 minutes..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                  />
                </div>
              </div>
            ) : (
              <>
                {/* Mode Toggle */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
                  <span className="text-xs font-semibold text-[#476355]">
                    Enter nutrition values:
                  </span>
                  <div className="grid grid-cols-2 p-1 rounded-xl bg-[#F1F5F2] border border-[#E2EBE4] w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => switchInputMode('serving')}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        inputMode === 'serving'
                          ? 'bg-white text-[#132A20] shadow-xs'
                          : 'text-[#527062]'
                      }`}
                    >
                      Per Serving
                    </button>
                    <button
                      type="button"
                      onClick={() => switchInputMode('per100g')}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        inputMode === 'per100g'
                          ? 'bg-white text-[#132A20] shadow-xs'
                          : 'text-[#527062]'
                      }`}
                    >
                      Per 100g
                    </button>
                  </div>
                </div>

                {/* Serving metadata */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Serving Description
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={servingLabel}
                      onChange={(e) => setServingLabel(e.target.value)}
                      onBlur={handleServingLabelBlur}
                      placeholder="e.g., 1 bar (45 g)"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Default Unit
                    </label>
                    <select
                      value={defaultUnit}
                      onChange={(e) => setDefaultUnit(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    >
                      {UNITS.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      {inputMode === 'serving' ? 'Grams per Serving' : 'Grams per Unit'}
                    </label>
                    <input
                      type="number"
                      min={0.1}
                      step="any"
                      value={gramsPerUnit}
                      onChange={(e) => setGramsPerUnit(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                  </div>
                </div>

                {/* Macros Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {[
                    { label: 'Calories', val: calories, set: setCalories, unit: 'kcal' },
                    { label: 'Protein', val: protein, set: setProtein, unit: 'g' },
                    { label: 'Fat', val: fat, set: setFat, unit: 'g' },
                    { label: 'Total Carbs', val: totalCarbs, set: setTotalCarbs, unit: 'g' },
                    { label: 'Fiber', val: fiber, set: setFiber, unit: 'g' },
                  ].map((field) => (
                    <div key={field.label}>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                        {field.label} ({field.unit})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        value={field.val}
                        onChange={(e) => field.set(e.target.value)}
                        className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                      />
                    </div>
                  ))}
                </div>

                {/* Live Net Carbs + Conversion Summary */}
                <div className="rounded-xl bg-[#EDF5EF] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-[#166534]">
                    Net Carbs ({inputMode === 'serving' ? 'per serving' : 'per 100g'}):{' '}
                    <span className="font-mono text-sm">{netCarbsPreview}g</span>
                  </div>
                  <div className="text-[#476355] font-mono text-[11px]">
                    {inputMode === 'serving' && 'caloriesPer100g' in secondaryPreview
                      ? `≈ ${roundMacro(secondaryPreview.caloriesPer100g)} kcal · ${roundMacro(secondaryPreview.proteinPer100g)}g P per 100g`
                      : `≈ ${roundMacro((secondaryPreview as { calories: number }).calories)} kcal · ${roundMacro((secondaryPreview as { protein: number }).protein)}g P per ${gramsVal}g`}
                  </div>
                </div>
              </>
            )}

            {/* Barcode + Favorite Toggle */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Barcode (optional UPC/EAN)
                </label>
                <input
                  type="text"
                  maxLength={14}
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="e.g., 012345678905"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D8] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                />
              </div>

              {showFavoriteToggle && (
                <button
                  type="button"
                  onClick={() => setIsFavorite((prev) => !prev)}
                  className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    isFavorite
                      ? 'bg-[#FEF9C3] border-[#FDE047] text-[#854D0E]'
                      : 'bg-[#F6FAF7] border-[#D4E2D8] text-[#476355]'
                  }`}
                >
                  <Star className={`w-4 h-4 ${isFavorite ? 'fill-[#CA8A04] text-[#CA8A04]' : ''}`} />
                  <span>
                    {isFavorite ? 'Favorite (in Quick Entry)' : 'Tag as Favorite'}
                  </span>
                </button>
              )}
            </div>

            {canMarkGlobal && (
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-[#132A20] block">
                    Official catalog (global) item
                  </span>
                  <span className="text-[11px] text-[#527062]">
                    Global catalog items can only be edited or removed by Creators and Admins.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isGlobal}
                  onChange={(e) => setIsGlobal(e.target.checked)}
                  className="w-4 h-4 accent-[#15803D]"
                />
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EDF5EF]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D8] text-xs font-semibold text-[#476355] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || (loadingComponents && itemKind === 'composite' && components.length === 0)}
                className="min-h-[42px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{editingIngredient ? 'Save Changes' : 'Add to Shared List'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      <BarcodeScannerModal
        open={barcodeOpen}
        onClose={() => setBarcodeOpen(false)}
        onDetected={handleBarcodeDetected}
      />
    </>
  );
}
