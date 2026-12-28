import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, RotateCcw, Scale, X } from 'lucide-react';
import {
  MEASUREMENT_UNIT_OPTIONS,
  computeIngredientMacros,
  computeMealMacrosForQuantity,
  formatUnitLabel,
  normalizeQuantityUnit,
  roundMacro,
} from '../lib/macros.ts';
import type { Ingredient, Meal, UserServingPreference } from '../types.ts';

const MEAL_SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'] as const;

interface LogServingModalProps {
  open: boolean;
  mode: 'log' | 'serving';
  meal?: Meal;
  ingredient?: Ingredient;
  preference?: UserServingPreference;
  defaultDate: string;
  onClose: () => void;
  onSavePreference: (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity: number;
    unit: string;
  }) => Promise<void>;
  onResetPreference: (target: { mealId?: number; ingredientId?: number }) => Promise<void>;
  onLogCustom: (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity: number;
    unit: string;
    mealSlot: string;
    logDate: string;
    notes?: string;
  }) => Promise<void>;
}

export const LogServingModal: React.FC<LogServingModalProps> = ({
  open,
  mode,
  meal,
  ingredient,
  preference,
  defaultDate,
  onClose,
  onSavePreference,
  onResetPreference,
  onLogCustom,
}) => {
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('serving');
  const [mealSlot, setMealSlot] = useState<string>('Lunch');
  const [logDate, setLogDate] = useState(defaultDate);
  const [notes, setNotes] = useState('');
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mealTotalGrams = useMemo(() => {
    if (!meal) return 0;
    return roundMacro(
      meal.items.reduce(
        (sum, it) => sum + (Number(it.grams) || Number(it.macros?.grams) || 0),
        0
      )
    );
  }, [meal]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotes('');
    setSaveAsDefault(false);
    setLogDate(defaultDate);

    if (preference) {
      setQuantity(String(preference.quantity));
      setUnit(normalizeQuantityUnit(preference.unit) ?? 'g');
    } else if (meal) {
      setQuantity('1');
      setUnit('serving');
    } else if (ingredient) {
      const defUnit = normalizeQuantityUnit(ingredient.defaultUnit) ?? 'g';
      setUnit(defUnit);
      setQuantity(defUnit === 'g' ? '100' : '1');
    }

    if (meal && ['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(meal.category)) {
      setMealSlot(meal.category);
    } else {
      setMealSlot('Snack');
    }
  }, [open, meal, ingredient, preference, defaultDate, mode]);

  const parsedQty = Number(quantity);
  const validQty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 0;

  const previewMacros = useMemo(() => {
    if (validQty <= 0) return null;
    if (meal) {
      return computeMealMacrosForQuantity(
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
        validQty,
        unit
      );
    }
    if (ingredient) {
      return computeIngredientMacros(ingredient, validQty, unit);
    }
    return null;
  }, [meal, mealTotalGrams, ingredient, validQty, unit]);

  if (!open || (!meal && !ingredient)) return null;

  const itemName = meal?.name ?? ingredient?.name ?? '';
  const targetRef = meal ? { mealId: meal.id } : { ingredientId: ingredient!.id };
  const isWeightOrVolume = unit !== 'serving' && unit !== 'piece';
  const mealHasNoWeight = Boolean(meal && mealTotalGrams <= 0);
  const disabledUnitError =
    mealHasNoWeight && isWeightOrVolume
      ? 'This meal has no weighted ingredients, so choose servings instead of weight or volume.'
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validQty <= 0 || validQty > 50000) {
      setError('Enter a serving quantity between 0.01 and 50,000.');
      return;
    }
    if (disabledUnitError) {
      setError(disabledUnitError);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (mode === 'serving') {
        await onSavePreference({ ...targetRef, quantity: validQty, unit });
        onClose();
        return;
      }

      if (saveAsDefault) {
        await onSavePreference({ ...targetRef, quantity: validQty, unit });
      }
      await onLogCustom({
        ...targetRef,
        quantity: validQty,
        unit,
        mealSlot,
        logDate,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete request.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    setError(null);
    try {
      await onResetPreference(targetRef);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset serving size.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#132A20]/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl w-full max-w-md max-h-[92vh] overflow-y-auto border border-[#E2EBE4] shadow-xl">
        <div className="sticky top-0 bg-white border-b border-[#EDF5EF] px-5 py-4 flex items-center justify-between z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[#132A20] truncate">
                {mode === 'serving' ? 'My Serving Size' : 'Log Custom Serving'}
              </h2>
              <p className="text-xs text-[#527062] truncate">{itemName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close serving dialog"
            className="min-h-[36px] min-w-[36px] rounded-full hover:bg-[#F6FAF7] flex items-center justify-center text-[#527062] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {mode === 'serving' && (
            <p className="text-xs text-[#527062] leading-relaxed">
              This personal serving size only applies to your account and does not change the shared{' '}
              {meal ? 'meal' : 'ingredient'}. Clicking <strong>Log 1 Serving</strong> will use it automatically.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#476355] mb-1">
                Quantity
              </label>
              <input
                type="number"
                min={0.01}
                max={50000}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-sm font-mono tabular-nums text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#476355] mb-1">
                Unit
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-sm text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D] cursor-pointer"
              >
                {MEASUREMENT_UNIT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Calculated Macros */}
          <div className="rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#132A20]">
                Calculated Macros
              </span>
              {previewMacros && (
                <span className="font-mono tabular-nums text-[#527062]">
                  {validQty} {formatUnitLabel(unit, validQty)}
                  {previewMacros.grams > 0 ? ` (~${previewMacros.grams} g)` : ''}
                </span>
              )}
            </div>

            {disabledUnitError ? (
              <p className="text-xs text-[#B91C1C]">{disabledUnitError}</p>
            ) : previewMacros ? (
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                <div className="bg-white rounded-lg border border-[#E2EBE4] px-2.5 py-2">
                  <div className="text-[10px] font-sans text-[#527062]">Calories</div>
                  <div className="font-bold text-[#132A20]">{previewMacros.calories} kcal</div>
                </div>
                <div className="bg-[#EDF5EF] rounded-lg border border-[#C9E5D1] px-2.5 py-2">
                  <div className="text-[10px] font-sans text-[#0F5D40] font-semibold">Net Carbs</div>
                  <div className="font-bold text-[#15803D]">{previewMacros.netCarbs} g</div>
                </div>
                <div className="bg-white rounded-lg border border-[#E2EBE4] px-2.5 py-2">
                  <div className="text-[10px] font-sans text-[#527062]">Total Carbs</div>
                  <div className="font-bold text-[#132A20]">{previewMacros.totalCarbs} g</div>
                </div>
                <div className="bg-white rounded-lg border border-[#E2EBE4] px-2.5 py-2">
                  <div className="text-[10px] font-sans text-[#527062]">Fiber</div>
                  <div className="font-bold text-[#132A20]">{previewMacros.fiber} g</div>
                </div>
                <div className="bg-[#F5F3FF] rounded-lg border border-[#DDD6FE] px-2.5 py-2">
                  <div className="text-[10px] font-sans text-[#5B21B6]">Protein</div>
                  <div className="font-bold text-[#7C3AED]">{previewMacros.protein} g</div>
                </div>
                <div className="bg-[#FFFBEB] rounded-lg border border-[#FDE68A] px-2.5 py-2">
                  <div className="text-[10px] font-sans text-[#92400E]">Fat</div>
                  <div className="font-bold text-[#B45309]">{previewMacros.fat} g</div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#527062]">Enter a quantity greater than 0 to preview macros.</p>
            )}
          </div>

          {mode === 'log' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Meal Slot
                  </label>
                  <select
                    value={mealSlot}
                    onChange={(e) => setMealSlot(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-xs font-semibold text-[#132A20] cursor-pointer"
                  >
                    {MEAL_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={logDate}
                    onChange={(e) => setLogDate(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-xs font-mono text-[#132A20]"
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
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-xs text-[#132A20]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#476355] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveAsDefault}
                  onChange={(e) => setSaveAsDefault(e.target.checked)}
                  className="w-4 h-4 accent-[#15803D]"
                />
                <span>Save as my default serving size for this {meal ? 'meal' : 'ingredient'}</span>
              </label>
            </>
          )}

          {error && (
            <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C]">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EDF5EF]">
            <div>
              {mode === 'serving' && preference && (
                <button
                  type="button"
                  disabled={resetting || busy}
                  onClick={handleReset}
                  className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] hover:bg-[#F6FAF7] text-xs font-semibold text-[#527062] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55"
                >
                  {resetting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  <span>Reset</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || resetting || Boolean(disabledUnitError)}
                className="min-h-[40px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {mode === 'serving' ? 'Save My Serving' : `Log to ${mealSlot}`}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
