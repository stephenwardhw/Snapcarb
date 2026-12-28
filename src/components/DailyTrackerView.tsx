import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Camera,
  CheckCircle2,
  Edit3,
  Flame,
  Loader2,
  Plus,
  ScanBarcode,
  Star,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { MacroRing } from './MacroRing.tsx';
import { IngredientFormModal } from './IngredientFormModal.tsx';
import {
  PaginationControls,
  SearchInput,
  SortSelect,
  paginateList,
  type PageSizeOption,
  type SortOption,
} from './ListControls.tsx';

const LOG_MEAL_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs (High–Low)' },
  { value: 'cal_asc', label: 'Calories (Low–High)' },
  { value: 'cal_desc', label: 'Calories (High–Low)' },
  { value: 'category_asc', label: 'Category (A–Z)' },
];

const LOG_ING_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'fav_name', label: 'Favorites First' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs (High–Low)' },
  { value: 'cal_asc', label: 'Calories (Low–High)' },
  { value: 'cal_desc', label: 'Calories (High–Low)' },
  { value: 'protein_desc', label: 'Protein (High–Low)' },
  { value: 'category_asc', label: 'Category (A–Z)' },
];
import type {
  DailyLogEntry,
  Ingredient,
  IngredientLookupResult,
  IngredientPayload,
  MacroGoals,
  MacroTotals,
  Meal,
  NutritionLabelResult,
} from '../types.ts';
import {
  computeIngredientMacros,
  formatIngredientServing,
  getIngredientServingMacros,
  parseServingGrams,
  roundMacro,
} from '../lib/macros.ts';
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
  onSaveIngredient: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onDeleteIngredient: (id: number) => Promise<void>;
  onToggleFavoriteIngredient: (id: number, isFavorite: boolean) => Promise<void>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  userRole?: string;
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

