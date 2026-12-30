import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChefHat,
  Edit3,
  Globe,
  Layers,
  Loader2,
  Lock,
  Plus,
  Scale,
  SlidersHorizontal,
  Star,
  Utensils,
} from 'lucide-react';
import { formatUnitLabel, roundMacro } from '../lib/macros.ts';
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

type ItemKind = 'meal' | 'ingredient' | 'composite';
type TypeFilter = 'all' | 'meal' | 'ingredient' | 'composite';
type SourceFilter = 'all' | 'mine' | 'shared' | 'favorites';

type SortField = 'name' | 'type' | 'category' | 'cal' | 'carbs' | 'netCarbs';

const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'cal_asc', label: 'Calories / 100g (Low–High)' },
  { value: 'cal_desc', label: 'Calories / 100g (High–Low)' },
  { value: 'carbs_asc', label: 'Total Carbs / 100g (Low–High)' },
  { value: 'carbs_desc', label: 'Total Carbs / 100g (High–Low)' },
  { value: 'netCarbs_asc', label: 'Net Carbs / 100g (Low–High)' },
  { value: 'netCarbs_desc', label: 'Net Carbs / 100g (High–Low)' },
  { value: 'type_asc', label: 'Type' },
  { value: 'category_asc', label: 'Category (A–Z)' },
];

interface UnifiedFoodRow {
  key: string;
  id: number;
  kind: ItemKind;
  name: string;
  category: string;
  authorLabel: string;
  detailLabel: string;
  searchText: string;
  caloriesPer100g: number | null;
  totalCarbsPer100g: number | null;
  netCarbsPer100g: number | null;
  isOwner: boolean;
  isFavorite: boolean;
  isSharedOrGlobal: boolean;
  meal?: Meal;
  ingredient?: Ingredient;
}

interface FoodsCatalogViewProps {
  meals: Meal[];
  sharedMeals: Meal[];
  ingredients: Ingredient[];
  servingPreferences: UserServingPreference[];
  selectedDate: string;
  currentUserId: number;
  userRole?: string;
  allowCommunitySharing?: boolean;
  onAddMeal: () => void;
  onEditMeal: (meal: Meal) => void;
  onLogMeal: (meal: Meal) => Promise<void>;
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
  onSaveIngredient: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onToggleFavoriteIngredient: (id: number, isFavorite: boolean) => Promise<void>;
  onToggleShareMeal?: (id: number, isShared: boolean) => Promise<void>;
  onToggleShareIngredient?: (id: number, isShared: boolean) => Promise<void>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
}

const KIND_LABELS: Record<ItemKind, string> = {
  meal: 'Meal',
  ingredient: 'Ingredient',
  composite: 'Composite',
};

function compareNullableNumbers(
  a: number | null,
  b: number | null,
  direction: 'asc' | 'desc'
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return direction === 'asc' ? a - b : b - a;
}

