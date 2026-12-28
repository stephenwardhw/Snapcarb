import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Barcode,
  ChefHat,
  Copy,
  Check,
  Edit3,
  Globe,
  Layers,
  Loader2,
  Scale,
  SlidersHorizontal,
  Star,
  Utensils,
} from 'lucide-react';
import {
  computeIngredientMacros,
  computeMealMacrosForQuantity,
  formatIngredientServing,
  formatUnitLabel,
  getIngredientServingMacros,
  roundMacro,
  sumMacros,
} from '../lib/macros.ts';
import type { Ingredient, Meal, UserServingPreference } from '../types.ts';

interface FoodDetailPageProps {
  meal?: Meal;
  ingredient?: Ingredient;
  allIngredients: Ingredient[];
  currentUserId: number;
  userRole?: string;
  backLabel?: string;
  onBack: () => void;
  onOpenIngredientDetail: (ingredient: Ingredient) => void;
  onLogMeal: (meal: Meal) => Promise<void>;
  onLogIngredient: (ingredient: Ingredient) => Promise<void>;
  onEditMeal: (meal: Meal) => void;
  onEditIngredient: (ingredient: Ingredient) => void;
  onToggleFavoriteIngredient: (id: number, isFavorite: boolean) => Promise<void>;
  servingPreference?: UserServingPreference;
  onOpenCustomLog: () => void;
  onOpenSetServing: () => void;
  onOpenConvert?: () => void;
}

interface MacroGridValues {
  calories: number;
  netCarbs: number;
  totalCarbs: number;
  fiber: number;
  protein: number;
  fat: number;
}

const MacroCard: React.FC<{
  title: string;
  subtitle?: string;
  macros: MacroGridValues;
}> = ({ title, subtitle, macros }) => (
  <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 space-y-4">
    <div>
      <h3 className="font-display text-base font-bold text-[#132A20]">{title}</h3>
      {subtitle && <p className="text-xs text-[#527062] mt-0.5">{subtitle}</p>}
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-mono tabular-nums">
      <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] p-3">
        <div className="text-[11px] font-sans text-[#527062]">Calories</div>
        <div className="text-base font-bold text-[#132A20] mt-0.5">
          {roundMacro(macros.calories)} <span className="text-xs font-medium text-[#527062]">kcal</span>
        </div>
      </div>
      <div className="rounded-xl bg-[#EDF5EF] border border-[#C9E5D1] p-3">
        <div className="text-[11px] font-sans text-[#0F5D40] font-semibold">Net Carbs</div>
        <div className="text-base font-bold text-[#15803D] mt-0.5">
          {roundMacro(macros.netCarbs)} <span className="text-xs font-medium">g</span>
        </div>
      </div>
      <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] p-3">
        <div className="text-[11px] font-sans text-[#527062]">Total Carbs</div>
        <div className="text-base font-bold text-[#132A20] mt-0.5">
          {roundMacro(macros.totalCarbs)} <span className="text-xs font-medium text-[#527062]">g</span>
        </div>
      </div>
      <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] p-3">
        <div className="text-[11px] font-sans text-[#527062]">Fiber</div>
        <div className="text-base font-bold text-[#132A20] mt-0.5">
          {roundMacro(macros.fiber)} <span className="text-xs font-medium text-[#527062]">g</span>
        </div>
      </div>
      <div className="rounded-xl bg-[#F5F3FF] border border-[#DDD6FE] p-3">
        <div className="text-[11px] font-sans text-[#5B21B6]">Protein</div>
        <div className="text-base font-bold text-[#7C3AED] mt-0.5">
          {roundMacro(macros.protein)} <span className="text-xs font-medium">g</span>
        </div>
      </div>
      <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] p-3">
        <div className="text-[11px] font-sans text-[#92400E]">Fat</div>
        <div className="text-base font-bold text-[#B45309] mt-0.5">
          {roundMacro(macros.fat)} <span className="text-xs font-medium">g</span>
        </div>
      </div>
    </div>
  </div>
);

