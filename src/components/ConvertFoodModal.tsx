import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, ChefHat, Layers, Loader2, Utensils, X } from 'lucide-react';
import type {
  ConvertFoodResult,
  ConvertTargetType,
  Ingredient,
  Meal,
} from '../types.ts';

const MEAL_CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;

const INGREDIENT_CATEGORIES = [
  'Protein',
  'Vegetables',
  'Fats & Oils',
  'Dairy',
  'Nuts & Seeds',
  'Low-Carb Swaps',
  'Packaged / Quick',
  'Snacks',
  'Beverages',
] as const;

interface ConvertFoodModalProps {
  open: boolean;
  meal?: Meal;
  ingredient?: Ingredient;
  onClose: () => void;
  onConvert: (payload: {
    sourceType: 'meal' | 'ingredient';
    sourceId: number;
    targetType: ConvertTargetType;
    category: string;
    keepOriginal: boolean;
  }) => Promise<ConvertFoodResult>;
  onConverted?: (result: ConvertFoodResult) => void;
}

interface TargetOption {
  value: ConvertTargetType;
  label: string;
  description: string;
  icon: typeof ChefHat;
}

export const ConvertFoodModal: React.FC<ConvertFoodModalProps> = ({
  open,
  meal,
  ingredient,
  onClose,
  onConvert,
  onConverted,
}) => {
  const sourceType: 'meal' | 'ingredient' = meal ? 'meal' : 'ingredient';
  const sourceKind: ConvertTargetType = meal
    ? 'meal'
    : ingredient?.isComposite
      ? 'composite'
      : 'ingredient';

  const options = useMemo<TargetOption[]>(() => {
    if (sourceKind === 'meal') {
      return [
        {
          value: 'composite',
          label: 'Composite Ingredient',
          description:
            'Moves all ingredients, servings, and instructions so you can reuse this recipe inside other meals.',
          icon: Layers,
        },
        {
          value: 'ingredient',
          label: 'Single Ingredient',
          description:
            'Flattens this meal into a standalone ingredient using its calculated per-100g macros.',
          icon: Utensils,
        },
      ];
    }
    if (sourceKind === 'composite') {
      return [
        {
          value: 'meal',
          label: 'Meal Recipe',
          description:
            'Moves all component ingredients, servings, and instructions into My Meals.',
          icon: ChefHat,
        },
        {
          value: 'ingredient',
          label: 'Single Ingredient',
          description:
            'Flattens to a standalone per-100g ingredient. Existing meal links, favorites, and logs stay intact.',
          icon: Utensils,
        },
      ];
    }
    return [
      {
        value: 'composite',
        label: 'Composite Ingredient',
        description:
          'Converts this item into a composite recipe so you can add component ingredients to it.',
        icon: Layers,
      },
      {
        value: 'meal',
        label: 'Meal Recipe',
        description:
          'Creates a 1-item meal referencing this ingredient. The base ingredient stays in your list.',
        icon: ChefHat,
      },
    ];
  }, [sourceKind]);

  const [targetType, setTargetType] = useState<ConvertTargetType>(options[0].value);
  const [category, setCategory] = useState<string>('Packaged / Quick');
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const defaultTarget = options[0].value;
    setTargetType(defaultTarget);
    setKeepOriginal(sourceKind === 'ingredient' && defaultTarget === 'meal');
    setCategory(defaultTarget === 'meal' ? 'Lunch' : ingredient?.category || 'Packaged / Quick');
    setError(null);
  }, [open, sourceKind, options, ingredient?.category]);

  useEffect(() => {
    if (!open) return;
    if (targetType === 'meal') {
      setCategory((prev) =>
        (MEAL_CATEGORIES as readonly string[]).includes(prev) ? prev : 'Lunch'
      );
      if (sourceKind === 'ingredient') {
        setKeepOriginal(true);
      }
    } else {
      setCategory((prev) =>
        (INGREDIENT_CATEGORIES as readonly string[]).includes(prev)
          ? prev
          : ingredient?.category || 'Packaged / Quick'
      );
    }
  }, [targetType, open, sourceKind, ingredient?.category]);

  if (!open || (!meal && !ingredient)) return null;

  const itemName = meal?.name ?? ingredient?.name ?? '';
  const mustKeepSource = sourceKind === 'ingredient' && targetType === 'meal';
  const categoryList = targetType === 'meal' ? MEAL_CATEGORIES : INGREDIENT_CATEGORIES;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await onConvert({
        sourceType,
        sourceId: meal ? meal.id : ingredient!.id,
        targetType,
        category,
        keepOriginal: mustKeepSource ? true : keepOriginal,
      });
      onConverted?.(result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to convert item.');
    } finally {
      setBusy(false);
    }
  };

  const currentTypeLabel =
    sourceKind === 'meal'
      ? 'Meal'
      : sourceKind === 'composite'
        ? 'Composite Ingredient'
        : 'Single Ingredient';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="convert-food-title"
    >
      <div className="bg-white rounded-3xl border border-[#E2EBE4] shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4 border-b border-[#EDF5EF]">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] mb-1">
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Move / Convert Item</span>
            </div>
            <h3
              id="convert-food-title"
              className="font-display text-lg font-bold text-[#132A20] truncate"
            >
              {itemName}
            </h3>
            <p className="text-xs text-[#527062] mt-0.5">
              Currently saved as a <strong className="text-[#132A20]">{currentTypeLabel}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close convert dialog"
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-[#476355]">
              Convert To
            </label>
            <div className="space-y-2">
              {options.map((opt) => {
                const Icon = opt.icon;
                const selected = targetType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setTargetType(opt.value);
                      setError(null);
                    }}
                    className={`w-full text-left p-3.5 rounded-2xl border transition-colors flex items-start gap-3 cursor-pointer ${
                      selected
                        ? 'border-[#15803D] bg-[#EDF5EF]'
                        : 'border-[#E2EBE4] bg-[#F6FAF7] hover:bg-white'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        selected
                          ? 'bg-[#15803D] text-white'
                          : 'bg-white border border-[#D4E2D7] text-[#476355]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#132A20]">{opt.label}</div>
                      <p className="text-xs text-[#527062] mt-0.5 leading-relaxed">
                        {opt.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="convert-category"
              className="block text-xs font-semibold text-[#476355] mb-1.5"
            >
              {targetType === 'meal' ? 'Meal Category' : 'Ingredient Category'}
            </label>
            <select
              id="convert-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm text-[#132A20]"
            >
              {categoryList.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <label
            className={`flex items-start gap-3 p-3.5 rounded-2xl border ${
              mustKeepSource
                ? 'bg-[#F6FAF7] border-[#E2EBE4] opacity-80 cursor-not-allowed'
                : 'bg-[#F6FAF7] border-[#E2EBE4] cursor-pointer'
            }`}
          >
            <input
              type="checkbox"
              checked={mustKeepSource ? true : keepOriginal}
              disabled={mustKeepSource}
              onChange={(e) => setKeepOriginal(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#15803D]"
            />
            <div className="text-xs">
              <span className="font-semibold text-[#132A20] block">
                Keep original {currentTypeLabel.toLowerCase()}
              </span>
              <span className="text-[#527062] block mt-0.5">
                {mustKeepSource
                  ? 'Required because the new meal references this base ingredient.'
                  : sourceKind === 'meal'
                    ? 'Leave unchecked to move it (removes the original meal and transfers your logs & serving preference).'
                    : targetType === 'meal'
                      ? 'Leave unchecked to move it (removes the composite ingredient if nothing else uses it).'
                      : 'Leave unchecked to convert this item in place (preserves all meal links, favorites, and logs).'}
              </span>
            </div>
          </label>

          {meal?.imagePath && !keepOriginal && (
            <p className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-3.5 py-2.5">
              Note: Ingredients do not store meal photos, so the photo will not transfer when moving this meal.
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D7] text-xs font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {mustKeepSource || keepOriginal ? 'Create Copy' : 'Move & Convert'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