export const DailyTrackerView: React.FC<DailyTrackerViewProps> = ({
  selectedDate,
  onSelectDate,
  entries,
  totals,
  goals,
  meals,
  sharedMeals,
  ingredients,
  loading,
  onLogMeal,
  onMoveLog,
  onUpdateLog,
  onDeleteLog,
  onSaveIngredient,
  onDeleteIngredient,
  onToggleFavoriteIngredient,
  onLookupIngredient,
  onParseNutritionLabel,
  onLookupBarcode,
  userRole = 'user',
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [logMode, setLogMode] = useState<'meal' | 'ingredient' | 'custom'>('meal');
  const [mealSlot, setMealSlot] = useState<string>('Lunch');
  const [mealSearch, setMealSearch] = useState('');
  const [mealSort, setMealSort] = useState('name_asc');
  const [selectedMealId, setSelectedMealId] = useState<number>(0);
  const [servings, setServings] = useState<string>('1');
  const [ingredientSearch, setIngredientSearch] = useState('');
  const [ingredientSort, setIngredientSort] = useState('fav_name');
  const [selectedIngId, setSelectedIngId] = useState<number>(0);
  const [ingQty, setIngQty] = useState<string>('100');
  const [ingUnit, setIngUnit] = useState<string>('g');

  // Quick Entry (pulls from Favorite Ingredients + optional one-off manual entry)
  const [selectedFavIngId, setSelectedFavIngId] = useState<number>(0);
  const [favSearch, setFavSearch] = useState('');
  const [favSort, setFavSort] = useState('name_asc');
  const [quickManualMode, setQuickManualMode] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customServingNote, setCustomServingNote] = useState('1 serving');
  const [customServings, setCustomServings] = useState('1');
  const [customCals, setCustomCals] = useState('250');
  const [customProtein, setCustomProtein] = useState('20');
  const [customFat, setCustomFat] = useState('16');
  const [customTotalCarbs, setCustomTotalCarbs] = useState('4');
  const [customFiber, setCustomFiber] = useState('1');
  const [saveAsSharedFav, setSaveAsSharedFav] = useState(false);

  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Unified Shared Ingredients Manager + Editor Modal
  const [manageIngOpen, setManageIngOpen] = useState(false);
  const [ingManagerTab, setIngManagerTab] = useState<'favorites' | 'all'>('favorites');
  const [ingManagerSearch, setIngManagerSearch] = useState('');
  const [ingManagerSort, setIngManagerSort] = useState('fav_name');
  const [ingManagerPageSize, setIngManagerPageSize] = useState<PageSizeOption>('25');
  const [ingManagerPage, setIngManagerPage] = useState(1);
  const [ingManagerError, setIngManagerError] = useState<string | null>(null);
  const [deletingIngId, setDeletingIngId] = useState<number | null>(null);

  const [ingFormOpen, setIngFormOpen] = useState(false);
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [ingFormMode, setIngFormMode] = useState<'barcode' | 'label' | 'composite' | null>(null);
  const [ingFormDefaultFav, setIngFormDefaultFav] = useState(true);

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

  const favoriteIngredients = useMemo(
    () => ingredients.filter((i) => i.isFavorite),
    [ingredients]
  );

  const sortIngredientsList = (list: Ingredient[], sortKey: string) => {
    const sorted = [...list];
    sorted.sort((a, b) => {
      const aSrv = getIngredientServingMacros(a, 1);
      const bSrv = getIngredientServingMacros(b, 1);
      switch (sortKey) {
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'net_asc':
          return aSrv.netCarbs - bSrv.netCarbs || a.name.localeCompare(b.name);
        case 'net_desc':
          return bSrv.netCarbs - aSrv.netCarbs || a.name.localeCompare(b.name);
        case 'cal_asc':
          return aSrv.calories - bSrv.calories || a.name.localeCompare(b.name);
        case 'cal_desc':
          return bSrv.calories - aSrv.calories || a.name.localeCompare(b.name);
        case 'protein_desc':
          return bSrv.protein - aSrv.protein || a.name.localeCompare(b.name);
        case 'category_asc':
          return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
        default:
          return Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || a.name.localeCompare(b.name);
      }
    });
    return sorted;
  };

  const filteredFavorites = useMemo(() => {
    const q = favSearch.trim().toLowerCase();
    const list = !q
      ? favoriteIngredients
      : favoriteIngredients.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q) ||
            (i.barcode ?? '').includes(q)
        );
    return sortIngredientsList(list, favSort);
  }, [favoriteIngredients, favSearch, favSort]);

  const managerIngredients = useMemo(() => {
    const q = ingManagerSearch.trim().toLowerCase();
    const list = ingredients.filter((i) => {
      if (ingManagerTab === 'favorites' && !i.isFavorite) return false;
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        (i.authorName ?? '').toLowerCase().includes(q) ||
        (i.barcode ?? '').includes(q)
      );
    });
    return sortIngredientsList(list, ingManagerSort);
  }, [ingredients, ingManagerTab, ingManagerSearch, ingManagerSort]);

  const paginatedManagerIngredients = useMemo(
    () => paginateList(managerIngredients, ingManagerPage, ingManagerPageSize),
    [managerIngredients, ingManagerPage, ingManagerPageSize]
  );

  const filteredMeals = useMemo(() => {
    const q = mealSearch.trim().toLowerCase();
    const list = !q
      ? allAvailableMeals
      : allAvailableMeals.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.category.toLowerCase().includes(q) ||
            m.description.toLowerCase().includes(q)
        );
    const sorted = [...list];
    sorted.sort((a, b) => {
      const aSrv = Math.max(0.5, a.servings);
      const bSrv = Math.max(0.5, b.servings);
      switch (mealSort) {
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'net_asc':
          return a.totalNetCarbs / aSrv - b.totalNetCarbs / bSrv;
        case 'net_desc':
          return b.totalNetCarbs / bSrv - a.totalNetCarbs / aSrv;
        case 'cal_asc':
          return a.totalCalories / aSrv - b.totalCalories / bSrv;
        case 'cal_desc':
          return b.totalCalories / bSrv - a.totalCalories / aSrv;
        case 'category_asc':
          return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return sorted;
  }, [allAvailableMeals, mealSearch, mealSort]);

  const filteredIngredients = useMemo(() => {
    const q = ingredientSearch.trim().toLowerCase();
    const list = !q
      ? ingredients
      : ingredients.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q) ||
            (i.barcode ?? '').includes(q)
        );
    return sortIngredientsList(list, ingredientSort);
  }, [ingredients, ingredientSearch, ingredientSort]);

  const activeMeal =
    filteredMeals.find((m) => m.id === selectedMealId) ?? filteredMeals[0];
  const activeIng =
    filteredIngredients.find((i) => i.id === selectedIngId) ?? filteredIngredients[0];
  const activeFavIng =
    filteredFavorites.find((i) => i.id === selectedFavIngId) ?? filteredFavorites[0];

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
    if (!quickManualMode && activeFavIng) {
      const m = getIngredientServingMacros(activeFavIng, mult);
      return {
        netCarbs: m.netCarbs,
        protein: m.protein,
        fat: m.fat,
        calories: m.calories,
      };
    }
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
    quickManualMode,
    activeFavIng,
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
    setFavSearch('');
    setQuickManualMode(favoriteIngredients.length === 0 && mode === 'custom');
    if (!selectedMealId && allAvailableMeals.length > 0) {
      setSelectedMealId(allAvailableMeals[0].id);
    }
    if (!selectedIngId && ingredients.length > 0) {
      setSelectedIngId(ingredients[0].id);
      setIngUnit(ingredients[0].defaultUnit || 'g');
      setIngQty(ingredients[0].defaultUnit === 'g' ? '100' : '1');
    }
    if (!selectedFavIngId && favoriteIngredients.length > 0) {
      setSelectedFavIngId(favoriteIngredients[0].id);
    }
    setFormError(null);
    setCustomServings('1');
    setSaveAsSharedFav(false);
    setModalOpen(true);
  };

  const openIngredientForm = (
    opts: {
      edit?: Ingredient | null;
      mode?: 'barcode' | 'label' | null;
      defaultFav?: boolean;
    } = {}
  ) => {
    setEditingIng(opts.edit ?? null);
    setIngFormMode(opts.mode ?? null);
    setIngFormDefaultFav(opts.defaultFav ?? true);
    setIngFormOpen(true);
  };

  const handleSaveFromModal = async (
    payload: IngredientPayload,
    editId?: number
  ): Promise<Ingredient> => {
    const saved = await onSaveIngredient(payload, editId);
    if (saved.isFavorite) {
      setSelectedFavIngId(saved.id);
      setQuickManualMode(false);
    }
    setSelectedIngId(saved.id);
    setIngUnit(saved.defaultUnit || 'g');
    setIngQty(saved.defaultUnit === 'g' ? '100' : '1');
    return saved;
  };

  const handleDeleteFromManager = async (item: Ingredient) => {
    setIngManagerError(null);
    setDeletingIngId(item.id);
    try {
      await onDeleteIngredient(item.id);
    } catch (err) {
      setIngManagerError(
        err instanceof Error ? err.message : 'Unable to delete ingredient.'
      );
    } finally {
      setDeletingIngId(null);
    }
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
        const servingsCount = Number(customServings);
        if (!Number.isFinite(servingsCount) || servingsCount <= 0) {
          throw new Error('Number of servings must be greater than 0.');
        }

        if (!quickManualMode && activeFavIng) {
          const unit =
            activeFavIng.defaultUnit === 'serving' || activeFavIng.defaultUnit === 'piece'
              ? activeFavIng.defaultUnit
              : 'serving';
          await onLogMeal({
            ingredientId: activeFavIng.id,
            quantity: servingsCount,
            unit,
            mealSlot,
            logDate: selectedDate,
            notes,
          });
        } else {
          const cleanName = customName.trim();
          if (!cleanName) {
            throw new Error('Select a favorite ingredient or enter a food name.');
          }
          const cals = Math.max(0, Number(customCals) || 0);
          const prot = Math.max(0, Number(customProtein) || 0);
          const fat = Math.max(0, Number(customFat) || 0);
          const carbs = Math.max(0, Number(customTotalCarbs) || 0);
          const fiber = Math.max(0, Number(customFiber) || 0);

          if (saveAsSharedFav) {
            const sLabel = customServingNote.trim() || '1 serving';
            const parsedGrams = parseServingGrams(sLabel) ?? 100;
            const created = await onSaveIngredient({
              name: cleanName,
              category: 'Packaged / Quick',
              defaultUnit: 'serving',
              gramsPerUnit: parsedGrams,
              servingLabel: sLabel,
              inputMode: 'serving',
              calories: cals,
              protein: prot,
              fat,
              totalCarbs: carbs,
              fiber: Math.min(carbs, fiber),
              isFavorite: true,
              isShared: true,
            });
            await onLogMeal({
              ingredientId: created.id,
              quantity: servingsCount,
              unit: 'serving',
              mealSlot,
              logDate: selectedDate,
              notes,
            });
          } else {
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
        }
      }
      setModalOpen(false);
      setNotes('');
      setCustomName('');
      setCustomServings('1');
      setSaveAsSharedFav(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to log entry.');
    } finally {
      setSubmitting(false);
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
              setIngManagerError(null);
              setIngManagerSearch('');
              setIngManagerTab(favoriteIngredients.length > 0 ? 'favorites' : 'all');
              setManageIngOpen(true);
            }}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Star className="w-4 h-4 text-[#CA8A04] fill-[#CA8A04]" />
            <span>Ingredients ({favoriteIngredients.length}★)</span>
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
                      Search &amp; Sort Saved Meals
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <SearchInput
                        value={mealSearch}
                        onChange={setMealSearch}
                        placeholder="Filter by meal name, category, or keyword..."
                        ariaLabel="Search saved meals"
                        className="flex-1 min-w-[160px]"
                      />
                      <SortSelect
                        value={mealSort}
                        onChange={setMealSort}
                        options={LOG_MEAL_SORT_OPTIONS}
                        label="saved meals"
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
                      Search &amp; Sort Ingredients
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <SearchInput
                        value={ingredientSearch}
                        onChange={setIngredientSearch}
                        placeholder="Filter by ingredient name or category..."
                        ariaLabel="Search ingredients"
                        className="flex-1 min-w-[160px]"
                      />
                      <SortSelect
                        value={ingredientSort}
                        onChange={setIngredientSort}
                        options={LOG_ING_SORT_OPTIONS}
                        label="ingredients"
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-[#476355]">
                        Ingredient ({filteredIngredients.length} matching)
                      </label>
                      <button
                        type="button"
                        onClick={() => openIngredientForm({ mode: null, defaultFav: false })}
                        className="text-xs font-semibold text-[#15803D] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add / Scan</span>
                      </button>
                    </div>
                    {ingredients.length === 0 ? (
                      <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                        No ingredients available yet. Add one with barcode or label scan above.
                      </p>
                    ) : filteredIngredients.length === 0 ? (
                      <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                        No ingredients match &ldquo;{ingredientSearch}&rdquo;.
                      </p>
                    ) : (
                      <div className="flex items-center gap-2">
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
                          className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                        >
                          {filteredIngredients.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.isFavorite ? '★ ' : ''}{i.name} ({i.category})
                            </option>
                          ))}
                        </select>
                        {activeIng && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleFavoriteIngredient(activeIng.id, !activeIng.isFavorite)
                            }
                            aria-label={
                              activeIng.isFavorite
                                ? `Remove ${activeIng.name} from favorites`
                                : `Tag ${activeIng.name} as favorite`
                            }
                            title={
                              activeIng.isFavorite
                                ? 'Favorited (shown in Quick Entry)'
                                : 'Star to show in Quick Entry'
                            }
                            className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center shrink-0 cursor-pointer ${
                              activeIng.isFavorite
                                ? 'bg-[#FEF9C3] border-[#FDE047] text-[#CA8A04]'
                                : 'bg-[#F6FAF7] border-[#D4E2D7] text-[#6B8779] hover:text-[#CA8A04]'
                            }`}
                          >
                            <Star
                              className={`w-4 h-4 ${activeIng.isFavorite ? 'fill-[#CA8A04]' : ''}`}
                            />
                          </button>
                        )}
                      </div>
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
                        <option value="l">litre (L)</option>
                        <option value="piece">piece</option>
                        <option value="serving">serving</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {logMode === 'custom' && (
                <div className="space-y-3">
                  {/* Action bar: Barcode / Label Scan / Manage Shared Ingredients */}
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openIngredientForm({ mode: 'barcode', defaultFav: true })}
                        className="min-h-[38px] px-3 rounded-lg bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ScanBarcode className="w-3.5 h-3.5" />
                        <span>Scan Barcode</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openIngredientForm({ mode: 'label', defaultFav: true })}
                        className="min-h-[38px] px-3 rounded-lg bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Scan Label</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIngManagerError(null);
                        setIngManagerTab('all');
                        setManageIngOpen(true);
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#EDF5EF] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Star className="w-3.5 h-3.5 text-[#CA8A04] fill-[#CA8A04]" />
                      <span>Manage ({favoriteIngredients.length}★)</span>
                    </button>
                  </div>

                  {/* Mode Switch: Favorite Ingredients vs One-off Manual */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#476355]">
                      {quickManualMode
                        ? 'One-off custom macros'
                        : `Favorite Ingredients (${favoriteIngredients.length})`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuickManualMode((prev) => !prev)}
                      className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
                    >
                      {quickManualMode
                        ? 'Pick from Favorites instead'
                        : 'Enter one-off macros manually'}
                    </button>
                  </div>

                  {!quickManualMode ? (
                    favoriteIngredients.length === 0 ? (
                      <div className="p-4 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] text-center space-y-2.5">
                        <Star className="w-6 h-6 text-[#CA8A04] mx-auto" />
                        <p className="text-xs text-[#476355]">
                          No favorite ingredients tagged yet. Star foods in the shared list or add one with a barcode or nutrition label scan.
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setIngManagerTab('all');
                              setManageIngOpen(true);
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
                          >
                            Pick Favorites from List
                          </button>
                          <button
                            type="button"
                            onClick={() => openIngredientForm({ defaultFav: true })}
                            className="min-h-[36px] px-3 rounded-lg border border-[#D4E2D7] bg-white text-[#132A20] text-xs font-semibold cursor-pointer"
                          >
                            Add New Ingredient
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <SearchInput
                            value={favSearch}
                            onChange={setFavSearch}
                            placeholder="Filter favorite ingredients..."
                            ariaLabel="Filter favorite ingredients"
                            className="flex-1 min-w-[160px]"
                          />
                          <SortSelect
                            value={favSort}
                            onChange={setFavSort}
                            options={LOG_ING_SORT_OPTIONS.filter((o) => o.value !== 'fav_name')}
                            label="favorite ingredients"
                          />
                        </div>

                        {filteredFavorites.length === 0 ? (
                          <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                            No favorites match &ldquo;{favSearch}&rdquo;.
                          </p>
                        ) : (
                          <div className="flex items-center gap-2">
                            <select
                              value={activeFavIng?.id ?? ''}
                              onChange={(e) => setSelectedFavIngId(Number(e.target.value))}
                              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                            >
                              {filteredFavorites.map((item) => {
                                const srv = getIngredientServingMacros(item, 1);
                                return (
                                  <option key={item.id} value={item.id}>
                                    {item.name} · {srv.netCarbs}g net · {srv.calories} kcal ({formatIngredientServing(item)})
                                  </option>
                                );
                              })}
                            </select>
                            {activeFavIng && (
                              <button
                                type="button"
                                onClick={() =>
                                  onToggleFavoriteIngredient(activeFavIng.id, false)
                                }
                                title="Remove from Quick Entry favorites"
                                aria-label={`Unfavorite ${activeFavIng.name}`}
                                className="min-h-[44px] min-w-[44px] rounded-xl border border-[#FDE047] bg-[#FEF9C3] text-[#CA8A04] flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                <Star className="w-4 h-4 fill-[#CA8A04]" />
                              </button>
                            )}
                          </div>
                        )}

                        {activeFavIng && (
                          <p className="text-[11px] text-[#527062] px-1">
                            Serving: <span className="font-semibold text-[#132A20]">{formatIngredientServing(activeFavIng)}</span> ·
                            Scaled by <span className="font-mono font-semibold text-[#15803D]">×{Number(customServings) || 1}</span>
                          </p>
                        )}
                      </div>
                    )
                  ) : (
                    <div className="space-y-3">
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

                      <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveAsSharedFav}
                          onChange={(e) => setSaveAsSharedFav(e.target.checked)}
                          className="w-4 h-4 accent-[#15803D]"
                        />
                        <span className="text-xs font-semibold text-[#132A20]">
                          Save to shared Ingredients list & tag as Favorite
                        </span>
                      </label>
                    </div>
                  )}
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
                  disabled={submitting || (logMode === 'custom' && !quickManualMode && !activeFavIng)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Logging...' : 'Save to Daily Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unified Shared Ingredients & Quick Entry Favorites Manager Modal */}
      {manageIngOpen && (
        <div
          className="fixed inset-0 z-[55] bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Manage shared ingredients and favorites"
        >
          <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-6 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
              <div>
                <h3 className="font-display text-xl font-bold text-[#132A20]">
                  Shared Ingredients & Favorites
                </h3>
                <p className="text-xs text-[#527062]">
                  One shared list for meals and daily logs. Star any ingredient to show it in Quick Entry.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageIngOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
                aria-label="Close ingredients manager"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openIngredientForm({ mode: 'barcode', defaultFav: true })}
                  className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  <span>Scan Barcode</span>
                </button>
                <button
                  type="button"
                  onClick={() => openIngredientForm({ mode: 'label', defaultFav: true })}
                  className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Read Nutrition Label</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => openIngredientForm({ defaultFav: true })}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Ingredient</span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
              <SearchInput
                value={ingManagerSearch}
                onChange={(v) => {
                  setIngManagerSearch(v);
                  setIngManagerPage(1);
                }}
                placeholder="Search name, category, author, or barcode..."
                ariaLabel="Search shared ingredients manager"
                className="flex-1 min-w-[180px]"
              />
              <SortSelect
                value={ingManagerSort}
                onChange={(v) => {
                  setIngManagerSort(v);
                  setIngManagerPage(1);
                }}
                options={LOG_ING_SORT_OPTIONS}
                label="shared ingredients"
              />
              <div className="grid grid-cols-2 p-1 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIngManagerTab('favorites');
                    setIngManagerPage(1);
                  }}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                    ingManagerTab === 'favorites'
                      ? 'bg-white text-[#854D0E] shadow-xs'
                      : 'text-[#527062]'
                  }`}
                >
                  <Star className="w-3.5 h-3.5 text-[#CA8A04] fill-[#CA8A04]" />
                  <span>Favorites ({favoriteIngredients.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIngManagerTab('all');
                    setIngManagerPage(1);
                  }}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    ingManagerTab === 'all'
                      ? 'bg-white text-[#132A20] shadow-xs'
                      : 'text-[#527062]'
                  }`}
                >
                  All ({ingredients.length})
                </button>
              </div>
            </div>

            {ingManagerError && (
              <p role="alert" className="text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
                {ingManagerError}
              </p>
            )}

            {paginatedManagerIngredients.items.length === 0 ? (
              <p className="text-sm text-[#527062] text-center py-6">
                {ingManagerTab === 'favorites'
                  ? 'No favorite ingredients yet. Switch to All and tap the star on any ingredient, or scan a barcode/label above.'
                  : 'No shared ingredients match your search.'}
              </p>
            ) : (
              <div className="divide-y divide-[#EDF5EF] max-h-[50vh] overflow-y-auto pr-1">
                {paginatedManagerIngredients.items.map((item) => {
                  const srv = getIngredientServingMacros(item, 1);
                  const srvLabel = formatIngredientServing(item);
                  return (
                    <div
                      key={item.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() =>
                            onToggleFavoriteIngredient(item.id, !item.isFavorite)
                          }
                          aria-label={
                            item.isFavorite
                              ? `Unfavorite ${item.name}`
                              : `Favorite ${item.name}`
                          }
                          title={
                            item.isFavorite
                              ? 'Favorited (shown in Quick Entry)'
                              : 'Star to show in Quick Entry'
                          }
                          className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center shrink-0 cursor-pointer ${
                            item.isFavorite
                              ? 'bg-[#FEF9C3] border-[#FDE047] text-[#CA8A04]'
                              : 'bg-[#F6FAF7] border-[#E2EBE4] text-[#94A89C] hover:text-[#CA8A04]'
                          }`}
                        >
                          <Star
                            className={`w-4 h-4 ${item.isFavorite ? 'fill-[#CA8A04]' : ''}`}
                          />
                        </button>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#132A20] truncate">
                            {item.name}{' '}
                            <span className="text-xs font-normal text-[#527062]">
                              ({srvLabel})
                            </span>
                          </p>
                          <p className="text-xs font-mono text-[#527062] tabular-nums truncate">
                            {srv.netCarbs}g net · {srv.protein}g P · {srv.fat}g F · {srv.calories} kcal
                            <span className="font-sans">
                              {' '}· {item.category} ·{' '}
                              {item.isGlobal
                                ? 'Global'
                                : item.isOwner
                                  ? 'Yours'
                                  : `by ${item.authorName || 'Member'}`}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setManageIngOpen(false);
                            setSelectedIngId(item.id);
                            setIngUnit(item.defaultUnit || 'g');
                            setIngQty(item.defaultUnit === 'g' ? '100' : '1');
                            if (item.isFavorite) {
                              setSelectedFavIngId(item.id);
                              setQuickManualMode(false);
                              openModal(mealSlot, 'custom');
                            } else {
                              openModal(mealSlot, 'ingredient');
                            }
                          }}
                          className="min-h-[38px] px-3 rounded-lg bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold cursor-pointer"
                        >
                          Log
                        </button>
                        {item.isOwner && (
                          <>
                            <button
                              type="button"
                              onClick={() => openIngredientForm({ edit: item })}
                              aria-label={`Edit ${item.name}`}
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingIngId === item.id}
                              onClick={() => handleDeleteFromManager(item)}
                              aria-label={`Delete ${item.name}`}
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                            >
                              {deletingIngId === item.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <PaginationControls
              totalItems={managerIngredients.length}
              page={paginatedManagerIngredients.safePage}
              pageSize={ingManagerPageSize}
              onPageChange={setIngManagerPage}
              onPageSizeChange={(size) => {
                setIngManagerPageSize(size);
                setIngManagerPage(1);
              }}
              label="ingredients"
            />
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

      <IngredientFormModal
        open={ingFormOpen}
        onClose={() => {
          setIngFormOpen(false);
          setEditingIng(null);
          setIngFormMode(null);
        }}
        editingIngredient={editingIng}
        canMarkGlobal={userRole === 'admin' || userRole === 'creator'}
        defaultFavorite={ingFormDefaultFav}
        initialMode={ingFormMode}
        availableIngredients={ingredients}
        onSave={handleSaveFromModal}
        onLookupIngredient={onLookupIngredient}
        onLookupBarcode={onLookupBarcode}
        onParseNutritionLabel={onParseNutritionLabel}
      />
    </div>
  );
};
