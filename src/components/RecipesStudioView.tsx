import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Camera,
  ChefHat,
  Edit3,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Search,
  Star,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { computeIngredientMacros, roundMacro, sumMacros } from '../lib/macros.ts';
import { compressImageToDataUrl } from '../lib/imageUtils.ts';
import { IngredientFormModal } from './IngredientFormModal.tsx';
import { ConvertFoodModal } from './ConvertFoodModal.tsx';
import { ExternalRecipeImportModal } from './ExternalRecipeImportModal.tsx';
import {
  PaginationControls,
  SortSelect,
  paginateList,
  type PageSizeOption,
  type SortOption,
} from './ListControls.tsx';
import { OfflineIndicator } from './OfflineIndicator.tsx';
import type {
  ConvertFoodResult,
  ConvertTargetType,
  ExternalRecipeSearchResult,
  ImportedRecipeDraft,
  ImportedRecipeIngredientDraft,
  Ingredient,
  IngredientLookupResult,
  IngredientPayload,
  Meal,
  NutritionLabelResult,
  PublicRecipeItem,
  UserProfile,
} from '../types.ts';

const MEAL_CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

const RECIPE_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'featured', label: 'Featured & Recent' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'cal_asc', label: 'Calories (Low–High)' },
  { value: 'cal_desc', label: 'Calories (High–Low)' },
];

const INGREDIENT_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs / 100g (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs / 100g (High–Low)' },
  { value: 'carbs_asc', label: 'Total Carbs / 100g (Low–High)' },
  { value: 'carbs_desc', label: 'Total Carbs / 100g (High–Low)' },
  { value: 'cal_asc', label: 'Calories / 100g (Low–High)' },
  { value: 'cal_desc', label: 'Calories / 100g (High–Low)' },
  { value: 'category_asc', label: 'Category (A–Z)' },
];

interface DraftMealItem {
  ingredient: Ingredient;
  quantity: number;
  unit: string;
}

interface UnifiedRecipeCard {
  key: string;
  id: number;
  kind: 'meal' | 'composite';
  name: string;
  description: string;
  category: string;
  servings: number;
  imagePath: string | null;
  instructions: string;
  authorName: string;
  isFeatured: boolean;
  isShared: boolean;
  isOwner: boolean;
  totalGrams: number;
  perServingCalories: number;
  perServingNetCarbs: number;
  perServingTotalCarbs: number;
  perServingFiber: number;
  perServingProtein: number;
  perServingFat: number;
  ingredientLines: Array<{
    name: string;
    quantity: number;
    unit: string;
    grams: number;
    isComposite?: boolean;
  }>;
  meal?: Meal;
  composite?: Ingredient;
}

interface RecipesStudioViewProps {
  isSignedIn: boolean;
  userProfile: UserProfile | null;
  meals: Meal[];
  sharedMeals: Meal[];
  ingredients: Ingredient[];
  allowCommunitySharing: boolean;
  onBackToTracker: () => void;
  onSignOut: () => void;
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
  onSaveIngredient: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onDeleteIngredient: (id: number) => Promise<void>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
  onConvertFood: (payload: {
    sourceType: 'meal' | 'ingredient';
    sourceId: number;
    targetType: ConvertTargetType;
    category: string;
    keepOriginal: boolean;
  }) => Promise<ConvertFoodResult>;
  onSearchExternalRecipes: (
    query: string,
    signal?: AbortSignal
  ) => Promise<{ results: ExternalRecipeSearchResult[] }>;
  onParseExternalRecipe: (
    payload: { url?: string; rawText?: string },
    signal?: AbortSignal
  ) => Promise<ImportedRecipeDraft>;
  onCommitImportedRecipe: (payload: {
    saveAs: 'meal' | 'composite';
    name: string;
    description: string;
    category: string;
    servings: number;
    instructions: string;
    imageDataUrl: string | null;
    isShared: boolean;
    ingredients: ImportedRecipeIngredientDraft[];
  }) => Promise<{
    saveAs: 'meal' | 'composite';
    meal?: Meal;
    ingredient?: Ingredient;
    createdIngredientCount: number;
  }>;
}

