import React, { useMemo, useState } from 'react';
import {
  ChefHat,
  CopyPlus,
  Search,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import type { Meal } from '../types.ts';
import { roundMacro } from '../lib/macros.ts';

interface CommunityViewProps {
  sharedMeals: Meal[];
  onCloneMeal: (id: number) => Promise<void>;
  onLogSharedMeal: (meal: Meal) => Promise<void>;
  onLookupCode: (code: string) => Promise<Meal | null>;
}

const FILTERS = ['All', 'Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

export const CommunityView: React.FC<CommunityViewProps> = ({
  sharedMeals,
  onCloneMeal,
  onLogSharedMeal,
  onLookupCode,
}) => {
  const [filter, setFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [shareCodeInput, setShareCodeInput] = useState('');
  const [lookupResult, setLookupResult] = useState<Meal | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  const visibleMeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sharedMeals.filter((m) => {
      if (filter !== 'All' && m.category !== filter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        m.shareCode.toLowerCase().includes(q)
      );
    });
  }, [sharedMeals, filter, search]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupResult(null);
    const code = shareCodeInput.trim().toUpperCase();
    if (!code) return;
    const found = await onLookupCode(code);
    if (!found) {
      setLookupError(`No shared meal found for code "${code}".`);
    } else {
      setLookupResult(found);
    }
  };

  const handleClone = async (id: number) => {
    setCloningId(id);
    try {
      await onCloneMeal(id);
    } finally {
      setCloningId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">
            Shared Community Meals
          </h2>
          <p className="text-sm text-[#527062]">
            Discover low-carb recipes shared by others, import by share code, or clone to customize.
          </p>
        </div>

        <form onSubmit={handleLookup} className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Enter share code (e.g. KETO-BOWL-01)"
            value={shareCodeInput}
            onChange={(e) => setShareCodeInput(e.target.value)}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white font-mono text-xs uppercase w-56"
          />
          <button
            type="submit"
            className="min-h-[44px] px-4 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Find Code
          </button>
        </form>
      </div>

      {lookupError && (
        <div className="p-3.5 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] text-sm text-[#9A3412]">
          {lookupError}
        </div>
      )}

      {lookupResult && (
        <div className="bg-white rounded-2xl border border-[#15803D] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#15803D]">
              Found via code {lookupResult.shareCode} · by {lookupResult.authorName}
            </p>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              {lookupResult.name}
            </h3>
            <p className="text-xs font-mono text-[#527062] tabular-nums">
              {roundMacro(lookupResult.totalNetCarbs / Math.max(0.5, lookupResult.servings))}g net carbs · {lookupResult.totalProtein}g P · {lookupResult.totalFat}g F
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleClone(lookupResult.id)}
              className="min-h-[42px] px-4 rounded-xl bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
            >
              Clone to My Meals
            </button>
            <button
              type="button"
              onClick={() => onLogSharedMeal(lookupResult)}
              className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#132A20] cursor-pointer"
            >
              Log Today
            </button>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-white border border-[#E2EBE4] rounded-xl overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                filter === f
                  ? 'bg-[#132A20] text-white'
                  : 'text-[#527062] hover:text-[#132A20]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search recipes or authors..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
          />
        </div>
      </div>

      {visibleMeals.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-10 text-center">
          <p className="font-display text-lg font-bold text-[#132A20]">
            No matching shared meals yet
          </p>
          <p className="text-sm text-[#527062] mt-1">
            Toggle sharing on any of your meals to feature them here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleMeals.map((meal) => {
            const perNet = roundMacro(meal.totalNetCarbs / Math.max(0.5, meal.servings));
            const perCal = Math.round(meal.totalCalories / Math.max(0.5, meal.servings));
            const hasPhoto = meal.imagePath && !failedImages[meal.id];

            return (
              <article
                key={meal.id}
                className="bg-white rounded-2xl border border-[#E2EBE4] overflow-hidden flex flex-col justify-between"
              >
                <div>
                  {hasPhoto ? (
                    <div className="aspect-[4/3] w-full overflow-hidden bg-[#EDF5EF]">
                      <img
                        src={meal.imagePath!}
                        alt={meal.name}
                        referrerPolicy="no-referrer"
                        onError={() => setFailedImages((prev) => ({ ...prev, [meal.id]: true }))}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="h-24 px-5 flex items-center justify-between bg-gradient-to-br from-[#EDF5EF] to-[#F6FAF7] border-b border-[#E2EBE4]">
                      <ChefHat className="w-7 h-7 text-[#15803D]" />
                      <span className="font-mono text-xs text-[#476355]">
                        {meal.shareCode}
                      </span>
                    </div>
                  )}

                  <div className="p-5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#527062]">
                      <span>{meal.category} · by {meal.authorName}</span>
                      {meal.isFeatured && (
                        <span className="inline-flex items-center gap-1 text-[#15803D] font-semibold">
                          <Sparkles className="w-3.5 h-3.5" /> Featured
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-lg font-bold text-[#132A20] mt-1">
                      {meal.name}
                    </h3>
                    {meal.description && (
                      <p className="text-sm text-[#476355] mt-1.5 line-clamp-2">
                        {meal.description}
                      </p>
                    )}

                    <div className="mt-3 pt-3 border-t border-[#EDF5EF] flex items-center justify-between text-xs font-mono tabular-nums">
                      <span className="font-bold text-[#15803D]">{perNet}g net carbs</span>
                      <span className="text-[#527062]">
                        {meal.totalProtein}g P · {meal.totalFat}g F · {perCal} kcal
                      </span>
                    </div>

                    <p className="mt-2 text-xs text-[#6B8779]">
                      Cloned {meal.cloneCount} time{meal.cloneCount === 1 ? '' : 's'}
                    </p>
                  </div>
                </div>

                <div className="px-5 pb-5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleClone(meal.id)}
                    disabled={cloningId === meal.id}
                    className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CopyPlus className="w-4 h-4" />
                    <span>{cloningId === meal.id ? 'Cloning...' : 'Clone Meal'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLogSharedMeal(meal)}
                    className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <UtensilsCrossed className="w-4 h-4" />
                    <span>Log Today</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
