import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BookmarkCheck,
  Calendar,
  Camera,
  CheckCircle2,
  Copy,
  Edit3,
  Flame,
  Globe,
  Loader2,
  Lock,
  Plus,
  ScanBarcode,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { MacroRing } from './MacroRing.tsx';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import type {
  DailyLogEntry,
  Ingredient,
  IngredientLookupResult,
  MacroGoals,
  MacroTotals,
  Meal,
  NutritionLabelResult,
  QuickItem,
} from '../types.ts';
import { computeIngredientMacros, roundMacro } from '../lib/macros.ts';
import { GOAL_STRATEGIES } from '../lib/bodyMetrics.ts';

interface DailyTrackerViewProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  entries: DailyLogEntry[];
  totals: MacroTotals;
  goals: MacroGoals;
  meals: Meal[];
  sharedMeals: Meal[];
  ingredients: Ingredient[];
  quickItems: QuickItem[];
  sharedQuickItems: QuickItem[];
  allowCommunitySharing: boolean;
  loading: boolean;
  onLogMeal: (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity?: number;
    unit?: string;
    entryName?: string;
    calories?: number;
    protein?: number;
    fat?: number;
    totalCarbs?: number;
    fiber?: number;
    servings?: number;
    mealSlot: string;
    logDate: string;
    notes?: string;
  }) => Promise<void>;
  onMoveLog: (id: number, targetDate: string, targetSlot: string) => Promise<void>;
  onUpdateLog: (
    id: number,
    payload: {
      entryName?: string;
      servings?: number;
      calories?: number;
      protein?: number;
      fat?: number;
      totalCarbs?: number;
      fiber?: number;
      notes?: string;
      mealSlot?: string;
      logDate?: string;
    }
  ) => Promise<void>;
  onDeleteLog: (id: number) => Promise<void>;
  onSaveQuickItem: (payload: {
    name: string;
    servingNote: string;
    calories: number;
    protein: number;
    fat: number;
    totalCarbs: number;
    fiber: number;
    isShared?: boolean;
  }) => Promise<QuickItem>;
  onUpdateQuickItem: (
    id: number,
    payload: {
      name: string;
      servingNote: string;
      calories: number;
      protein: number;
      fat: number;
      totalCarbs: number;
      fiber: number;
      isShared?: boolean;
    }
  ) => Promise<QuickItem>;
  onDeleteQuickItem: (id: number) => Promise<void>;
  onToggleShareQuickItem: (id: number, isShared: boolean) => Promise<void>;
  onCloneQuickItem: (id: number) => Promise<void>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string
  ) => Promise<NutritionLabelResult>;
  onLookupBarcode: (code: string) => Promise<IngredientLookupResult>;
}

const SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'] as const;

function buildWeekStrip(anchorDate: string) {
  const days: { iso: string; dow: string; dayNum: string }[] = [];
  const base = new Date(`${anchorDate}T12:00:00Z`);
  for (let offset = -5; offset <= 1; offset++) {
    const d = new Date(base);
    d.setUTCDate(base.getUTCDate() + offset);
    const iso = d.toISOString().slice(0, 10);
    const dow = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const dayNum = String(d.getUTCDate());
    days.push({ iso, dow, dayNum });
  }
  return days;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

async function prepareImageForUpload(
  file: File
): Promise<{ base64: string; mimeType: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image.'));
    reader.readAsDataURL(file);
  });

  // Downscale oversized smartphone images via canvas for fast, reliable upload
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image file.'));
    el.src = dataUrl;
  });

  const maxDim = 1400;
  let targetW = img.width;
  let targetH = img.height;
  if (targetW > maxDim || targetH > maxDim) {
    const scale = maxDim / Math.max(targetW, targetH);
    targetW = Math.round(targetW * scale);
    targetH = Math.round(targetH * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg',
    };
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const compressedUrl = canvas.toDataURL(outMime, 0.85);
  const commaIdx = compressedUrl.indexOf(',');
  return {
    base64: commaIdx >= 0 ? compressedUrl.slice(commaIdx + 1) : compressedUrl,
    mimeType: outMime,
  };
}

