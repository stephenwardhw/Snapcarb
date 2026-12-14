import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Flame,
  Plus,
  Trash2,
  Utensils,
  AlertTriangle,
  X,
} from 'lucide-react';
import { MacroRing } from './MacroRing.tsx';
import type {
  DailyLogEntry,
  Ingredient,
  MacroGoals,
  MacroTotals,
  Meal,
} from '../types.ts';
import { computeIngredientMacros, roundMacro } from '../lib/macros.ts';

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
  onDeleteLog: (id: number) => Promise<void>;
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
  onDeleteLog,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [logMode, setLogMode] = useState<'meal' | 'ingredient' | 'custom'>('meal');
  const [mealSlot, setMealSlot] = useState<string>('Lunch');
  const [selectedMealId, setSelectedMealId] = useState<number>(0);
  const [servings, setServings] = useState<string>('1');
  const [selectedIngId, setSelectedIngId] = useState<number>(0);
  const [ingQty, setIngQty] = useState<string>('100');
  const [ingUnit, setIngUnit] = useState<string>('g');
  const [customName, setCustomName] = useState('');
  const [customCals, setCustomCals] = useState('250');
  const [customProtein, setCustomProtein] = useState('20');
  const [customFat, setCustomFat] = useState('16');
  const [customTotalCarbs, setCustomTotalCarbs] = useState('4');
  const [customFiber, setCustomFiber] = useState('1');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const weekDays = useMemo(() => buildWeekStrip(selectedDate), [selectedDate]);
  const allAvailableMeals = useMemo(() => {
    const myIds = new Set(meals.map((m) => m.id));
    return [...meals, ...sharedMeals.filter((m) => !myIds.has(m.id))];
  }, [meals, sharedMeals]);

  const activeMeal = allAvailableMeals.find((m) => m.id === selectedMealId) ?? allAvailableMeals[0];
  const activeIng = ingredients.find((i) => i.id === selectedIngId) ?? ingredients[0];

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
    if (logMode === 'ingredient' && activeIng) {
      const m = computeIngredientMacros(activeIng, Number(ingQty) || 0, ingUnit);
      return {
        netCarbs: m.netCarbs,
        protein: m.protein,
        fat: m.fat,
        calories: m.calories,
      };
    }
    const tc = Math.max(0, Number(customTotalCarbs) || 0);
    const fb = Math.max(0, Math.min(tc, Number(customFiber) || 0));
    return {
      netCarbs: roundMacro(tc - fb),
      protein: roundMacro(Number(customProtein) || 0),
      fat: roundMacro(Number(customFat) || 0),
      calories: roundMacro(Number(customCals) || 0),
    };
  }, [logMode, activeMeal, servings, activeIng, ingQty, ingUnit, customTotalCarbs, customFiber, customProtein, customFat, customCals]);

  const netCarbRemaining = roundMacro(goals.netCarbsGoal - totals.netCarbs);
  const isOverCarbs = totals.netCarbs > goals.netCarbsGoal;
  const isNearCarbs = !isOverCarbs && totals.netCarbs >= goals.netCarbsGoal * 0.85;

  const statusText = isOverCarbs
    ? `Over target by ${roundMacro(totals.netCarbs - goals.netCarbsGoal)}g net carbs`
    : isNearCarbs
      ? `Almost at limit · ${netCarbRemaining}g net carbs left`
      : `Low-carb sweet spot · ${netCarbRemaining}g net carbs left`;

  const openModal = (slot: string = 'Lunch') => {
    setMealSlot(slot);
    if (!selectedMealId && allAvailableMeals.length > 0) {
      setSelectedMealId(allAvailableMeals[0].id);
    }
    if (!selectedIngId && ingredients.length > 0) {
      setSelectedIngId(ingredients[0].id);
      setIngUnit(ingredients[0].defaultUnit || 'g');
      setIngQty(ingredients[0].defaultUnit === 'g' ? '100' : '1');
    }
    setFormError(null);
    setModalOpen(true);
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
        if (!customName.trim()) throw new Error('Enter a food name.');
        await onLogMeal({
          entryName: customName.trim(),
          calories: Number(customCals) || 0,
          protein: Number(customProtein) || 0,
          fat: Number(customFat) || 0,
          totalCarbs: Number(customTotalCarbs) || 0,
          fiber: Number(customFiber) || 0,
          mealSlot,
          logDate: selectedDate,
          notes,
        });
      }
      setModalOpen(false);
      setNotes('');
      setCustomName('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to log entry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Date Strip & Primary Action */}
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

        <button
          type="button"
          onClick={() => openModal('Lunch')}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer active:scale-[0.98]"
        >
          <Plus className="w-4 h-4" />
          <span>Log Food</span>
        </button>
      </div>

      {/* Macro Budget Hero Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E2EBE4] p-6 flex flex-col items-center justify-center text-center">
          <MacroRing
            value={totals.netCarbs}
            goal={goals.netCarbsGoal}
            label="Net Carbs"
            size={164}
            strokeWidth={14}
          />
          <div className="mt-4 flex items-center justify-center gap-2 text-sm font-semibold">
            {isOverCarbs ? (
              <AlertTriangle className="w-4 h-4 text-[#EA580C] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
            )}
            <span className={isOverCarbs ? 'text-[#C2410C]' : 'text-[#15803D]'}>
              {statusText}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[#527062] tabular-nums">
            Total Carbs {totals.totalCarbs}g · Fiber {totals.fiber}g · Net {totals.netCarbs}g
          </p>
        </div>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E2EBE4] p-6 flex flex-col justify-between gap-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-xl font-bold text-[#132A20]">
                Daily Macro Balance
              </h2>
              <p className="text-xs text-[#527062] mt-0.5">
                Target mode: {goals.dietMode.charAt(0).toUpperCase() + goals.dietMode.slice(1)} Low-Carb
              </p>
            </div>
            <div className="text-right">
              <div className="font-mono text-2xl font-bold text-[#132A20] tabular-nums inline-flex items-center gap-1.5">
                <Flame className="w-5 h-5 text-[#EA580C]" />
                {totals.calories}
              </div>
              <div className="text-xs text-[#527062] tabular-nums">
                of {goals.caloriesGoal} kcal
              </div>
            </div>
          </div>

          <div className="space-y-4">
            {[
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
                color: '#15803D',
                bg: '#DCFCE7',
              },
            ].map((bar) => {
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
            Log one of your custom meals, pick a community recipe, or add an ingredient to watch your net carb ring update.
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
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#132A20] truncate">
                            {item.entryName}
                          </p>
                          <p className="text-xs text-[#527062] font-mono tabular-nums mt-0.5">
                            {item.netCarbs}g net · {item.protein}g P · {item.fat}g F · {item.calories} kcal
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteLog(item.id)}
                          aria-label={`Remove ${item.entryName}`}
                          className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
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
              </div>

              {logMode === 'meal' && (
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Select Meal
                  </label>
                  {allAvailableMeals.length === 0 ? (
                    <p className="text-xs text-[#527062] p-3 rounded-xl bg-[#F6FAF7]">
                      No saved meals yet. Switch to Ingredient or Quick Entry, or build a meal first.
                    </p>
                  ) : (
                    <select
                      value={activeMeal?.id ?? ''}
                      onChange={(e) => setSelectedMealId(Number(e.target.value))}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
                    >
                      {allAvailableMeals.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({roundMacro(m.totalNetCarbs / Math.max(0.5, m.servings))}g net carbs/serving)
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {logMode === 'ingredient' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Ingredient
                    </label>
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
                      {ingredients.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} ({i.category})
                        </option>
                      ))}
                    </select>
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
                  <div>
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
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Calories</label>
                      <input type="number" min="0" value={customCals} onChange={(e) => setCustomCals(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Protein (g)</label>
                      <input type="number" min="0" step="0.1" value={customProtein} onChange={(e) => setCustomProtein(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fat (g)</label>
                      <input type="number" min="0" step="0.1" value={customFat} onChange={(e) => setCustomFat(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Total Carbs (g)</label>
                      <input type="number" min="0" step="0.1" value={customTotalCarbs} onChange={(e) => setCustomTotalCarbs(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fiber (g)</label>
                      <input type="number" min="0" step="0.1" value={customFiber} onChange={(e) => setCustomFiber(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm tabular-nums" />
                    </div>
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
                  disabled={submitting}
                  className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Logging...' : 'Save to Daily Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
