import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  ChefHat,
  CopyPlus,
  Search,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import type { Meal, QuickItem } from '../types.ts';
import { roundMacro } from '../lib/macros.ts';

interface CommunityViewProps {
  sharedMeals: Meal[];
  sharedQuickItems: QuickItem[];
  onCloneMeal: (id: number) => Promise<void>;
  onLogSharedMeal: (meal: Meal) => Promise<void>;
  onLookupCode: (code: string) => Promise<Meal | null>;
  onCloneQuickItem: (id: number) => Promise<void>;
  onLogSharedQuickItem: (item: QuickItem) => Promise<void>;
  onLookupQuickCode: (code: string) => Promise<QuickItem | null>;
}

const FILTERS = ['All', 'Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

export const CommunityView: React.FC<CommunityViewProps> = ({
  sharedMeals,
  sharedQuickItems,
  onCloneMeal,
  onLogSharedMeal,
  onLookupCode,
  onCloneQuickItem,
  onLogSharedQuickItem,
  onLookupQuickCode,
}) => {
  const [communityTab, setCommunityTab] = useState<'meals' | 'quick'>('meals');
  const [filter, setFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [shareCodeInput, setShareCodeInput] = useState('');
  const [lookupResult, setLookupResult] = useState<Meal | null>(null);
  const [lookupQuickResult, setLookupQuickResult] = useState<QuickItem | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<number | null>(null);
  const [cloningQuickId, setCloningQuickId] = useState<number | null>(null);
  const [clonedNotice, setClonedNotice] = useState<string | null>(null);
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

  const visibleQuickItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sharedQuickItems;
    return sharedQuickItems.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.authorName ?? '').toLowerCase().includes(q) ||
        (item.shareCode ?? '').toLowerCase().includes(q) ||
        item.servingNote.toLowerCase().includes(q)
    );
  }, [sharedQuickItems, search]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupResult(null);
    setLookupQuickResult(null);
    const code = shareCodeInput.trim().toUpperCase();
    if (!code) return;

    if (code.startsWith('QI-')) {
      const qi = await onLookupQuickCode(code);
      if (qi) {
        setLookupQuickResult(qi);
        setCommunityTab('quick');
        return;
      }
    }

    const foundMeal = await onLookupCode(code);
    if (foundMeal) {
      setLookupResult(foundMeal);
      setCommunityTab('meals');
      return;
    }

    const foundQuick = await onLookupQuickCode(code);
    if (foundQuick) {
      setLookupQuickResult(foundQuick);
      setCommunityTab('quick');
      return;
    }

    setLookupError(`No shared meal or quick entry found for code "${code}".`);
  };

  const handleClone = async (id: number) => {
    setCloningId(id);
    try {
      await onCloneMeal(id);
    } finally {
      setCloningId(null);
    }
  };

  const handleCloneQuick = async (item: QuickItem) => {
    setCloningQuickId(item.id);
    setClonedNotice(null);
    try {
      await onCloneQuickItem(item.id);
      setClonedNotice(`Saved "${item.name}" to your Quick Items list.`);
      setTimeout(() => setClonedNotice(null), 4000);
    } finally {
      setCloningQuickId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">
            Community Library
          </h2>
          <p className="text-sm text-[#527062]">
            Discover shared low-carb recipes and quick entries, import by share code, or clone to your account.
          </p>
        </div>

        <form onSubmit={handleLookup} className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Share code (KETO-BOWL-01 or QI-...)"
            value={shareCodeInput}
            onChange={(e) => setShareCodeInput(e.target.value)}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] bg-white font-mono text-xs uppercase w-64"
          />
          <button
            type="submit"
            className="min-h-[44px] px-4 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Find Code
          </button>
        </form>
      </div>

      {/* Shared Meals vs Shared Quick Entries Switcher */}
      <div className="inline-flex items-center gap-1 p-1 bg-white border border-[#E2EBE4] rounded-xl">
        <button
          type="button"
          onClick={() => setCommunityTab('meals')}
          className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            communityTab === 'meals'
              ? 'bg-[#132A20] text-white'
              : 'text-[#527062] hover:text-[#132A20]'
          }`}
        >
          <ChefHat className="w-4 h-4" />
          <span>Shared Meals ({sharedMeals.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setCommunityTab('quick')}
          className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            communityTab === 'quick'
              ? 'bg-[#132A20] text-white'
              : 'text-[#527062] hover:text-[#132A20]'
          }`}
        >
          <BookmarkCheck className="w-4 h-4" />
          <span>Shared Quick Entries ({sharedQuickItems.length})</span>
        </button>
      </div>

      {clonedNotice && (
        <div className="p-3.5 rounded-xl bg-[#EDF5EF] border border-[#86EFAC] text-sm font-medium text-[#166534]">
          {clonedNotice}
        </div>
      )}

      {lookupError && (
        <div className="p-3.5 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] text-sm text-[#9A3412]">
          {lookupError}
        </div>
      )}

      {lookupResult && (
        <div className="bg-white rounded-2xl border border-[#15803D] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#15803D]">
              Found Meal via code {lookupResult.shareCode} · by {lookupResult.authorName}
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

      {lookupQuickResult && (
        <div className="bg-white rounded-2xl border border-[#15803D] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#15803D]">
              Found Quick Entry via code {lookupQuickResult.shareCode} · by {lookupQuickResult.authorName || 'Member'}
            </p>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              {lookupQuickResult.name}{' '}
              <span className="text-xs font-normal text-[#527062]">
                ({lookupQuickResult.servingNote})
              </span>
            </h3>
            <p className="text-xs font-mono text-[#527062] tabular-nums">
              {lookupQuickResult.netCarbs}g net carbs · {lookupQuickResult.protein}g P · {lookupQuickResult.fat}g F · {lookupQuickResult.calories} kcal
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleCloneQuick(lookupQuickResult)}
              className="min-h-[42px] px-4 rounded-xl bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
            >
              Save to Quick Items
            </button>
            <button
              type="button"
              onClick={() => onLogSharedQuickItem(lookupQuickResult)}
              className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#132A20] cursor-pointer"
            >
              Log Today
            </button>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {communityTab === 'meals' ? (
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
        ) : (
          <p className="text-xs text-[#527062]">
            Reusable snacks, drinks, and packaged nutrition scans shared by members.
          </p>
        )}

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={
              communityTab === 'meals'
                ? 'Search recipes or authors...'
                : 'Search quick entries or authors...'
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
          />
        </div>
      </div>

      {communityTab === 'meals' ? (
        visibleMeals.length === 0 ? (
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
        )
      ) : visibleQuickItems.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-10 text-center">
          <p className="font-display text-lg font-bold text-[#132A20]">
            No matching shared quick entries yet
          </p>
          <p className="text-sm text-[#527062] mt-1">
            Open Quick Items on the Today tab and toggle Share on any item to publish it here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleQuickItems.map((item) => (
            <article
              key={item.id}
              className="bg-white rounded-2xl border border-[#E2EBE4] p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#527062]">
                  <span>by {item.authorName || 'Member'}</span>
                  {item.shareCode && (
                    <span className="font-mono text-[#476355]">{item.shareCode}</span>
                  )}
                </div>
                <h3 className="font-display text-lg font-bold text-[#132A20] mt-1">
                  {item.name}
                </h3>
                <p className="text-xs text-[#527062] mt-0.5">
                  Serving: {item.servingNote}
                </p>

                <div className="mt-3 pt-3 border-t border-[#EDF5EF] flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="font-bold text-[#15803D]">{item.netCarbs}g net carbs</span>
                  <span className="text-[#527062]">
                    {item.protein}g P · {item.fat}g F · {Math.round(item.calories)} kcal
                  </span>
                </div>

                <p className="mt-2 text-xs text-[#6B8779]">
                  Saved {item.cloneCount ?? 0} time{(item.cloneCount ?? 0) === 1 ? '' : 's'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCloneQuick(item)}
                  disabled={cloningQuickId === item.id}
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CopyPlus className="w-4 h-4" />
                  <span>{cloningQuickId === item.id ? 'Saving...' : 'Save to Mine'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLogSharedQuickItem(item)}
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>Log Today</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