export const FoodsCatalogView: React.FC<FoodsCatalogViewProps> = ({
  meals,
  sharedMeals,
  ingredients,
  servingPreferences,
  selectedDate,
  currentUserId,
  userRole = 'user',
  allowCommunitySharing = true,
  onAddMeal,
  onEditMeal,
  onLogMeal,
  onLogIngredient,
  onLogCustom,
  onSaveServingPreference,
  onResetServingPreference,
  onConvertFood,
  onSaveIngredient,
  onToggleFavoriteIngredient,
  onToggleShareMeal,
  onToggleShareIngredient,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
}) => {
  const canManageAll = userRole === 'admin' || userRole === 'creator';

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [maxCalories, setMaxCalories] = useState('');
  const [maxCarbs, setMaxCarbs] = useState('');
  const [sortValue, setSortValue] = useState('name_asc');
  const [pageSize, setPageSize] = useState<PageSizeOption>('25');
  const [page, setPage] = useState(1);

  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [ingModalMode, setIngModalMode] = useState<'composite' | null>(null);
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [loggingKey, setLoggingKey] = useState<string | null>(null);
  const [togglingShareKey, setTogglingShareKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canToggleShareRow = (row: UnifiedFoodRow): boolean => {
    const isAdmin = userRole === 'admin';
    if (!allowCommunitySharing && !isAdmin) return false;
    if (row.meal) return Boolean(onToggleShareMeal && (row.isOwner || isAdmin));
    if (row.ingredient) {
      if (!onToggleShareIngredient) return false;
      if (row.ingredient.isGlobal && !isAdmin) return false;
      return Boolean(row.isOwner || isAdmin);
    }
    return false;
  };

  const handleToggleShareRow = async (row: UnifiedFoodRow) => {
    setActionError(null);
    setTogglingShareKey(row.key);
    try {
      const nextShared = !row.isSharedOrGlobal;
      if (row.meal && onToggleShareMeal) {
        await onToggleShareMeal(row.meal.id, nextShared);
      } else if (row.ingredient && onToggleShareIngredient) {
        await onToggleShareIngredient(row.ingredient.id, nextShared);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update sharing.');
    } finally {
      setTogglingShareKey(null);
    }
  };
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

  const { mealPrefMap, ingPrefMap } = useMemo(() => {
    const mMap = new Map<number, UserServingPreference>();
    const iMap = new Map<number, UserServingPreference>();
    for (const p of servingPreferences) {
      if (p.mealId !== null) mMap.set(p.mealId, p);
      else if (p.ingredientId !== null) iMap.set(p.ingredientId, p);
    }
    return { mealPrefMap: mMap, ingPrefMap: iMap };
  }, [servingPreferences]);

  const unifiedRows = useMemo<UnifiedFoodRow[]>(() => {
    const rows: UnifiedFoodRow[] = [];

    // Deduplicate meals so a user's own shared meal only appears once
    const mealMap = new Map<number, Meal>();
    for (const m of sharedMeals) mealMap.set(m.id, m);
    for (const m of meals) mealMap.set(m.id, m);

    for (const meal of mealMap.values()) {
      const totalGrams = meal.items.reduce(
        (sum, item) => sum + (Number(item.grams) || Number(item.macros?.grams) || 0),
        0
      );
      const hasWeight = totalGrams > 0;
      const factor = hasWeight ? 100 / totalGrams : 0;
      const isOwner = meal.userId === currentUserId || userRole === 'admin';
      const servingsLabel = `${meal.servings} ${meal.servings === 1 ? 'serving' : 'servings'}`;
      const detailLabel = hasWeight
        ? `${roundMacro(totalGrams)} g total · ${servingsLabel}`
        : servingsLabel;

      rows.push({
        key: `meal-${meal.id}`,
        id: meal.id,
        kind: 'meal',
        name: meal.name,
        category: meal.category || 'Meal',
        authorLabel: isOwner ? 'Yours' : meal.authorName || 'Member',
        detailLabel,
        searchText: [
          meal.name,
          meal.category,
          meal.description,
          meal.authorName,
          meal.shareCode,
          ...meal.items.map((it) => it.name),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
        caloriesPer100g: hasWeight ? roundMacro(meal.totalCalories * factor) : null,
        totalCarbsPer100g: hasWeight ? roundMacro(meal.totalCarbs * factor) : null,
        netCarbsPer100g: hasWeight ? roundMacro(Math.max(0, meal.totalNetCarbs * factor)) : null,
        isOwner,
        isFavorite: false,
        isSharedOrGlobal: Boolean(meal.isShared),
        meal,
      });
    }

    for (const ing of ingredients) {
      const kind: ItemKind = ing.isComposite ? 'composite' : 'ingredient';
      const isOwner = Boolean(
        ing.isOwner ?? (canManageAll || (!ing.isGlobal && ing.createdByUserId === currentUserId))
      );
      const authorLabel = ing.isGlobal
        ? 'Global'
        : isOwner
          ? 'Yours'
          : ing.authorName || 'Member';
      const detailParts: string[] = [];
      if (ing.isComposite && ing.components && ing.components.length > 0) {
        detailParts.push(
          `${ing.components.length} ${ing.components.length === 1 ? 'component' : 'components'}`
        );
      }
      if (ing.servingLabel) {
        detailParts.push(ing.servingLabel);
      } else if (ing.gramsPerUnit > 0 && ing.defaultUnit !== 'g') {
        detailParts.push(`1 ${ing.defaultUnit} (${roundMacro(ing.gramsPerUnit)} g)`);
      }

      rows.push({
        key: `ing-${ing.id}`,
        id: ing.id,
        kind,
        name: ing.name,
        category: ing.category || 'Packaged / Quick',
        authorLabel,
        detailLabel: detailParts.join(' · ') || 'Per 100 g',
        searchText: [
          ing.name,
          ing.category,
          ing.authorName,
          ing.barcode,
          ...(ing.components?.map((c) => c.name) ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
        caloriesPer100g: roundMacro(ing.caloriesPer100g),
        totalCarbsPer100g: roundMacro(ing.totalCarbsPer100g),
        netCarbsPer100g: roundMacro(Math.max(0, ing.totalCarbsPer100g - ing.fiberPer100g)),
        isOwner,
        isFavorite: Boolean(ing.isFavorite),
        isSharedOrGlobal: Boolean(ing.isGlobal || ing.isShared),
        ingredient: ing,
      });
    }

    return rows;
  }, [meals, sharedMeals, ingredients, currentUserId, userRole, canManageAll]);

  const counts = useMemo(() => {
    let mealCount = 0;
    let ingCount = 0;
    let compositeCount = 0;
    for (const r of unifiedRows) {
      if (r.kind === 'meal') mealCount += 1;
      else if (r.kind === 'composite') compositeCount += 1;
      else ingCount += 1;
    }
    return {
      all: unifiedRows.length,
      meal: mealCount,
      ingredient: ingCount,
      composite: compositeCount,
    };
  }, [unifiedRows]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of unifiedRows) {
      if (r.category) set.add(r.category);
    }
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [unifiedRows]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    typeFilter !== 'all' ||
    categoryFilter !== 'All' ||
    sourceFilter !== 'all' ||
    Boolean(maxCalories.trim()) ||
    Boolean(maxCarbs.trim());

  const [sortField, sortDirection] = useMemo<[SortField, 'asc' | 'desc']>(() => {
    const idx = sortValue.lastIndexOf('_');
    if (idx === -1) return ['name', 'asc'];
    const field = sortValue.slice(0, idx) as SortField;
    const dir = sortValue.slice(idx + 1) === 'desc' ? 'desc' : 'asc';
    return [field, dir];
  }, [sortValue]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const maxCalNum = maxCalories.trim() === '' ? null : Number(maxCalories);
    const maxCarbNum = maxCarbs.trim() === '' ? null : Number(maxCarbs);

    const list = unifiedRows.filter((row) => {
      if (typeFilter !== 'all' && row.kind !== typeFilter) return false;
      if (categoryFilter !== 'All' && row.category !== categoryFilter) return false;
      if (sourceFilter === 'mine' && !row.isOwner) return false;
      if (sourceFilter === 'shared' && !row.isSharedOrGlobal) return false;
      if (sourceFilter === 'favorites' && !row.isFavorite) return false;
      if (
        maxCalNum !== null &&
        Number.isFinite(maxCalNum) &&
        maxCalNum >= 0 &&
        (row.caloriesPer100g === null || row.caloriesPer100g > maxCalNum)
      ) {
        return false;
      }
      if (
        maxCarbNum !== null &&
        Number.isFinite(maxCarbNum) &&
        maxCarbNum >= 0 &&
        (row.totalCarbsPer100g === null || row.totalCarbsPer100g > maxCarbNum)
      ) {
        return false;
      }
      if (q && !row.searchText.includes(q)) return false;
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'cal':
          cmp = compareNullableNumbers(a.caloriesPer100g, b.caloriesPer100g, sortDirection);
          break;
        case 'carbs':
          cmp = compareNullableNumbers(a.totalCarbsPer100g, b.totalCarbsPer100g, sortDirection);
          break;
        case 'netCarbs':
          cmp = compareNullableNumbers(a.netCarbsPer100g, b.netCarbsPer100g, sortDirection);
          break;
        case 'type':
          cmp =
            KIND_LABELS[a.kind].localeCompare(KIND_LABELS[b.kind]) *
            (sortDirection === 'asc' ? 1 : -1);
          break;
        case 'category':
          cmp = a.category.localeCompare(b.category) * (sortDirection === 'asc' ? 1 : -1);
          break;
        case 'name':
        default:
          cmp = a.name.localeCompare(b.name) * (sortDirection === 'asc' ? 1 : -1);
          break;
      }
      return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
    });
    return sorted;
  }, [
    unifiedRows,
    search,
    typeFilter,
    categoryFilter,
    sourceFilter,
    maxCalories,
    maxCarbs,
    sortField,
    sortDirection,
  ]);

  const pageData = useMemo(
    () => paginateList(filteredRows, page, pageSize),
    [filteredRows, page, pageSize]
  );

  const toggleHeaderSort = (field: SortField) => {
    setPage(1);
    if (sortField === field) {
      setSortValue(`${field}_${sortDirection === 'asc' ? 'desc' : 'asc'}`);
    } else {
      const defaultDir = field === 'cal' || field === 'carbs' || field === 'netCarbs' ? 'asc' : 'asc';
      setSortValue(`${field}_${defaultDir}`);
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return <ArrowUpDown className="w-3.5 h-3.5 text-[#8BA396]" />;
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[#15803D]" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[#15803D]" />
    );
  };

  const clearFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setCategoryFilter('All');
    setSourceFilter('all');
    setMaxCalories('');
    setMaxCarbs('');
    setPage(1);
  };

  const getPrefForMeal = (meal: Meal) => mealPrefMap.get(meal.id);
  const getPrefForIng = (ing: Ingredient) => ingPrefMap.get(ing.id);

  const logMealWithPref = async (meal: Meal) => {
    const pref = getPrefForMeal(meal);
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
    await onLogMeal(meal);
  };

  const logIngredientWithPref = async (ing: Ingredient) => {
    const pref = getPrefForIng(ing);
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

  const handleLogRow = async (row: UnifiedFoodRow) => {
    setActionError(null);
    setLoggingKey(row.key);
    try {
      if (row.meal) {
        await logMealWithPref(row.meal);
      } else if (row.ingredient) {
        await logIngredientWithPref(row.ingredient);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to log item.');
    } finally {
      setLoggingKey(null);
    }
  };

  const renderKindBadge = (kind: ItemKind) => {
    if (kind === 'meal') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E0F2FE] border border-[#BAE6FD] text-[#0369A1] text-[11px] font-semibold whitespace-nowrap">
          <ChefHat className="w-3 h-3" />
          Meal
        </span>
      );
    }
    if (kind === 'composite') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF5EF] border border-[#C9E5D1] text-[#0F5D40] text-[11px] font-semibold whitespace-nowrap">
          <Layers className="w-3 h-3" />
          Composite
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F6FAF7] border border-[#D4E2D7] text-[#476355] text-[11px] font-semibold whitespace-nowrap">
        <Utensils className="w-3 h-3" />
        Ingredient
      </span>
    );
  };

  const openDetailForRow = (row: UnifiedFoodRow) => {
    if (row.meal) {
      setDetailStack([{ kind: 'meal', id: row.meal.id }]);
    } else if (row.ingredient) {
      setDetailStack([{ kind: 'ingredient', id: row.ingredient.id }]);
    }
  };

  const currentDetail = detailStack.length > 0 ? detailStack[detailStack.length - 1] : null;
  const activeDetailMeal =
    currentDetail?.kind === 'meal'
      ? meals.find((m) => m.id === currentDetail.id) ??
        sharedMeals.find((m) => m.id === currentDetail.id)
      : undefined;
  const activeDetailIngredient =
    currentDetail?.kind === 'ingredient'
      ? ingredients.find((i) => i.id === currentDetail.id)
      : undefined;

  if (currentDetail) {
    const prevDetail =
      detailStack.length > 1 ? detailStack[detailStack.length - 2] : null;
    const prevLabel = prevDetail
      ? prevDetail.kind === 'meal'
        ? `Back to ${
            (
              meals.find((m) => m.id === prevDetail.id) ??
              sharedMeals.find((m) => m.id === prevDetail.id)
            )?.name ?? 'Meal'
          }`
        : `Back to ${
            ingredients.find((i) => i.id === prevDetail.id)?.name ?? 'Ingredient'
          }`
      : 'Back to Meals & Ingredients';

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
          onEditMeal={onEditMeal}
          onEditIngredient={(ing) => {
            setEditingIng(ing);
            setIngModalMode(null);
            setIngModalOpen(true);
          }}
          onToggleFavoriteIngredient={onToggleFavoriteIngredient}
          servingPreference={
            activeDetailMeal
              ? getPrefForMeal(activeDetailMeal)
              : activeDetailIngredient
                ? getPrefForIng(activeDetailIngredient)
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
              ? getPrefForMeal(servingModalState.meal)
              : servingModalState.ingredient
                ? getPrefForIng(servingModalState.ingredient)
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
            } else if (result.ingredient) {
              setDetailStack([{ kind: 'ingredient', id: result.ingredient.id }]);
            } else {
              setDetailStack([]);
            }
          }}
        />
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Add Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">
            Meals &amp; Ingredients
          </h2>
          <p className="text-sm text-[#527062]">
            Compare calories and total carbs per 100 g across all meals, ingredients, and composite recipes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddMeal}
            className="min-h-[42px] px-4 rounded-xl bg-[#132A20] hover:bg-[#1E3F30] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ChefHat className="w-4 h-4" />
            <span>Add Meal</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingIng(null);
              setIngModalMode('composite');
              setIngModalOpen(true);
            }}
            className="min-h-[42px] px-3.5 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>Add Composite</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingIng(null);
              setIngModalMode(null);
              setIngModalOpen(true);
            }}
            className="min-h-[42px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Ingredient</span>
          </button>
        </div>
      </div>

      {/* Filters & Controls Card */}
      <div className="bg-white rounded-3xl border border-[#E2EBE4] p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search meals, ingredients, categories, barcodes..."
            ariaLabel="meals and ingredients"
            className="flex-1"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#15803D]"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'All' ? 'All Categories' : cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value as SourceFilter);
                setPage(1);
              }}
              className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#15803D]"
            >
              <option value="all">All Sources</option>
              <option value="mine">Mine</option>
              <option value="shared">Shared / Global</option>
              <option value="favorites">Favorites</option>
            </select>

            <SortSelect
              value={sortValue}
              onChange={(v) => {
                setSortValue(v);
                setPage(1);
              }}
              options={SORT_OPTIONS}
              label="meals and ingredients"
            />
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-[#EDF5EF]">
          {/* Type filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'meal', label: `Meals (${counts.meal})` },
                { id: 'ingredient', label: `Ingredients (${counts.ingredient})` },
                { id: 'composite', label: `Composite (${counts.composite})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setTypeFilter(opt.id);
                  setPage(1);
                }}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  typeFilter === opt.id
                    ? 'bg-[#132A20] text-white'
                    : 'bg-[#F6FAF7] text-[#476355] border border-[#E2EBE4] hover:bg-[#EDF5EF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Per-100g nutrition filters */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#527062]">
            <label className="inline-flex items-center gap-1.5">
              <span className="whitespace-nowrap">Max kcal/100g</span>
              <input
                type="number"
                min={0}
                step="any"
                value={maxCalories}
                onChange={(e) => {
                  setMaxCalories(e.target.value);
                  setPage(1);
                }}
                placeholder="Any"
                aria-label="Maximum calories per 100g"
                className="w-20 min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] bg-[#F6FAF7] font-mono text-xs text-[#132A20] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
              />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="whitespace-nowrap">Max carbs/100g</span>
              <input
                type="number"
                min={0}
                step="any"
                value={maxCarbs}
                onChange={(e) => {
                  setMaxCarbs(e.target.value);
                  setPage(1);
                }}
                placeholder="Any"
                aria-label="Maximum total carbs per 100g"
                className="w-20 min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] bg-[#F6FAF7] font-mono text-xs text-[#132A20] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
              />
            </label>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-[#15803D] hover:bg-[#EDF5EF] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {actionError && (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs font-medium text-[#B91C1C]">
          {actionError}
        </div>
      )}

      {/* List / Table Card */}
      <div className="bg-white rounded-3xl border border-[#E2EBE4] p-4 sm:p-5 space-y-3">
        {pageData.items.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-semibold text-[#132A20]">
              {hasActiveFilters
                ? 'No meals or ingredients match your current filters.'
                : 'No meals or ingredients yet.'}
            </p>
            <p className="text-xs text-[#527062]">
              {hasActiveFilters
                ? 'Try clearing a filter or broadening your search.'
                : 'Add a meal or ingredient above to populate your combined catalog.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="min-h-[38px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#132A20] hover:bg-[#F6FAF7] cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2EBE4] text-xs text-[#527062]">
                    <th className="py-2.5 pr-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => toggleHeaderSort('name')}
                        className="inline-flex items-center gap-1 hover:text-[#132A20] cursor-pointer"
                      >
                        <span>Name</span>
                        {renderSortIcon('name')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => toggleHeaderSort('type')}
                        className="inline-flex items-center gap-1 hover:text-[#132A20] cursor-pointer"
                      >
                        <span>Type</span>
                        {renderSortIcon('type')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => toggleHeaderSort('category')}
                        className="inline-flex items-center gap-1 hover:text-[#132A20] cursor-pointer"
                      >
                        <span>Category</span>
                        {renderSortIcon('category')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      <button
                        type="button"
                        onClick={() => toggleHeaderSort('cal')}
                        className="inline-flex items-center gap-1 hover:text-[#132A20] cursor-pointer ml-auto"
                      >
                        <span>Calories / 100g</span>
                        {renderSortIcon('cal')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      <button
                        type="button"
                        onClick={() => toggleHeaderSort('carbs')}
                        className="inline-flex items-center gap-1 hover:text-[#132A20] cursor-pointer ml-auto"
                      >
                        <span>Total Carbs / 100g</span>
                        {renderSortIcon('carbs')}
                      </button>
                    </th>
                    <th className="py-2.5 pl-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF5EF]">
                  {pageData.items.map((row) => (
                    <tr key={row.key} className="hover:bg-[#F6FAF7]/70 transition-colors">
                      <td className="py-3 pr-3 min-w-[200px]">
                        <div className="flex items-center gap-1.5">
                          {row.ingredient && (
                            <button
                              type="button"
                              onClick={() =>
                                onToggleFavoriteIngredient(row.ingredient!.id, !row.isFavorite)
                              }
                              aria-label={
                                row.isFavorite
                                  ? `Unfavorite ${row.name}`
                                  : `Favorite ${row.name}`
                              }
                              className="p-0.5 text-[#8BA396] hover:text-[#D97706] cursor-pointer shrink-0"
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  row.isFavorite ? 'fill-[#F59E0B] text-[#F59E0B]' : ''
                                }`}
                              />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openDetailForRow(row)}
                            className="text-sm font-semibold text-[#132A20] hover:text-[#15803D] hover:underline text-left cursor-pointer"
                          >
                            {row.name}
                          </button>
                        </div>
                        <div className="text-xs text-[#527062] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>
                            {row.detailLabel} · {row.authorLabel}
                          </span>
                          {(() => {
                            const pref = row.meal
                              ? getPrefForMeal(row.meal)
                              : row.ingredient
                                ? getPrefForIng(row.ingredient)
                                : undefined;
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  setServingModalState({
                                    open: true,
                                    mode: 'serving',
                                    meal: row.meal,
                                    ingredient: row.ingredient,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                                  pref
                                    ? 'bg-[#EDF5EF] border border-[#C9E5D1] text-[#0F5D40] hover:bg-[#DCFCE7]'
                                    : 'text-[#15803D] hover:bg-[#EDF5EF]'
                                }`}
                              >
                                <Scale className="w-3 h-3" />
                                <span>
                                  {pref
                                    ? `My serving: ${pref.quantity} ${formatUnitLabel(pref.unit, pref.quantity)}`
                                    : 'Set serving'}
                                </span>
                              </button>
                            );
                          })()}
                        </div>
                      </td>
                      <td className="py-3 px-3">{renderKindBadge(row.kind)}</td>
                      <td className="py-3 px-3 text-xs text-[#476355] whitespace-nowrap">
                        {row.category}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-sm font-semibold text-[#132A20] whitespace-nowrap">
                        {row.caloriesPer100g !== null ? `${row.caloriesPer100g} kcal` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-sm font-semibold text-[#132A20]">
                          {row.totalCarbsPer100g !== null ? `${row.totalCarbsPer100g} g` : '—'}
                        </div>
                        {row.netCarbsPer100g !== null && (
                          <div className="text-[11px] text-[#15803D]">
                            {row.netCarbsPer100g} g net
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {(() => {
                            const pref = row.meal
                              ? getPrefForMeal(row.meal)
                              : row.ingredient
                                ? getPrefForIng(row.ingredient)
                                : undefined;
                            return (
                              <button
                                type="button"
                                disabled={loggingKey === row.key}
                                onClick={() => handleLogRow(row)}
                                title={
                                  pref
                                    ? `Log ${pref.quantity} ${formatUnitLabel(pref.unit, pref.quantity)}`
                                    : 'Log 1 default serving'
                                }
                                className="min-h-[34px] px-3 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-55 whitespace-nowrap"
                              >
                                {loggingKey === row.key && (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                )}
                                <span>
                                  {pref
                                    ? `Log (${pref.quantity} ${formatUnitLabel(pref.unit, pref.quantity)})`
                                    : 'Log 1'}
                                </span>
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() =>
                              setServingModalState({
                                open: true,
                                mode: 'log',
                                meal: row.meal,
                                ingredient: row.ingredient,
                              })
                            }
                            aria-label={`Log custom serving of ${row.name}`}
                            title="Log custom serving size (g, oz, cup, L, etc.)"
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>Size</span>
                          </button>
                          {canToggleShareRow(row) ? (
                            <button
                              type="button"
                              disabled={togglingShareKey === row.key}
                              onClick={() => handleToggleShareRow(row)}
                              aria-label={
                                row.isSharedOrGlobal
                                  ? `Stop sharing ${row.name} globally`
                                  : `Share ${row.name} globally`
                              }
                              title={
                                row.isSharedOrGlobal
                                  ? 'Shared globally (click to make private)'
                                  : 'Private (click to share globally)'
                              }
                              className={`min-h-[34px] min-w-[34px] rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-55 ${
                                row.isSharedOrGlobal
                                  ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                                  : 'border-[#D4E2D7] bg-white text-[#527062] hover:bg-[#F6FAF7]'
                              }`}
                            >
                              {togglingShareKey === row.key ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : row.isSharedOrGlobal ? (
                                <Globe className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                            </button>
                          ) : (
                            row.isSharedOrGlobal && (
                              <span
                                title="Shared globally"
                                aria-label="Shared globally"
                                className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E2EBE4] bg-[#F6FAF7] text-[#15803D] inline-flex items-center justify-center"
                              >
                                <Globe className="w-3.5 h-3.5" />
                              </span>
                            )
                          )}
                          {row.isOwner && (
                            <button
                              type="button"
                              onClick={() => {
                                if (row.meal) {
                                  onEditMeal(row.meal);
                                } else if (row.ingredient) {
                                  setEditingIng(row.ingredient);
                                  setIngModalMode(null);
                                  setIngModalOpen(true);
                                }
                              }}
                              aria-label={`Edit ${row.name}`}
                              title={`Edit ${row.name}`}
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#476355] flex items-center justify-center cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-[#EDF5EF]">
              {pageData.items.map((row) => (
                <div key={row.key} className="py-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDetailForRow(row)}
                          className="text-sm font-semibold text-[#132A20] hover:text-[#15803D] hover:underline text-left cursor-pointer"
                        >
                          {row.name}
                        </button>
                        {renderKindBadge(row.kind)}
                      </div>
                      <p className="text-xs text-[#527062] mt-0.5">
                        {row.category} · {row.detailLabel} · {row.authorLabel}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setServingModalState({
                            open: true,
                            mode: 'serving',
                            meal: row.meal,
                            ingredient: row.ingredient,
                          })
                        }
                        className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                          (
                            row.meal
                              ? getPrefForMeal(row.meal)
                              : row.ingredient
                                ? getPrefForIng(row.ingredient)
                                : undefined
                          )
                            ? 'bg-[#EDF5EF] border border-[#C9E5D1] text-[#0F5D40]'
                            : 'bg-[#F6FAF7] border border-[#E2EBE4] text-[#15803D]'
                        }`}
                      >
                        <Scale className="w-3 h-3" />
                        <span>
                          {(() => {
                            const pref = row.meal
                              ? getPrefForMeal(row.meal)
                              : row.ingredient
                                ? getPrefForIng(row.ingredient)
                                : undefined;
                            return pref
                              ? `My serving: ${pref.quantity} ${formatUnitLabel(pref.unit, pref.quantity)}`
                              : 'Set my serving';
                          })()}
                        </span>
                      </button>
                    </div>
                    {row.ingredient && (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleFavoriteIngredient(row.ingredient!.id, !row.isFavorite)
                        }
                        aria-label={
                          row.isFavorite ? `Unfavorite ${row.name}` : `Favorite ${row.name}`
                        }
                        className="p-1.5 text-[#8BA396] hover:text-[#D97706] cursor-pointer shrink-0"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            row.isFavorite ? 'fill-[#F59E0B] text-[#F59E0B]' : ''
                          }`}
                        />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-3 py-2">
                      <div className="text-[11px] text-[#527062]">Calories / 100g</div>
                      <div className="font-mono tabular-nums text-sm font-bold text-[#132A20]">
                        {row.caloriesPer100g !== null ? `${row.caloriesPer100g} kcal` : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-3 py-2">
                      <div className="text-[11px] text-[#527062]">Total Carbs / 100g</div>
                      <div className="font-mono tabular-nums text-sm font-bold text-[#132A20]">
                        {row.totalCarbsPer100g !== null ? `${row.totalCarbsPer100g} g` : '—'}
                        {row.netCarbsPer100g !== null && (
                          <span className="ml-1.5 text-[11px] font-medium text-[#15803D]">
                            ({row.netCarbsPer100g} net)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={loggingKey === row.key}
                      onClick={() => handleLogRow(row)}
                      className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                    >
                      {loggingKey === row.key && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>
                        {(() => {
                          const pref = row.meal
                            ? getPrefForMeal(row.meal)
                            : row.ingredient
                              ? getPrefForIng(row.ingredient)
                              : undefined;
                          return pref
                            ? `Log 1 (${pref.quantity} ${formatUnitLabel(pref.unit, pref.quantity)})`
                            : 'Log 1 Serving';
                        })()}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setServingModalState({
                          open: true,
                          mode: 'log',
                          meal: row.meal,
                          ingredient: row.ingredient,
                        })
                      }
                      className="min-h-[38px] px-3 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Custom</span>
                    </button>
                    {canToggleShareRow(row) && (
                      <button
                        type="button"
                        disabled={togglingShareKey === row.key}
                        onClick={() => handleToggleShareRow(row)}
                        aria-label={
                          row.isSharedOrGlobal
                            ? `Stop sharing ${row.name} globally`
                            : `Share ${row.name} globally`
                        }
                        className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-55 ${
                          row.isSharedOrGlobal
                            ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                            : 'border-[#D4E2D7] bg-white text-[#527062] hover:bg-[#F6FAF7]'
                        }`}
                      >
                        {togglingShareKey === row.key ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : row.isSharedOrGlobal ? (
                          <Globe className="w-3.5 h-3.5" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" />
                        )}
                        <span>{row.isSharedOrGlobal ? 'Shared' : 'Private'}</span>
                      </button>
                    )}
                    {row.isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          if (row.meal) {
                            onEditMeal(row.meal);
                          } else if (row.ingredient) {
                            setEditingIng(row.ingredient);
                            setIngModalMode(null);
                            setIngModalOpen(true);
                          }
                        }}
                        aria-label={`Edit ${row.name}`}
                        className="min-h-[38px] px-3 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#476355] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <PaginationControls
          totalItems={filteredRows.length}
          page={pageData.safePage}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          label="meals and ingredients"
        />
      </div>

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
            ? getPrefForMeal(servingModalState.meal)
            : servingModalState.ingredient
              ? getPrefForIng(servingModalState.ingredient)
              : undefined
        }
        defaultDate={selectedDate}
        onClose={() => setServingModalState((prev) => ({ ...prev, open: false }))}
        onSavePreference={onSaveServingPreference}
        onResetPreference={onResetServingPreference}
        onLogCustom={onLogCustom}
      />
    </div>
  );
};
