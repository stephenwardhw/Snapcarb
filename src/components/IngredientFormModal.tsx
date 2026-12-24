import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Loader2,
  ScanBarcode,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import {
  computeIngredientMacros,
  formatIngredientServing,
  parseServingGrams,
  perServingToPer100g,
  roundMacro,
} from '../lib/macros.ts';
import type {
  Ingredient,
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
];

interface IngredientFormModalProps {
  open: boolean;
  onClose: () => void;
  editingIngredient?: Ingredient | null;
  defaultFavorite?: boolean;
  defaultGlobal?: boolean;
  canMarkGlobal?: boolean;
  showFavoriteToggle?: boolean;
  initialMode?: 'barcode' | 'label' | null;
  onSave: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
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
  onSave,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
}: IngredientFormModalProps) {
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
      return;
    }
    cancelActiveLookup(false);
    setError(null);
    setInfoNote(null);
    setLookupQuery('');

    if (editingIngredient) {
      setName(editingIngredient.name);
      setCategory(editingIngredient.category || 'Packaged / Quick');
      setBarcode(editingIngredient.barcode || '');
      setIsFavorite(Boolean(editingIngredient.isFavorite));
      setIsGlobal(Boolean(editingIngredient.isGlobal));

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
      setBarcodeOpen(false);
    } else {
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
  }, [open, editingIngredient, defaultFavorite, defaultGlobal, canMarkGlobal, initialMode]);

  useEffect(() => {
    return () => {
      if (activeLookupAbortRef.current) {
        activeLookupAbortRef.current.abort();
        activeLookupAbortRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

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
                  Food / Ingredient Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={90}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Quest Protein Bar, Chicken Breast"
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
                disabled={saving}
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
