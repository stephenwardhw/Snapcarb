import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Camera,
  Check,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Plus,
  ScanBarcode,
  Star,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  ConvertFoodResult,
  ConvertTargetType,
  Ingredient,
  IngredientLookupResult,
  IngredientPayload,
  Meal,
  NutritionLabelResult,
  UserServingPreference,
} from '../types.ts';
import { computeIngredientMacros, roundMacro, sumMacros } from '../lib/macros.ts';
import { compressImageToDataUrl } from '../lib/imageUtils.ts';
import { IngredientFormModal } from './IngredientFormModal.tsx';
import { FoodDetailPage } from './FoodDetailPage.tsx';
import { LogServingModal } from './LogServingModal.tsx';
import { ConvertFoodModal } from './ConvertFoodModal.tsx';
import {
  PaginationControls,
  SearchInput,
  SortSelect,
  paginateList,
  type PageSizeOption,
  type SortOption,
} from './ListControls.tsx';

const MEAL_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs (High–Low)' },
  { value: 'cal_asc', label: 'Calories (Low–High)' },
  { value: 'cal_desc', label: 'Calories (High–Low)' },
  { value: 'protein_desc', label: 'Protein (High–Low)' },
  { value: 'category_asc', label: 'Category (A–Z)' },
];

const ING_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'fav_name', label: 'Favorites First' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs (High–Low)' },
  { value: 'cal_asc', label: 'Calories (Low–High)' },
  { value: 'cal_desc', label: 'Calories (High–Low)' },
  { value: 'category_asc', label: 'Category (A–Z)' },
];

interface MealsViewProps {
  meals: Meal[];
  ingredients: Ingredient[];
  allowCommunitySharing: boolean;
  onSaveMeal: (payload: {
    id?: number;
    name: string;
    description: string;
    instructions?: string;
    imagePath?: string | null;
    category: string;
    servings: number;
    isShared: boolean;
    items: { ingredientId: number; quantity: number; unit: string }[];
  }) => Promise<void>;
  onDeleteMeal: (id: number) => Promise<void>;
  onToggleShare: (id: number, isShared: boolean) => Promise<void>;
  onToggleShareIngredient: (id: number, isShared: boolean) => Promise<void>;
  onLogMealToday: (meal: Meal) => Promise<void>;
  onLogIngredient: (ingredient: Ingredient) => Promise<void>;
  onLogCustom: (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity: number;
    unit: string;
    mealSlot: string;
    logDate: string;
    notes?: string;
  }) => Promise<void>;
  onSaveServingPreference: (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity: number;
    unit: string;
  }) => Promise<void>;
  onResetServingPreference: (target: { mealId?: number; ingredientId?: number }) => Promise<void>;
  onConvertFood: (payload: {
    sourceType: 'meal' | 'ingredient';
    sourceId: number;
    targetType: ConvertTargetType;
    category: string;
    keepOriginal: boolean;
  }) => Promise<ConvertFoodResult>;
  servingPreferences: UserServingPreference[];
  selectedDate: string;
  currentUserId: number;
  onSaveIngredient: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onDeleteIngredient: (id: number) => Promise<void>;
  onToggleFavoriteIngredient: (id: number, isFavorite: boolean) => Promise<void>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
  userRole?: string;
  initialOpenNewMeal?: boolean;
  initialEditMeal?: Meal | null;
  onConsumeInitialMeal?: () => void;
}

interface DraftItem {
  ingredient: Ingredient;
  quantity: number;
  unit: string;
}

const CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

