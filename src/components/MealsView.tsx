import React, { useMemo, useState } from 'react';
import {
  Check,
  ChefHat,
  Copy,
  Edit3,
  Globe,
  Loader2,
  Lock,
  Plus,
  ScanBarcode,
  Search,
  Share2,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { Ingredient, IngredientLookupResult, Meal } from '../types.ts';
import { computeIngredientMacros, roundMacro, sumMacros } from '../lib/macros.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';

interface MealsViewProps {
  meals: Meal[];
  ingredients: Ingredient[];
  allowCommunitySharing: boolean;
  onSaveMeal: (payload: {
    id?: number;
    name: string;
    description: string;
    category: string;
    servings: number;
    isShared: boolean;
    items: { ingredientId: number; quantity: number; unit: string }[];
  }) => Promise<void>;
  onDeleteMeal: (id: number) => Promise<void>;
  onToggleShare: (id: number, isShared: boolean) => Promise<void>;
  onLogMealToday: (meal: Meal) => Promise<void>;
  onCreateIngredient: (payload: {
    name: string;
    category: string;
    defaultUnit: string;
    gramsPerUnit: number;
    caloriesPer100g: number;
    proteinPer100g: number;
    fatPer100g: number;
    totalCarbsPer100g: number;
    fiberPer100g: number;
  }) => Promise<Ingredient>;
  onLookupIngredient: (query: string) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string) => Promise<IngredientLookupResult>;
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
  onLogMealToday,
  onCreateIngredient,
  onLookupIngredient,
  onLookupBarcode,
}) => {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>('Lunch');
  const [servings, setServings] = useState<string>('1');
  const [isShared, setIsShared] = useState(false);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [ingSearch, setIngSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Custom ingredient modal
  const [customIngOpen, setCustomIngOpen] = useState(false);
  const [ciName, setCiName] = useState('');
  const [ciCat, setCiCat] = useState('Protein');
  const [ciUnit, setCiUnit] = useState('g');
  const [ciGramsPerUnit, setCiGramsPerUnit] = useState('1');
  const [ciCals, setCiCals] = useState('150');
  const [ciProtein, setCiProtein] = useState('20');
  const [ciFat, setCiFat] = useState('8');
  const [ciCarbs, setCiCarbs] = useState('2');
  const [ciFiber, setCiFiber] = useState('0');
  const [ciLookingUp, setCiLookingUp] = useState(false);
  const [ciSaving, setCiSaving] = useState(false);
  const [ciLookupNote, setCiLookupNote] = useState<string | null>(null);
  const [ciError, setCiError] = useState<string | null>(null);
  const [barcodeOpen, setBarcodeOpen] = useState(false);

  const filteredIngredients = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    return q
      ? ingredients.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q)
        )
      : ingredients;
  }, [ingredients, ingSearch]);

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

  const applyLookupToCustomIng = (result: IngredientLookupResult) => {
    setCiName(result.matchedName);
    setCiCat(result.category);
    setCiUnit(result.defaultUnit);
    setCiGramsPerUnit(String(result.gramsPerUnit));
    setCiCals(String(result.caloriesPer100g));
    setCiProtein(String(result.proteinPer100g));
    setCiFat(String(result.fatPer100g));
    setCiCarbs(String(result.totalCarbsPer100g));
    setCiFiber(String(result.fiberPer100g));
    setCiLookupNote(
      `Matched "${result.matchedName}" (${result.netCarbsPer100g}g net carbs / 100g via ${result.source})`
    );
  };

  const handleLookupCustomIng = async () => {
    const query = ciName.trim();
    if (query.length < 2) {
      setCiError('Enter an ingredient name first (at least 2 characters).');
      return;
    }
    setCiError(null);
    setCiLookupNote(null);
    setCiLookingUp(true);
    try {
      const result = await onLookupIngredient(query);
      applyLookupToCustomIng(result);
    } catch (err) {
      setCiError(err instanceof Error ? err.message : 'Unable to look up nutrition values.');
    } finally {
      setCiLookingUp(false);
    }
  };

  const handleBarcodeDetected = async (code: string) => {
    setCiError(null);
    setCiLookupNote(null);
    setCustomIngOpen(true);
    const result = await onLookupBarcode(code);
    applyLookupToCustomIng(result);
  };

  const handleCreateCustomIng = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ciName.trim()) return;
    setCiError(null);
    setCiSaving(true);
    try {
      const created = await onCreateIngredient({
        name: ciName.trim(),
        category: ciCat,
        defaultUnit: ciUnit,
        gramsPerUnit: Number(ciGramsPerUnit) || 1,
        caloriesPer100g: Number(ciCals) || 0,
        proteinPer100g: Number(ciProtein) || 0,
        fatPer100g: Number(ciFat) || 0,
        totalCarbsPer100g: Number(ciCarbs) || 0,
        fiberPer100g: Number(ciFiber) || 0,
      });
      addIngredientToDraft(created);
      setCiName('');
      setCiLookupNote(null);
      setCustomIngOpen(false);
    } catch (err) {
      setCiError(err instanceof Error ? err.message : 'Unable to save custom ingredient.');
    } finally {
      setCiSaving(false);
    }
  };

  const copyShareCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1800);
  };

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
                          <p className="text-sm font-semibold text-[#132A20]">
                            {it.ingredient.name}
                          </p>
                          <p className="text-xs font-mono text-[#527062] tabular-nums">
                            {m.netCarbs}g net carbs · {m.protein}g P · {m.fat}g F · {m.calories} kcal ({m.grams}g)
                          </p>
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
                            <option value="piece">piece</option>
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

          {/* Right: Ingredient Catalog Picker */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E2EBE4] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#132A20]">
                Ingredient Pantry
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCiError(null);
                    setCiLookupNote(null);
                    setBarcodeOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-lg border border-[#A7D7B8] bg-white hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  <span>Scan Barcode</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCiError(null);
                    setCiLookupNote(null);
                    setCustomIngOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-[#EDF5EF] hover:bg-[#DCFCE7] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Custom Food</span>
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search avocado, salmon, chia..."
                value={ingSearch}
                onChange={(e) => setIngSearch(e.target.value)}
                className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#D4E2D7] text-sm"
              />
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-[#EDF5EF] pr-1">
              {filteredIngredients.map((ing) => {
                const net100 = roundMacro(Math.max(0, ing.totalCarbsPer100g - ing.fiberPer100g));
                return (
                  <button
                    key={ing.id}
                    type="button"
                    onClick={() => addIngredientToDraft(ing)}
                    className="w-full py-2.5 px-2 text-left flex items-center justify-between gap-3 hover:bg-[#F6FAF7] rounded-xl transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#132A20] truncate">{ing.name}</p>
                      <p className="text-xs text-[#527062] font-mono tabular-nums">
                        {ing.category} · {net100}g net / 100g · {ing.caloriesPer100g} kcal
                      </p>
                    </div>
                    <span className="min-h-[36px] min-w-[36px] rounded-lg bg-[#EDF5EF] text-[#15803D] flex items-center justify-center shrink-0">
                      <Plus className="w-4 h-4" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </form>

        {/* Custom Ingredient Modal */}
        {customIngOpen && (
          <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white w-full max-w-md rounded-3xl border border-[#E2EBE4] p-6">
              <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
                <h3 className="font-display text-lg font-bold text-[#132A20]">
                  New Custom Ingredient (per 100g)
                </h3>
                <button
                  type="button"
                  onClick={() => setCustomIngOpen(false)}
                  className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#527062] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateCustomIng} className="mt-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#476355]">Name</label>
                    <button
                      type="button"
                      onClick={() => setBarcodeOpen(true)}
                      className="text-xs font-semibold text-[#15803D] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ScanBarcode className="w-3.5 h-3.5" />
                      <span>Scan Barcode</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      value={ciName}
                      onChange={(e) => setCiName(e.target.value)}
                      placeholder="e.g. Macadamia Nuts"
                      className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] text-sm"
                    />
                    <button
                      type="button"
                      onClick={handleLookupCustomIng}
                      disabled={ciLookingUp || !ciName.trim()}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#EDF5EF] hover:bg-[#DCFCE7] border border-[#A7D7B8] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55"
                    >
                      {ciLookingUp ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Looking up...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Look Up Macros</span>
                        </>
                      )}
                    </button>
                  </div>
                  {ciLookupNote && (
                    <p className="mt-1.5 text-[11px] font-medium text-[#15803D]">
                      {ciLookupNote}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">Category</label>
                    <input type="text" value={ciCat} onChange={(e) => setCiCat(e.target.value)} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">Default Unit</label>
                    <select value={ciUnit} onChange={(e) => setCiUnit(e.target.value)} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm">
                      <option value="g">g</option>
                      <option value="oz">oz</option>
                      <option value="tbsp">tbsp</option>
                      <option value="cup">cup</option>
                      <option value="piece">piece</option>
                    </select>
                  </div>
                </div>
                {ciUnit !== 'g' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Grams per {ciUnit}
                    </label>
                    <input type="number" step="any" min="0.1" value={ciGramsPerUnit} onChange={(e) => setCiGramsPerUnit(e.target.value)} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm" />
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#476355] mb-1">kcal/100g</label>
                    <input type="number" step="any" min="0" value={ciCals} onChange={(e) => setCiCals(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#476355] mb-1">Protein/100g</label>
                    <input type="number" step="any" min="0" value={ciProtein} onChange={(e) => setCiProtein(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fat/100g</label>
                    <input type="number" step="any" min="0" value={ciFat} onChange={(e) => setCiFat(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#476355] mb-1">Carbs/100g</label>
                    <input type="number" step="any" min="0" value={ciCarbs} onChange={(e) => setCiCarbs(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#476355] mb-1">Fiber/100g</label>
                    <input type="number" step="any" min="0" value={ciFiber} onChange={(e) => setCiFiber(e.target.value)} className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#D4E2D7] font-mono text-sm" />
                  </div>
                  <div className="flex flex-col justify-end">
                    <div className="min-h-[40px] px-2.5 rounded-lg bg-[#EDF5EF] flex flex-col justify-center">
                      <span className="text-[10px] font-semibold text-[#527062] leading-none">Net/100g</span>
                      <span className="font-mono text-xs font-bold text-[#15803D] tabular-nums mt-0.5">
                        {roundMacro(Math.max(0, (Number(ciCarbs) || 0) - (Number(ciFiber) || 0)))}g
                      </span>
                    </div>
                  </div>
                </div>
                {ciError && (
                  <p role="alert" className="text-xs font-medium text-[#DC2626]">
                    {ciError}
                  </p>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setCustomIngOpen(false)} className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D7] text-sm font-semibold text-[#476355] cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" disabled={ciSaving || ciLookingUp} className="min-h-[42px] px-4 rounded-xl bg-[#15803D] text-white text-sm font-semibold cursor-pointer disabled:opacity-60">
                    {ciSaving ? 'Saving...' : 'Save & Add'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        <BarcodeScannerModal
          open={barcodeOpen}
          onClose={() => setBarcodeOpen(false)}
          onDetected={handleBarcodeDetected}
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
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {meals.map((meal) => {
            const perServingNet = roundMacro(meal.totalNetCarbs / Math.max(0.5, meal.servings));
            const perServingCal = Math.round(meal.totalCalories / Math.max(0.5, meal.servings));
            return (
              <div
                key={meal.id}
                className="bg-white rounded-2xl border border-[#E2EBE4] p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-lg font-bold text-[#132A20]">
                        {meal.name}
                      </h3>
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
                      {meal.items.map((it) => `${it.name} (${it.quantity} ${it.unit})`).join(' · ')}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EDF5EF]">
                  <button
                    type="button"
                    onClick={() => onLogMealToday(meal)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UtensilsCrossed className="w-3.5 h-3.5" />
                    <span>Log Today</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {allowCommunitySharing && (
                      <button
                        type="button"
                        onClick={() => onToggleShare(meal.id, !meal.isShared)}
                        className="min-h-[40px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#E5EFE8] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {meal.isShared ? (
                          <>
                            <Globe className="w-3.5 h-3.5 text-[#15803D]" />
                            <span>Shared</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5 text-[#527062]" />
                            <span>Share</span>
                          </>
                        )}
                      </button>
                    )}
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
    </div>
  );
};
