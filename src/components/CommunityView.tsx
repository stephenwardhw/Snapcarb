import React, { useMemo, useState } from 'react';
import {
  Camera,
  ChefHat,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  Edit3,
  Layers,
  Plus,
  ScanBarcode,
  Sparkles,
  Star,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { IngredientFormModal } from './IngredientFormModal.tsx';
import {
  PaginationControls,
  SearchInput,
  SortSelect,
  paginateList,
  type PageSizeOption,
  type SortOption,
} from './ListControls.tsx';
import type {
  Ingredient,
  IngredientLookupResult,
  IngredientPayload,
  Meal,
  NutritionLabelResult,
} from '../types.ts';
import {
  formatIngredientServing,
  getIngredientServingMacros,
  roundMacro,
} from '../lib/macros.ts';

const SHARED_MEAL_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'featured', label: 'Featured First' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs (High–Low)' },
  { value: 'cal_asc', label: 'Calories (Low–High)' },
  { value: 'cal_desc', label: 'Calories (High–Low)' },
  { value: 'author_asc', label: 'Author (A–Z)' },
];

const SHARED_ING_SORT_OPTIONS: readonly SortOption[] = [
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

interface CommunityViewProps {
  sharedMeals: Meal[];
  sharedIngredients: Ingredient[];
  onCloneMeal: (id: number) => Promise<void>;
  onLogSharedMeal: (meal: Meal) => Promise<void>;
  onLookupCode: (code: string) => Promise<Meal | null>;
  onToggleFavoriteIngredient: (id: number, isFavorite: boolean) => Promise<void>;
  onLogSharedIngredient: (item: Ingredient) => Promise<void>;
  onSaveIngredient: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onDeleteIngredient: (id: number) => Promise<void>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
  userRole?: string;
}

const FILTERS = ['All', 'Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

export const CommunityView: React.FC<CommunityViewProps> = ({
  sharedMeals,
  sharedIngredients,
  onCloneMeal,
  onLogSharedMeal,
  onLookupCode,
  onToggleFavoriteIngredient,
  onLogSharedIngredient,
  onSaveIngredient,
  onDeleteIngredient,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
  userRole = 'user',
}) => {
  const [communityTab, setCommunityTab] = useState<'meals' | 'ingredients'>('meals');
  const [filter, setFilter] = useState<string>('All');
  const [ingFilter, setIngFilter] = useState<'all' | 'favorites'>('all');
  const [search, setSearch] = useState('');
  const [mealSort, setMealSort] = useState('featured');
  const [mealPageSize, setMealPageSize] = useState<PageSizeOption>('25');
  const [mealPage, setMealPage] = useState(1);
  const [ingSort, setIngSort] = useState('fav_name');
  const [ingPageSize, setIngPageSize] = useState<PageSizeOption>('25');
  const [ingPage, setIngPage] = useState(1);

  const [shareCodeInput, setShareCodeInput] = useState('');
  const [lookupResult, setLookupResult] = useState<Meal | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [expandedMealDetails, setExpandedMealDetails] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const [ingFormOpen, setIngFormOpen] = useState(false);
  const [ingFormMode, setIngFormMode] = useState<'barcode' | 'label' | 'composite' | null>(null);
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [ingError, setIngError] = useState<string | null>(null);
  const [deletingIngId, setDeletingIngId] = useState<number | null>(null);
  const canManageAll = userRole === 'admin' || userRole === 'creator';

  const favoritesCount = useMemo(
    () => sharedIngredients.filter((i) => i.isFavorite).length,
    [sharedIngredients]
  );

  const visibleMeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = sharedMeals.filter((m) => {
      if (filter !== 'All' && m.category !== filter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        m.shareCode.toLowerCase().includes(q)
      );
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      const aSrv = Math.max(0.5, a.servings);
      const bSrv = Math.max(0.5, b.servings);
      switch (mealSort) {
        case 'name_asc':
          return a.name.localeCompare(b.name);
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
        case 'author_asc':
          return a.authorName.localeCompare(b.authorName) || a.name.localeCompare(b.name);
        default:
          return Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured)) || a.name.localeCompare(b.name);
      }
    });
    return sorted;
  }, [sharedMeals, filter, search, mealSort]);

  const paginatedMeals = useMemo(
    () => paginateList(visibleMeals, mealPage, mealPageSize),
    [visibleMeals, mealPage, mealPageSize]
  );

  const visibleIngredients = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = sharedIngredients.filter((item) => {
      if (ingFilter === 'favorites' && !item.isFavorite) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.authorName ?? '').toLowerCase().includes(q) ||
        (item.barcode ?? '').includes(q)
      );
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      const aSrv = getIngredientServingMacros(a, 1);
      const bSrv = getIngredientServingMacros(b, 1);
      switch (ingSort) {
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
  }, [sharedIngredients, ingFilter, search, ingSort]);

  const paginatedIngredients = useMemo(
    () => paginateList(visibleIngredients, ingPage, ingPageSize),
    [visibleIngredients, ingPage, ingPageSize]
  );

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupResult(null);
    const code = shareCodeInput.trim().toUpperCase();
    if (!code) return;

    const foundMeal = await onLookupCode(code);
    if (foundMeal) {
      setLookupResult(foundMeal);
      setCommunityTab('meals');
      return;
    }

    setLookupError(`No shared meal found for code "${code}".`);
  };

  const handleClone = async (id: number) => {
    setCloningId(id);
    try {
      await onCloneMeal(id);
    } finally {
      setCloningId(null);
    }
  };

  const handleToggleFav = async (item: Ingredient) => {
    setNotice(null);
    try {
      const next = !item.isFavorite;
      await onToggleFavoriteIngredient(item.id, next);
      setNotice(
        next
          ? `Added "${item.name}" to your Quick Entry favorites.`
          : `Removed "${item.name}" from your Quick Entry favorites.`
      );
    } catch {
      // handled via optimistic rollback in parent
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">
            Community Library
          </h2>
          <p className="text-sm text-[#527062]">
            Explore shared meals and the unified ingredient catalog. Star any ingredient to add it to your Quick Entry list.
          </p>
        </div>

        {/* Section Switcher */}
        <div className="grid grid-cols-2 p-1 rounded-xl bg-white border border-[#E2EBE4] shrink-0">
          <button
            type="button"
            onClick={() => setCommunityTab('meals')}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              communityTab === 'meals'
                ? 'bg-[#132A20] text-white'
                : 'text-[#527062] hover:text-[#132A20]'
            }`}
          >
            Shared Meals ({sharedMeals.length})
          </button>
          <button
            type="button"
            onClick={() => setCommunityTab('ingredients')}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              communityTab === 'ingredients'
                ? 'bg-[#132A20] text-white'
                : 'text-[#527062] hover:text-[#132A20]'
            }`}
          >
            Shared Ingredients ({sharedIngredients.length})
          </button>
        </div>
      </div>

      {/* Share Code Lookup + Search Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleLookup}
          className="lg:col-span-5 bg-white rounded-2xl border border-[#E2EBE4] p-3 flex items-center gap-2"
        >
          <input
            type="text"
            value={shareCodeInput}
            onChange={(e) => setShareCodeInput(e.target.value.toUpperCase())}
            placeholder="Enter meal share code (e.g. A1B2C3D4)"
            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#F6FAF7] border border-[#D4E2D7] font-mono text-xs uppercase tracking-wider"
          />
          <button
            type="submit"
            className="min-h-[42px] px-4 rounded-xl bg-[#132A20] hover:bg-[#1E3F30] text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            Find
          </button>
        </form>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E2EBE4] p-3 flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setMealPage(1);
              setIngPage(1);
            }}
            placeholder={
              communityTab === 'meals'
                ? 'Search shared meals, author, or code...'
                : 'Search shared ingredients, category, author, or barcode...'
            }
            ariaLabel={communityTab === 'meals' ? 'Search shared meals' : 'Search shared ingredients'}
            className="flex-1 min-w-[180px]"
          />
          {communityTab === 'meals' ? (
            <>
              <SortSelect
                value={mealSort}
                onChange={(v) => {
                  setMealSort(v);
                  setMealPage(1);
                }}
                options={SHARED_MEAL_SORT_OPTIONS}
                label="shared meals"
              />
              <div className="flex items-center gap-1 overflow-x-auto w-full pt-1">
                {FILTERS.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setFilter(cat);
                      setMealPage(1);
                    }}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      filter === cat
                        ? 'bg-[#15803D] text-white'
                        : 'bg-[#F6FAF7] text-[#476355] hover:bg-[#E5EFE8]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <SortSelect
                value={ingSort}
                onChange={(v) => {
                  setIngSort(v);
                  setIngPage(1);
                }}
                options={SHARED_ING_SORT_OPTIONS}
                label="shared ingredients"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIngFilter('all');
                    setIngPage(1);
                  }}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    ingFilter === 'all'
                      ? 'bg-[#15803D] text-white'
                      : 'bg-[#F6FAF7] text-[#476355]'
                  }`}
                >
                  All ({sharedIngredients.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIngFilter('favorites');
                    setIngPage(1);
                  }}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    ingFilter === 'favorites'
                      ? 'bg-[#FEF9C3] text-[#854D0E] border border-[#FDE047]'
                      : 'bg-[#F6FAF7] text-[#476355]'
                  }`}
                >
                  <Star className="w-3.5 h-3.5" />
                  <span>Favorites ({favoritesCount})</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-[#EDF5EF] border border-[#A7D7B8] px-4 py-2.5 text-xs font-semibold text-[#166534]">
          {notice}
        </div>
      )}

      {lookupError && (
        <p className="text-xs font-medium text-[#DC2626]">{lookupError}</p>
      )}

      {lookupResult && (
        <div className="bg-[#EDF5EF] border border-[#86EFAC] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#15803D]">
              Found Shared Meal · {lookupResult.shareCode}
            </p>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              {lookupResult.name}
            </h3>
            <p className="text-xs text-[#476355] font-mono mt-0.5 tabular-nums">
              {roundMacro(lookupResult.totalNetCarbs / Math.max(0.5, lookupResult.servings))}g net ·{' '}
              {Math.round(lookupResult.totalCalories / Math.max(0.5, lookupResult.servings))} kcal/srv · by{' '}
              {lookupResult.authorName}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onLogSharedMeal(lookupResult)}
              className="min-h-[40px] px-4 rounded-xl bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
            >
              Log Today
            </button>
            <button
              type="button"
              onClick={() => handleClone(lookupResult.id)}
              disabled={cloningId === lookupResult.id}
              className="min-h-[40px] px-4 rounded-xl bg-white border border-[#A7D7B8] text-[#132A20] text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              Save to My Meals
            </button>
          </div>
        </div>
      )}

      {communityTab === 'meals' ? (
        visibleMeals.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E2EBE4] p-10 text-center">
            <ChefHat className="w-10 h-10 text-[#6B8779] mx-auto mb-3" />
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              No matching shared meals
            </h3>
            <p className="text-sm text-[#527062] mt-1">
              Try a different category or share one of your own recipes from My Meals.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {paginatedMeals.items.map((meal) => {
              const netPerServing = roundMacro(meal.totalNetCarbs / Math.max(0.5, meal.servings));
              const calPerServing = Math.round(meal.totalCalories / Math.max(0.5, meal.servings));
              const hasImg = Boolean(meal.imagePath && !failedImages[meal.id]);

              return (
                <article
                  key={meal.id}
                  className="bg-white rounded-2xl border border-[#E2EBE4] overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="aspect-video bg-[#EDF5EF] relative overflow-hidden">
                      {hasImg ? (
                        <img
                          src={meal.imagePath!}
                          alt={meal.name}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedImages((prev) => ({ ...prev, [meal.id]: true }))}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#15803D]/50">
                          <UtensilsCrossed className="w-10 h-10" />
                        </div>
                      )}
                      {meal.isFeatured && (
                        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/95 text-[#15803D] text-[11px] font-semibold inline-flex items-center gap-1 shadow-xs">
                          <Sparkles className="w-3 h-3" />
                          <span>Featured</span>
                        </span>
                      )}
                    </div>

                    <div className="p-5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-display text-lg font-bold text-[#132A20] leading-snug">
                            {meal.name}
                          </h3>
                          <p className="text-xs text-[#527062] mt-0.5">
                            {meal.category} · by {meal.authorName} · Code{' '}
                            <span className="font-mono font-semibold">{meal.shareCode}</span>
                          </p>
                        </div>
                        <span className="font-mono text-sm font-bold text-[#15803D] tabular-nums shrink-0">
                          {netPerServing}g net
                        </span>
                      </div>

                      {meal.description && (
                        <p className="text-xs text-[#476355] leading-relaxed">
                          {meal.description}
                        </p>
                      )}

                      <p className="text-xs font-mono text-[#527062] tabular-nums pt-1">
                        {roundMacro(meal.totalProtein / Math.max(0.5, meal.servings))}g P ·{' '}
                        {roundMacro(meal.totalFat / Math.max(0.5, meal.servings))}g F ·{' '}
                        {calPerServing} kcal / srv
                      </p>

                      {Boolean((meal.instructions && meal.instructions.trim()) || meal.items.length > 0) && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMealDetails((prev) => ({
                                ...prev,
                                [meal.id]: !prev[meal.id],
                              }))
                            }
                            className="text-xs font-semibold text-[#15803D] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            {expandedMealDetails[meal.id] ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {expandedMealDetails[meal.id]
                                ? 'Hide Recipe Details'
                                : meal.instructions?.trim()
                                  ? 'Ingredients & Instructions'
                                  : 'View Ingredients'}
                            </span>
                          </button>

                          {expandedMealDetails[meal.id] && (
                            <div className="mt-2 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] space-y-2 text-xs text-[#132A20]">
                              {meal.items.length > 0 && (
                                <div>
                                  <div className="font-semibold text-[#476355] mb-1">Ingredients</div>
                                  <ul className="space-y-0.5 text-[#527062]">
                                    {meal.items.map((it, i) => (
                                      <li key={`${it.ingredientId}-${i}`}>
                                        {it.quantity} {it.unit} {it.name}
                                        {it.isComposite && (
                                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold">
                                            Composite
                                          </span>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {meal.instructions?.trim() && (
                                <div className={meal.items.length > 0 ? 'pt-2 border-t border-[#E2EBE4]' : ''}>
                                  <div className="font-semibold text-[#476355] mb-1">Instructions</div>
                                  <p className="whitespace-pre-wrap leading-relaxed text-[#132A20]">
                                    {meal.instructions}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-5 pb-5 pt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onLogSharedMeal(meal)}
                      className="flex-1 min-h-[40px] rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold cursor-pointer"
                    >
                      Log Today
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClone(meal.id)}
                      disabled={cloningId === meal.id}
                      className="min-h-[40px] px-3.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#E5EFE8] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CopyPlus className="w-3.5 h-3.5 text-[#15803D]" />
                      <span>Clone</span>
                    </button>
                  </div>
                </article>
              );
            })}
            </div>
            <div className="bg-white rounded-2xl border border-[#E2EBE4] px-5 pb-4 pt-1">
              <PaginationControls
                totalItems={visibleMeals.length}
                page={paginatedMeals.safePage}
                pageSize={mealPageSize}
                onPageChange={setMealPage}
                onPageSizeChange={(size) => {
                  setMealPageSize(size);
                  setMealPage(1);
                }}
                label="shared meals"
              />
            </div>
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-[#E2EBE4] px-4 py-3">
            <p className="text-xs text-[#476355]">
              Every ingredient here is shared with all users. Add packaged foods via barcode or label scan, and star favorites for instant Quick Entry.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingIng(null);
                  setIngFormMode('barcode');
                  setIngFormOpen(true);
                }}
                className="min-h-[38px] px-3 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ScanBarcode className="w-3.5 h-3.5" />
                <span>Scan Barcode</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingIng(null);
                  setIngFormMode('label');
                  setIngFormOpen(true);
                }}
                className="min-h-[38px] px-3 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Read Label</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingIng(null);
                  setIngFormMode(null);
                  setIngFormOpen(true);
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Ingredient</span>
              </button>
            </div>
          </div>

          {ingError && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
            >
              {ingError}
            </div>
          )}

          {visibleIngredients.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E2EBE4] p-10 text-center">
              <Star className="w-10 h-10 text-[#6B8779] mx-auto mb-3" />
              <h3 className="font-display text-lg font-bold text-[#132A20]">
                {ingFilter === 'favorites'
                  ? 'No favorite ingredients yet'
                  : 'No matching shared ingredients'}
              </h3>
              <p className="text-sm text-[#527062] mt-1">
                {ingFilter === 'favorites'
                  ? 'Switch to All and star the foods you log often so they appear in Quick Entry.'
                  : 'Try another search term or add a new shared ingredient.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {paginatedIngredients.items.map((item) => {
                const srv = getIngredientServingMacros(item, 1);
                const srvLabel = formatIngredientServing(item);
                return (
                  <article
                    key={item.id}
                    className="bg-white rounded-2xl border border-[#E2EBE4] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="font-display text-base font-bold text-[#132A20] leading-snug">
                              {item.name}
                            </h3>
                            {item.isComposite && (
                              <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold inline-flex items-center gap-1">
                                <Layers className="w-2.5 h-2.5" />
                                <span>Composite</span>
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#527062] mt-0.5">
                            {item.category} · {srvLabel} ·{' '}
                            {item.isGlobal
                              ? 'Global'
                              : item.isOwner
                                ? 'Created by you'
                                : `by ${item.authorName || 'Member'}`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleFav(item)}
                          aria-label={
                            item.isFavorite
                              ? `Remove ${item.name} from favorites`
                              : `Tag ${item.name} as favorite`
                          }
                          title={
                            item.isFavorite
                              ? 'Favorited (shown in Quick Entry)'
                              : 'Tag as Favorite for Quick Entry'
                          }
                          className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                            item.isFavorite
                              ? 'bg-[#FEF9C3] border-[#FDE047] text-[#CA8A04]'
                              : 'bg-[#F6FAF7] border-[#E2EBE4] text-[#6B8779] hover:text-[#CA8A04]'
                          }`}
                        >
                          <Star className={`w-4 h-4 ${item.isFavorite ? 'fill-[#CA8A04]' : ''}`} />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums pt-1">
                        <span className="font-bold text-[#15803D]">{srv.netCarbs}g net</span>
                        <span className="text-[#476355]">
                          {srv.protein}g P · {srv.fat}g F · {srv.calories} kcal
                        </span>
                      </div>

                      {item.barcode && (
                        <p className="text-[11px] font-mono text-[#6B8779]">
                          UPC {item.barcode}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 pt-2 border-t border-[#EDF5EF]">
                      <button
                        type="button"
                        onClick={() => onLogSharedIngredient(item)}
                        className="flex-1 min-h-[40px] rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold cursor-pointer"
                      >
                        Log 1 Serving
                      </button>
                      {item.isOwner && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setIngError(null);
                              setEditingIng(item);
                              setIngFormMode(null);
                              setIngFormOpen(true);
                            }}
                            aria-label={`Edit ${item.name}`}
                            title="Edit ingredient"
                            className="min-h-[40px] min-w-[40px] rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#476355] flex items-center justify-center cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingIngId === item.id}
                            onClick={async () => {
                              setIngError(null);
                              setDeletingIngId(item.id);
                              try {
                                await onDeleteIngredient(item.id);
                                setNotice(`Deleted "${item.name}".`);
                              } catch (err) {
                                setIngError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to delete ingredient.'
                                );
                              } finally {
                                setDeletingIngId(null);
                              }
                            }}
                            aria-label={`Delete ${item.name}`}
                            title="Delete ingredient"
                            className="min-h-[40px] min-w-[40px] rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#FEF2F2] text-[#6B8779] hover:text-[#DC2626] flex items-center justify-center cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
              </div>
              <div className="bg-white rounded-2xl border border-[#E2EBE4] px-5 pb-4 pt-1">
                <PaginationControls
                  totalItems={visibleIngredients.length}
                  page={paginatedIngredients.safePage}
                  pageSize={ingPageSize}
                  onPageChange={setIngPage}
                  onPageSizeChange={(size) => {
                    setIngPageSize(size);
                    setIngPage(1);
                  }}
                  label="shared ingredients"
                />
              </div>
            </div>
          )}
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
        canMarkGlobal={canManageAll}
        defaultFavorite={!editingIng}
        initialMode={ingFormMode}
        availableIngredients={sharedIngredients}
        onSave={onSaveIngredient}
        onLookupIngredient={onLookupIngredient}
        onLookupBarcode={onLookupBarcode}
        onParseNutritionLabel={onParseNutritionLabel}
      />
    </div>
  );
};