export const RecipesStudioView: React.FC<RecipesStudioViewProps> = ({
  isSignedIn,
  userProfile,
  meals,
  sharedMeals,
  ingredients,
  allowCommunitySharing,
  onBackToTracker,
  onSignOut,
  onSaveMeal,
  onDeleteMeal,
  onToggleShare,
  onToggleShareIngredient,
  onSaveIngredient,
  onDeleteIngredient,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
  onConvertFood,
  onSearchExternalRecipes,
  onParseExternalRecipe,
  onCommitImportedRecipe,
}) => {
  const [publicRecipes, setPublicRecipes] = useState<PublicRecipeItem[]>([]);
  const [publicLoading, setPublicLoading] = useState(false);
  const [publicError, setPublicError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'meal' | 'composite'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine' | 'shared'>('all');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [sortValue, setSortValue] = useState('featured');
  const [pageSize, setPageSize] = useState<PageSizeOption>('25');
  const [page, setPage] = useState(1);

  const [selectedRecipeKey, setSelectedRecipeKey] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [togglingShareKey, setTogglingShareKey] = useState<string | null>(null);

  // Studio section tab (recipes showcase vs ingredients manager)
  const [studioTab, setStudioTab] = useState<'recipes' | 'ingredients'>('recipes');

  // Ingredients manager filters, sort & pagination
  const [ingSearch, setIngSearch] = useState('');
  const [ingTypeFilter, setIngTypeFilter] = useState<'all' | 'single' | 'composite'>('all');
  const [ingScopeFilter, setIngScopeFilter] = useState<'all' | 'mine' | 'shared'>('all');
  const [ingCategoryFilter, setIngCategoryFilter] = useState('All');
  const [ingSortValue, setIngSortValue] = useState('name_asc');
  const [ingPageSize, setIngPageSize] = useState<PageSizeOption>('25');
  const [ingPage, setIngPage] = useState(1);
  const [deletingIngId, setDeletingIngId] = useState<number | null>(null);

  // Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importInitialQuery, setImportInitialQuery] = useState('');

  // Ingredient / composite editor modal
  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [ingModalMode, setIngModalMode] = useState<'composite' | null>(null);
  const [editingComposite, setEditingComposite] = useState<Ingredient | null>(null);

  // Convert modal
  const [convertState, setConvertState] = useState<{
    open: boolean;
    meal?: Meal;
    ingredient?: Ingredient;
  }>({ open: false });

  // Meal builder state (recipe-only maintenance)
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingMealId, setEditingMealId] = useState<number | undefined>(undefined);
  const [bName, setBName] = useState('');
  const [bDesc, setBDesc] = useState('');
  const [bInstructions, setBInstructions] = useState('');
  const [bCategory, setBCategory] = useState<string>('Dinner');
  const [bServings, setBServings] = useState('2');
  const [bIsShared, setBIsShared] = useState(false);
  const [bImagePath, setBImagePath] = useState<string | null>(null);
  const [bItems, setBItems] = useState<DraftMealItem[]>([]);
  const [bIngSearch, setBIngSearch] = useState('');
  const [bSaving, setBSaving] = useState(false);
  const [bPhotoBusy, setBPhotoBusy] = useState(false);
  const [bError, setBError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const canManageAll = userProfile?.role === 'admin' || userProfile?.role === 'creator';

  // Fetch public database recipes showcase when signed out
  useEffect(() => {
    if (isSignedIn) return;
    let active = true;
    const loadPublic = async () => {
      setPublicLoading(true);
      setPublicError(null);
      try {
        const res = await fetch('/api/public/recipes');
        if (!res.ok) throw new Error('Unable to load recipes.');
        const data = await res.json();
        if (active) setPublicRecipes(data.recipes ?? []);
      } catch (err) {
        if (active) {
          setPublicError(err instanceof Error ? err.message : 'Unable to load recipes.');
        }
      } finally {
        if (active) setPublicLoading(false);
      }
    };
    loadPublic();
    return () => {
      active = false;
    };
  }, [isSignedIn]);

  // Build unified recipe cards list
  const allRecipes = useMemo<UnifiedRecipeCard[]>(() => {
    if (!isSignedIn || !userProfile) {
      return publicRecipes.map((r) => ({
        key: r.key,
        id: r.id,
        kind: r.kind,
        name: r.name,
        description: r.description,
        category: r.category,
        servings: r.servings,
        imagePath: r.imagePath,
        instructions: r.instructions,
        authorName: r.authorName,
        isFeatured: r.isFeatured,
        isShared: true,
        isOwner: false,
        totalGrams: r.totalGrams,
        perServingCalories: r.perServingCalories,
        perServingNetCarbs: r.perServingNetCarbs,
        perServingTotalCarbs: r.perServingTotalCarbs,
        perServingFiber: r.perServingFiber,
        perServingProtein: r.perServingProtein,
        perServingFat: r.perServingFat,
        ingredientLines: r.ingredients,
      }));
    }

    const mealMap = new Map<number, Meal>();
    for (const m of meals) mealMap.set(m.id, m);
    for (const m of sharedMeals) {
      if (!mealMap.has(m.id)) mealMap.set(m.id, m);
    }

    const mealCards: UnifiedRecipeCard[] = Array.from(mealMap.values()).map((m) => {
      const servings = Math.max(0.5, Number(m.servings) || 1);
      const totalGrams = roundMacro(
        m.items.reduce((sum, it) => sum + (Number(it.grams) || 0), 0)
      );
      return {
        key: `meal-${m.id}`,
        id: m.id,
        kind: 'meal',
        name: m.name,
        description: m.description ?? '',
        category: m.category || 'Dinner',
        servings,
        imagePath: m.imagePath ?? null,
        instructions: m.instructions ?? '',
        authorName: m.userId === userProfile.id ? 'You' : m.authorName || 'Member',
        isFeatured: Boolean(m.isFeatured),
        isShared: Boolean(m.isShared),
        isOwner: m.userId === userProfile.id || userProfile.role === 'admin',
        totalGrams,
        perServingCalories: Math.round((m.totalCalories || 0) / servings),
        perServingNetCarbs: roundMacro((m.totalNetCarbs || 0) / servings),
        perServingTotalCarbs: roundMacro((m.totalCarbs || 0) / servings),
        perServingFiber: roundMacro((m.totalFiber || 0) / servings),
        perServingProtein: roundMacro((m.totalProtein || 0) / servings),
        perServingFat: roundMacro((m.totalFat || 0) / servings),
        ingredientLines: m.items.map((it) => ({
          name: it.name,
          quantity: it.quantity,
          unit: it.unit,
          grams: roundMacro(it.grams || 0),
          isComposite: Boolean(it.isComposite),
        })),
        meal: m,
      };
    });

    const compositeCards: UnifiedRecipeCard[] = ingredients
      .filter((i) => i.isComposite)
      .map((c) => {
        const comps = c.components ?? [];
        const totalGrams = roundMacro(
          comps.reduce((sum, it) => sum + (Number(it.grams) || 0), 0)
        );
        const yieldServings = Math.max(0.5, Number(c.yieldServings) || 1);
        const servingGrams =
          totalGrams > 0 ? totalGrams / yieldServings : Math.max(1, Number(c.gramsPerUnit) || 100);
        const factor = servingGrams / 100;
        const totalCarbs = roundMacro((c.totalCarbsPer100g || 0) * factor);
        const fiber = roundMacro(Math.min(totalCarbs, (c.fiberPer100g || 0) * factor));
        const isOwner = Boolean(
          c.isOwner ?? (canManageAll || (!c.isGlobal && c.createdByUserId === userProfile.id))
        );
        return {
          key: `composite-${c.id}`,
          id: c.id,
          kind: 'composite',
          name: c.name,
          description: '',
          category: c.category || 'Packaged / Quick',
          servings: yieldServings,
          imagePath: null,
          instructions: c.instructions ?? '',
          authorName: c.isGlobal ? 'SnapCarb' : isOwner ? 'You' : c.authorName || 'Member',
          isFeatured: false,
          isShared: Boolean(c.isShared || c.isGlobal),
          isOwner,
          totalGrams,
          perServingCalories: Math.round((c.caloriesPer100g || 0) * factor),
          perServingNetCarbs: roundMacro(Math.max(0, totalCarbs - fiber)),
          perServingTotalCarbs: totalCarbs,
          perServingFiber: fiber,
          perServingProtein: roundMacro((c.proteinPer100g || 0) * factor),
          perServingFat: roundMacro((c.fatPer100g || 0) * factor),
          ingredientLines: comps.map((it) => ({
            name: it.name,
            quantity: it.quantity,
            unit: it.unit,
            grams: roundMacro(it.grams || 0),
            isComposite: Boolean(it.isComposite),
          })),
          composite: c,
        };
      });

    return [...mealCards, ...compositeCards];
  }, [isSignedIn, userProfile, publicRecipes, meals, sharedMeals, ingredients, canManageAll]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRecipes) if (r.category) set.add(r.category);
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [allRecipes]);

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allRecipes.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (scopeFilter === 'mine' && !r.isOwner) return false;
      if (scopeFilter === 'shared' && !r.isShared) return false;
      if (categoryFilter !== 'All' && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.ingredientLines.some((it) => it.name.toLowerCase().includes(q))
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortValue) {
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'net_asc':
          return a.perServingNetCarbs - b.perServingNetCarbs || a.name.localeCompare(b.name);
        case 'cal_asc':
          return a.perServingCalories - b.perServingCalories || a.name.localeCompare(b.name);
        case 'cal_desc':
          return b.perServingCalories - a.perServingCalories || a.name.localeCompare(b.name);
        case 'featured':
        default:
          return (
            Number(b.isFeatured) - Number(a.isFeatured) ||
            Number(Boolean(b.imagePath)) - Number(Boolean(a.imagePath)) ||
            a.name.localeCompare(b.name)
          );
      }
    });
    return sorted;
  }, [allRecipes, search, kindFilter, scopeFilter, categoryFilter, sortValue]);

  const paginated = useMemo(
    () => paginateList(filteredRecipes, page, pageSize),
    [filteredRecipes, page, pageSize]
  );

  const ingredientCategories = useMemo(() => {
    const set = new Set<string>();
    for (const ing of ingredients) {
      if (ing.category) set.add(ing.category);
    }
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [ingredients]);

  const filteredManagedIngredients = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    const list = ingredients.filter((ing) => {
      if (ingTypeFilter === 'single' && ing.isComposite) return false;
      if (ingTypeFilter === 'composite' && !ing.isComposite) return false;
      if (ingScopeFilter === 'mine' && !ing.isOwner) return false;
      if (ingScopeFilter === 'shared' && !(ing.isShared || ing.isGlobal)) return false;
      if (ingCategoryFilter !== 'All' && ing.category !== ingCategoryFilter) return false;
      if (q) {
        const hay = `${ing.name} ${ing.category} ${ing.barcode || ''} ${ing.authorName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const net100 = (ing: Ingredient) =>
      roundMacro(Math.max(0, (Number(ing.totalCarbsPer100g) || 0) - (Number(ing.fiberPer100g) || 0)));

    list.sort((a, b) => {
      switch (ingSortValue) {
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'net_asc':
          return net100(a) - net100(b) || a.name.localeCompare(b.name);
        case 'net_desc':
          return net100(b) - net100(a) || a.name.localeCompare(b.name);
        case 'carbs_asc':
          return (Number(a.totalCarbsPer100g) || 0) - (Number(b.totalCarbsPer100g) || 0) || a.name.localeCompare(b.name);
        case 'carbs_desc':
          return (Number(b.totalCarbsPer100g) || 0) - (Number(a.totalCarbsPer100g) || 0) || a.name.localeCompare(b.name);
        case 'cal_asc':
          return (Number(a.caloriesPer100g) || 0) - (Number(b.caloriesPer100g) || 0) || a.name.localeCompare(b.name);
        case 'cal_desc':
          return (Number(b.caloriesPer100g) || 0) - (Number(a.caloriesPer100g) || 0) || a.name.localeCompare(b.name);
        case 'category_asc':
          return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
        case 'name_asc':
        default:
          return a.name.localeCompare(b.name);
      }
    });

    return list;
  }, [ingredients, ingSearch, ingTypeFilter, ingScopeFilter, ingCategoryFilter, ingSortValue]);

  const paginatedIngredients = useMemo(
    () => paginateList(filteredManagedIngredients, ingPage, ingPageSize),
    [filteredManagedIngredients, ingPage, ingPageSize]
  );

  const selectedRecipe = useMemo(
    () => allRecipes.find((r) => r.key === selectedRecipeKey) ?? null,
    [allRecipes, selectedRecipeKey]
  );

  const builderLiveTotals = useMemo(
    () => sumMacros(bItems.map((it) => computeIngredientMacros(it.ingredient, it.quantity, it.unit))),
    [bItems]
  );

  const builderFilteredIngs = useMemo(() => {
    const q = bIngSearch.trim().toLowerCase();
    return ingredients
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q))
      .slice(0, 40);
  }, [ingredients, bIngSearch]);

  const openNewMealBuilder = () => {
    setEditingMealId(undefined);
    setBName('');
    setBDesc('');
    setBInstructions('');
    setBCategory('Dinner');
    setBServings('2');
    setBIsShared(false);
    setBImagePath(null);
    setBItems([]);
    setBIngSearch('');
    setBError(null);
    setSelectedRecipeKey(null);
    setBuilderOpen(true);
  };

  const openEditMealBuilder = (meal: Meal) => {
    setEditingMealId(meal.id);
    setBName(meal.name);
    setBDesc(meal.description ?? '');
    setBInstructions(meal.instructions ?? '');
    setBCategory(meal.category || 'Dinner');
    setBServings(String(meal.servings || 1));
    setBIsShared(Boolean(meal.isShared));
    setBImagePath(meal.imagePath ?? null);
    setBItems(
      meal.items
        .map((it) => {
          const found = ingredients.find((i) => i.id === it.ingredientId);
          return found ? { ingredient: found, quantity: it.quantity, unit: it.unit } : null;
        })
        .filter((x): x is DraftMealItem => x !== null)
    );
    setBIngSearch('');
    setBError(null);
    setSelectedRecipeKey(null);
    setBuilderOpen(true);
  };

  const handlePhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    setBPhotoBusy(true);
    setBError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxDimension: 960,
        quality: 0.82,
        maxBytes: 2 * 1024 * 1024,
      });
      setBImagePath(dataUrl);
    } catch (err) {
      setBError(err instanceof Error ? err.message : 'Unable to process photo.');
    } finally {
      setBPhotoBusy(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleSaveBuilder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bName.trim()) {
      setBError('Recipe name is required.');
      return;
    }
    if (bItems.length === 0) {
      setBError('Add at least one ingredient to this recipe.');
      return;
    }
    setBSaving(true);
    setBError(null);
    try {
      await onSaveMeal({
        id: editingMealId,
        name: bName.trim(),
        description: bDesc.trim(),
        instructions: bInstructions.trim(),
        imagePath: bImagePath,
        category: bCategory,
        servings: Math.max(0.5, Number(bServings) || 1),
        isShared: allowCommunitySharing ? bIsShared : false,
        items: bItems.map((it) => ({
          ingredientId: it.ingredient.id,
          quantity: Math.max(0.05, Number(it.quantity) || 1),
          unit: it.unit,
        })),
      });
      setBuilderOpen(false);
      setNotice(editingMealId ? `Updated "${bName.trim()}".` : `Saved new recipe "${bName.trim()}".`);
    } catch (err) {
      setBError(err instanceof Error ? err.message : 'Unable to save recipe.');
    } finally {
      setBSaving(false);
    }
  };

  const mealCount = allRecipes.filter((r) => r.kind === 'meal').length;
  const compositeCount = allRecipes.filter((r) => r.kind === 'composite').length;

  return (
    <div className="min-h-screen bg-[#F6FAF7] text-[#132A20] flex flex-col">
      {/* Dedicated Recipes Studio Header (No tracking navigation) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E2EBE4]">
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedRecipeKey(null);
                setBuilderOpen(false);
                setStudioTab('recipes');
                setMobileMenuOpen(false);
              }}
              className="flex items-center gap-2.5 cursor-pointer min-w-0"
            >
              <img
                src="/icon.svg"
                alt="SnapCarb"
                className="w-9 h-9 rounded-xl shrink-0"
              />
              <div className="min-w-0 text-left">
                <div className="font-display text-base sm:text-lg font-bold text-[#132A20] leading-none truncate">
                  SnapCarb Recipes
                </div>
                <div className="text-[11px] text-[#527062] mt-0.5 truncate">
                  /recipes · Kitchen &amp; Cookbook
                </div>
              </div>
            </button>
          </div>

          {/* Desktop header actions */}
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBackToTracker}
              className="min-h-[38px] px-3.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Tracker</span>
            </button>

            {isSignedIn ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setImportInitialQuery(search.trim());
                    setImportOpen(true);
                  }}
                  className="inline-flex min-h-[38px] px-3.5 rounded-xl bg-[#EDF5EF] hover:bg-[#DCFCE7] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold items-center gap-1.5 cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Import from Web</span>
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[38px] px-3 rounded-xl border border-[#E2EBE4] hover:bg-[#F6FAF7] text-xs font-semibold text-[#476355] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onBackToTracker}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}
          </div>

          {/* Mobile hamburger button */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            className="md:hidden min-h-[40px] min-w-[40px] rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] hover:bg-[#EDF5EF] flex items-center justify-center text-[#132A20] cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div
            role="menu"
            className="md:hidden border-t border-[#E2EBE4] bg-white px-4 py-3 space-y-1.5 shadow-md"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMobileMenuOpen(false);
                onBackToTracker();
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-sm font-semibold text-[#132A20] flex items-center gap-2.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Back to Tracker</span>
            </button>
            {isSignedIn ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setImportInitialQuery(search.trim());
                    setImportOpen(true);
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#EDF5EF] border border-[#A7D7B8] text-[#15803D] text-sm font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <Globe className="w-4 h-4 shrink-0" />
                  <span>Import from Web</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onSignOut();
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E2EBE4] text-sm font-semibold text-[#476355] flex items-center gap-2.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onBackToTracker();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#15803D] text-white text-sm font-semibold flex items-center gap-2.5 cursor-pointer"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
        {notice && (
          <div className="rounded-2xl bg-[#EDF5EF] border border-[#A7D7B8] px-4 py-3 flex items-center justify-between gap-3 text-sm font-medium text-[#166534]">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
              className="cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 flex items-center justify-between gap-3 text-sm font-medium text-[#B91C1C]"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Recipe Builder View */}
        {builderOpen ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#132A20]">
                  {editingMealId ? 'Edit Recipe' : 'Create New Recipe'}
                </h1>
                <p className="text-sm text-[#527062]">
                  Add ingredients, instructions, and a photo. Macros calculate automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBuilderOpen(false)}
                className="min-h-[40px] px-4 rounded-xl border border-[#D4E2D7] bg-white text-xs font-semibold text-[#476355] cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <form onSubmit={handleSaveBuilder} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-white rounded-3xl border border-[#E2EBE4] p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Recipe Name
                    </label>
                    <input
                      type="text"
                      required
                      value={bName}
                      onChange={(e) => setBName(e.target.value)}
                      placeholder="e.g. Creamy Garlic Tuscan Chicken"
                      className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Category
                    </label>
                    <select
                      value={bCategory}
                      onChange={(e) => setBCategory(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                    >
                      {MEAL_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Servings
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.5"
                      max="20"
                      value={bServings}
                      onChange={(e) => setBServings(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Short Description
                    </label>
                    <input
                      type="text"
                      value={bDesc}
                      onChange={(e) => setBDesc(e.target.value)}
                      placeholder="Rich parmesan cream sauce with spinach and sun-dried tomatoes"
                      className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#476355] mb-1.5">
                      Recipe Photo
                    </label>
                    <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
                      {bImagePath ? (
                        <img
                          src={bImagePath}
                          alt="Recipe preview"
                          className="w-28 h-20 object-cover rounded-lg border border-[#D4E2D7]"
                        />
                      ) : (
                        <div className="w-28 h-20 rounded-lg border border-dashed border-[#D4E2D7] bg-white flex items-center justify-center text-[#6B8779]">
                          <ImagePlus className="w-5 h-5" />
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={bPhotoBusy}
                          onClick={() => photoInputRef.current?.click()}
                          className="min-h-[38px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {bPhotoBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Camera className="w-3.5 h-3.5 text-[#15803D]" />
                          )}
                          <span>{bImagePath ? 'Change Photo' : 'Upload Photo'}</span>
                        </button>
                        {bImagePath && (
                          <button
                            type="button"
                            onClick={() => setBImagePath(null)}
                            className="min-h-[38px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                        <input
                          ref={photoInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => handlePhotoUpload(e.target.files?.[0])}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Preparation Instructions
                    </label>
                    <textarea
                      rows={5}
                      value={bInstructions}
                      onChange={(e) => setBInstructions(e.target.value)}
                      placeholder="1. Season chicken...&#10;2. Sear until golden..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4E2D7] text-sm"
                    />
                  </div>
                </div>

                {allowCommunitySharing && (
                  <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] cursor-pointer">
                    <span className="text-xs font-semibold text-[#132A20]">
                      Share this recipe publicly on /recipes
                    </span>
                    <input
                      type="checkbox"
                      checked={bIsShared}
                      onChange={(e) => setBIsShared(e.target.checked)}
                      className="w-4 h-4 accent-[#15803D]"
                    />
                  </label>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-[#132A20]">
                      Selected Ingredients ({bItems.length})
                    </h3>
                    <span className="text-xs font-mono text-[#15803D] font-semibold">
                      {roundMacro(builderLiveTotals.netCarbs / Math.max(0.5, Number(bServings) || 1))}g
                      net / serving ·{' '}
                      {Math.round(builderLiveTotals.calories / Math.max(0.5, Number(bServings) || 1))}{' '}
                      kcal
                    </span>
                  </div>
                  {bItems.length === 0 ? (
                    <div className="p-5 rounded-xl border border-dashed border-[#D4E2D7] text-center text-xs text-[#527062]">
                      Pick ingredients from the list on the right.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EDF5EF] border border-[#E2EBE4] rounded-2xl">
                      {bItems.map((it, idx) => (
                        <div key={`${it.ingredient.id}-${idx}`} className="p-3 flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#132A20] truncate">
                            {it.ingredient.name}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              step="any"
                              min="0.05"
                              value={it.quantity}
                              onChange={(e) =>
                                setBItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, quantity: Number(e.target.value) || 0.1 } : row
                                  )
                                )
                              }
                              className="w-18 min-h-[36px] px-2 rounded-lg border border-[#D4E2D7] font-mono text-xs"
                            />
                            <select
                              value={it.unit}
                              onChange={(e) =>
                                setBItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, unit: e.target.value } : row
                                  )
                                )
                              }
                              className="min-h-[36px] px-2 rounded-lg border border-[#D4E2D7] bg-white text-xs"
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
                              onClick={() => setBItems((prev) => prev.filter((_, i) => i !== idx))}
                              className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {bError && <p className="text-xs font-medium text-[#DC2626]">{bError}</p>}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="submit"
                    disabled={bSaving}
                    className="min-h-[44px] px-6 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {bSaving ? 'Saving...' : editingMealId ? 'Update Recipe' : 'Save Recipe'}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 bg-white rounded-3xl border border-[#E2EBE4] p-5 space-y-3">
                <h3 className="font-display text-base font-bold text-[#132A20]">
                  Add Ingredients
                </h3>
                <input
                  type="text"
                  value={bIngSearch}
                  onChange={(e) => setBIngSearch(e.target.value)}
                  placeholder="Search database ingredients..."
                  className="w-full min-h-[40px] px-3.5 rounded-xl border border-[#D4E2D7] text-xs"
                />
                <div className="max-h-[460px] overflow-y-auto divide-y divide-[#EDF5EF]">
                  {builderFilteredIngs.map((ing) => (
                    <button
                      key={ing.id}
                      type="button"
                      onClick={() =>
                        setBItems((prev) => [
                          ...prev,
                          {
                            ingredient: ing,
                            quantity: ing.defaultUnit === 'g' ? 100 : 1,
                            unit: ing.defaultUnit || 'g',
                          },
                        ])
                      }
                      className="w-full py-2.5 px-2 hover:bg-[#F6FAF7] flex items-center justify-between gap-2 text-left cursor-pointer rounded-lg"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#132A20] truncate">{ing.name}</p>
                        <p className="text-[11px] font-mono text-[#6B8779]">
                          {ing.category} · {Math.round(ing.caloriesPer100g)} kcal / 100g
                        </p>
                      </div>
                      <Plus className="w-4 h-4 text-[#15803D] shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </form>
          </div>
        ) : selectedRecipe ? (
          /* Focused Recipe Detail View (No tracking controls) */
          <div className="space-y-5">
            <button
              type="button"
              onClick={() => setSelectedRecipeKey(null)}
              className="min-h-[38px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Recipes</span>
            </button>

            <div className="bg-white rounded-3xl border border-[#E2EBE4] overflow-hidden">
              {selectedRecipe.imagePath && !failedImages[selectedRecipe.key] && (
                <div className="w-full h-64 sm:h-80 bg-[#EDF5EF] overflow-hidden">
                  <img
                    src={selectedRecipe.imagePath}
                    alt={selectedRecipe.name}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [selectedRecipe.key]: true }))
                    }
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div className="p-6 sm:p-8 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-xs font-semibold ${
                          selectedRecipe.kind === 'meal'
                            ? 'bg-[#E0F2FE] border-[#BAE6FD] text-[#0369A1]'
                            : 'bg-[#EDF5EF] border-[#C9E5D1] text-[#0F5D40]'
                        }`}
                      >
                        {selectedRecipe.kind === 'meal' ? (
                          <ChefHat className="w-3.5 h-3.5" />
                        ) : (
                          <Layers className="w-3.5 h-3.5" />
                        )}
                        {selectedRecipe.kind === 'meal' ? 'Meal Recipe' : 'Composite Recipe'}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-md bg-[#F6FAF7] border border-[#E2EBE4] text-xs font-medium text-[#476355]">
                        {selectedRecipe.category}
                      </span>
                      {selectedRecipe.isFeatured && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-xs font-semibold text-[#92400E]">
                          <Star className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" />
                          Featured
                        </span>
                      )}
                    </div>
                    <h1 className="font-display text-3xl font-bold text-[#132A20]">
                      {selectedRecipe.name}
                    </h1>
                    {selectedRecipe.description && (
                      <p className="text-sm text-[#476355] max-w-2xl leading-relaxed">
                        {selectedRecipe.description}
                      </p>
                    )}
                    <p className="text-xs text-[#527062]">
                      By <strong className="text-[#132A20]">{selectedRecipe.authorName}</strong> ·{' '}
                      {selectedRecipe.servings} serving{selectedRecipe.servings === 1 ? '' : 's'}
                      {selectedRecipe.totalGrams > 0
                        ? ` · ${selectedRecipe.totalGrams} g batch`
                        : ''}
                    </p>
                  </div>

                  {(selectedRecipe.isOwner || userProfile?.role === 'admin') && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(allowCommunitySharing || userProfile?.role === 'admin') && (selectedRecipe.meal || selectedRecipe.composite) && (
                        <button
                          type="button"
                          disabled={togglingShareKey === selectedRecipe.key}
                          onClick={async () => {
                            setActionError(null);
                            setTogglingShareKey(selectedRecipe.key);
                            try {
                              if (selectedRecipe.meal) {
                                await onToggleShare(
                                  selectedRecipe.meal.id,
                                  !selectedRecipe.meal.isShared
                                );
                              } else if (selectedRecipe.composite) {
                                await onToggleShareIngredient(
                                  selectedRecipe.composite.id,
                                  !(selectedRecipe.composite.isShared || selectedRecipe.composite.isGlobal)
                                );
                              }
                            } catch (err) {
                              setActionError(
                                err instanceof Error ? err.message : 'Could not update sharing.'
                              );
                            } finally {
                              setTogglingShareKey(null);
                            }
                          }}
                          className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 ${
                            selectedRecipe.isShared
                              ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                              : 'border-[#D4E2D7] bg-[#F6FAF7] text-[#476355] hover:bg-[#EDF5EF]'
                          }`}
                        >
                          {togglingShareKey === selectedRecipe.key ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : selectedRecipe.isShared ? (
                            <Globe className="w-3.5 h-3.5 text-[#15803D]" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 text-[#527062]" />
                          )}
                          <span>{selectedRecipe.isShared ? 'Shared Globally' : 'Private'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setConvertState({
                            open: true,
                            meal: selectedRecipe.meal,
                            ingredient: selectedRecipe.composite,
                          })
                        }
                        className="min-h-[40px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5 text-[#15803D]" />
                        <span>Move / Convert</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedRecipe.meal) {
                            openEditMealBuilder(selectedRecipe.meal);
                          } else if (selectedRecipe.composite) {
                            setEditingComposite(selectedRecipe.composite);
                            setIngModalMode('composite');
                            setIngModalOpen(true);
                          }
                        }}
                        className="min-h-[40px] px-4 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit Recipe</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setActionError(null);
                          try {
                            if (selectedRecipe.meal) {
                              await onDeleteMeal(selectedRecipe.meal.id);
                              setSelectedRecipeKey(null);
                              setNotice(`Deleted "${selectedRecipe.name}".`);
                            } else if (selectedRecipe.composite) {
                              await onDeleteIngredient(selectedRecipe.composite.id);
                              setSelectedRecipeKey(null);
                              setNotice(`Deleted "${selectedRecipe.name}".`);
                            }
                          } catch (err) {
                            setActionError(
                              err instanceof Error ? err.message : 'Unable to delete recipe.'
                            );
                          }
                        }}
                        aria-label={`Delete ${selectedRecipe.name}`}
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Per-serving macro strip */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 font-mono tabular-nums">
                  {[
                    { label: 'Calories', value: `${selectedRecipe.perServingCalories} kcal`, accent: false },
                    { label: 'Net Carbs', value: `${selectedRecipe.perServingNetCarbs} g`, accent: true },
                    { label: 'Total Carbs', value: `${selectedRecipe.perServingTotalCarbs} g`, accent: false },
                    { label: 'Fiber', value: `${selectedRecipe.perServingFiber} g`, accent: false },
                    { label: 'Protein', value: `${selectedRecipe.perServingProtein} g`, accent: false },
                    { label: 'Fat', value: `${selectedRecipe.perServingFat} g`, accent: false },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className={`rounded-2xl p-3 border ${
                        m.accent
                          ? 'bg-[#EDF5EF] border-[#C9E5D1] text-[#15803D]'
                          : 'bg-[#F6FAF7] border-[#E2EBE4] text-[#132A20]'
                      }`}
                    >
                      <div className="text-[11px] font-sans text-[#527062]">{m.label} / srv</div>
                      <div className="text-base font-bold mt-0.5">{m.value}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
                  {/* Ingredients */}
                  <div className="lg:col-span-5 space-y-3">
                    <h2 className="font-display text-lg font-bold text-[#132A20]">
                      Ingredients ({selectedRecipe.ingredientLines.length})
                    </h2>
                    {selectedRecipe.ingredientLines.length === 0 ? (
                      <p className="text-xs text-[#527062]">No ingredients listed.</p>
                    ) : (
                      <ul className="divide-y divide-[#EDF5EF] border border-[#E2EBE4] rounded-2xl overflow-hidden">
                        {selectedRecipe.ingredientLines.map((it, idx) => (
                          <li
                            key={`${it.name}-${idx}`}
                            className="px-4 py-3 bg-[#F6FAF7] flex items-center justify-between gap-3 text-sm"
                          >
                            <span className="font-medium text-[#132A20]">
                              {it.name}
                              {it.isComposite && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#0F5D40] text-[10px] font-semibold">
                                  Composite
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-xs text-[#527062] tabular-nums shrink-0">
                              {it.quantity} {it.unit} ({it.grams} g)
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Instructions */}
                  <div className="lg:col-span-7 space-y-3">
                    <h2 className="font-display text-lg font-bold text-[#132A20]">
                      Instructions
                    </h2>
                    {selectedRecipe.instructions ? (
                      <div className="p-5 rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4] text-sm text-[#132A20] whitespace-pre-line leading-relaxed">
                        {selectedRecipe.instructions}
                      </div>
                    ) : (
                      <div className="p-5 rounded-2xl border border-dashed border-[#D4E2D7] text-xs text-[#527062]">
                        No preparation instructions added yet.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Landing Showcase & Recipe Catalog */
          <>
            {/* Editorial Hero Showcase */}
            <section className="bg-white rounded-3xl border border-[#E2EBE4] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3 max-w-2xl">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EDF5EF] text-[#15803D] text-xs font-semibold">
                  <UtensilsCrossed className="w-3.5 h-3.5" />
                  <span>
                    {allRecipes.length} Recipe{allRecipes.length === 1 ? '' : 's'} · {mealCount}{' '}
                    Meals · {compositeCount} Composite
                  </span>
                </div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#132A20] tracking-tight">
                  The SnapCarb Recipe Collection
                </h1>
                <p className="text-sm sm:text-base text-[#476355] leading-relaxed">
                  Browse, maintain, and organize every meal and composite recipe with full
                  instructions, ingredient weights, and macro breakdowns.{' '}
                  {isSignedIn
                    ? 'Search external cooking sites to import new dishes straight into your cookbook.'
                    : 'Sign in to create recipes, edit your dishes, or import new recipes from across the web.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {isSignedIn ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setImportInitialQuery(search.trim());
                        setImportOpen(true);
                      }}
                      className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Globe className="w-4 h-4" />
                      <span>Search &amp; Import Web Recipe</span>
                    </button>
                    <button
                      type="button"
                      onClick={openNewMealBuilder}
                      className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#132A20] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-[#15803D]" />
                      <span>New Meal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingComposite(null);
                        setIngModalMode('composite');
                        setIngModalOpen(true);
                      }}
                      className="min-h-[44px] px-4 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Layers className="w-4 h-4 text-[#15803D]" />
                      <span>New Composite</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onBackToTracker}
                    className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign In to Manage &amp; Import</span>
                  </button>
                )}
              </div>
            </section>

            {/* Studio Section Tabs (Signed-in maintenance: Recipes vs Ingredients) */}
            {isSignedIn && (
              <div
                role="tablist"
                aria-label="Recipes Studio sections"
                className="flex items-center gap-2 border-b border-[#E2EBE4] pb-3"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioTab === 'recipes'}
                  onClick={() => setStudioTab('recipes')}
                  className={`min-h-[42px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                    studioTab === 'recipes'
                      ? 'bg-[#132A20] text-white'
                      : 'bg-white border border-[#D4E2D7] text-[#476355] hover:bg-[#EDF5EF] hover:text-[#132A20]'
                  }`}
                >
                  <ChefHat className="w-4 h-4" />
                  <span>Recipes</span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-mono text-xs ${
                      studioTab === 'recipes'
                        ? 'bg-white/15 text-white'
                        : 'bg-[#F6FAF7] text-[#527062]'
                    }`}
                  >
                    {allRecipes.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioTab === 'ingredients'}
                  onClick={() => setStudioTab('ingredients')}
                  className={`min-h-[42px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                    studioTab === 'ingredients'
                      ? 'bg-[#132A20] text-white'
                      : 'bg-white border border-[#D4E2D7] text-[#476355] hover:bg-[#EDF5EF] hover:text-[#132A20]'
                  }`}
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>Ingredients</span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-mono text-xs ${
                      studioTab === 'ingredients'
                        ? 'bg-white/15 text-white'
                        : 'bg-[#F6FAF7] text-[#527062]'
                    }`}
                  >
                    {ingredients.length}
                  </span>
                </button>
              </div>
            )}

            {isSignedIn && studioTab === 'ingredients' ? (
              <section className="space-y-4">
                <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-xl font-bold text-[#132A20]">
                        Manage Ingredients
                      </h2>
                      <p className="text-xs sm:text-sm text-[#527062]">
                        Add, edit, share, convert, or remove single and composite ingredients used across your recipes.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setEditingComposite(null);
                          setIngModalMode(null);
                          setIngModalOpen(true);
                        }}
                        className="min-h-[40px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add Ingredient</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setEditingComposite(null);
                          setIngModalMode('composite');
                          setIngModalOpen(true);
                        }}
                        className="min-h-[40px] px-4 rounded-xl border border-[#A7D7B8] bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Layers className="w-4 h-4" />
                        <span>New Composite</span>
                      </button>
                    </div>
                  </div>

                  {/* Ingredients Search, Filter & Sort Toolbar */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-4 h-4 text-[#6B8779] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={ingSearch}
                        onChange={(e) => {
                          setIngSearch(e.target.value);
                          setIngPage(1);
                        }}
                        placeholder="Search ingredients by name, category, or barcode..."
                        aria-label="Search ingredients"
                        className="w-full min-h-[40px] pl-10 pr-8 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                      />
                      {ingSearch && (
                        <button
                          type="button"
                          onClick={() => {
                            setIngSearch('');
                            setIngPage(1);
                          }}
                          aria-label="Clear ingredient search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B8779] hover:text-[#132A20] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <select
                      aria-label="Filter ingredients by type"
                      value={ingTypeFilter}
                      onChange={(e) => {
                        setIngTypeFilter(e.target.value as 'all' | 'single' | 'composite');
                        setIngPage(1);
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20]"
                    >
                      <option value="all">All Types</option>
                      <option value="single">Single Only</option>
                      <option value="composite">Composite Only</option>
                    </select>

                    <select
                      aria-label="Filter ingredients by scope"
                      value={ingScopeFilter}
                      onChange={(e) => {
                        setIngScopeFilter(e.target.value as 'all' | 'mine' | 'shared');
                        setIngPage(1);
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20]"
                    >
                      <option value="all">All Visible</option>
                      <option value="mine">Created by Me</option>
                      <option value="shared">Shared Globally</option>
                    </select>

                    <select
                      aria-label="Filter ingredients by category"
                      value={ingCategoryFilter}
                      onChange={(e) => {
                        setIngCategoryFilter(e.target.value);
                        setIngPage(1);
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20]"
                    >
                      {ingredientCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat === 'All' ? 'All Categories' : cat}
                        </option>
                      ))}
                    </select>

                    <SortSelect
                      options={INGREDIENT_SORT_OPTIONS}
                      value={ingSortValue}
                      onChange={(v) => {
                        setIngSortValue(v);
                        setIngPage(1);
                      }}
                      label="ingredients"
                    />
                  </div>

                  {paginatedIngredients.items.length === 0 ? (
                    <div className="p-8 rounded-2xl border border-dashed border-[#D4E2D7] text-center space-y-2">
                      <p className="text-sm font-semibold text-[#132A20]">
                        No ingredients match your filters.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setIngSearch('');
                          setIngTypeFilter('all');
                          setIngScopeFilter('all');
                          setIngCategoryFilter('All');
                          setIngPage(1);
                        }}
                        className="min-h-[36px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#132A20] hover:bg-[#F6FAF7] cursor-pointer"
                      >
                        Clear filters
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-[#E2EBE4] text-xs text-[#527062]">
                              <th className="py-2.5 pr-3 font-semibold">Ingredient</th>
                              <th className="py-2.5 px-3 font-semibold">Type</th>
                              <th className="py-2.5 px-3 font-semibold">Category</th>
                              <th className="py-2.5 px-3 font-semibold text-right">Calories / 100g</th>
                              <th className="py-2.5 px-3 font-semibold text-right">Total Carbs</th>
                              <th className="py-2.5 px-3 font-semibold text-right">Net Carbs</th>
                              <th className="py-2.5 pl-3 font-semibold text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EDF5EF]">
                            {paginatedIngredients.items.map((ing) => {
                              const isAdmin = userProfile?.role === 'admin';
                              const canEdit = Boolean(ing.isOwner || isAdmin);
                              const canToggleShare =
                                (allowCommunitySharing || isAdmin) &&
                                canEdit &&
                                (!ing.isGlobal || isAdmin);
                              const isSharedFlag = Boolean(ing.isShared || ing.isGlobal);
                              const net100 = roundMacro(
                                Math.max(0, (Number(ing.totalCarbsPer100g) || 0) - (Number(ing.fiberPer100g) || 0))
                              );
                              return (
                                <tr key={ing.id} className="hover:bg-[#F6FAF7]/70 transition-colors">
                                  <td className="py-3 pr-3 min-w-[200px]">
                                    <div className="text-sm font-semibold text-[#132A20]">
                                      {ing.name}
                                    </div>
                                    <div className="text-xs text-[#527062] mt-0.5">
                                      1 {ing.defaultUnit} = {roundMacro(ing.gramsPerUnit)}g
                                      {ing.servingLabel ? ` (${ing.servingLabel})` : ''} ·{' '}
                                      {ing.isGlobal
                                        ? 'Global'
                                        : ing.isOwner
                                          ? 'Yours'
                                          : `by ${ing.authorName || 'Member'}`}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3">
                                    <span
                                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                                        ing.isComposite
                                          ? 'bg-[#EDF5EF] border-[#C9E5D1] text-[#0F5D40]'
                                          : 'bg-[#F6FAF7] border-[#E2EBE4] text-[#476355]'
                                      }`}
                                    >
                                      {ing.isComposite ? 'Composite' : 'Single'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-3 text-xs text-[#476355]">
                                    {ing.category}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono text-xs text-[#132A20] tabular-nums">
                                    {roundMacro(ing.caloriesPer100g)} kcal
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono text-xs text-[#476355] tabular-nums">
                                    {roundMacro(ing.totalCarbsPer100g)} g
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-[#15803D] tabular-nums">
                                    {net100} g
                                  </td>
                                  <td className="py-3 pl-3">
                                    <div className="flex items-center justify-end gap-1.5">
                                      {canToggleShare ? (
                                        <button
                                          type="button"
                                          disabled={togglingShareKey === `ing-${ing.id}`}
                                          onClick={async () => {
                                            setActionError(null);
                                            setTogglingShareKey(`ing-${ing.id}`);
                                            try {
                                              await onToggleShareIngredient(ing.id, !isSharedFlag);
                                            } catch (err) {
                                              setActionError(
                                                err instanceof Error
                                                  ? err.message
                                                  : 'Unable to update ingredient sharing.'
                                              );
                                            } finally {
                                              setTogglingShareKey(null);
                                            }
                                          }}
                                          aria-label={
                                            isSharedFlag
                                              ? `Stop sharing ${ing.name} globally`
                                              : `Share ${ing.name} globally`
                                          }
                                          title={
                                            isSharedFlag
                                              ? 'Shared globally (click to make private)'
                                              : 'Private (click to share globally)'
                                          }
                                          className={`min-h-[34px] px-2.5 rounded-lg border inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer disabled:opacity-55 ${
                                            isSharedFlag
                                              ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                                              : 'border-[#D4E2D7] bg-white text-[#527062] hover:bg-[#F6FAF7]'
                                          }`}
                                        >
                                          {togglingShareKey === `ing-${ing.id}` ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                          ) : isSharedFlag ? (
                                            <Globe className="w-3.5 h-3.5" />
                                          ) : (
                                            <Lock className="w-3.5 h-3.5" />
                                          )}
                                          <span>{isSharedFlag ? 'Shared' : 'Private'}</span>
                                        </button>
                                      ) : (
                                        isSharedFlag && (
                                          <span
                                            title="Shared globally"
                                            className="min-h-[34px] px-2 rounded-lg border border-[#E2EBE4] bg-[#F6FAF7] text-[#15803D] inline-flex items-center gap-1 text-[11px] font-semibold"
                                          >
                                            <Globe className="w-3.5 h-3.5" />
                                            <span>Shared</span>
                                          </span>
                                        )
                                      )}
                                      {canEdit && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setConvertState({ open: true, ingredient: ing })
                                            }
                                            aria-label={`Move or convert ${ing.name}`}
                                            title="Convert to meal, composite, or single ingredient"
                                            className="min-h-[34px] min-w-[34px] rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#476355] hover:text-[#15803D] flex items-center justify-center cursor-pointer"
                                          >
                                            <ArrowRightLeft className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setActionError(null);
                                              setEditingComposite(ing);
                                              setIngModalMode(ing.isComposite ? 'composite' : null);
                                              setIngModalOpen(true);
                                            }}
                                            aria-label={`Edit ${ing.name}`}
                                            title={`Edit ${ing.name}`}
                                            className="min-h-[34px] min-w-[34px] rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#476355] flex items-center justify-center cursor-pointer"
                                          >
                                            <Edit3 className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            disabled={deletingIngId === ing.id}
                                            onClick={async () => {
                                              setActionError(null);
                                              setDeletingIngId(ing.id);
                                              try {
                                                await onDeleteIngredient(ing.id);
                                                setNotice(`Deleted ingredient "${ing.name}".`);
                                              } catch (err) {
                                                setActionError(
                                                  err instanceof Error
                                                    ? err.message
                                                    : 'Unable to delete ingredient.'
                                                );
                                              } finally {
                                                setDeletingIngId(null);
                                              }
                                            }}
                                            aria-label={`Delete ${ing.name}`}
                                            title={`Delete ${ing.name}`}
                                            className="min-h-[34px] min-w-[34px] rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center cursor-pointer disabled:opacity-55"
                                          >
                                            {deletingIngId === ing.id ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Trash2 className="w-3.5 h-3.5" />
                                            )}
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Cards */}
                      <div className="md:hidden divide-y divide-[#EDF5EF]">
                        {paginatedIngredients.items.map((ing) => {
                          const isAdmin = userProfile?.role === 'admin';
                          const canEdit = Boolean(ing.isOwner || isAdmin);
                          const canToggleShare =
                            (allowCommunitySharing || isAdmin) &&
                            canEdit &&
                            (!ing.isGlobal || isAdmin);
                          const isSharedFlag = Boolean(ing.isShared || ing.isGlobal);
                          const net100 = roundMacro(
                            Math.max(0, (Number(ing.totalCarbsPer100g) || 0) - (Number(ing.fiberPer100g) || 0))
                          );
                          return (
                            <div key={ing.id} className="py-3.5 space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-sm font-semibold text-[#132A20]">
                                      {ing.name}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                        ing.isComposite
                                          ? 'bg-[#EDF5EF] border-[#C9E5D1] text-[#0F5D40]'
                                          : 'bg-[#F6FAF7] border-[#E2EBE4] text-[#476355]'
                                      }`}
                                    >
                                      {ing.isComposite ? 'Composite' : 'Single'}
                                    </span>
                                  </div>
                                  <p className="text-xs text-[#527062] mt-0.5">
                                    {ing.category} · 1 {ing.defaultUnit} = {roundMacro(ing.gramsPerUnit)}g ·{' '}
                                    {ing.isGlobal
                                      ? 'Global'
                                      : ing.isOwner
                                        ? 'Yours'
                                        : `by ${ing.authorName || 'Member'}`}
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                                <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-2.5 py-1.5">
                                  <div className="text-[10px] font-sans text-[#527062]">kcal / 100g</div>
                                  <div className="font-bold text-[#132A20]">
                                    {roundMacro(ing.caloriesPer100g)}
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-2.5 py-1.5">
                                  <div className="text-[10px] font-sans text-[#527062]">Carbs / 100g</div>
                                  <div className="font-bold text-[#132A20]">
                                    {roundMacro(ing.totalCarbsPer100g)}g
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#EDF5EF] border border-[#C9E5D1] px-2.5 py-1.5">
                                  <div className="text-[10px] font-sans text-[#15803D]">Net / 100g</div>
                                  <div className="font-bold text-[#15803D]">{net100}g</div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {canToggleShare && (
                                  <button
                                    type="button"
                                    disabled={togglingShareKey === `ing-${ing.id}`}
                                    onClick={async () => {
                                      setActionError(null);
                                      setTogglingShareKey(`ing-${ing.id}`);
                                      try {
                                        await onToggleShareIngredient(ing.id, !isSharedFlag);
                                      } catch (err) {
                                        setActionError(
                                          err instanceof Error
                                            ? err.message
                                            : 'Unable to update ingredient sharing.'
                                        );
                                      } finally {
                                        setTogglingShareKey(null);
                                      }
                                    }}
                                    className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-55 ${
                                      isSharedFlag
                                        ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D]'
                                        : 'border-[#D4E2D7] bg-white text-[#527062]'
                                    }`}
                                  >
                                    {togglingShareKey === `ing-${ing.id}` ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : isSharedFlag ? (
                                      <Globe className="w-3.5 h-3.5" />
                                    ) : (
                                      <Lock className="w-3.5 h-3.5" />
                                    )}
                                    <span>{isSharedFlag ? 'Shared' : 'Private'}</span>
                                  </button>
                                )}
                                {canEdit && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConvertState({ open: true, ingredient: ing })
                                      }
                                      className="min-h-[36px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-xs font-semibold text-[#476355] inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <ArrowRightLeft className="w-3.5 h-3.5" />
                                      <span>Convert</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActionError(null);
                                        setEditingComposite(ing);
                                        setIngModalMode(ing.isComposite ? 'composite' : null);
                                        setIngModalOpen(true);
                                      }}
                                      className="min-h-[36px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-xs font-semibold text-[#132A20] inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingIngId === ing.id}
                                      onClick={async () => {
                                        setActionError(null);
                                        setDeletingIngId(ing.id);
                                        try {
                                          await onDeleteIngredient(ing.id);
                                          setNotice(`Deleted ingredient "${ing.name}".`);
                                        } catch (err) {
                                          setActionError(
                                            err instanceof Error
                                              ? err.message
                                              : 'Unable to delete ingredient.'
                                          );
                                        } finally {
                                          setDeletingIngId(null);
                                        }
                                      }}
                                      aria-label={`Delete ${ing.name}`}
                                      className="min-h-[36px] min-w-[36px] rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] flex items-center justify-center cursor-pointer disabled:opacity-55"
                                    >
                                      {deletingIngId === ing.id ? (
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
                    </>
                  )}

                  <PaginationControls
                    totalItems={filteredManagedIngredients.length}
                    page={paginatedIngredients.safePage}
                    pageSize={ingPageSize}
                    onPageChange={setIngPage}
                    onPageSizeChange={(size) => {
                      setIngPageSize(size);
                      setIngPage(1);
                    }}
                    label="ingredients"
                  />
                </div>
              </section>
            ) : (
            <>
            {/* Search, Filter & Sort Toolbar */}
            <section className="bg-white rounded-2xl border border-[#E2EBE4] p-3.5 flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-[#6B8779] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search database recipes or ingredients..."
                  aria-label="Search recipes"
                  className="w-full min-h-[42px] pl-10 pr-8 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setPage(1);
                    }}
                    aria-label="Clear recipe search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B8779] hover:text-[#132A20] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {isSignedIn && search.trim().length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    setImportInitialQuery(search.trim());
                    setImportOpen(true);
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#EDF5EF] hover:bg-[#DCFCE7] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Search Web for &ldquo;{search.trim().slice(0, 22)}&rdquo;</span>
                </button>
              )}

              <select
                aria-label="Filter by recipe type"
                value={kindFilter}
                onChange={(e) => {
                  setKindFilter(e.target.value as 'all' | 'meal' | 'composite');
                  setPage(1);
                }}
                className="min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer"
              >
                <option value="all">All Types</option>
                <option value="meal">Meals</option>
                <option value="composite">Composite Recipes</option>
              </select>

              {isSignedIn && (
                <select
                  aria-label="Filter by ownership"
                  value={scopeFilter}
                  onChange={(e) => {
                    setScopeFilter(e.target.value as 'all' | 'mine' | 'shared');
                    setPage(1);
                  }}
                  className="min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer"
                >
                  <option value="all">All Recipes</option>
                  <option value="mine">My Recipes</option>
                  <option value="shared">Shared Publicly</option>
                </select>
              )}

              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c === 'All' ? 'All Categories' : c}
                  </option>
                ))}
              </select>

              <SortSelect
                value={sortValue}
                onChange={(v) => {
                  setSortValue(v);
                  setPage(1);
                }}
                options={RECIPE_SORT_OPTIONS}
                label="recipes"
              />
            </section>

            {/* Recipe Showcase Grid */}
            {publicLoading && !isSignedIn ? (
              <div className="bg-white rounded-3xl border border-[#E2EBE4] p-12 text-center text-sm text-[#527062] inline-flex items-center justify-center gap-2 w-full">
                <Loader2 className="w-4 h-4 animate-spin text-[#15803D]" />
                <span>Loading recipes...</span>
              </div>
            ) : publicError && !isSignedIn ? (
              <div className="bg-[#FEF2F2] rounded-3xl border border-[#FECACA] p-8 text-center text-sm text-[#B91C1C]">
                {publicError}
              </div>
            ) : paginated.items.length === 0 ? (
              <div className="bg-white rounded-3xl border border-[#E2EBE4] p-10 text-center space-y-4">
                <ChefHat className="w-9 h-9 text-[#6B8779] mx-auto" />
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold text-[#132A20]">
                    No matching recipes in the database
                  </h2>
                  <p className="text-sm text-[#527062] max-w-md mx-auto">
                    {isSignedIn
                      ? 'Search external cooking sites to find and import this recipe directly into SnapCarb.'
                      : 'Try clearing your filters or sign in to create and import recipes.'}
                  </p>
                </div>
                {isSignedIn && (
                  <button
                    type="button"
                    onClick={() => {
                      setImportInitialQuery(search.trim());
                      setImportOpen(true);
                    }}
                    className="min-h-[42px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Globe className="w-4 h-4" />
                    <span>
                      {search.trim()
                        ? `Search External Sites for "${search.trim()}"`
                        : 'Search External Recipe Sites'}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {paginated.items.map((recipe) => {
                    const hasImg = Boolean(recipe.imagePath && !failedImages[recipe.key]);
                    return (
                      <article
                        key={recipe.key}
                        className="bg-white rounded-3xl border border-[#E2EBE4] overflow-hidden flex flex-col justify-between hover:border-[#A7D7B8] transition-colors"
                      >
                        <div>
                          <button
                            type="button"
                            onClick={() => setSelectedRecipeKey(recipe.key)}
                            className="group w-full aspect-[16/10] bg-[#EDF5EF] overflow-hidden border-b border-[#EDF5EF] block text-left cursor-pointer"
                            aria-label={`Open ${recipe.name}`}
                          >
                            {hasImg ? (
                              <img
                                src={recipe.imagePath!}
                                alt={recipe.name}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setFailedImages((prev) => ({ ...prev, [recipe.key]: true }))
                                }
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                              />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center text-[#527062] gap-1.5 bg-gradient-to-br from-[#EDF5EF] to-[#F6FAF7]">
                                {recipe.kind === 'meal' ? (
                                  <ChefHat className="w-8 h-8 text-[#15803D]/70" />
                                ) : (
                                  <Layers className="w-8 h-8 text-[#0F5D40]/70" />
                                )}
                                <span className="text-[11px] font-medium">
                                  {recipe.category}
                                </span>
                              </div>
                            )}
                          </button>

                          <div className="p-5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                    recipe.kind === 'meal'
                                      ? 'bg-[#E0F2FE] border-[#BAE6FD] text-[#0369A1]'
                                      : 'bg-[#EDF5EF] border-[#C9E5D1] text-[#0F5D40]'
                                  }`}
                                >
                                  {recipe.kind === 'meal' ? 'Meal' : 'Composite'}
                                </span>
                                {recipe.isFeatured && (
                                  <Star className="w-3.5 h-3.5 fill-[#F59E0B] text-[#F59E0B]" />
                                )}
                              </div>
                              <span className="font-mono text-xs font-bold text-[#15803D] tabular-nums">
                                {recipe.perServingNetCarbs}g net / srv
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => setSelectedRecipeKey(recipe.key)}
                              className="font-display text-lg font-bold text-[#132A20] hover:text-[#15803D] text-left block w-full cursor-pointer leading-snug"
                            >
                              {recipe.name}
                            </button>

                            {recipe.description && (
                              <p className="text-xs text-[#527062] line-clamp-2 leading-relaxed">
                                {recipe.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="px-5 py-3 border-t border-[#EDF5EF] flex items-center justify-between gap-2 text-xs text-[#527062]">
                          <span className="font-mono tabular-nums">
                            {recipe.perServingCalories} kcal · {recipe.ingredientLines.length} ing
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="truncate max-w-[90px]">{recipe.authorName}</span>
                            {isSignedIn &&
                              (recipe.isOwner || userProfile?.role === 'admin') &&
                              (allowCommunitySharing || userProfile?.role === 'admin') &&
                              (recipe.meal || recipe.composite) && (
                                <button
                                  type="button"
                                  disabled={togglingShareKey === recipe.key}
                                  onClick={async () => {
                                    setActionError(null);
                                    setTogglingShareKey(recipe.key);
                                    try {
                                      if (recipe.meal) {
                                        await onToggleShare(recipe.meal.id, !recipe.meal.isShared);
                                      } else if (recipe.composite) {
                                        await onToggleShareIngredient(
                                          recipe.composite.id,
                                          !(recipe.composite.isShared || recipe.composite.isGlobal)
                                        );
                                      }
                                    } catch (err) {
                                      setActionError(
                                        err instanceof Error ? err.message : 'Could not update sharing.'
                                      );
                                    } finally {
                                      setTogglingShareKey(null);
                                    }
                                  }}
                                  aria-label={
                                    recipe.isShared
                                      ? `Stop sharing ${recipe.name} globally`
                                      : `Share ${recipe.name} globally`
                                  }
                                  title={
                                    recipe.isShared
                                      ? 'Shared globally (click to make private)'
                                      : 'Private (click to share globally)'
                                  }
                                  className={`min-h-[30px] px-2 rounded-lg border inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer disabled:opacity-55 ${
                                    recipe.isShared
                                      ? 'border-[#A7D7B8] bg-[#EDF5EF] text-[#15803D] hover:bg-[#DCFCE7]'
                                      : 'border-[#D4E2D7] bg-[#F6FAF7] text-[#527062] hover:bg-[#EDF5EF]'
                                  }`}
                                >
                                  {togglingShareKey === recipe.key ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : recipe.isShared ? (
                                    <Globe className="w-3 h-3" />
                                  ) : (
                                    <Lock className="w-3 h-3" />
                                  )}
                                  <span>{recipe.isShared ? 'Shared' : 'Private'}</span>
                                </button>
                              )}
                            {recipe.isOwner && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (recipe.meal) {
                                    openEditMealBuilder(recipe.meal);
                                  } else if (recipe.composite) {
                                    setEditingComposite(recipe.composite);
                                    setIngModalMode('composite');
                                    setIngModalOpen(true);
                                  }
                                }}
                                aria-label={`Edit ${recipe.name}`}
                                className="min-h-[30px] min-w-[30px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="bg-white rounded-2xl border border-[#E2EBE4] px-5 pb-4 pt-1">
                  <PaginationControls
                    totalItems={filteredRecipes.length}
                    page={paginated.safePage}
                    pageSize={pageSize}
                    onPageChange={setPage}
                    onPageSizeChange={(size) => {
                      setPageSize(size);
                      setPage(1);
                    }}
                    label="recipes"
                  />
                </div>
              </>
            )}
            </>
            )}
          </>
        )}
      </main>

      {/* Modals for signed-in maintenance */}
      {isSignedIn && (
        <>
          <ExternalRecipeImportModal
            open={importOpen}
            initialQuery={importInitialQuery}
            allowCommunitySharing={allowCommunitySharing}
            onClose={() => setImportOpen(false)}
            onSearchExternal={onSearchExternalRecipes}
            onParseExternal={onParseExternalRecipe}
            onCommitImport={onCommitImportedRecipe}
            onImported={(res) => {
              if (res.meal) {
                setSelectedRecipeKey(`meal-${res.meal.id}`);
                setNotice(
                  `Imported "${res.meal.name}"${res.createdIngredientCount > 0 ? ` (${res.createdIngredientCount} new ingredient${res.createdIngredientCount === 1 ? '' : 's'} added)` : ''}.`
                );
              } else if (res.ingredient) {
                setSelectedRecipeKey(`composite-${res.ingredient.id}`);
                setNotice(
                  `Imported composite recipe "${res.ingredient.name}"${res.createdIngredientCount > 0 ? ` (${res.createdIngredientCount} new ingredient${res.createdIngredientCount === 1 ? '' : 's'} added)` : ''}.`
                );
              }
            }}
          />

          <IngredientFormModal
            open={ingModalOpen}
            onClose={() => {
              setIngModalOpen(false);
              setEditingComposite(null);
              setIngModalMode(null);
            }}
            editingIngredient={editingComposite}
            canMarkGlobal={canManageAll}
            initialMode={ingModalMode}
            availableIngredients={ingredients}
            onSave={onSaveIngredient}
            onLookupIngredient={onLookupIngredient}
            onLookupBarcode={onLookupBarcode}
            onParseNutritionLabel={onParseNutritionLabel}
          />

          <ConvertFoodModal
            open={convertState.open}
            meal={convertState.meal}
            ingredient={convertState.ingredient}
            onClose={() => setConvertState({ open: false })}
            onConvert={onConvertFood}
            onConverted={(result) => {
              if (result.meal) {
                setSelectedRecipeKey(`meal-${result.meal.id}`);
                setNotice(result.note || `Converted to meal "${result.meal.name}".`);
              } else if (result.ingredient) {
                if (result.ingredient.isComposite) {
                  setSelectedRecipeKey(`composite-${result.ingredient.id}`);
                } else {
                  setSelectedRecipeKey(null);
                }
                setNotice(`Converted "${result.ingredient.name}".`);
              }
            }}
          />
        </>
      )}

      <OfflineIndicator />
    </div>
  );
};