const EnergySplitBar: React.FC<{ macros: MacroGridValues }> = ({ macros }) => {
  const proteinKcal = Math.max(0, macros.protein) * 4;
  const fatKcal = Math.max(0, macros.fat) * 9;
  const carbKcal = Math.max(0, macros.netCarbs) * 4;
  const total = proteinKcal + fatKcal + carbKcal;

  if (total <= 0) {
    return null;
  }

  const pPct = Math.round((proteinKcal / total) * 100);
  const fPct = Math.round((fatKcal / total) * 100);
  const cPct = Math.max(0, 100 - pPct - fPct);

  return (
    <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-base font-bold text-[#132A20]">
          Calorie Energy Split
        </h3>
        <span className="text-xs text-[#527062]">Estimated from macro grams</span>
      </div>
      <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#EDF5EF]">
        {fPct > 0 && (
          <div
            className="bg-[#D97706] h-full"
            style={{ width: `${fPct}%` }}
            title={`Fat: ${fPct}%`}
          />
        )}
        {pPct > 0 && (
          <div
            className="bg-[#7C3AED] h-full"
            style={{ width: `${pPct}%` }}
            title={`Protein: ${pPct}%`}
          />
        )}
        {cPct > 0 && (
          <div
            className="bg-[#15803D] h-full"
            style={{ width: `${cPct}%` }}
            title={`Net Carbs: ${cPct}%`}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-mono tabular-nums text-[#476355]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />
          Fat {fPct}%
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#7C3AED]" />
          Protein {pPct}%
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#15803D]" />
          Net Carbs {cPct}%
        </span>
      </div>
    </div>
  );
};

export const FoodDetailPage: React.FC<FoodDetailPageProps> = ({
  meal,
  ingredient,
  allIngredients,
  currentUserId,
  userRole = 'user',
  backLabel = 'Back to Meals & Ingredients',
  onBack,
  onOpenIngredientDetail,
  onLogMeal,
  onLogIngredient,
  onEditMeal,
  onEditIngredient,
  onToggleFavoriteIngredient,
  servingPreference,
  onOpenCustomLog,
  onOpenSetServing,
  onOpenConvert,
}) => {
  const canManageAll = userRole === 'admin' || userRole === 'creator';
  const [logging, setLogging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const ingredientById = useMemo(
    () => new Map(allIngredients.map((i) => [i.id, i])),
    [allIngredients]
  );

  if (!meal && !ingredient) {
    return (
      <div className="bg-white rounded-3xl border border-[#E2EBE4] p-8 text-center space-y-3">
        <p className="text-sm font-semibold text-[#132A20]">Item not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#132A20] hover:bg-[#F6FAF7] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{backLabel}</span>
        </button>
      </div>
    );
  }

  const isMeal = Boolean(meal);
  const isComposite = Boolean(ingredient?.isComposite);
  const isOwner = meal
    ? meal.userId === currentUserId || userRole === 'admin'
    : Boolean(
        ingredient?.isOwner ??
          (canManageAll ||
            (!ingredient?.isGlobal && ingredient?.createdByUserId === currentUserId))
      );

  const handleLog = async () => {
    setError(null);
    setLogging(true);
    try {
      if (meal) await onLogMeal(meal);
      else if (ingredient) await onLogIngredient(ingredient);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log item.');
    } finally {
      setLogging(false);
    }
  };

  const handleCopyShareCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const mealTotalGrams = meal
    ? roundMacro(
        meal.items.reduce(
          (sum, it) => sum + (Number(it.grams) || Number(it.macros?.grams) || 0),
          0
        )
      )
    : 0;
  const mealServings = meal ? Math.max(0.5, Number(meal.servings) || 1) : 1;

  const per100gMacros: MacroGridValues | null = meal
    ? mealTotalGrams > 0
      ? {
          calories: (meal.totalCalories / mealTotalGrams) * 100,
          netCarbs: (meal.totalNetCarbs / mealTotalGrams) * 100,
          totalCarbs: (meal.totalCarbs / mealTotalGrams) * 100,
          fiber: (meal.totalFiber / mealTotalGrams) * 100,
          protein: (meal.totalProtein / mealTotalGrams) * 100,
          fat: (meal.totalFat / mealTotalGrams) * 100,
        }
      : null
    : ingredient
      ? {
          calories: ingredient.caloriesPer100g,
          netCarbs: Math.max(0, ingredient.totalCarbsPer100g - ingredient.fiberPer100g),
          totalCarbs: ingredient.totalCarbsPer100g,
          fiber: ingredient.fiberPer100g,
          protein: ingredient.proteinPer100g,
          fat: ingredient.fatPer100g,
        }
      : null;

  const perServingMacros: MacroGridValues | null = meal
    ? {
        calories: meal.totalCalories / mealServings,
        netCarbs: meal.totalNetCarbs / mealServings,
        totalCarbs: meal.totalCarbs / mealServings,
        fiber: meal.totalFiber / mealServings,
        protein: meal.totalProtein / mealServings,
        fat: meal.totalFat / mealServings,
      }
    : ingredient
      ? getIngredientServingMacros(ingredient, 1)
      : null;

  const compositeComponents = ingredient?.isComposite ? ingredient.components ?? [] : [];
  const compositeBatchTotals =
    ingredient?.isComposite && compositeComponents.length > 0
      ? sumMacros(
          compositeComponents.map((c) => {
            if (c.macros) return c.macros;
            const found = ingredientById.get(c.componentIngredientId);
            if (found) return computeIngredientMacros(found, c.quantity, c.unit);
            return {
              grams: c.grams || 0,
              calories: 0,
              protein: 0,
              fat: 0,
              totalCarbs: 0,
              fiber: 0,
              netCarbs: 0,
            };
          })
        )
      : null;

  const batchMacros: MacroGridValues | null = meal
    ? mealServings !== 1
      ? {
          calories: meal.totalCalories,
          netCarbs: meal.totalNetCarbs,
          totalCarbs: meal.totalCarbs,
          fiber: meal.totalFiber,
          protein: meal.totalProtein,
          fat: meal.totalFat,
        }
      : null
    : compositeBatchTotals && compositeBatchTotals.grams > 0
      ? compositeBatchTotals
      : null;

  const instructionsText = (meal?.instructions ?? ingredient?.instructions ?? '').trim();
  const createdLabel = (() => {
    const raw = meal?.createdAt ?? ingredient?.createdAt;
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  })();

  return (
    <div className="space-y-5">
      {/* Back link */}
      <div>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[38px] px-3 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{backLabel}</span>
        </button>
      </div>

      {/* Hero Summary Card */}
      <div className="bg-white rounded-3xl border border-[#E2EBE4] overflow-hidden">
        {meal?.imagePath && !imgFailed && (
          <div className="w-full h-56 sm:h-72 bg-[#EDF5EF] overflow-hidden">
            <img
              src={meal.imagePath}
              alt={meal.name}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          </div>
        )}

        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {isMeal ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#E0F2FE] border border-[#BAE6FD] text-[#0369A1] text-xs font-semibold">
                    <ChefHat className="w-3.5 h-3.5" />
                    Meal
                  </span>
                ) : isComposite ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#EDF5EF] border border-[#C9E5D1] text-[#0F5D40] text-xs font-semibold">
                    <Layers className="w-3.5 h-3.5" />
                    Composite Recipe
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#F6FAF7] border border-[#D4E2D7] text-[#476355] text-xs font-semibold">
                    <Utensils className="w-3.5 h-3.5" />
                    Ingredient
                  </span>
                )}

                <span className="px-2.5 py-0.5 rounded-md bg-[#F6FAF7] border border-[#E2EBE4] text-[#476355] text-xs font-medium">
                  {(meal?.category ?? ingredient?.category) || 'General'}
                </span>

                {(meal?.isShared || ingredient?.isGlobal || ingredient?.isShared) && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#F6FAF7] border border-[#E2EBE4] text-[#476355] text-xs font-medium">
                    <Globe className="w-3 h-3" />
                    {ingredient?.isGlobal ? 'Global' : 'Shared'}
                  </span>
                )}

                {meal?.isFeatured && (
                  <span className="px-2.5 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-xs font-semibold">
                    Featured
                  </span>
                )}
              </div>

              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#132A20]">
                {meal?.name ?? ingredient?.name}
              </h2>

              {meal?.description && (
                <p className="text-sm text-[#476355] max-w-2xl">{meal.description}</p>
              )}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#527062]">
                <span>
                  By{' '}
                  <strong className="text-[#132A20] font-semibold">
                    {meal
                      ? meal.userId === currentUserId
                        ? 'You'
                        : meal.authorName || 'Member'
                      : ingredient?.isGlobal
                        ? 'SnapCarb'
                        : isOwner
                          ? 'You'
                          : ingredient?.authorName || 'Member'}
                  </strong>
                </span>
                {meal && (
                  <span className="font-mono tabular-nums">
                    {mealServings} {mealServings === 1 ? 'serving' : 'servings'}
                    {mealTotalGrams > 0 ? ` · ${mealTotalGrams} g total` : ''}
                  </span>
                )}
                {ingredient && (
                  <span className="font-mono tabular-nums">
                    Serving: {formatIngredientServing(ingredient)}
                    {ingredient.isComposite && ingredient.yieldServings
                      ? ` · Batch yield: ${ingredient.yieldServings} ${
                          ingredient.defaultUnit === 'piece' ? 'pieces' : 'servings'
                        }`
                      : ''}
                  </span>
                )}
                {ingredient?.barcode && (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Barcode className="w-3.5 h-3.5" />
                    UPC {ingredient.barcode}
                  </span>
                )}
                {meal?.isShared && meal.cloneCount > 0 && (
                  <span className="font-mono tabular-nums">
                    {meal.cloneCount} {meal.cloneCount === 1 ? 'clone' : 'clones'}
                  </span>
                )}
                {createdLabel && <span>Added {createdLabel}</span>}
              </div>

              {meal?.isShared && meal.shareCode && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopyShareCode(meal.shareCode)}
                    className="inline-flex items-center gap-1.5 min-h-[30px] px-2.5 rounded-lg bg-[#F6FAF7] border border-[#D4E2D7] hover:bg-[#EDF5EF] text-xs font-mono font-semibold text-[#132A20] cursor-pointer"
                  >
                    {copiedCode ? (
                      <Check className="w-3.5 h-3.5 text-[#15803D]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#527062]" />
                    )}
                    <span>{copiedCode ? 'Copied!' : `Share code: ${meal.shareCode}`}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={logging}
                onClick={handleLog}
                title={
                  servingPreference
                    ? `Log ${servingPreference.quantity} ${formatUnitLabel(servingPreference.unit, servingPreference.quantity)}`
                    : 'Log 1 default serving'
                }
                className="min-h-[42px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {logging && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {servingPreference
                    ? `Log 1 Serving (${servingPreference.quantity} ${formatUnitLabel(servingPreference.unit, servingPreference.quantity)})`
                    : 'Log 1 Serving'}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenCustomLog}
                className="min-h-[42px] px-3.5 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Log Custom</span>
              </button>

              <button
                type="button"
                onClick={onOpenSetServing}
                className="min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Scale className="w-3.5 h-3.5 text-[#15803D]" />
                <span>{servingPreference ? 'Change My Serving' : 'Set My Serving'}</span>
              </button>

              {ingredient && (
                <button
                  type="button"
                  onClick={() =>
                    onToggleFavoriteIngredient(ingredient.id, !ingredient.isFavorite)
                  }
                  aria-label={ingredient.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                    ingredient.isFavorite
                      ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                      : 'bg-white border-[#D4E2D7] text-[#476355] hover:bg-[#F6FAF7]'
                  }`}
                >
                  <Star
                    className={`w-4 h-4 ${
                      ingredient.isFavorite ? 'fill-[#F59E0B] text-[#F59E0B]' : ''
                    }`}
                  />
                  <span>{ingredient.isFavorite ? 'Favorited' : 'Favorite'}</span>
                </button>
              )}

              {isOwner && onOpenConvert && (
                <button
                  type="button"
                  onClick={onOpenConvert}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-[#15803D]" />
                  <span>Move / Convert</span>
                </button>
              )}

              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    if (meal) onEditMeal(meal);
                    else if (ingredient) onEditIngredient(ingredient);
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs font-medium text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Macro Breakdown Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {per100gMacros ? (
          <MacroCard
            title="Nutrition per 100 g"
            subtitle="Standardized for easy comparison across meals and ingredients"
            macros={per100gMacros}
          />
        ) : (
          <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 flex items-center justify-center text-sm text-[#527062]">
            Per-100g values are unavailable because this meal has no weighted ingredients.
          </div>
        )}

        {perServingMacros && (
          <MacroCard
            title={
              servingPreference
                ? `My Serving Size (${servingPreference.quantity} ${formatUnitLabel(servingPreference.unit, servingPreference.quantity)})`
                : 'Nutrition per Serving'
            }
            subtitle={
              servingPreference
                ? (() => {
                    const custom = meal
                      ? computeMealMacrosForQuantity(
                          {
                            calories: meal.totalCalories,
                            protein: meal.totalProtein,
                            fat: meal.totalFat,
                            totalCarbs: meal.totalCarbs,
                            fiber: meal.totalFiber,
                            netCarbs: meal.totalNetCarbs,
                          },
                          mealTotalGrams,
                          meal.servings,
                          servingPreference.quantity,
                          servingPreference.unit
                        )
                      : ingredient
                        ? computeIngredientMacros(
                            ingredient,
                            servingPreference.quantity,
                            servingPreference.unit
                          )
                        : null;
                    return custom && custom.grams > 0
                      ? `Personal serving · ~${custom.grams} g (click "Change My Serving" to adjust)`
                      : 'Personal serving (only affects your account)';
                  })()
                : meal
                  ? mealTotalGrams > 0
                    ? `1 of ${mealServings} ${mealServings === 1 ? 'serving' : 'servings'} (~${roundMacro(mealTotalGrams / mealServings)} g)`
                    : `1 of ${mealServings} ${mealServings === 1 ? 'serving' : 'servings'}`
                  : ingredient
                    ? formatIngredientServing(ingredient)
                    : undefined
            }
            macros={
              (servingPreference
                ? meal
                  ? computeMealMacrosForQuantity(
                      {
                        calories: meal.totalCalories,
                        protein: meal.totalProtein,
                        fat: meal.totalFat,
                        totalCarbs: meal.totalCarbs,
                        fiber: meal.totalFiber,
                        netCarbs: meal.totalNetCarbs,
                      },
                      mealTotalGrams,
                      meal.servings,
                      servingPreference.quantity,
                      servingPreference.unit
                    )
                  : ingredient
                    ? computeIngredientMacros(
                        ingredient,
                        servingPreference.quantity,
                        servingPreference.unit
                      )
                    : null
                : null) ?? perServingMacros
            }
          />
        )}
      </div>

      {batchMacros && (
        <MacroCard
          title={meal ? 'Whole Meal Total' : 'Whole Recipe Batch Total'}
          subtitle={
            meal
              ? `${mealServings} servings · ${mealTotalGrams} g total`
              : ingredient
                ? `Yields ${ingredient.yieldServings || 1} ${ingredient.defaultUnit === 'piece' ? 'pieces' : 'servings'} · ${roundMacro(compositeBatchTotals?.grams ?? 0)} g total`
                : undefined
          }
          macros={batchMacros}
        />
      )}

      {(per100gMacros || perServingMacros) && (
        <EnergySplitBar macros={(per100gMacros ?? perServingMacros)!} />
      )}

      {/* Meal Ingredients */}
      {meal && (
        <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 space-y-3">
          <h3 className="font-display text-base font-bold text-[#132A20]">
            Ingredients ({meal.items.length})
          </h3>
          {meal.items.length === 0 ? (
            <p className="text-xs text-[#527062]">No ingredients listed for this meal.</p>
          ) : (
            <div className="divide-y divide-[#EDF5EF]">
              {meal.items.map((item, idx) => {
                const linkedIng = ingredientById.get(item.ingredientId);
                return (
                  <div
                    key={`${item.ingredientId}-${idx}`}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {linkedIng ? (
                          <button
                            type="button"
                            onClick={() => onOpenIngredientDetail(linkedIng)}
                            className="text-sm font-semibold text-[#15803D] hover:underline text-left cursor-pointer"
                          >
                            {item.name}
                          </button>
                        ) : (
                          <span className="text-sm font-semibold text-[#132A20]">
                            {item.name}
                          </span>
                        )}
                        {item.isComposite && (
                          <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] border border-[#C9E5D1] text-[#0F5D40] text-[10px] font-semibold">
                            Composite
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#527062] mt-0.5 font-mono tabular-nums">
                        {item.quantity} {item.unit} ({roundMacro(item.grams)} g)
                        {item.componentSummary && item.componentSummary.length > 0 && (
                          <span className="font-sans">
                            {' '}· Made from: {item.componentSummary.join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                    {item.macros && (
                      <div className="text-xs font-mono tabular-nums text-[#476355] shrink-0">
                        <strong className="text-[#132A20]">{roundMacro(item.macros.calories)} kcal</strong>
                        {' · '}
                        <span className="text-[#15803D] font-semibold">
                          {roundMacro(item.macros.netCarbs)}g net
                        </span>
                        {' · '}
                        {roundMacro(item.macros.totalCarbs)}g carb
                        {' · '}
                        {roundMacro(item.macros.protein)}g P
                        {' · '}
                        {roundMacro(item.macros.fat)}g F
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Composite Recipe Components */}
      {ingredient?.isComposite && (
        <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 space-y-3">
          <h3 className="font-display text-base font-bold text-[#132A20]">
            Component Ingredients ({compositeComponents.length})
          </h3>
          {compositeComponents.length === 0 ? (
            <p className="text-xs text-[#527062]">
              No component ingredients recorded for this composite recipe.
            </p>
          ) : (
            <div className="divide-y divide-[#EDF5EF]">
              {compositeComponents.map((comp, idx) => {
                const linkedIng = ingredientById.get(comp.componentIngredientId);
                return (
                  <div
                    key={`${comp.componentIngredientId}-${idx}`}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {linkedIng ? (
                          <button
                            type="button"
                            onClick={() => onOpenIngredientDetail(linkedIng)}
                            className="text-sm font-semibold text-[#15803D] hover:underline text-left cursor-pointer"
                          >
                            {comp.name}
                          </button>
                        ) : (
                          <span className="text-sm font-semibold text-[#132A20]">
                            {comp.name}
                          </span>
                        )}
                        {comp.isComposite && (
                          <span className="px-1.5 py-0.5 rounded bg-[#EDF5EF] border border-[#C9E5D1] text-[#0F5D40] text-[10px] font-semibold">
                            Composite
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#527062] mt-0.5 font-mono tabular-nums">
                        {comp.category} · {comp.quantity} {comp.unit} ({roundMacro(comp.grams)} g)
                      </div>
                    </div>
                    {comp.macros && (
                      <div className="text-xs font-mono tabular-nums text-[#476355] shrink-0">
                        <strong className="text-[#132A20]">{roundMacro(comp.macros.calories)} kcal</strong>
                        {' · '}
                        <span className="text-[#15803D] font-semibold">
                          {roundMacro(comp.macros.netCarbs)}g net
                        </span>
                        {' · '}
                        {roundMacro(comp.macros.totalCarbs)}g carb
                        {' · '}
                        {roundMacro(comp.macros.protein)}g P
                        {' · '}
                        {roundMacro(comp.macros.fat)}g F
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Preparation Instructions */}
      {instructionsText && (
        <div className="bg-white rounded-3xl border border-[#E2EBE4] p-5 space-y-2.5">
          <h3 className="font-display text-base font-bold text-[#132A20]">
            Preparation Instructions
          </h3>
          <p className="text-sm text-[#354E42] whitespace-pre-line leading-relaxed">
            {instructionsText}
          </p>
        </div>
      )}
    </div>
  );
};