export const DailyTrackerView: React.FC<DailyTrackerViewProps> = ({
  selectedDate,
  onSelectDate,
  entries,
  totals,
  goals,
  meals,
  sharedMeals,
  ingredients,
  quickItems,
  sharedQuickItems,
  allowCommunitySharing,
  loading,
  onLogMeal,
  onMoveLog,
  onUpdateLog,
  onDeleteLog,
  onSaveQuickItem,
  onUpdateQuickItem,
  onDeleteQuickItem,
  onToggleShareQuickItem,
  onCloneQuickItem,
  onParseNutritionLabel,
  onLookupBarcode,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [logMode, setLogMode] = useState<'meal' | 'ingredient' | 'custom'>('meal');
  const [mealSlot, setMealSlot] = useState<string>('Lunch');
  const [mealSearch, setMealSearch] = useState('');
  const [selectedMealId, setSelectedMealId] = useState<number>(0);
  const [servings, setServings] = useState<string>('1');
  const [ingredientSearch, setIngredientSearch] = useState('');
  const [selectedIngId, setSelectedIngId] = useState<number>(0);
  const [ingQty, setIngQty] = useState<string>('100');
  const [ingUnit, setIngUnit] = useState<string>('g');

  // Quick Entry + Saved Quick Items + Label Scanner
  const [selectedQuickItemId, setSelectedQuickItemId] = useState<number>(0);
  const [customName, setCustomName] = useState('');
  const [customServingNote, setCustomServingNote] = useState('1 serving');
  const [customServings, setCustomServings] = useState('1');
  const [customCals, setCustomCals] = useState('250');
  const [customProtein, setCustomProtein] = useState('20');
  const [customFat, setCustomFat] = useState('16');
  const [customTotalCarbs, setCustomTotalCarbs] = useState('4');
  const [customFiber, setCustomFiber] = useState('1');
  const [saveAsQuickItem, setSaveAsQuickItem] = useState(false);
  const [saveShareQuickItem, setSaveShareQuickItem] = useState(false);
  const [labelScanning, setLabelScanning] = useState(false);
  const [labelScanNote, setLabelScanNote] = useState<string | null>(null);
  const [barcodeTarget, setBarcodeTarget] = useState<'quick_entry' | 'quick_manager' | null>(null);

  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Quick Items Manager Modal
  const [manageQuickOpen, setManageQuickOpen] = useState(false);
  const [editingQuickId, setEditingQuickId] = useState<number | null>(null);
  const [qiName, setQiName] = useState('');
  const [qiServing, setQiServing] = useState('1 serving');
  const [qiCals, setQiCals] = useState('0');
  const [qiProtein, setQiProtein] = useState('0');
  const [qiFat, setQiFat] = useState('0');
  const [qiCarbs, setQiCarbs] = useState('0');
  const [qiFiber, setQiFiber] = useState('0');
  const [qiShared, setQiShared] = useState(false);
  const [qiSaving, setQiSaving] = useState(false);
  const [qiScanning, setQiScanning] = useState(false);
  const [qiError, setQiError] = useState<string | null>(null);
  const [togglingShareId, setTogglingShareId] = useState<number | null>(null);
  const [cloningQuickId, setCloningQuickId] = useState<number | null>(null);
  const [copiedShareCodeId, setCopiedShareCodeId] = useState<number | null>(null);

  // Move Entry Modal
  const [movingEntry, setMovingEntry] = useState<DailyLogEntry | null>(null);
  const [moveTargetDate, setMoveTargetDate] = useState(selectedDate);
  const [moveTargetSlot, setMoveTargetSlot] = useState<string>('Lunch');
  const [moveSubmitting, setMoveSubmitting] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [movedBanner, setMovedBanner] = useState<{
    entryName: string;
    targetDate: string;
    targetSlot: string;
  } | null>(null);

  // Edit Logged Entry Macros Modal
  const [editingEntry, setEditingEntry] = useState<DailyLogEntry | null>(null);
  const [editEntryName, setEditEntryName] = useState('');
  const [editEntryServings, setEditEntryServings] = useState('1');
  const [editEntryCals, setEditEntryCals] = useState('0');
  const [editEntryProtein, setEditEntryProtein] = useState('0');
  const [editEntryFat, setEditEntryFat] = useState('0');
  const [editEntryTotalCarbs, setEditEntryTotalCarbs] = useState('0');
  const [editEntryFiber, setEditEntryFiber] = useState('0');
  const [editEntryNotes, setEditEntryNotes] = useState('');
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const weekDays = useMemo(() => buildWeekStrip(selectedDate), [selectedDate]);
  const allAvailableMeals = useMemo(() => {
    const myIds = new Set(meals.map((m) => m.id));
    return [...meals, ...sharedMeals.filter((m) => !myIds.has(m.id))];
  }, [meals, sharedMeals]);

  const communityOnlyQuickItems = useMemo(() => {
    const myIds = new Set(quickItems.map((q) => q.id));
    const myUserId = quickItems[0]?.userId;
    return sharedQuickItems.filter(
      (q) => !myIds.has(q.id) && (myUserId === undefined || q.userId !== myUserId)
    );
  }, [quickItems, sharedQuickItems]);

  const filteredMeals = useMemo(() => {
    const q = mealSearch.trim().toLowerCase();
    if (!q) return allAvailableMeals;
    return allAvailableMeals.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
    );
  }, [allAvailableMeals, mealSearch]);

  const filteredIngredients = useMemo(() => {
    const q = ingredientSearch.trim().toLowerCase();
    if (!q) return ingredients;
    return ingredients.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
    );
  }, [ingredients, ingredientSearch]);

  const activeMeal =
    filteredMeals.find((m) => m.id === selectedMealId) ?? filteredMeals[0];
  const activeIng =
    filteredIngredients.find((i) => i.id === selectedIngId) ?? filteredIngredients[0];

  const previewMacros = useMemo(() => {
    if (logMode === 'meal' && activeMeal) {
      const ratio = (Number(servings) || 1) / Math.max(0.5, activeMeal.servings);
      return {
        netCarbs: roundMacro(activeMeal.totalNetCarbs * ratio),
        protein: roundMacro(activeMeal.totalProtein * ratio),
        fat: roundMacro(activeMeal.totalFat * ratio),
        calories: roundMacro(activeMeal.totalCalories * ratio),
      };
    }
    if (logMode === 'ingredient') {
      if (!activeIng) {
        return { netCarbs: 0, protein: 0, fat: 0, calories: 0 };
      }
      const m = computeIngredientMacros(activeIng, Number(ingQty) || 0, ingUnit);
      return {
        netCarbs: m.netCarbs,
        protein: m.protein,
        fat: m.fat,
        calories: m.calories,
      };
    }
    const mult = Math.max(0.01, Number(customServings) || 1);
    const tc = roundMacro(Math.max(0, Number(customTotalCarbs) || 0) * mult);
    const rawFb = roundMacro(Math.max(0, Number(customFiber) || 0) * mult);
    const fb = roundMacro(Math.max(0, Math.min(tc, rawFb)));
    return {
      netCarbs: roundMacro(Math.max(0, tc - fb)),
      protein: roundMacro(Math.max(0, Number(customProtein) || 0) * mult),
      fat: roundMacro(Math.max(0, Number(customFat) || 0) * mult),
      calories: roundMacro(Math.max(0, Number(customCals) || 0) * mult),
    };
  }, [
    logMode,
    activeMeal,
    servings,
    activeIng,
    ingQty,
    ingUnit,
    customServings,
    customTotalCarbs,
    customFiber,
    customProtein,
    customFat,
    customCals,
  ]);

  const goalStrategy = goals.goalStrategy || 'carb_control';
  const isCalorieFocus = goalStrategy === 'calorie_control';
  const strategyInfo =
    GOAL_STRATEGIES.find((s) => s.id === goalStrategy) ?? GOAL_STRATEGIES[0];

  const netCarbRemaining = roundMacro(goals.netCarbsGoal - totals.netCarbs);
  const isOverCarbs = totals.netCarbs > goals.netCarbsGoal;
  const isNearCarbs = !isOverCarbs && totals.netCarbs >= goals.netCarbsGoal * 0.85;

  const caloriesRemaining = Math.round(goals.caloriesGoal - totals.calories);
  const isOverCals = totals.calories > goals.caloriesGoal;
  const isNearCals = !isOverCals && totals.calories >= goals.caloriesGoal * 0.9;

  const isPrimaryOver = isCalorieFocus ? isOverCals : isOverCarbs;
  const statusText = isCalorieFocus
    ? isOverCals
      ? `Over calorie target by ${Math.abs(caloriesRemaining)} kcal`
      : isNearCals
        ? `Close to limit · ${caloriesRemaining} kcal remaining`
        : `On pace · ${caloriesRemaining} kcal remaining`
    : isOverCarbs
      ? `Over target by ${roundMacro(totals.netCarbs - goals.netCarbsGoal)}g net carbs`
      : isNearCarbs
        ? `Almost at limit · ${netCarbRemaining}g net carbs left`
        : `Low-carb sweet spot · ${netCarbRemaining}g net carbs left`;

  const openModal = (slot: string = 'Lunch', mode: 'meal' | 'ingredient' | 'custom' = 'meal') => {
    setMealSlot(slot);
    setLogMode(mode);
    setMealSearch('');
    setIngredientSearch('');
    if (!selectedMealId && allAvailableMeals.length > 0) {
      setSelectedMealId(allAvailableMeals[0].id);
    }
    if (!selectedIngId && ingredients.length > 0) {
      setSelectedIngId(ingredients[0].id);
      setIngUnit(ingredients[0].defaultUnit || 'g');
      setIngQty(ingredients[0].defaultUnit === 'g' ? '100' : '1');
    }
    setLabelScanNote(null);
    setFormError(null);
    setCustomServings('1');
    setModalOpen(true);
  };

  const applyQuickItemToForm = (item: QuickItem) => {
    const isOwn = quickItems.some((q) => q.id === item.id);
    setSelectedQuickItemId(item.id);
    setCustomName(item.name);
    setCustomServingNote(item.servingNote || '1 serving');
    setCustomServings('1');
    setCustomCals(String(item.calories));
    setCustomProtein(String(item.protein));
    setCustomFat(String(item.fat));
    setCustomTotalCarbs(String(item.totalCarbs));
    setCustomFiber(String(item.fiber));
    setSaveAsQuickItem(false);
    setSaveShareQuickItem(false);
    setLabelScanNote(
      isOwn
        ? `Loaded saved quick item "${item.name}" (${item.servingNote})`
        : `Loaded shared quick item "${item.name}" by ${item.authorName || 'Community'} (${item.servingNote})`
    );
  };

  const handleLabelUploadInQuickEntry = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFormError(null);
    setLabelScanNote(null);
    setLabelScanning(true);
    try {
      const { base64, mimeType } = await prepareImageForUpload(file);
      const parsed = await onParseNutritionLabel(base64, mimeType);
      setSelectedQuickItemId(0);
      setCustomName(parsed.name);
      setCustomServingNote(parsed.servingSize || '1 serving');
      setCustomServings('1');
      setCustomCals(String(parsed.calories));
      setCustomProtein(String(parsed.protein));
      setCustomFat(String(parsed.fat));
      setCustomTotalCarbs(String(parsed.totalCarbs));
      setCustomFiber(String(parsed.fiber));
      setSaveAsQuickItem(true);
      setLabelScanNote(
        `Scanned label (${parsed.servingSize}): ${parsed.netCarbs}g net carbs, ${parsed.calories} kcal. Review and save!`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to scan nutrition label.');
    } finally {
      setLabelScanning(false);
    }
  };

  const handleBarcodeDetectedForQuick = async (code: string) => {
    const result = await onLookupBarcode(code);
    const servingLabel = result.servingSize || '100 g';
    const macros = result.servingMacros ?? {
      calories: result.caloriesPer100g,
      protein: result.proteinPer100g,
      fat: result.fatPer100g,
      totalCarbs: result.totalCarbsPer100g,
      fiber: result.fiberPer100g,
      netCarbs: result.netCarbsPer100g,
    };

    if (barcodeTarget === 'quick_manager') {
      setQiError(null);
      setQiName(result.matchedName);
      setQiServing(servingLabel);
      setQiCals(String(macros.calories));
      setQiProtein(String(macros.protein));
      setQiFat(String(macros.fat));
      setQiCarbs(String(macros.totalCarbs));
      setQiFiber(String(macros.fiber));
      return;
    }

    setFormError(null);
    setSelectedQuickItemId(0);
    setCustomName(result.matchedName);
    setCustomServingNote(servingLabel);
    setCustomServings('1');
    setCustomCals(String(macros.calories));
    setCustomProtein(String(macros.protein));
    setCustomFat(String(macros.fat));
    setCustomTotalCarbs(String(macros.totalCarbs));
    setCustomFiber(String(macros.fiber));
    setSaveAsQuickItem(true);
    setLabelScanNote(
      `Scanned barcode ${code} (${servingLabel}): ${macros.netCarbs}g net carbs, ${macros.calories} kcal. Review and save!`
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (logMode === 'meal') {
        if (!activeMeal) throw new Error('Create or choose a meal first.');
        await onLogMeal({
          mealId: activeMeal.id,
          servings: Math.max(0.01, Number(servings) || 1),
          mealSlot,
          logDate: selectedDate,
          notes,
        });
      } else if (logMode === 'ingredient') {
        if (!activeIng) throw new Error('Select an ingredient.');
        await onLogMeal({
          ingredientId: activeIng.id,
          quantity: Math.max(0.01, Number(ingQty) || 1),
          unit: ingUnit,
          mealSlot,
          logDate: selectedDate,
          notes,
        });
      } else {
        const cleanName = customName.trim();
        if (!cleanName) throw new Error('Enter a food name.');
        const servingsCount = Number(customServings);
        if (!Number.isFinite(servingsCount) || servingsCount <= 0) {
          throw new Error('Number of servings must be greater than 0.');
        }
        const cals = Math.max(0, Number(customCals) || 0);
        const prot = Math.max(0, Number(customProtein) || 0);
        const fat = Math.max(0, Number(customFat) || 0);
        const carbs = Math.max(0, Number(customTotalCarbs) || 0);
        const fiber = Math.max(0, Number(customFiber) || 0);

        if (saveAsQuickItem) {
          await onSaveQuickItem({
            name: cleanName,
            servingNote: customServingNote.trim() || '1 serving',
            calories: cals,
            protein: prot,
            fat,
            totalCarbs: carbs,
            fiber,
            isShared: allowCommunitySharing ? saveShareQuickItem : false,
          });
        }

        const totalCarbsScaled = roundMacro(carbs * servingsCount);
        const fiberScaled = roundMacro(
          Math.max(0, Math.min(totalCarbsScaled, roundMacro(fiber * servingsCount)))
        );

        await onLogMeal({
          entryName: cleanName,
          servings: servingsCount,
          calories: roundMacro(cals * servingsCount),
          protein: roundMacro(prot * servingsCount),
          fat: roundMacro(fat * servingsCount),
          totalCarbs: totalCarbsScaled,
          fiber: fiberScaled,
          mealSlot,
          logDate: selectedDate,
          notes,
        });
      }
      setModalOpen(false);
      setNotes('');
      setCustomName('');
      setCustomServings('1');
      setSaveAsQuickItem(false);
      setSaveShareQuickItem(false);
      setSelectedQuickItemId(0);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to log entry.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetQuickEditor = () => {
    setEditingQuickId(null);
    setQiName('');
    setQiServing('1 serving');
    setQiCals('0');
    setQiProtein('0');
    setQiFat('0');
    setQiCarbs('0');
    setQiFiber('0');
    setQiShared(false);
    setQiError(null);
  };

  const startEditQuickItem = (item: QuickItem) => {
    setEditingQuickId(item.id);
    setQiName(item.name);
    setQiServing(item.servingNote);
    setQiCals(String(item.calories));
    setQiProtein(String(item.protein));
    setQiFat(String(item.fat));
    setQiCarbs(String(item.totalCarbs));
    setQiFiber(String(item.fiber));
    setQiShared(Boolean(item.isShared));
    setQiError(null);
  };

  const handleSaveQuickManagerItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qiName.trim()) {
      setQiError('Enter a name for the quick item.');
      return;
    }
    setQiError(null);
    setQiSaving(true);
    try {
      const payload = {
        name: qiName.trim(),
        servingNote: qiServing.trim() || '1 serving',
        calories: Number(qiCals) || 0,
        protein: Number(qiProtein) || 0,
        fat: Number(qiFat) || 0,
        totalCarbs: Number(qiCarbs) || 0,
        fiber: Number(qiFiber) || 0,
        isShared: allowCommunitySharing ? qiShared : false,
      };
      if (editingQuickId) {
        await onUpdateQuickItem(editingQuickId, payload);
      } else {
        await onSaveQuickItem(payload);
      }
      resetQuickEditor();
    } catch (err) {
      setQiError(err instanceof Error ? err.message : 'Could not save quick item.');
    } finally {
      setQiSaving(false);
    }
  };

  const handleCopyShareCode = async (item: QuickItem) => {
    if (!item.shareCode) return;
    try {
      await navigator.clipboard?.writeText(item.shareCode);
      setCopiedShareCodeId(item.id);
      setTimeout(() => {
        setCopiedShareCodeId((prev) => (prev === item.id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleToggleShare = async (item: QuickItem) => {
    setQiError(null);
    setTogglingShareId(item.id);
    try {
      await onToggleShareQuickItem(item.id, !item.isShared);
    } catch (err) {
      setQiError(
        err instanceof Error ? err.message : 'Could not update quick item sharing.'
      );
    } finally {
      setTogglingShareId(null);
    }
  };

  const handleCloneCommunityQuickItem = async (item: QuickItem) => {
    setQiError(null);
    setCloningQuickId(item.id);
    try {
      await onCloneQuickItem(item.id);
    } catch (err) {
      setQiError(
        err instanceof Error ? err.message : 'Could not save community quick item.'
      );
    } finally {
      setCloningQuickId(null);
    }
  };

  const handleLabelUploadInManager = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQiError(null);
    setQiScanning(true);
    try {
      const { base64, mimeType } = await prepareImageForUpload(file);
      const parsed = await onParseNutritionLabel(base64, mimeType);
      setQiName(parsed.name);
      setQiServing(parsed.servingSize || '1 serving');
      setQiCals(String(parsed.calories));
      setQiProtein(String(parsed.protein));
      setQiFat(String(parsed.fat));
      setQiCarbs(String(parsed.totalCarbs));
      setQiFiber(String(parsed.fiber));
    } catch (err) {
      setQiError(err instanceof Error ? err.message : 'Unable to scan label.');
    } finally {
      setQiScanning(false);
    }
  };

  const openMoveModal = (entry: DailyLogEntry) => {
    setMovingEntry(entry);
    setMoveTargetDate(entry.logDate);
    setMoveTargetSlot(entry.mealSlot);
    setMoveError(null);
  };

  const handleConfirmMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingEntry || !moveTargetDate) return;
    setMoveError(null);
    setMoveSubmitting(true);
    try {
      await onMoveLog(movingEntry.id, moveTargetDate, moveTargetSlot);
      setMovedBanner({
        entryName: movingEntry.entryName,
        targetDate: moveTargetDate,
        targetSlot: moveTargetSlot,
      });
      setMovingEntry(null);
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Unable to move item.');
    } finally {
      setMoveSubmitting(false);
    }
  };

  const openEditLogModal = (entry: DailyLogEntry) => {
    const origServings = entry.servings > 0 ? entry.servings : 1;
    const toPerServing = (total: number) =>
      String(Math.round((total / origServings) * 1000) / 1000);
    setEditingEntry(entry);
    setEditEntryName(entry.entryName);
    setEditEntryServings(String(origServings));
    setEditEntryCals(toPerServing(entry.calories));
    setEditEntryProtein(toPerServing(entry.protein));
    setEditEntryFat(toPerServing(entry.fat));
    setEditEntryTotalCarbs(toPerServing(entry.totalCarbs));
    setEditEntryFiber(toPerServing(entry.fiber));
    setEditEntryNotes(entry.notes || '');
    setEditError(null);
  };

  const editTotalPreview = useMemo(() => {
    const parsedServings = Number(editEntryServings);
    const mult =
      Number.isFinite(parsedServings) && parsedServings > 0 ? parsedServings : 0;
    const calories = roundMacro(Math.max(0, Number(editEntryCals) || 0) * mult);
    const protein = roundMacro(Math.max(0, Number(editEntryProtein) || 0) * mult);
    const fat = roundMacro(Math.max(0, Number(editEntryFat) || 0) * mult);
    const totalCarbs = roundMacro(Math.max(0, Number(editEntryTotalCarbs) || 0) * mult);
    const rawFiber = roundMacro(Math.max(0, Number(editEntryFiber) || 0) * mult);
    const fiber = roundMacro(Math.max(0, Math.min(totalCarbs, rawFiber)));
    const netCarbs = roundMacro(Math.max(0, totalCarbs - fiber));
    return { calories, protein, fat, totalCarbs, fiber, netCarbs, mult };
  }, [
    editEntryServings,
    editEntryCals,
    editEntryProtein,
    editEntryFat,
    editEntryTotalCarbs,
    editEntryFiber,
  ]);

  const handleConfirmEditLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;

    const cleanName = editEntryName.trim();
    if (!cleanName) {
      setEditError('Enter a food name.');
      return;
    }

    const parsedServings = Number(editEntryServings);
    if (!Number.isFinite(parsedServings) || parsedServings <= 0) {
      setEditError('Servings must be greater than 0.');
      return;
    }

    const calsPerServing = Number(editEntryCals);
    const proteinPerServing = Number(editEntryProtein);
    const fatPerServing = Number(editEntryFat);
    const carbsPerServing = Number(editEntryTotalCarbs);
    const fiberPerServing = Number(editEntryFiber);

    if (
      [
        calsPerServing,
        proteinPerServing,
        fatPerServing,
        carbsPerServing,
        fiberPerServing,
      ].some((n) => !Number.isFinite(n) || n < 0)
    ) {
      setEditError('Macro values must be 0 or greater.');
      return;
    }

    const calories = roundMacro(calsPerServing * parsedServings);
    const protein = roundMacro(proteinPerServing * parsedServings);
    const fat = roundMacro(fatPerServing * parsedServings);
    const totalCarbs = roundMacro(carbsPerServing * parsedServings);
    const fiber = roundMacro(
      Math.max(0, Math.min(totalCarbs, roundMacro(fiberPerServing * parsedServings)))
    );

    setEditError(null);
    setEditSubmitting(true);
    try {
      await onUpdateLog(editingEntry.id, {
        entryName: cleanName,
        servings: parsedServings,
        calories,
        protein,
        fat,
        totalCarbs,
        fiber,
        notes: editEntryNotes.trim(),
      });
      setEditingEntry(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to update logged item.');
    } finally {
      setEditSubmitting(false);
    }
  };

  const progressBars = [
    ...(isCalorieFocus
      ? [
          {
            label: 'Net Carbs',
            val: totals.netCarbs,
            goal: goals.netCarbsGoal,
            color: '#15803D',
            bg: '#DCFCE7',
          },
        ]
      : []),
    {
      label: 'Protein',
      val: totals.protein,
      goal: goals.proteinGoal,
      color: '#7C3AED',
      bg: '#F3E8FF',
    },
    {
      label: 'Healthy Fats',
      val: totals.fat,
      goal: goals.fatGoal,
      color: '#D97706',
      bg: '#FEF3C7',
    },
    {
      label: 'Dietary Fiber',
      val: totals.fiber,
      goal: goals.fiberGoal,
      color: '#0D9488',
      bg: '#CCFBF1',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Date Strip & Primary Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white rounded-2xl border border-[#E2EBE4] p-4 sm:p-5">
        <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
          {weekDays.map((d) => {
            const active = d.iso === selectedDate;
            return (
              <button
                key={d.iso}
                type="button"
                onClick={() => onSelectDate(d.iso)}
                className={`min-h-[48px] min-w-[54px] px-3 py-1.5 rounded-xl flex flex-col items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#132A20] text-white'
                    : 'bg-[#F6FAF7] text-[#476355] hover:bg-[#E5EFE8]'
                }`}
              >
                <span className="text-[11px] font-medium uppercase tracking-wide">{d.dow}</span>
                <span className="font-mono text-sm font-semibold tabular-nums">{d.dayNum}</span>
              </button>
            );
          })}
          <label className="ml-1 inline-flex items-center gap-2 px-3 min-h-[44px] rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] text-xs font-medium text-[#476355] shrink-0">
            <Calendar className="w-4 h-4 text-[#15803D]" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onSelectDate(e.target.value)}
              className="bg-transparent text-[#132A20] font-mono text-xs focus:outline-none"
              aria-label="Choose date"
            />
          </label>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              resetQuickEditor();
              setManageQuickOpen(true);
            }}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <BookmarkCheck className="w-4 h-4 text-[#15803D]" />
            <span>Quick Items ({quickItems.length})</span>
          </button>

          <button
            type="button"
            onClick={() => openModal('Lunch')}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            <span>Log Food</span>
          </button>
        </div>
      </div>

      {/* Macro Budget Hero Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E2EBE4] p-6 flex flex-col items-center justify-center text-center">
          {isCalorieFocus ? (
            <MacroRing
              value={Math.round(totals.calories)}
              goal={goals.caloriesGoal}
              label="Calories"
              unit=" kcal"
              size={164}
              strokeWidth={14}
            />
          ) : (
            <MacroRing
              value={totals.netCarbs}
              goal={goals.netCarbsGoal}
              label="Net Carbs"
              size={164}
              strokeWidth={14}
            />
          )}
          <div className="mt-4 flex items-center justify-center gap-2 text-sm font-semibold">
            {isPrimaryOver ? (
              <AlertTriangle className="w-4 h-4 text-[#EA580C] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
            )}
            <span className={isPrimaryOver ? 'text-[#C2410C]' : 'text-[#15803D]'}>
              {statusText}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[#527062] tabular-nums">
            Total Carbs {totals.totalCarbs}g · Fiber {totals.fiber}g · Net {totals.netCarbs}g
          </p>
        </div>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E2EBE4] p-6 flex flex-col justify-between gap-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-[#132A20]">
                Daily Macro Balance
              </h2>
              <p className="text-xs text-[#527062] mt-0.5">
                Strategy: {strategyInfo.title} · {goals.dietMode.charAt(0).toUpperCase() + goals.dietMode.slice(1)}
              </p>
            </div>
            <div className="text-right">
              {isCalorieFocus ? (
                <>
                  <div className="font-mono text-2xl font-bold text-[#15803D] tabular-nums">
                    {totals.netCarbs}g
                  </div>
                  <div className="text-xs text-[#527062] tabular-nums">
                    of {goals.netCarbsGoal}g net carbs
                  </div>
                </>
              ) : (
                <>
                  <div className="font-mono text-2xl font-bold text-[#132A20] tabular-nums inline-flex items-center gap-1.5">
                    <Flame className="w-5 h-5 text-[#EA580C]" />
                    {Math.round(totals.calories)}
                  </div>
                  <div className="text-xs text-[#527062] tabular-nums">
                    of {goals.caloriesGoal} kcal
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="space-y-4">
            {progressBars.map((bar) => {
              const pct = Math.min(100, Math.round((bar.val / Math.max(1, bar.goal)) * 100));
              return (
                <div key={bar.label}>
                  <div className="flex items-center justify-between text-sm mb-1.5">
                    <span className="font-medium text-[#132A20]">{bar.label}</span>
                    <span className="font-mono text-xs font-semibold text-[#476355] tabular-nums">
                      {bar.val}g / {bar.goal}g ({pct}%)
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: bar.bg }}>
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{ width: `${pct}%`, backgroundColor: bar.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {movedBanner && (
        <div className="rounded-2xl bg-[#EDF5EF] border border-[#86EFAC] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-[#166534]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Moved &ldquo;{movedBanner.entryName}&rdquo; to{' '}
              <span className="font-mono font-semibold">{movedBanner.targetDate}</span> ({movedBanner.targetSlot}).
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {movedBanner.targetDate !== selectedDate && (
              <button
                type="button"
                onClick={() => {
                  const dest = movedBanner.targetDate;
                  setMovedBanner(null);
                  onSelectDate(dest);
                }}
                className="min-h-[34px] px-3 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold cursor-pointer"
              >
                Go to {movedBanner.targetDate}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMovedBanner(null)}
              aria-label="Dismiss move notification"
              className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#166534] hover:bg-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Meal Slot Log Feed */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-8 space-y-4">
          <div className="h-5 w-40 bg-[#EDF5EF] rounded animate-pulse" />
          <div className="h-14 w-full bg-[#F6FAF7] rounded-xl animate-pulse" />
          <div className="h-14 w-full bg-[#F6FAF7] rounded-xl animate-pulse" />
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-8 sm:p-10 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center mx-auto mb-4">
            <Utensils className="w-7 h-7" />
          </div>
          <h3 className="font-display text-xl font-bold text-[#132A20]">
            Nothing logged for {selectedDate} yet
          </h3>
          <p className="mt-1.5 text-sm text-[#527062] max-w-md mx-auto">
            Log one of your custom meals, pick a saved quick item, scan a nutrition label, or add an ingredient.
          </p>
          <button
            type="button"
            onClick={() => openModal('Breakfast')}
            className="mt-5 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Log First Meal</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {SLOTS.map((slot) => {
            const slotEntries = entries.filter((e) => e.mealSlot === slot);
            const slotNetCarbs = roundMacro(slotEntries.reduce((s, e) => s + e.netCarbs, 0));
            const slotCals = Math.round(slotEntries.reduce((s, e) => s + e.calories, 0));

            return (
              <div key={slot} className="bg-white rounded-2xl border border-[#E2EBE4] p-5 flex flex-col">
                <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#132A20]">{slot}</h3>
                    <p className="text-xs text-[#527062] font-mono tabular-nums">
                      {slotNetCarbs}g net carbs · {slotCals} kcal
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openModal(slot)}
                    className="min-h-[40px] min-w-[40px] px-3 py-1.5 rounded-xl bg-[#F6FAF7] hover:bg-[#E5EFE8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {slotEntries.length === 0 ? (
                  <p className="py-5 text-xs text-[#6B8779]">
                    No {slot.toLowerCase()} entries logged.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EDF5EF]">
                    {slotEntries.map((item) => (
                      <div
                        key={item.id}
                        className="py-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#132A20] truncate">
                            {item.entryName}
                          </p>
                          <p className="text-xs text-[#527062] font-mono tabular-nums mt-0.5">
                            {item.servings &&
                              Math.abs(item.servings - 1) > 0.001 &&
                              !item.ingredientId && (
                                <span className="text-[#15803D] font-semibold">
                                  {item.servings} srv ·{' '}
                                </span>
                              )}
                            {item.netCarbs}g net · {item.protein}g P · {item.fat}g F · {item.calories} kcal
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditLogModal(item)}
                            title="Edit macros and details"
                            aria-label={`Edit macros for ${item.entryName}`}
                            className="min-h-[38px] min-w-[38px] px-2 rounded-lg flex items-center justify-center gap-1 text-xs font-semibold text-[#476355] hover:text-[#15803D] hover:bg-[#EDF5EF] transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openMoveModal(item)}
                            title="Move to another day or meal slot"
                            aria-label={`Move ${item.entryName} to another day`}
                            className="min-h-[38px] min-w-[38px] px-2 rounded-lg flex items-center justify-center gap-1 text-xs font-semibold text-[#476355] hover:text-[#15803D] hover:bg-[#EDF5EF] transition-colors cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Move</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteLog(item.id)}
                            aria-label={`Remove ${item.entryName}`}
                            className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Log Food Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log food entry"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-[#EDF5EF]">
              <h3 className="font-display text-xl font-bold text-[#132A20]">
                Log Food · {selectedDate}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              {/* Source mode tabs */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
                {[
                  { id: 'meal', label: 'Saved Meal' },
                  { id: 'ingredient', label: 'Ingredient' },
                  { id: 'custom', label: 'Quick Entry' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLogMode(tab.id as 'meal' | 'ingredient' | 'custom')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      logMode === tab.id
                        ? 'bg-white text-[#132A20] shadow-xs'
                        : 'text-[#527062] hover:text-[#132A20]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Meal Slot
                  </label>
                  <select
                    value={mealSlot}
                    onChange={(e) => setMealSlot(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                  >
                    {SLOTS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                {logMode === 'meal' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Servings Eaten
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={servings}
                      onChange={(e) => setServings(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm font-mono tabular-nums"
                    />
                  </div>
                )}

                {logMode === 'custom' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Number of Servings
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      required
                      value={customServings}
                      onChange={(e) => setCustomServings(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm font-mono tabular-nums"
                    />
                  </div>
                )}
              </div>

              {logMode === 'meal' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Search Saved Meals
                    </label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Filter by meal name, category, or keyword..."
                        value={mealSearch}
                        onChange={(e) => setMealSearch(e.target.value)}
                        className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Select Meal ({filteredMeals.length} matching)
                    </label>
                    {allAvailableMeals.length === 0 ? (
                      <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                        No saved meals yet. Switch to Ingredient or Quick Entry, or build a meal first.
                      </p>
                    ) : filteredMeals.length === 0 ? (
                      <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                        No saved meals match "{mealSearch}".
                      </p>
                    ) : (
                      <select
                        value={activeMeal?.id ?? ''}
                        onChange={(e) => setSelectedMealId(Number(e.target.value))}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                      >
                        {filteredMeals.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({roundMacro(m.totalNetCarbs / Math.max(0.5, m.servings))}g net carbs/serving)
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              )}

              {logMode === 'ingredient' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Search Ingredients
                    </label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Filter by ingredient name or category..."
                        value={ingredientSearch}
                        onChange={(e) => setIngredientSearch(e.target.value)}
                        className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                      />
                      {ingredientSearch && (
                        <button
                          type="button"
                          onClick={() => setIngredientSearch('')}
                          aria-label="Clear ingredient search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[28px] min-w-[28px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#132A20] hover:bg-[#F6FAF7] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Ingredient ({filteredIngredients.length} matching)
                    </label>
                    {ingredients.length === 0 ? (
                      <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                        No ingredients available yet. Add a custom ingredient in My Meals or use Quick Entry.
                      </p>
                    ) : filteredIngredients.length === 0 ? (
                      <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                        No ingredients match &ldquo;{ingredientSearch}&rdquo;.
                      </p>
                    ) : (
                      <select
                        value={activeIng?.id ?? ''}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          setSelectedIngId(id);
                          const found = ingredients.find((i) => i.id === id);
                          if (found) {
                            setIngUnit(found.defaultUnit || 'g');
                            setIngQty(found.defaultUnit === 'g' ? '100' : '1');
                          }
                        }}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                      >
                        {filteredIngredients.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} ({i.category})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#476355] mb-1">
                        Quantity
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        value={ingQty}
                        onChange={(e) => setIngQty(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#476355] mb-1">
                        Unit
                      </label>
                      <select
                        value={ingUnit}
                        onChange={(e) => setIngUnit(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                      >
                        <option value="g">grams (g)</option>
                        <option value="oz">ounces (oz)</option>
                        <option value="tbsp">tbsp</option>
                        <option value="tsp">tsp</option>
                        <option value="cup">cup</option>
                        <option value="piece">piece</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {logMode === 'custom' && (
                <div className="space-y-3">
                  {/* Saved Quick Items Picker + Barcode & Label Photo Scan */}
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setBarcodeTarget('quick_entry')}
                        className="min-h-[38px] px-3 rounded-lg bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ScanBarcode className="w-3.5 h-3.5" />
                        <span>Scan Barcode</span>
                      </button>

                      <label className="min-h-[38px] px-3 rounded-lg bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                        {labelScanning ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Reading Label...</span>
                          </>
                        ) : (
                          <>
                            <Camera className="w-3.5 h-3.5" />
                            <span>Scan Nutrition Label</span>
                          </>
                        )}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/*"
                          capture="environment"
                          disabled={labelScanning}
                          onChange={handleLabelUploadInQuickEntry}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        resetQuickEditor();
                        setManageQuickOpen(true);
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#EDF5EF] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <BookmarkCheck className="w-3.5 h-3.5 text-[#15803D]" />
                      <span>Edit Quick Items ({quickItems.length})</span>
                    </button>
                  </div>

                  {(quickItems.length > 0 || communityOnlyQuickItems.length > 0) && (
                    <div>
                      <label className="block text-xs font-semibold text-[#476355] mb-1">
                        Saved Quick Items
                      </label>
                      <select
                        value={selectedQuickItemId || ''}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          if (!id) {
                            setSelectedQuickItemId(0);
                            return;
                          }
                          const found = [...quickItems, ...communityOnlyQuickItems].find(
                            (q) => q.id === id
                          );
                          if (found) applyQuickItemToForm(found);
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                      >
                        <option value="">-- Choose a saved quick item (optional) --</option>
                        {quickItems.length > 0 && (
                          <optgroup label="My Quick Items">
                            {quickItems.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.name} · {q.netCarbs}g net · {q.calories} kcal ({q.servingNote})
                                {q.isShared ? ' · Shared' : ''}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {communityOnlyQuickItems.length > 0 && (
                          <optgroup label="Shared by Community">
                            {communityOnlyQuickItems.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.name} · {q.netCarbs}g net · {q.calories} kcal ({q.servingNote}) — by {q.authorName || 'Member'}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>
                  )}

                  {labelScanNote && (
                    <p className="text-xs font-medium text-[#15803D] bg-[#EDF5EF] border border-[#A7D7B8] rounded-xl px-3 py-2 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>{labelScanNote}</span>
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-[#476355] mb-1">
                        Food Name
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Iced Matcha with Heavy Cream"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#476355] mb-1">
                        Serving Label
                      </label>
                      <input
                        type="text"
                        placeholder="1 serving"
                        value={customServingNote}
                        onChange={(e) => setCustomServingNote(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#527062]">
                    <span className="font-semibold text-[#476355]">
                      Macros per 1 serving ({customServingNote || '1 serving'})
                    </span>
                    {Number(customServings) > 0 && Math.abs(Number(customServings) - 1) > 0.001 && (
                      <span className="font-mono font-semibold text-[#15803D]">
                        Consuming ×{Number(customServings)} servings
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Calories</label>
                      <input type="number" step="any" min="0" value={customCals} onChange={(e) => setCustomCals(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Protein (g)</label>
                      <input type="number" step="any" min="0" value={customProtein} onChange={(e) => setCustomProtein(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fat (g)</label>
                      <input type="number" step="any" min="0" value={customFat} onChange={(e) => setCustomFat(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Total Carbs (g)</label>
                      <input type="number" step="any" min="0" value={customTotalCarbs} onChange={(e) => setCustomTotalCarbs(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fiber (g)</label>
                      <input type="number" step="any" min="0" value={customFiber} onChange={(e) => setCustomFiber(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] space-y-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveAsQuickItem}
                        onChange={(e) => {
                          setSaveAsQuickItem(e.target.checked);
                          if (!e.target.checked) setSaveShareQuickItem(false);
                        }}
                        className="w-4 h-4 accent-[#15803D]"
                      />
                      <span className="text-xs font-semibold text-[#132A20]">
                        Save this item for future quick adds
                      </span>
                    </label>
                    {saveAsQuickItem && allowCommunitySharing && (
                      <label className="flex items-center gap-2.5 pl-6 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveShareQuickItem}
                          onChange={(e) => setSaveShareQuickItem(e.target.checked)}
                          className="w-4 h-4 accent-[#15803D]"
                        />
                        <span className="text-xs font-medium text-[#476355]">
                          Share this quick entry with other users
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {/* Live Macro Preview */}
              <div className="p-3.5 rounded-xl bg-[#EDF5EF] flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="font-semibold text-[#15803D]">
                  {previewMacros.netCarbs}g net carbs
                </span>
                <span className="text-[#476355]">
                  {previewMacros.protein}g P · {previewMacros.fat}g F · {previewMacros.calories} kcal
                </span>
              </div>

              {formError && (
                <p className="text-xs text-[#DC2626] font-medium">{formError}</p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] text-sm font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || labelScanning}
                  className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Logging...' : 'Save to Daily Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Saved Quick Items Modal */}
      {manageQuickOpen && (
        <div
          className="fixed inset-0 z-[55] bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Manage saved quick items"
        >
          <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-6 max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
              <div>
                <h3 className="font-display text-xl font-bold text-[#132A20]">
                  Saved Quick Items
                </h3>
                <p className="text-xs text-[#527062]">
                  Reusable snacks, drinks, and scanned label items you log without building a recipe.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageQuickOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
                aria-label="Close quick items manager"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveQuickManagerItem}
              className="p-4 rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#132A20]">
                  {editingQuickId ? 'Edit Quick Item' : 'Add New Quick Item'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBarcodeTarget('quick_manager')}
                    className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span>Scan Barcode</span>
                  </button>
                  <label className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    {qiScanning ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Scanning...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-3.5 h-3.5" />
                        <span>Scan Nutrition Label</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/*"
                      capture="environment"
                      disabled={qiScanning}
                      onChange={handleLabelUploadInManager}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Item Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Protein Shake"
                    value={qiName}
                    onChange={(e) => setQiName(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Serving Size
                  </label>
                  <input
                    type="text"
                    placeholder="1 bottle"
                    value={qiServing}
                    onChange={(e) => setQiServing(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] bg-white text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">Calories</label>
                  <input type="number" step="any" min="0" value={qiCals} onChange={(e) => setQiCals(e.target.value)} className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">Protein (g)</label>
                  <input type="number" step="any" min="0" value={qiProtein} onChange={(e) => setQiProtein(e.target.value)} className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fat (g)</label>
                  <input type="number" step="any" min="0" value={qiFat} onChange={(e) => setQiFat(e.target.value)} className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">Carbs (g)</label>
                  <input type="number" step="any" min="0" value={qiCarbs} onChange={(e) => setQiCarbs(e.target.value)} className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fiber (g)</label>
                  <input type="number" step="any" min="0" value={qiFiber} onChange={(e) => setQiFiber(e.target.value)} className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs" />
                </div>
              </div>

              {allowCommunitySharing && (
                <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={qiShared}
                    onChange={(e) => setQiShared(e.target.checked)}
                    className="w-4 h-4 accent-[#15803D]"
                  />
                  <span className="text-xs font-semibold text-[#132A20]">
                    Share with other users in Community Library
                  </span>
                </label>
              )}

              {qiError && (
                <p role="alert" className="text-xs font-medium text-[#DC2626]">{qiError}</p>
              )}

              <div className="flex items-center justify-end gap-2">
                {editingQuickId && (
                  <button
                    type="button"
                    onClick={resetQuickEditor}
                    className="min-h-[38px] px-3 rounded-lg border border-[#D4E2D7] bg-white text-xs font-semibold text-[#476355] cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  disabled={qiSaving || qiScanning}
                  className="min-h-[38px] px-4 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {qiSaving
                    ? 'Saving...'
                    : editingQuickId
                      ? 'Update Quick Item'
                      : 'Add Quick Item'}
                </button>
              </div>
            </form>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#476355]">
                  My Quick Items ({quickItems.length})
                </h4>
              </div>

              {quickItems.length === 0 ? (
                <p className="text-sm text-[#527062] text-center py-5">
                  No saved quick items yet. Add one above or check &ldquo;Save this item for future quick adds&rdquo; in Quick Entry.
                </p>
              ) : (
                <div className="divide-y divide-[#EDF5EF]">
                  {quickItems.map((item) => {
                    const isSharingBusy = togglingShareId === item.id;
                    const shareDisabled =
                      isSharingBusy || (!item.isShared && !allowCommunitySharing);
                    return (
                      <div
                        key={item.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[#132A20] truncate">
                              {item.name}{' '}
                              <span className="text-xs font-normal text-[#527062]">
                                ({item.servingNote})
                              </span>
                            </p>
                            {item.isShared && item.shareCode && (
                              <button
                                type="button"
                                onClick={() => handleCopyShareCode(item)}
                                title="Copy share code"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF5EF] border border-[#A7D7B8] text-[11px] font-mono font-semibold text-[#15803D] hover:bg-[#DCFCE7] cursor-pointer"
                              >
                                <span>{item.shareCode}</span>
                                <Copy className="w-3 h-3" />
                                {copiedShareCodeId === item.id && (
                                  <span className="font-sans text-[10px]">Copied</span>
                                )}
                              </button>
                            )}
                            {item.isShared && (item.cloneCount ?? 0) > 0 && (
                              <span className="text-[11px] text-[#527062]">
                                · Saved by {item.cloneCount}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono text-[#527062] tabular-nums">
                            {item.netCarbs}g net · {item.protein}g P · {item.fat}g F · {item.calories} kcal
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              applyQuickItemToForm(item);
                              setManageQuickOpen(false);
                              openModal(mealSlot, 'custom');
                              setCustomName(item.name);
                              setCustomServingNote(item.servingNote || '1 serving');
                              setCustomCals(String(item.calories));
                              setCustomProtein(String(item.protein));
                              setCustomFat(String(item.fat));
                              setCustomTotalCarbs(String(item.totalCarbs));
                              setCustomFiber(String(item.fiber));
                            }}
                            className="min-h-[38px] px-3 rounded-lg bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold cursor-pointer"
                          >
                            Use
                          </button>
                          {(allowCommunitySharing || item.isShared) && (
                            <button
                              type="button"
                              disabled={shareDisabled}
                              onClick={() => handleToggleShare(item)}
                              title={
                                item.isShared
                                  ? 'Shared with community (click to make private)'
                                  : 'Private (click to share with community)'
                              }
                              aria-label={
                                item.isShared
                                  ? `Make ${item.name} private`
                                  : `Share ${item.name} with community`
                              }
                              className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                                item.isShared
                                  ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                                  : 'border-[#D4E2D7] bg-white text-[#476355] hover:bg-[#F6FAF7]'
                              }`}
                            >
                              {isSharingBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : item.isShared ? (
                                <Globe className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                              <span className="hidden sm:inline">
                                {item.isShared ? 'Shared' : 'Share'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEditQuickItem(item)}
                            aria-label={`Edit ${item.name}`}
                            className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteQuickItem(item.id)}
                            aria-label={`Delete ${item.name}`}
                            className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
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

            {communityOnlyQuickItems.length > 0 && (
              <div className="pt-3 border-t border-[#EDF5EF] space-y-2">
                <div className="flex items-center gap-1.5">
                  <Share2 className="w-3.5 h-3.5 text-[#15803D]" />
                  <h4 className="text-xs font-bold uppercase tracking-wide text-[#476355]">
                    Shared by Community ({communityOnlyQuickItems.length})
                  </h4>
                </div>
                <div className="divide-y divide-[#EDF5EF]">
                  {communityOnlyQuickItems.map((item) => {
                    const isCloning = cloningQuickId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[#132A20] truncate">
                              {item.name}{' '}
                              <span className="text-xs font-normal text-[#527062]">
                                ({item.servingNote})
                              </span>
                            </p>
                            {item.shareCode && (
                              <span className="px-2 py-0.5 rounded-md bg-[#F6FAF7] border border-[#E2EBE4] text-[11px] font-mono text-[#476355]">
                                {item.shareCode}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono text-[#527062] tabular-nums">
                            {item.netCarbs}g net · {item.protein}g P · {item.fat}g F · {item.calories} kcal
                            <span className="font-sans"> · by {item.authorName || 'Member'}</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              applyQuickItemToForm(item);
                              setManageQuickOpen(false);
                              openModal(mealSlot, 'custom');
                              setCustomName(item.name);
                              setCustomServingNote(item.servingNote || '1 serving');
                              setCustomCals(String(item.calories));
                              setCustomProtein(String(item.protein));
                              setCustomFat(String(item.fat));
                              setCustomTotalCarbs(String(item.totalCarbs));
                              setCustomFiber(String(item.fiber));
                            }}
                            className="min-h-[38px] px-3 rounded-lg bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold cursor-pointer"
                          >
                            Use
                          </button>
                          <button
                            type="button"
                            disabled={isCloning}
                            onClick={() => handleCloneCommunityQuickItem(item)}
                            className="min-h-[38px] px-3 rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            {isCloning ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-[#15803D]" />
                            )}
                            <span>Save to Mine</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Move Logged Entry to Another Day Modal */}
      {movingEntry && (
        <div
          className="fixed inset-0 z-[58] bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Move food item to another day"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-[#15803D]" />
                <h3 className="font-display text-lg font-bold text-[#132A20]">
                  Move Food Entry
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMovingEntry(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
                aria-label="Close move modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
              <p className="text-sm font-semibold text-[#132A20]">{movingEntry.entryName}</p>
              <p className="text-xs font-mono text-[#527062] mt-0.5 tabular-nums">
                Currently {movingEntry.logDate} ({movingEntry.mealSlot}) · {movingEntry.netCarbs}g net · {movingEntry.calories} kcal
              </p>
            </div>

            <form onSubmit={handleConfirmMove} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#476355]">
                    Target Day
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMoveTargetDate(shiftIsoDate(selectedDate, -1))}
                      className="px-2 py-1 rounded-lg bg-[#F6FAF7] border border-[#D4E2D7] text-[11px] font-semibold text-[#132A20] hover:bg-[#EDF5EF] cursor-pointer"
                    >
                      Previous Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setMoveTargetDate(shiftIsoDate(selectedDate, 1))}
                      className="px-2 py-1 rounded-lg bg-[#F6FAF7] border border-[#D4E2D7] text-[11px] font-semibold text-[#132A20] hover:bg-[#EDF5EF] cursor-pointer"
                    >
                      Next Day
                    </button>
                  </div>
                </div>
                <input
                  type="date"
                  required
                  value={moveTargetDate}
                  onChange={(e) => setMoveTargetDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Meal Slot
                </label>
                <select
                  value={moveTargetSlot}
                  onChange={(e) => setMoveTargetSlot(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                >
                  {SLOTS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              {moveError && (
                <p role="alert" className="text-xs font-medium text-[#DC2626]">{moveError}</p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setMovingEntry(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] text-sm font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={moveSubmitting}
                  className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {moveSubmitting ? 'Moving...' : 'Move Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Logged Item Macros Modal */}
      {editingEntry && (
        <div
          className="fixed inset-0 z-[59] bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit logged food macros"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-6 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#15803D]" />
                <h3 className="font-display text-lg font-bold text-[#132A20]">
                  Edit Logged Item
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
                aria-label="Close edit modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmEditLog} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Food Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editEntryName}
                    onChange={(e) => setEditEntryName(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Number of Servings
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={editEntryServings}
                    onChange={(e) => setEditEntryServings(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white font-mono text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-[#527062]">
                <span className="font-semibold text-[#476355]">
                  Macros per 1 serving
                </span>
                {editTotalPreview.mult > 0 && (
                  <span className="font-mono font-semibold text-[#15803D]">
                    Total for ×{editTotalPreview.mult} servings below
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Calories / srv
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={editEntryCals}
                    onChange={(e) => setEditEntryCals(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Protein (g / srv)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={editEntryProtein}
                    onChange={(e) => setEditEntryProtein(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Fat (g / srv)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={editEntryFat}
                    onChange={(e) => setEditEntryFat(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Total Carbs (g / srv)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={editEntryTotalCarbs}
                    onChange={(e) => setEditEntryTotalCarbs(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                    Fiber (g / srv)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={editEntryFiber}
                    onChange={(e) => setEditEntryFiber(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={editEntryNotes}
                  onChange={(e) => setEditEntryNotes(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-[#EDF5EF] flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="font-semibold text-[#15803D]">
                  {editTotalPreview.netCarbs}g net carbs total
                </span>
                <span className="text-[#476355]">
                  {editTotalPreview.protein}g P · {editTotalPreview.fat}g F ·{' '}
                  {editTotalPreview.calories} kcal
                </span>
              </div>

              {editError && (
                <p role="alert" className="text-xs font-medium text-[#DC2626]">{editError}</p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] text-sm font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSubmitting}
                  className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {editSubmitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={barcodeTarget !== null}
        onClose={() => setBarcodeTarget(null)}
        onDetected={handleBarcodeDetectedForQuick}
      />
    </div>
  );
};
