import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { MEASUREMENT_UNIT_OPTIONS } from '../lib/macros.ts';
import type {
  ExternalRecipeSearchResult,
  ImportedRecipeDraft,
  ImportedRecipeIngredientDraft,
  Ingredient,
  Meal,
} from '../types.ts';

const MEAL_CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'] as const;
const ING_CATEGORIES = [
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

interface ExternalRecipeImportModalProps {
  open: boolean;
  initialQuery?: string;
  allowCommunitySharing: boolean;
  onClose: () => void;
  onSearchExternal: (
    query: string,
    signal?: AbortSignal
  ) => Promise<{ results: ExternalRecipeSearchResult[] }>;
  onParseExternal: (
    payload: { url?: string; rawText?: string },
    signal?: AbortSignal
  ) => Promise<ImportedRecipeDraft>;
  onCommitImport: (payload: {
    saveAs: 'meal' | 'composite';
    name: string;
    description: string;
    category: string;
    servings: number;
    instructions: string;
    imageDataUrl: string | null;
    isShared: boolean;
    ingredients: ImportedRecipeIngredientDraft[];
  }) => Promise<{ saveAs: 'meal' | 'composite'; meal?: Meal; ingredient?: Ingredient; createdIngredientCount: number }>;
  onImported: (result: {
    saveAs: 'meal' | 'composite';
    meal?: Meal;
    ingredient?: Ingredient;
    createdIngredientCount: number;
  }) => void;
}

export const ExternalRecipeImportModal: React.FC<ExternalRecipeImportModalProps> = ({
  open,
  initialQuery = '',
  allowCommunitySharing,
  onClose,
  onSearchExternal,
  onParseExternal,
  onCommitImport,
  onImported,
}) => {
  const [tab, setTab] = useState<'search' | 'url' | 'text'>('search');
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [urlInput, setUrlInput] = useState('');
  const [textInput, setTextInput] = useState('');

  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<ExternalRecipeSearchResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);

  const [importingUrl, setImportingUrl] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState<ImportedRecipeDraft | null>(null);
  const [saveAs, setSaveAs] = useState<'meal' | 'composite'>('meal');
  const [isShared, setIsShared] = useState(false);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDraft(null);
    setImportingUrl(null);
    setParsing(false);
    setSearching(false);
    setSaving(false);
    if (initialQuery.trim()) {
      setSearchQuery(initialQuery.trim());
      setTab('search');
    }
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [open, initialQuery]);

  if (!open) return null;

  const cancelInFlight = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSearching(false);
    setParsing(false);
    setImportingUrl(null);
    setError('Cancelled.');
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) {
      setError('Enter at least 2 characters to search external recipe sites.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setSearching(true);
    setHasSearched(false);
    try {
      const data = await onSearchExternal(q, controller.signal);
      if (controller.signal.aborted) return;
      setSearchResults(data.results ?? []);
      setHasSearched(true);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to search external recipe sites.');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSearching(false);
    }
  };

  const handleImportFromUrl = async (targetUrl: string) => {
    const clean = targetUrl.trim();
    if (!clean) {
      setError('Please enter a recipe URL.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setParsing(true);
    setImportingUrl(clean);
    try {
      const parsed = await onParseExternal({ url: clean }, controller.signal);
      if (controller.signal.aborted) return;
      setDraft(parsed);
      setSaveAs('meal');
      setIsShared(false);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Could not import recipe from that URL.');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setParsing(false);
      setImportingUrl(null);
    }
  };

  const handleImportFromText = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textInput.trim();
    if (clean.length < 15) {
      setError('Paste the recipe title, ingredients, and instructions.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setParsing(true);
    try {
      const parsed = await onParseExternal({ rawText: clean }, controller.signal);
      if (controller.signal.aborted) return;
      setDraft(parsed);
      setSaveAs('meal');
      setIsShared(false);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Could not extract recipe from text.');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setParsing(false);
    }
  };

  const updateIngredient = (
    index: number,
    patch: Partial<ImportedRecipeIngredientDraft>
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        ingredients: prev.ingredients.map((item, idx) =>
          idx === index ? { ...item, ...patch } : item
        ),
      };
    });
  };

  const removeIngredient = (index: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        ingredients: prev.ingredients.filter((_, idx) => idx !== index),
      };
    });
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!draft.name.trim()) {
      setError('Recipe name is required.');
      return;
    }
    if (draft.ingredients.length === 0) {
      setError('Keep at least one ingredient before saving.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const saved = await onCommitImport({
        saveAs,
        name: draft.name.trim(),
        description: draft.description.trim(),
        category: draft.category,
        servings: Math.max(0.5, Number(draft.servings) || 2),
        instructions: draft.instructions.trim(),
        imageDataUrl: saveAs === 'meal' ? draft.imageDataUrl : null,
        isShared: allowCommunitySharing ? isShared : false,
        ingredients: draft.ingredients,
      });
      onImported(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save imported recipe.');
    } finally {
      setSaving(false);
    }
  };

  const matchedCount = draft
    ? draft.ingredients.filter((i) => i.matchedIngredientId !== null).length
    : 0;
  const newCount = draft ? draft.ingredients.length - matchedCount : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-recipe-title"
    >
      <div className="bg-white rounded-3xl border border-[#E2EBE4] shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4 border-b border-[#EDF5EF] shrink-0">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] mb-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{draft ? 'Review Imported Recipe' : 'Find & Import External Recipes'}</span>
            </div>
            <h3
              id="import-recipe-title"
              className="font-display text-xl font-bold text-[#132A20] truncate"
            >
              {draft ? draft.name : 'Search the Web or Import a Recipe'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              onClose();
            }}
            aria-label="Close import modal"
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {!draft ? (
            <>
              {/* Mode tabs */}
              <div className="flex flex-wrap gap-2 bg-[#F6FAF7] p-1.5 rounded-2xl border border-[#E2EBE4]">
                {[
                  { id: 'search' as const, label: 'Search External Sites', icon: Globe },
                  { id: 'url' as const, label: 'Import from URL', icon: Link2 },
                  { id: 'text' as const, label: 'Paste Recipe Text', icon: FileText },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTab(item.id);
                        setError(null);
                      }}
                      className={`flex-1 min-w-[140px] min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#132A20] text-white'
                          : 'text-[#476355] hover:bg-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {tab === 'search' && (
                <div className="space-y-4">
                  <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-[#6B8779] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="e.g. keto chicken parmesan, low-carb ramen, almond flour pancakes..."
                        className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-[#D4E2D7] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={searching || parsing}
                        className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {searching ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Search className="w-4 h-4" />
                        )}
                        <span>{searching ? 'Searching...' : 'Search Web'}</span>
                      </button>
                      {(searching || parsing) && (
                        <button
                          type="button"
                          onClick={cancelInFlight}
                          className="min-h-[44px] px-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </form>

                  {parsing && importingUrl && (
                    <div className="rounded-2xl bg-[#EDF5EF] border border-[#A7D7B8] px-4 py-3 text-xs text-[#166534] flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span className="truncate">
                          Importing recipe &amp; estimating ingredient macros...
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={cancelInFlight}
                        className="font-semibold underline cursor-pointer shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
                    >
                      {error}
                    </div>
                  )}

                  {searchResults.length > 0 ? (
                    <div className="space-y-2.5">
                      <p className="text-xs text-[#527062]">
                        Found {searchResults.length} external recipe
                        {searchResults.length === 1 ? '' : 's'}. Click <strong>Import</strong> to
                        preview ingredients and nutrition before saving.
                      </p>
                      <div className="divide-y divide-[#EDF5EF] border border-[#E2EBE4] rounded-2xl overflow-hidden">
                        {searchResults.map((res) => (
                          <div
                            key={res.url}
                            className="p-4 bg-white hover:bg-[#F6FAF7] flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="font-display text-sm font-bold text-[#132A20]">
                                  {res.title}
                                </h4>
                                <a
                                  href={res.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] hover:underline"
                                >
                                  <span>{res.sourceDomain || 'Source'}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>
                              {res.description && (
                                <p className="text-xs text-[#527062] leading-relaxed">
                                  {res.description}
                                </p>
                              )}
                              {(res.servingsHint || res.netCarbsHint) && (
                                <p className="text-[11px] font-mono text-[#6B8779] tabular-nums">
                                  {res.servingsHint ? `${res.servingsHint} servings` : ''}
                                  {res.servingsHint && res.netCarbsHint ? ' · ' : ''}
                                  {res.netCarbsHint ?? ''}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={parsing}
                              onClick={() => handleImportFromUrl(res.url)}
                              className="min-h-[38px] px-4 rounded-xl bg-[#EDF5EF] hover:bg-[#15803D] text-[#15803D] hover:text-white border border-[#A7D7B8] hover:border-[#15803D] text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {importingUrl === res.url ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>{importingUrl === res.url ? 'Importing...' : 'Import'}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : hasSearched && !searching ? (
                    <div className="p-8 rounded-2xl border border-dashed border-[#D4E2D7] text-center text-sm text-[#527062]">
                      No external recipe links were returned for that query. Try a broader dish
                      name or paste a recipe URL directly.
                    </div>
                  ) : !searching ? (
                    <div className="p-8 rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4] text-center space-y-1.5">
                      <Globe className="w-6 h-6 text-[#15803D] mx-auto" />
                      <p className="text-sm font-semibold text-[#132A20]">
                        Search cooking websites across the web
                      </p>
                      <p className="text-xs text-[#527062] max-w-md mx-auto">
                        Find a dish online, pull its ingredients and preparation steps into
                        SnapCarb, review the macros, and save it as a Meal or Composite Recipe.
                      </p>
                    </div>
                  ) : null}
                </div>
              )}

              {tab === 'url' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleImportFromUrl(urlInput);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor="recipe-url-input"
                      className="block text-xs font-semibold text-[#476355] mb-1.5"
                    >
                      Recipe Webpage URL
                    </label>
                    <input
                      id="recipe-url-input"
                      type="url"
                      required
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://example.com/recipes/low-carb-tuscan-chicken"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                    <p className="text-xs text-[#6B8779] mt-1.5">
                      Reads standard Schema.org recipe data directly or extracts ingredients and
                      steps from the page automatically.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
                    >
                      {error}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={parsing}
                      className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {parsing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                      <span>{parsing ? 'Fetching Recipe...' : 'Fetch & Preview'}</span>
                    </button>
                    {parsing && (
                      <button
                        type="button"
                        onClick={cancelInFlight}
                        className="min-h-[44px] px-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              )}

              {tab === 'text' && (
                <form onSubmit={handleImportFromText} className="space-y-4">
                  <div>
                    <label
                      htmlFor="recipe-text-input"
                      className="block text-xs font-semibold text-[#476355] mb-1.5"
                    >
                      Paste Recipe Text
                    </label>
                    <textarea
                      id="recipe-text-input"
                      rows={8}
                      required
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      placeholder={'Garlic Butter Salmon\nServings: 2\n\nIngredients:\n- 12 oz salmon fillets\n- 2 tbsp butter\n- 3 cloves garlic\n\nInstructions:\n1. Melt butter...'}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4E2D7] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                    <p className="text-xs text-[#6B8779] mt-1.5">
                      Helpful when a recipe site blocks automated downloads.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
                    >
                      {error}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={parsing}
                      className="min-h-[44px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {parsing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      <span>{parsing ? 'Parsing Recipe...' : 'Parse & Preview'}</span>
                    </button>
                    {parsing && (
                      <button
                        type="button"
                        onClick={cancelInFlight}
                        className="min-h-[44px] px-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          ) : (
            <form id="commit-import-form" onSubmit={handleSaveDraft} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(null);
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#476355] hover:text-[#132A20] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Search</span>
                </button>
                {draft.sourceUrl && (
                  <a
                    href={draft.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D] hover:underline"
                  >
                    <span>Source: {draft.sourceDomain || 'Original site'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {draft.imageDataUrl && saveAs === 'meal' && (
                <div className="w-full h-44 rounded-2xl overflow-hidden border border-[#E2EBE4] bg-[#EDF5EF]">
                  <img
                    src={draft.imageDataUrl}
                    alt={draft.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Recipe Name
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Save As
                  </label>
                  <select
                    value={saveAs}
                    onChange={(e) => {
                      const next = e.target.value === 'composite' ? 'composite' : 'meal';
                      setSaveAs(next);
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
                  >
                    <option value="meal">Meal Recipe (My Meals &amp; Recipes)</option>
                    <option value="composite">Composite Ingredient (reusable inside meals)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      Category
                    </label>
                    <select
                      value={draft.category}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          category: e.target.value as ImportedRecipeDraft['category'],
                        })
                      }
                      className="w-full min-h-[42px] px-2.5 rounded-xl border border-[#D4E2D7] bg-white text-xs"
                    >
                      {(saveAs === 'meal' ? MEAL_CATEGORIES : ING_CATEGORIES).map((c) => (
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
                      max="24"
                      value={draft.servings}
                      onChange={(e) =>
                        setDraft({ ...draft, servings: Number(e.target.value) || 1 })
                      }
                      className="w-full min-h-[42px] px-2.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Description
                  </label>
                  <input
                    type="text"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-display text-sm font-bold text-[#132A20]">
                    Ingredients ({draft.ingredients.length})
                  </h4>
                  <span className="text-[11px] font-mono text-[#527062]">
                    {matchedCount} matched in DB · {newCount} new
                  </span>
                </div>
                <div className="divide-y divide-[#EDF5EF] border border-[#E2EBE4] rounded-2xl overflow-hidden">
                  {draft.ingredients.map((ing, idx) => (
                    <div
                      key={`${idx}-${ing.rawLine}`}
                      className="p-3 bg-white flex flex-col sm:flex-row sm:items-center gap-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            value={ing.name}
                            onChange={(e) =>
                              updateIngredient(idx, {
                                name: e.target.value,
                                matchedIngredientId: null,
                                matchedIngredientName: null,
                              })
                            }
                            className="text-sm font-semibold text-[#132A20] border border-transparent hover:border-[#D4E2D7] focus:border-[#15803D] rounded-lg px-1.5 py-0.5 min-w-[140px] flex-1 focus:outline-none"
                          />
                          {ing.matchedIngredientId ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EDF5EF] text-[#15803D] text-[10px] font-semibold">
                              <Check className="w-2.5 h-2.5" />
                              Matched
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] text-[10px] font-semibold">
                              New
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-[#6B8779] px-1.5 tabular-nums">
                          {ing.caloriesPer100g} kcal · {ing.totalCarbsPer100g}g carb (
                          {ing.fiberPer100g}g fiber) · {ing.proteinPer100g}g P · {ing.fatPer100g}g F
                          / 100g
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          step="any"
                          min="0.05"
                          value={ing.quantity}
                          onChange={(e) =>
                            updateIngredient(idx, { quantity: Number(e.target.value) || 0.1 })
                          }
                          aria-label={`Quantity for ${ing.name}`}
                          className="w-18 min-h-[36px] px-2 rounded-lg border border-[#D4E2D7] font-mono text-xs tabular-nums"
                        />
                        <select
                          value={ing.unit}
                          onChange={(e) => updateIngredient(idx, { unit: e.target.value })}
                          aria-label={`Unit for ${ing.name}`}
                          className="min-h-[36px] px-2 rounded-lg border border-[#D4E2D7] bg-white text-xs"
                        >
                          {MEASUREMENT_UNIT_OPTIONS.map((u) => (
                            <option key={u.value} value={u.value}>
                              {u.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeIngredient(idx)}
                          aria-label={`Remove ${ing.name}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Preparation Instructions
                </label>
                <textarea
                  rows={5}
                  value={draft.instructions}
                  onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4E2D7] text-sm focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                />
              </div>

              {allowCommunitySharing && (
                <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] cursor-pointer">
                  <div>
                    <span className="text-xs font-semibold text-[#132A20] block">
                      Share in the SnapCarb recipe showcase
                    </span>
                    <span className="text-[11px] text-[#527062]">
                      Visible on /recipes for everyone to browse.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={isShared}
                    onChange={(e) => setIsShared(e.target.checked)}
                    className="w-4 h-4 accent-[#15803D]"
                  />
                </label>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
                >
                  {error}
                </div>
              )}
            </form>
          )}
        </div>

        {/* Footer when reviewing draft */}
        {draft && (
          <div className="px-6 py-4 border-t border-[#EDF5EF] bg-[#F6FAF7] flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
              className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D7] bg-white text-xs font-semibold text-[#476355] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="commit-import-form"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {saving
                  ? 'Saving Recipe...'
                  : saveAs === 'composite'
                    ? 'Save Composite Recipe'
                    : 'Save Meal Recipe'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