export const MealsView: React.FC<MealsViewProps> = ({
  meals,
  ingredients,
  allowCommunitySharing,
  onSaveMeal,
  onDeleteMeal,
  onToggleShare,
  onToggleShareIngredient,
  onLogMealToday,
  onLogIngredient,
  onLogCustom,
  onSaveServingPreference,
  onResetServingPreference,
  onConvertFood,
  servingPreferences,
  selectedDate,
  currentUserId,
  onSaveIngredient,
  onDeleteIngredient,
  onToggleFavoriteIngredient,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
  userRole = 'user',
  initialOpenNewMeal = false,
  initialEditMeal = null,
  onConsumeInitialMeal,
}) => {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [expandedInstructions, setExpandedInstructions] = useState<Record<number, boolean>>({});
  const [togglingShareKey, setTogglingShareKey] = useState<string | null>(null);
  const mealPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [category, setCategory] = useState<string>('Lunch');
  const [servings, setServings] = useState<string>('1');
  const [isShared, setIsShared] = useState(false);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [ingSearch, setIngSearch] = useState('');
  const [ingSort, setIngSort] = useState('fav_name');
  const [ingPageSize, setIngPageSize] = useState<PageSizeOption>('25');
  const [ingPage, setIngPage] = useState(1);
  const [pantryFilter, setPantryFilter] = useState<'all' | 'favorites'>('all');

  // Search, sort & pagination for My Meal Recipes
  const [mealSearch, setMealSearch] = useState('');
  const [mealCategoryFilter, setMealCategoryFilter] = useState<string>('All');
  const [mealSort, setMealSort] = useState('name_asc');
  const [mealPageSize, setMealPageSize] = useState<PageSizeOption>('25');
  const [mealPage, setMealPage] = useState(1);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Unified Ingredient modal (supports barcode scan, nutrition label scan, name lookup, composite recipes)
  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [ingModalMode, setIngModalMode] = useState<'barcode' | 'label' | 'composite' | null>(null);
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [pantryError, setPantryError] = useState<string | null>(null);
  const [deletingIngId, setDeletingIngId] = useState<number | null>(null);
  const [detailStack, setDetailStack] = useState<
    Array<{ kind: 'meal' | 'ingredient'; id: number }>
  >([]);
  const [servingModalState, setServingModalState] = useState<{
    open: boolean;
    mode: 'log' | 'serving';
    meal?: Meal;
    ingredient?: Ingredient;
  }>({ open: false, mode: 'log' });
  const [convertModalState, setConvertModalState] = useState<{
    open: boolean;
    meal?: Meal;
    ingredient?: Ingredient;
  }>({ open: false });
  const [convertNotice, setConvertNotice] = useState<string | null>(null);
  const canManageAll = userRole === 'admin' || userRole === 'creator';

  const mealPrefMap = useMemo(() => {
    const map = new Map<number, UserServingPreference>();
    for (const p of servingPreferences) {
      if (p.mealId !== null) map.set(p.mealId, p);
    }
    return map;
  }, [servingPreferences]);

  const ingPrefMap = useMemo(() => {
    const map = new Map<number, UserServingPreference>();
    for (const p of servingPreferences) {
      if (p.ingredientId !== null) map.set(p.ingredientId, p);
    }
    return map;
  }, [servingPreferences]);

  const logMealWithPref = async (meal: Meal) => {
    const pref = mealPrefMap.get(meal.id);
    if (pref) {
      await onLogCustom({
        mealId: meal.id,
        quantity: pref.quantity,
        unit: pref.unit,
        mealSlot: ['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(meal.category)
          ? meal.category
          : 'Lunch',
        logDate: selectedDate,
      });
      return;
    }
    await onLogMealToday(meal);
  };

  const logIngredientWithPref = async (ing: Ingredient) => {
    const pref = ingPrefMap.get(ing.id);
    if (pref) {
      await onLogCustom({
        ingredientId: ing.id,
        quantity: pref.quantity,
        unit: pref.unit,
        mealSlot: 'Snack',
        logDate: selectedDate,
      });
      return;
    }
    await onLogIngredient(ing);
  };

  const favCount = useMemo(
    () => ingredients.filter((i) => i.isFavorite).length,
    [ingredients]
  );

  const filteredIngredients = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    const list = ingredients.filter((i) => {
      if (pantryFilter === 'favorites' && !i.isFavorite) return false;
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        (i.authorName ?? '').toLowerCase().includes(q) ||
        (i.barcode ?? '').includes(q)
      );
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      const aNet = Math.max(0, a.totalCarbsPer100g - a.fiberPer100g);
      const bNet = Math.max(0, b.totalCarbsPer100g - b.fiberPer100g);
      switch (ingSort) {
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'net_asc':
          return aNet - bNet || a.name.localeCompare(b.name);
        case 'net_desc':
          return bNet - aNet || a.name.localeCompare(b.name);
        case 'cal_asc':
          return a.caloriesPer100g - b.caloriesPer100g || a.name.localeCompare(b.name);
        case 'cal_desc':
          return b.caloriesPer100g - a.caloriesPer100g || a.name.localeCompare(b.name);
        case 'category_asc':
          return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
        case 'fav_name':
          return Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || a.name.localeCompare(b.name);
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return sorted;
  }, [ingredients, ingSearch, pantryFilter, ingSort]);

  const paginatedBuilderIngs = useMemo(
    () => paginateList(filteredIngredients, ingPage, ingPageSize),
    [filteredIngredients, ingPage, ingPageSize]
  );

  const filteredMeals = useMemo(() => {
    const q = mealSearch.trim().toLowerCase();
    const list = meals.filter((m) => {
      if (mealCategoryFilter !== 'All' && m.category !== mealCategoryFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.shareCode.toLowerCase().includes(q) ||
        m.items.some((it) => it.name.toLowerCase().includes(q))
      );
    });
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
        case 'protein_desc':
          return b.totalProtein / bSrv - a.totalProtein / aSrv;
        case 'category_asc':
          return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return sorted;
  }, [meals, mealSearch, mealCategoryFilter, mealSort]);

  const paginatedMeals = useMemo(
    () => paginateList(filteredMeals, mealPage, mealPageSize),
    [filteredMeals, mealPage, mealPageSize]
  );

  const liveTotals = useMemo(() => {
    const itemMacros = items.map((it) =>
      computeIngredientMacros(it.ingredient, it.quantity, it.unit)
    );
    return sumMacros(itemMacros);
  }, [items]);

  const perServingNetCarbs = roundMacro(
    liveTotals.netCarbs / Math.max(0.5, Number(servings) || 1)
  );
  const perServingCals = Math.round(
    liveTotals.calories / Math.max(0.5, Number(servings) || 1)
  );

  const openNewMeal = () => {
    setEditingId(undefined);
    setName('');
    setDescription('');
    setInstructions('');
    setImagePath(null);
    setPhotoError(null);
    setCategory('Lunch');
    setServings('1');
    setIsShared(false);
    setItems([]);
    setError(null);
    setBuilderOpen(true);
  };

  const openEditMeal = (meal: Meal) => {
    setEditingId(meal.id);
    setName(meal.name);
    setDescription(meal.description);
    setInstructions(meal.instructions ?? '');
    setImagePath(meal.imagePath ?? null);
    setPhotoError(null);
    setCategory(meal.category);
    setServings(String(meal.servings));
    setIsShared(meal.isShared);
    const mapped: DraftItem[] = meal.items
      .map((it) => {
        const ing = ingredients.find((i) => i.id === it.ingredientId);
        if (!ing) return null;
        return { ingredient: ing, quantity: it.quantity, unit: it.unit };
      })
      .filter((x): x is DraftItem => x !== null);
    setItems(mapped);
    setError(null);
    setBuilderOpen(true);
  };

  useEffect(() => {
    if (initialEditMeal) {
      setDetailStack([]);
      openEditMeal(initialEditMeal);
      onConsumeInitialMeal?.();
    } else if (initialOpenNewMeal) {
      setDetailStack([]);
      openNewMeal();
      onConsumeInitialMeal?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenNewMeal, initialEditMeal]);

  const handleMealPhotoSelected = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxDimension: 960,
        quality: 0.82,
        maxBytes: 2 * 1024 * 1024,
      });
      setImagePath(dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not process photo.');
    } finally {
      setPhotoBusy(false);
      if (mealPhotoInputRef.current) mealPhotoInputRef.current.value = '';
    }
  };

  const addIngredientToDraft = (ing: Ingredient) => {
    setItems((prev) => {
      const existingIdx = prev.findIndex((p) => p.ingredient.id === ing.id);
      if (existingIdx >= 0) {
        return prev.map((p, idx) =>
          idx === existingIdx
            ? { ...p, quantity: roundMacro(p.quantity + (p.unit === 'g' ? 50 : 1)) }
            : p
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Please enter a meal name.');
      return;
    }
    if (items.length === 0) {
      setError('Add at least one ingredient so SnapCarb can calculate macros.');
      return;
    }
    setSaving(true);
    try {
      await onSaveMeal({
        id: editingId,
        name: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        imagePath,
        category,
        servings: Math.max(0.5, Number(servings) || 1),
        isShared: allowCommunitySharing ? isShared : false,
        items: items.map((it) => ({
          ingredientId: it.ingredient.id,
          quantity: Math.max(0.05, Number(it.quantity) || 1),
          unit: it.unit,
        })),
      });
      setBuilderOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save meal.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndUseIngredient = async (
    payload: IngredientPayload,
    editId?: number
  ): Promise<Ingredient> => {
    const saved = await onSaveIngredient(payload, editId);
    if (!editId) {
      addIngredientToDraft(saved);
    } else {
      setItems((prev) =>
        prev.map((it) =>
          it.ingredient.id === saved.id ? { ...it, ingredient: saved } : it
        )
      );
    }
    return saved;
  };

  const copyShareCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1800);
  };

  const currentDetail = detailStack.length > 0 ? detailStack[detailStack.length - 1] : null;
  const activeDetailMeal =
    currentDetail?.kind === 'meal' ? meals.find((m) => m.id === currentDetail.id) : undefined;
  const activeDetailIngredient =
    currentDetail?.kind === 'ingredient'
      ? ingredients.find((i) => i.id === currentDetail.id)
      : undefined;

  if (!builderOpen && currentDetail) {
    const prevDetail = detailStack.length > 1 ? detailStack[detailStack.length - 2] : null;
    const prevLabel = prevDetail
      ? prevDetail.kind === 'meal'
        ? `Back to ${meals.find((m) => m.id === prevDetail.id)?.name ?? 'Meal'}`
        : `Back to ${ingredients.find((i) => i.id === prevDetail.id)?.name ?? 'Ingredient'}`
      : 'Back to My Meals';

    return (
      <>
        <FoodDetailPage
          key={`${currentDetail.kind}-${currentDetail.id}`}
          meal={activeDetailMeal}
          ingredient={activeDetailIngredient}
          allIngredients={ingredients}
          currentUserId={currentUserId}
          userRole={userRole}
          backLabel={prevLabel}
          onBack={() => setDetailStack((prev) => prev.slice(0, -1))}
          onOpenIngredientDetail={(ing) =>
            setDetailStack((prev) => [...prev, { kind: 'ingredient', id: ing.id }])
          }
          onLogMeal={logMealWithPref}
          onLogIngredient={logIngredientWithPref}
          onEditMeal={(m) => {
            setDetailStack([]);
            openEditMeal(m);
          }}
          onEditIngredient={(ing) => {
            setEditingIng(ing);
            setIngModalMode(null);
            setIngModalOpen(true);
          }}
          onToggleFavoriteIngredient={onToggleFavoriteIngredient}
          servingPreference={
            activeDetailMeal
              ? mealPrefMap.get(activeDetailMeal.id)
              : activeDetailIngredient
                ? ingPrefMap.get(activeDetailIngredient.id)
                : undefined
          }
          onOpenCustomLog={() =>
            setServingModalState({
              open: true,
              mode: 'log',
              meal: activeDetailMeal,
              ingredient: activeDetailIngredient,
            })
          }
          onOpenSetServing={() =>
            setServingModalState({
              open: true,
              mode: 'serving',
              meal: activeDetailMeal,
              ingredient: activeDetailIngredient,
            })
          }
          onOpenConvert={() =>
            setConvertModalState({
              open: true,
              meal: activeDetailMeal,
              ingredient: activeDetailIngredient,
            })
          }
        />

        <IngredientFormModal
          open={ingModalOpen}
          onClose={() => {
            setIngModalOpen(false);
            setEditingIng(null);
            setIngModalMode(null);
          }}
          editingIngredient={editingIng}
          canMarkGlobal={canManageAll}
          initialMode={ingModalMode}
          availableIngredients={ingredients}
          onSave={onSaveIngredient}
          onLookupIngredient={onLookupIngredient}
          onLookupBarcode={onLookupBarcode}
          onParseNutritionLabel={onParseNutritionLabel}
        />

        <LogServingModal
          open={servingModalState.open}
          mode={servingModalState.mode}
          meal={servingModalState.meal}
          ingredient={servingModalState.ingredient}
          preference={
            servingModalState.meal
              ? mealPrefMap.get(servingModalState.meal.id)
              : servingModalState.ingredient
                ? ingPrefMap.get(servingModalState.ingredient.id)
                : undefined
          }
          defaultDate={selectedDate}
          onClose={() => setServingModalState((prev) => ({ ...prev, open: false }))}
          onSavePreference={onSaveServingPreference}
          onResetPreference={onResetServingPreference}
          onLogCustom={onLogCustom}
        />

        <ConvertFoodModal
          open={convertModalState.open}
          meal={convertModalState.meal}
          ingredient={convertModalState.ingredient}
          onClose={() => setConvertModalState({ open: false })}
          onConvert={onConvertFood}
          onConverted={(result) => {
            if (result.meal) {
              setDetailStack([{ kind: 'meal', id: result.meal.id }]);
              setConvertNotice(
                result.note ||
                  `Moved "${result.meal.name}" into My Meals.`
              );
            } else if (result.ingredient) {
              setDetailStack([]);
              setConvertNotice(
                result.keptSource
                  ? `Created "${result.ingredient.name}" as a ${result.targetType === 'composite' ? 'composite' : 'single'} ingredient copy.`
                  : `Moved "${result.ingredient.name}" to ${result.targetType === 'composite' ? 'composite ingredients' : 'ingredients'}.`
              );
            }
          }}
        />
      </>
    );
  }

  if (builderOpen) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#132A20]">
              {editingId ? 'Edit Meal Recipe' : 'Build a Low-Carb Meal'}
            </h2>
            <p className="text-sm text-[#527062]">
              Pick ingredients and adjust quantities—net carbs and macros compute live.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBuilderOpen(false)}
            className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] bg-white text-sm font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
          >
            Back to Meals
          </button>
        </div>

        {/* Live Calculated Macro Banner */}
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5 grid grid-cols-2 sm:grid-cols-6 gap-4 items-center">
          <div>
            <span className="text-xs text-[#527062]">Net Carbs (Total)</span>
            <p className="font-mono text-xl font-bold text-[#15803D] tabular-nums">
              {liveTotals.netCarbs}g
            </p>
          </div>
          <div>
            <span className="text-xs text-[#527062]">Per Serving</span>
            <p className="font-mono text-xl font-bold text-[#132A20] tabular-nums">
              {perServingNetCarbs}g
            </p>
          </div>
          <div>
            <span className="text-xs text-[#527062]">Protein</span>
            <p className="font-mono text-lg font-semibold text-[#7C3AED] tabular-nums">
              {liveTotals.protein}g
            </p>
          </div>
          <div>
            <span className="text-xs text-[#527062]">Fat</span>
            <p className="font-mono text-lg font-semibold text-[#D97706] tabular-nums">
              {liveTotals.fat}g
            </p>
          </div>
          <div>
            <span className="text-xs text-[#527062]">Fiber</span>
            <p className="font-mono text-lg font-semibold text-[#476355] tabular-nums">
              {liveTotals.fiber}g
            </p>
          </div>
          <div>
            <span className="text-xs text-[#527062]">Calories / Serving</span>
            <p className="font-mono text-lg font-semibold text-[#132A20] tabular-nums">
              {perServingCals} kcal
            </p>
          </div>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Recipe Details + Selected Ingredients */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E2EBE4] p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Meal Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Avocado Salmon Egg Plate"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Recipe Servings
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.5"
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Short Description (optional)
                </label>
                <input
                  type="text"
                  placeholder="Crisp greens, pan-seared salmon, and lemon olive oil"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                />
              </div>

              <div className="sm:col-span-2 space-y-2">
                <label className="block text-xs font-semibold text-[#476355]">
                  Meal Photo (optional)
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
                  {imagePath ? (
                    <div className="relative w-full sm:w-36 aspect-video rounded-lg overflow-hidden border border-[#D4E2D7] bg-white shrink-0">
                      <img
                        src={imagePath}
                        alt={name || 'Meal preview'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="w-full sm:w-36 aspect-video rounded-lg border border-dashed border-[#D4E2D7] bg-white flex flex-col items-center justify-center text-[#6B8779] shrink-0">
                      <ImagePlus className="w-5 h-5 mb-1" />
                      <span className="text-[11px]">No photo yet</span>
                    </div>
                  )}
                  <div className="flex flex-col gap-2 min-w-0">
                    <p className="text-xs text-[#527062]">
                      Upload or take a JPEG, PNG, or WebP photo. It will be resized automatically.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={photoBusy}
                        onClick={() => mealPhotoInputRef.current?.click()}
                        className="min-h-[38px] px-3.5 rounded-xl bg-white border border-[#D4E2D7] hover:border-[#15803D] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {photoBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#15803D]" />
                        ) : (
                          <Camera className="w-3.5 h-3.5 text-[#15803D]" />
                        )}
                        <span>{imagePath ? 'Change Photo' : 'Add Photo'}</span>
                      </button>
                      {imagePath && (
                        <button
                          type="button"
                          onClick={() => setImagePath(null)}
                          className="min-h-[38px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                      <input
                        ref={mealPhotoInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleMealPhotoSelected(e.target.files?.[0])}
                      />
                    </div>
                    {photoError && (
                      <p className="text-xs font-medium text-[#DC2626]">{photoError}</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Cooking / Preparation Instructions (optional)
                </label>
                <textarea
                  rows={4}
                  maxLength={4000}
                  placeholder="1. Prep ingredients...&#10;2. Sear dumplings in sesame oil for 3–4 minutes...&#10;3. Serve warm with dipping sauce."
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4E2D7] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                />
              </div>
            </div>

            {allowCommunitySharing && (
              <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] cursor-pointer">
                <div>
                  <span className="text-sm font-semibold text-[#132A20] block">
                    Share this meal with the community
                  </span>
                  <span className="text-xs text-[#527062]">
                    Other users can inspect, clone, and log this recipe.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isShared}
                  onChange={(e) => setIsShared(e.target.checked)}
                  className="w-5 h-5 accent-[#15803D]"
                />
              </label>
            )}

            <div>
              <h3 className="font-display text-base font-bold text-[#132A20] mb-3">
                Ingredients in Meal ({items.length})
              </h3>
              {items.length === 0 ? (
                <div className="p-6 rounded-xl bg-[#F6FAF7] border border-dashed border-[#D4E2D7] text-center text-sm text-[#527062]">
                  Tap any ingredient on the right to add it here.
                </div>
              ) : (
                <div className="divide-y divide-[#EDF5EF]">
                  {items.map((it, idx) => {
                    const m = computeIngredientMacros(it.ingredient, it.quantity, it.unit);
                    return (
                      <div key={`${it.ingredient.id}-${idx}`} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-semibold text-[#132A20]">
                              {it.ingredient.name}
                            </p>
                            {it.ingredient.isComposite && (
                              <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold">
                                Composite
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono text-[#527062] tabular-nums">
                            {m.netCarbs}g net carbs · {m.protein}g P · {m.fat}g F · {m.calories} kcal ({m.grams}g)
                          </p>
                          {it.ingredient.isComposite &&
                            it.ingredient.components &&
                            it.ingredient.components.length > 0 && (
                              <p className="text-[11px] text-[#6B8779] truncate">
                                Made from: {it.ingredient.components.map((c) => c.name).join(', ')}
                              </p>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="any"
                            min="0.01"
                            value={it.quantity}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              setItems((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                              );
                            }}
                            className="w-20 min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums"
                          />
                          <select
                            value={it.unit}
                            onChange={(e) => {
                              const unit = e.target.value;
                              setItems((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, unit } : row))
                              );
                            }}
                            className="min-h-[40px] px-2 rounded-lg border border-[#D4E2D7] bg-white text-xs"
                          >
                            <option value="g">g</option>
                            <option value="oz">oz</option>
                            <option value="tbsp">tbsp</option>
                            <option value="tsp">tsp</option>
                            <option value="cup">cup</option>
                            <option value="l">litre (L)</option>
                            <option value="piece">piece</option>
                            <option value="serving">serving</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                            aria-label={`Remove ${it.ingredient.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {error && <p className="text-sm font-medium text-[#DC2626]">{error}</p>}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setBuilderOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] text-sm font-semibold text-[#476355] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-6 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving...' : editingId ? 'Update Meal' : 'Save Meal'}
              </button>
            </div>
          </div>

          {/* Right: Shared Ingredient Pantry */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E2EBE4] p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#132A20]">
                Shared Ingredients
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode('barcode');
                    setIngModalOpen(true);
                  }}
                  title="Scan package barcode"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#A7D7B8] bg-white hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  <span>Barcode</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode('label');
                    setIngModalOpen(true);
                  }}
                  title="Read nutrition label photo"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#A7D7B8] bg-white hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Label</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode('composite');
                    setIngModalOpen(true);
                  }}
                  title="Combine ingredients into a composite item (e.g., dumplings)"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#A7D7B8] bg-white hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Composite</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode(null);
                    setIngModalOpen(true);
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Food</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <SearchInput
                  value={ingSearch}
                  onChange={(v) => {
                    setIngSearch(v);
                    setIngPage(1);
                  }}
                  placeholder="Search shared ingredients..."
                  ariaLabel="Search shared ingredients"
                  className="flex-1"
                  compact
                />
                <button
                  type="button"
                  onClick={() => {
                    setPantryFilter((p) => (p === 'favorites' ? 'all' : 'favorites'));
                    setIngPage(1);
                  }}
                  title="Show favorite Quick Entry ingredients only"
                  className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                    pantryFilter === 'favorites'
                      ? 'bg-[#FEF9C3] border-[#FDE047] text-[#854D0E]'
                      : 'bg-[#F6FAF7] border-[#D4E2D7] text-[#476355]'
                  }`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${pantryFilter === 'favorites' ? 'fill-[#CA8A04] text-[#CA8A04]' : ''}`}
                  />
                  <span>{favCount}</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <SortSelect
                  value={ingSort}
                  onChange={(v) => {
                    setIngSort(v);
                    setIngPage(1);
                  }}
                  options={ING_SORT_OPTIONS}
                  label="builder ingredients"
                  compact
                />
                <span className="text-[11px] font-mono text-[#6B8779] tabular-nums">
                  {filteredIngredients.length} item{filteredIngredients.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            {pantryError && (
              <div
                role="alert"
                className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C]"
              >
                {pantryError}
              </div>
            )}

            <div className="max-h-[420px] overflow-y-auto divide-y divide-[#EDF5EF] pr-1">
              {paginatedBuilderIngs.items.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#527062]">
                  {pantryFilter === 'favorites'
                    ? 'No favorited ingredients yet. Tap the star icon on any ingredient to tag it for Quick Entry.'
                    : 'No matching ingredients found.'}
                </p>
              ) : (
                paginatedBuilderIngs.items.map((ing) => {
                  const net100 = roundMacro(Math.max(0, ing.totalCarbsPer100g - ing.fiberPer100g));
                  return (
                    <div
                      key={ing.id}
                      className="w-full py-2.5 px-1.5 flex items-center justify-between gap-2 hover:bg-[#F6FAF7] rounded-xl transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleFavoriteIngredient(ing.id, !ing.isFavorite)}
                        aria-label={
                          ing.isFavorite
                            ? `Remove ${ing.name} from favorites`
                            : `Favorite ${ing.name} for Quick Entry`
                        }
                        title={
                          ing.isFavorite
                            ? 'Favorited (in Quick Entry)'
                            : 'Star to show in Quick Entry'
                        }
                        className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center shrink-0 hover:bg-[#FEF9C3] cursor-pointer"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            ing.isFavorite
                              ? 'fill-[#CA8A04] text-[#CA8A04]'
                              : 'text-[#94A89C]'
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => addIngredientToDraft(ing)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-sm font-semibold text-[#132A20] truncate">
                            {ing.name}
                          </p>
                          {ing.isComposite && (
                            <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold shrink-0">
                              Composite
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#527062] font-mono tabular-nums truncate">
                          {ing.category} · {net100}g net / 100g · {Math.round(ing.caloriesPer100g)} kcal
                          <span className="font-sans text-[#6B8779]">
                            {' '}· {ing.isGlobal ? 'Global' : ing.isOwner ? 'Yours' : `by ${ing.authorName || 'Member'}`}
                          </span>
                        </p>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {(ing.isOwner || userRole === 'admin') &&
                          (allowCommunitySharing || userRole === 'admin') &&
                          (!ing.isGlobal || userRole === 'admin') && (
                            <button
                              type="button"
                              disabled={togglingShareKey === `ing-${ing.id}`}
                              onClick={async () => {
                                setPantryError(null);
                                setTogglingShareKey(`ing-${ing.id}`);
                                try {
                                  await onToggleShareIngredient(
                                    ing.id,
                                    !(ing.isShared || ing.isGlobal)
                                  );
                                } catch (err) {
                                  setPantryError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to update ingredient sharing.'
                                  );
                                } finally {
                                  setTogglingShareKey(null);
                                }
                              }}
                              aria-label={
                                ing.isShared || ing.isGlobal
                                  ? `Stop sharing ${ing.name} globally`
                                  : `Share ${ing.name} globally`
                              }
                              title={
                                ing.isShared || ing.isGlobal
                                  ? 'Shared globally (click to make private)'
                                  : 'Private (click to share globally)'
                              }
                              className={`min-h-[34px] min-w-[34px] rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-50 ${
                                ing.isShared || ing.isGlobal
                                  ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                                  : 'border-[#D4E2D7] bg-white text-[#6B8779] hover:bg-[#F6FAF7]'
                              }`}
                            >
                              {togglingShareKey === `ing-${ing.id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : ing.isShared || ing.isGlobal ? (
                                <Globe className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        {ing.isOwner && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setPantryError(null);
                                setEditingIng(ing);
                                setIngModalMode(null);
                                setIngModalOpen(true);
                              }}
                              aria-label={`Edit ${ing.name}`}
                              title="Edit ingredient (supports barcode & label scan)"
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:bg-white cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingIngId === ing.id}
                              onClick={async () => {
                                setPantryError(null);
                                setDeletingIngId(ing.id);
                                try {
                                  await onDeleteIngredient(ing.id);
                                  setItems((prev) => prev.filter((p) => p.ingredient.id !== ing.id));
                                } catch (err) {
                                  setPantryError(
                                    err instanceof Error ? err.message : 'Unable to delete ingredient.'
                                  );
                                } finally {
                                  setDeletingIngId(null);
                                }
                              }}
                              aria-label={`Delete ${ing.name}`}
                              title="Delete ingredient"
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => addIngredientToDraft(ing)}
                          aria-label={`Add ${ing.name} to meal`}
                          className="min-h-[34px] min-w-[34px] rounded-lg bg-[#EDF5EF] text-[#15803D] flex items-center justify-center cursor-pointer hover:bg-[#DCFCE7]"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <PaginationControls
              totalItems={filteredIngredients.length}
              page={paginatedBuilderIngs.safePage}
              pageSize={ingPageSize}
              onPageChange={setIngPage}
              onPageSizeChange={(size) => {
                setIngPageSize(size);
                setIngPage(1);
              }}
              label="ingredients"
            />
          </div>
        </form>

        <IngredientFormModal
          open={ingModalOpen}
          onClose={() => {
            setIngModalOpen(false);
            setEditingIng(null);
            setIngModalMode(null);
          }}
          editingIngredient={editingIng}
          canMarkGlobal={canManageAll}
          initialMode={ingModalMode}
          availableIngredients={ingredients}
          onSave={handleSaveAndUseIngredient}
          onLookupIngredient={onLookupIngredient}
          onLookupBarcode={onLookupBarcode}
          onParseNutritionLabel={onParseNutritionLabel}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">My Meal Recipes</h2>
          <p className="text-sm text-[#527062]">
            Define low-carb meals with exact ingredient weights and auto-calculated macros.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewMeal}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98]"
        >
          <Plus className="w-4 h-4" />
          <span>Create Meal</span>
        </button>
      </div>

      {convertNotice && (
        <div className="rounded-2xl bg-[#EDF5EF] border border-[#A7D7B8] px-4 py-3 flex items-center justify-between gap-3 text-sm font-medium text-[#166534]">
          <span>{convertNotice}</span>
          <button
            type="button"
            onClick={() => setConvertNotice(null)}
            aria-label="Dismiss message"
            className="text-[#166534] hover:opacity-75 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {meals.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-10 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center mx-auto mb-4">
            <ChefHat className="w-7 h-7" />
          </div>
          <h3 className="font-display text-xl font-bold text-[#132A20]">
            Your recipe book is ready
          </h3>
          <p className="mt-1.5 text-sm text-[#527062] max-w-md mx-auto">
            Combine ingredients like avocado, eggs, salmon, or chia seeds to calculate net carbs once and log anytime.
          </p>
          <button
            type="button"
            onClick={openNewMeal}
            className="mt-5 min-h-[44px] px-5 rounded-xl bg-[#15803D] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Build First Meal</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E2EBE4] p-3 flex flex-wrap items-center gap-2.5">
            <SearchInput
              value={mealSearch}
              onChange={(v) => {
                setMealSearch(v);
                setMealPage(1);
              }}
              placeholder="Search meals, description, code, or ingredient..."
              ariaLabel="Search my meals"
              className="flex-1 min-w-[200px]"
            />
            <select
              aria-label="Filter meals by category"
              value={mealCategoryFilter}
              onChange={(e) => {
                setMealCategoryFilter(e.target.value);
                setMealPage(1);
              }}
              className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer"
            >
              <option value="All">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <SortSelect
              value={mealSort}
              onChange={(v) => {
                setMealSort(v);
                setMealPage(1);
              }}
              options={MEAL_SORT_OPTIONS}
              label="my meals"
            />
          </div>

          {paginatedMeals.items.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E2EBE4] p-8 text-center text-sm text-[#527062]">
              No meals match your search or category filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {paginatedMeals.items.map((meal) => {
                const perServingNet = roundMacro(meal.totalNetCarbs / Math.max(0.5, meal.servings));
                const perServingCal = Math.round(meal.totalCalories / Math.max(0.5, meal.servings));
                const hasImg = Boolean(meal.imagePath && !failedImages[meal.id]);
                const hasInstructions = Boolean(meal.instructions && meal.instructions.trim());
                const instructionsOpen = Boolean(expandedInstructions[meal.id]);
                return (
                  <div
                    key={meal.id}
                    className="bg-white rounded-2xl border border-[#E2EBE4] overflow-hidden flex flex-col justify-between"
                  >
                <div>
                  {hasImg && (
                    <button
                      type="button"
                      onClick={() => setDetailStack([{ kind: 'meal', id: meal.id }])}
                      aria-label={`View details for ${meal.name}`}
                      className="group w-full aspect-video bg-[#EDF5EF] overflow-hidden border-b border-[#EDF5EF] block text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#15803D]"
                    >
                      <img
                        src={meal.imagePath!}
                        alt={meal.name}
                        referrerPolicy="no-referrer"
                        onError={() => setFailedImages((prev) => ({ ...prev, [meal.id]: true }))}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </button>
                  )}
                  <div className="p-5 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <button
                        type="button"
                        onClick={() => setDetailStack([{ kind: 'meal', id: meal.id }])}
                        className="font-display text-lg font-bold text-[#132A20] hover:text-[#15803D] hover:underline text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] rounded-md"
                      >
                        {meal.name}
                      </button>
                      <p className="text-xs text-[#527062] mt-0.5">
                        {meal.category} · {meal.servings} serving{meal.servings === 1 ? '' : 's'} · {meal.isShared ? 'Shared publicly' : 'Private'}
                      </p>
                    </div>
                    <span className="font-mono text-base font-bold text-[#15803D] tabular-nums shrink-0">
                      {perServingNet}g net
                    </span>
                  </div>

                  {meal.description && (
                    <p className="mt-2 text-sm text-[#476355]">{meal.description}</p>
                  )}

                  <div className="mt-3 pt-3 border-t border-[#EDF5EF] flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#527062] tabular-nums">
                    <span>
                      {meal.totalProtein}g P · {meal.totalFat}g F · {meal.totalFiber}g fiber · {perServingCal} kcal/serving
                    </span>
                    <button
                      type="button"
                      onClick={() => copyShareCode(meal.shareCode)}
                      className="inline-flex items-center gap-1 text-[#15803D] hover:underline cursor-pointer"
                    >
                      {copiedCode === meal.shareCode ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied {meal.shareCode}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Code {meal.shareCode}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {meal.items.length > 0 && (
                    <p className="mt-2 text-xs text-[#6B8779]">
                      {meal.items
                        .map((it) =>
                          it.isComposite
                            ? `${it.name} [${it.quantity} ${it.unit}, composite]`
                            : `${it.name} (${it.quantity} ${it.unit})`
                        )
                        .join(' · ')}
                    </p>
                  )}

                  {hasInstructions && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInstructions((prev) => ({
                            ...prev,
                            [meal.id]: !prev[meal.id],
                          }))
                        }
                        className="text-xs font-semibold text-[#15803D] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {instructionsOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                        <span>{instructionsOpen ? 'Hide Instructions' : 'View Instructions'}</span>
                      </button>
                      {instructionsOpen && (
                        <div className="mt-2 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] text-xs text-[#132A20] whitespace-pre-wrap leading-relaxed">
                          {meal.instructions}
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-[#EDF5EF]">
                  <button
                    type="button"
                    onClick={() => onLogMealToday(meal)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UtensilsCrossed className="w-3.5 h-3.5" />
                    <span>Log Today</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {(allowCommunitySharing || userRole === 'admin') && (
                      <button
                        type="button"
                        disabled={togglingShareKey === `meal-${meal.id}`}
                        onClick={async () => {
                          setConvertNotice(null);
                          setTogglingShareKey(`meal-${meal.id}`);
                          try {
                            await onToggleShare(meal.id, !meal.isShared);
                          } catch (err) {
                            setConvertNotice(
                              err instanceof Error ? err.message : 'Unable to update sharing.'
                            );
                          } finally {
                            setTogglingShareKey(null);
                          }
                        }}
                        aria-label={
                          meal.isShared
                            ? `Stop sharing ${meal.name} globally`
                            : `Share ${meal.name} globally`
                        }
                        title={
                          meal.isShared
                            ? 'Shared globally (click to make private)'
                            : 'Private (click to share globally)'
                        }
                        className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 ${
                          meal.isShared
                            ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                            : 'border-[#D4E2D7] bg-[#F6FAF7] text-[#476355] hover:bg-[#E5EFE8]'
                        }`}
                      >
                        {togglingShareKey === `meal-${meal.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : meal.isShared ? (
                          <Globe className="w-3.5 h-3.5 text-[#15803D]" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-[#527062]" />
                        )}
                        <span>{meal.isShared ? 'Shared' : 'Private'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConvertModalState({ open: true, meal })}
                      aria-label={`Move or convert ${meal.name}`}
                      title="Move to composite or single ingredient"
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:text-[#15803D] hover:bg-[#F6FAF7] cursor-pointer"
                    >
                      <ArrowRightLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditMeal(meal)}
                      aria-label={`Edit ${meal.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteMeal(meal.id)}
                      aria-label={`Delete ${meal.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
                );
              })}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-[#E2EBE4] px-5 pb-4 pt-1">
            <PaginationControls
              totalItems={filteredMeals.length}
              page={paginatedMeals.safePage}
              pageSize={mealPageSize}
              onPageChange={setMealPage}
              onPageSizeChange={(size) => {
                setMealPageSize(size);
                setMealPage(1);
              }}
              label="meals"
            />
          </div>
        </div>
      )}

      <ConvertFoodModal
        open={convertModalState.open}
        meal={convertModalState.meal}
        ingredient={convertModalState.ingredient}
        onClose={() => setConvertModalState({ open: false })}
        onConvert={onConvertFood}
        onConverted={(result) => {
          if (result.ingredient) {
            setConvertNotice(
              result.keptSource
                ? `Created "${result.ingredient.name}" as a ${result.targetType === 'composite' ? 'composite' : 'single'} ingredient copy.`
                : `Moved "${result.ingredient.name}" to ${result.targetType === 'composite' ? 'composite ingredients' : 'ingredients'}.`
            );
          } else if (result.meal) {
            setConvertNotice(result.note || `Created meal "${result.meal.name}".`);
          }
        }}
      />
    </div>
  );
};
