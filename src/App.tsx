import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarCheck,
  ChefHat,
  Globe,
  LogOut,
  Menu,
  Shield,
  Target,
  User,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  auth,
  authFetch,
  getHasCookieSession,
  getLocalSessionToken,
  logOut,
  setHasCookieSession,
  setLocalSessionToken,
  signInWithGoogle,
} from './lib/firebase.ts';
import { LandingView } from './components/LandingView.tsx';
import { DailyTrackerView } from './components/DailyTrackerView.tsx';
import { MealsView } from './components/MealsView.tsx';
import { FoodsCatalogView } from './components/FoodsCatalogView.tsx';
import { CommunityView } from './components/CommunityView.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { GoalsView } from './components/GoalsView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { RecipesStudioView } from './components/RecipesStudioView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import type {
  AccountStats,
  AnalyticsResponse,
  ConvertFoodResult,
  ConvertTargetType,
  DailyLogEntry,
  ExternalRecipeSearchResult,
  ImportedRecipeDraft,
  ImportedRecipeIngredientDraft,
  Ingredient,
  IngredientLookupResult,
  IngredientPayload,
  MacroGoals,
  MacroTotals,
  Meal,
  NutritionLabelResult,
  UserProfile,
  UserServingPreference,
  WeightLogEntry,
} from './types.ts';

type ActiveTab = 'today' | 'meals' | 'foods' | 'community' | 'analytics' | 'goals' | 'profile';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function isAdminRouteUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.replace(/\/+/g, '/').toLowerCase();
  return p === '/admin' || p.startsWith('/admin/');
}

function isRecipesRouteUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.replace(/\/+/g, '/').toLowerCase();
  return p === '/recipes' || p.startsWith('/recipes/');
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [authConfig, setAuthConfig] = useState<{
    authMode: 'local' | 'hybrid';
    hasAdmin: boolean;
    allowRegistration: boolean;
  }>({
    authMode: 'local',
    hasAdmin: true,
    allowRegistration: true,
  });
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [networkBlockedMsg, setNetworkBlockedMsg] = useState<string | null>(null);
  const [adminAccessPermitted, setAdminAccessPermitted] = useState(true);
  const [onAdminRoute, setOnAdminRoute] = useState<boolean>(() => isAdminRouteUrl());
  const [onRecipesRoute, setOnRecipesRoute] = useState<boolean>(() => isRecipesRouteUrl());

  const [activeTab, setActiveTab] = useState<ActiveTab>('today');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso());
  const [pendingOpenNewMeal, setPendingOpenNewMeal] = useState(false);
  const [pendingEditMeal, setPendingEditMeal] = useState<Meal | null>(null);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [accountStats, setAccountStats] = useState<AccountStats>({
    mealCount: 0,
    logCount: 0,
    createdIngredientCount: 0,
    favoriteCount: 0,
  });
  const [goals, setGoals] = useState<MacroGoals>({
    dietMode: 'keto',
    netCarbsGoal: 25,
    proteinGoal: 110,
    fatGoal: 130,
    caloriesGoal: 1750,
    fiberGoal: 25,
  });
  const [allowCommunitySharing, setAllowCommunitySharing] = useState(true);
  const [announcement, setAnnouncement] = useState('');

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [meals, setMeals] = useState<Meal[]>([]);
  const [sharedMeals, setSharedMeals] = useState<Meal[]>([]);
  const [servingPreferences, setServingPreferences] = useState<UserServingPreference[]>([]);
  const [weightLogs, setWeightLogs] = useState<WeightLogEntry[]>([]);
  const [dailyEntries, setDailyEntries] = useState<DailyLogEntry[]>([]);
  const [dailyTotals, setDailyTotals] = useState<MacroTotals>({
    calories: 0,
    protein: 0,
    fat: 0,
    totalCarbs: 0,
    fiber: 0,
    netCarbs: 0,
  });
  const [logsLoading, setLogsLoading] = useState(false);

  const [analyticsDays, setAnalyticsDays] = useState(14);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadLogsForDate = useCallback(async (date: string) => {
    setLogsLoading(true);
    try {
      const res = await authFetch(`/api/logs?date=${encodeURIComponent(date)}`);
      if (res.ok) {
        const data = await res.json();
        setDailyEntries(data.entries ?? []);
        setDailyTotals(
          data.totals ?? {
            calories: 0,
            protein: 0,
            fat: 0,
            totalCarbs: 0,
            fiber: 0,
            netCarbs: 0,
          }
        );
      }
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const loadAnalytics = useCallback(async (days: number) => {
    setAnalyticsLoading(true);
    try {
      const res = await authFetch(`/api/analytics?days=${days}`);
      if (res.ok) {
        const data = await res.json();
        setAnalytics(data);
      }
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const loadWorkspace = useCallback(async () => {
    setAuthError(null);
    setNetworkBlockedMsg(null);
    const meRes = await authFetch('/api/me');
    if (meRes.status === 403) {
      const body = await meRes.json().catch(() => ({}));
      if (body.code === 'NETWORK_RESTRICTED') {
        setNetworkBlockedMsg(body.error || 'Restricted to local network and VPN.');
      } else {
        setAuthError(body.error || 'Access denied.');
      }
      return;
    }
    if (!meRes.ok) {
      throw new Error('Could not initialize your account.');
    }

    const meData = await meRes.json();
    setUserProfile(meData.user);
    setAccountStats(
      meData.accountStats ?? {
        mealCount: 0,
        logCount: 0,
        createdIngredientCount: 0,
        favoriteCount: 0,
      }
    );
    setAdminAccessPermitted(meData.networkStatus?.adminAccessPermitted !== false);
    if (meData.goals) setGoals(meData.goals);
    setAllowCommunitySharing(meData.appPolicy?.allowCommunitySharing !== false);
    setAnnouncement(meData.appPolicy?.announcement || '');

    const [ingRes, mealsRes, sharedRes, weightRes, prefsRes] = await Promise.all([
      authFetch('/api/ingredients'),
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
      authFetch('/api/weight-logs'),
      authFetch('/api/serving-preferences'),
    ]);

    if (ingRes.ok) setIngredients((await ingRes.json()).ingredients ?? []);
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
    if (weightRes.ok) setWeightLogs((await weightRes.json()).weightLogs ?? []);
    if (prefsRes.ok) setServingPreferences((await prefsRes.json()).preferences ?? []);

    await Promise.all([
      loadLogsForDate(selectedDate),
      loadAnalytics(analyticsDays),
    ]);
  }, [analyticsDays, loadAnalytics, loadLogsForDate, selectedDate]);

  const loadWorkspaceRef = useRef(loadWorkspace);
  loadWorkspaceRef.current = loadWorkspace;

  const navigateTo = useCallback((path: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setOnAdminRoute(isAdminRouteUrl());
    setOnRecipesRoute(isRecipesRouteUrl());
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0 });
    }
  }, []);

  useEffect(() => {
    const syncRoute = () => {
      setOnAdminRoute(isAdminRouteUrl());
      setOnRecipesRoute(isRecipesRouteUrl());
    };
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    const initAuth = async () => {
      try {
        const [cfgRes, sessionRes] = await Promise.all([
          fetch('/api/auth/config', { credentials: 'same-origin' }),
          fetch('/api/auth/session', { credentials: 'same-origin' }),
        ]);

        if (!active) return;

        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          if (active && cfg) setAuthConfig(cfg);
        }

        if (sessionRes.status === 403) {
          const body = await sessionRes.json().catch(() => ({}));
          if (body.code === 'NETWORK_RESTRICTED') {
            setNetworkBlockedMsg(body.error || 'Restricted to local network and VPN.');
            setIsSignedIn(true);
            setAuthReady(true);
            return;
          }
        }

        if (sessionRes.ok) {
          const sessionData = await sessionRes.json();
          if (active && sessionData?.authenticated) {
            setHasCookieSession(true);
            setIsSignedIn(true);
            setAuthReady(true);
            try {
              await loadWorkspaceRef.current();
            } catch (err) {
              if (active) {
                setAuthError(err instanceof Error ? err.message : 'Unable to load workspace.');
              }
            }
            return;
          }
        }
      } catch {
        // Fall through to Firebase / unauthenticated state
      }

      if (!active) return;

      unsub = onAuthStateChanged(auth, async (fbUser) => {
        if (!active) return;
        if (getLocalSessionToken() || getHasCookieSession()) {
          setIsSignedIn(true);
          setAuthReady(true);
          return;
        }
        if (fbUser) {
          setIsSignedIn(true);
          setAuthReady(true);
          try {
            await loadWorkspaceRef.current();
          } catch (err) {
            if (active) {
              setAuthError(err instanceof Error ? err.message : 'Unable to load workspace.');
            }
          }
        } else {
          setIsSignedIn(false);
          setAuthReady(true);
          setUserProfile(null);
        }
      });
    };

    initAuth();

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  const handleLocalLogin = async (email: string, password: string) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SnapCarb',
        },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Sign-in failed.');
      }
      setHasCookieSession(true);
      setLocalSessionToken(data.token ?? null);
      setIsSignedIn(true);
      await loadWorkspace();
    } finally {
      setSigningIn(false);
    }
  };

  const handleLocalRegister = async (
    email: string,
    password: string,
    displayName: string
  ) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SnapCarb',
        },
        body: JSON.stringify({ email, password, displayName }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Account creation failed.');
      }
      setHasCookieSession(true);
      setLocalSessionToken(data.token ?? null);
      setAuthConfig((prev) => ({ ...prev, hasAdmin: true }));
      setIsSignedIn(true);
      await loadWorkspace();
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await logOut();
    setHasCookieSession(false);
    setLocalSessionToken(null);
    setIsSignedIn(false);
    setUserProfile(null);
    setActiveTab('today');
  };

  const handleDateChange = async (nextDate: string) => {
    setSelectedDate(nextDate);
    await loadLogsForDate(nextDate);
  };

  const handleLogMeal = async (payload: Parameters<typeof DailyTrackerView>[0] extends never ? never : {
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
  }) => {
    const res = await authFetch('/api/logs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not log food.');
    await Promise.all([loadLogsForDate(payload.logDate), loadAnalytics(analyticsDays)]);
  };

  const handleDeleteLog = async (id: number) => {
    const res = await authFetch(`/api/logs/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await Promise.all([loadLogsForDate(selectedDate), loadAnalytics(analyticsDays)]);
    }
  };

  const handleMoveLog = async (
    id: number,
    targetDate: string,
    targetSlot: string
  ) => {
    const res = await authFetch(`/api/logs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ logDate: targetDate, mealSlot: targetSlot }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Could not move logged item.');
    }
    await Promise.all([loadLogsForDate(selectedDate), loadAnalytics(analyticsDays)]);
  };

  const handleUpdateLog = async (
    id: number,
    payload: {
      entryName?: string;
      servings?: number;
      calories?: number;
      protein?: number;
      fat?: number;
      totalCarbs?: number;
      fiber?: number;
      notes?: string;
      mealSlot?: string;
      logDate?: string;
    }
  ) => {
    const res = await authFetch(`/api/logs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Could not update logged item.');
    }
    await Promise.all([loadLogsForDate(selectedDate), loadAnalytics(analyticsDays)]);
  };

  const handleSaveMeal = async (payload: {
    id?: number;
    name: string;
    description: string;
    instructions?: string;
    imagePath?: string | null;
    category: string;
    servings: number;
    isShared: boolean;
    items: { ingredientId: number; quantity: number; unit: string }[];
  }) => {
    const isEdit = Boolean(payload.id);
    const res = await authFetch(isEdit ? `/api/meals/${payload.id}` : '/api/meals', {
      method: isEdit ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not save meal.');

    const [mealsRes, sharedRes] = await Promise.all([
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
    ]);
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
  };

  const handleDeleteMeal = async (id: number) => {
    const res = await authFetch(`/api/meals/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setMeals((prev) => prev.filter((m) => m.id !== id));
      setSharedMeals((prev) => prev.filter((m) => m.id !== id));
    }
  };

  const handleToggleShare = async (id: number, isShared: boolean) => {
    const res = await authFetch(`/api/meals/${id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ isShared }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Could not update meal sharing.');
    }
    const [mealsRes, sharedRes] = await Promise.all([
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
    ]);
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
  };

  const handleCreateIngredient = async (payload: IngredientPayload): Promise<Ingredient> => {
    const res = await authFetch('/api/ingredients', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Failed to add ingredient.');
    const created: Ingredient = body.ingredient;
    setIngredients((prev) =>
      [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
    );
    return created;
  };

  const handleUpdateIngredient = async (
    id: number,
    payload: IngredientPayload
  ): Promise<Ingredient> => {
    const res = await authFetch(`/api/ingredients/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Failed to update ingredient.');
    const updated: Ingredient = body.ingredient;
    const [ingRes, mealsRes, sharedRes] = await Promise.all([
      authFetch('/api/ingredients'),
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
    ]);
    if (ingRes.ok) {
      setIngredients((await ingRes.json()).ingredients ?? []);
    } else {
      setIngredients((prev) =>
        prev
          .map((item) => (item.id === id ? updated : item))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    }
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
    return updated;
  };

  const handleSaveIngredient = async (
    payload: IngredientPayload,
    editId?: number
  ): Promise<Ingredient> => {
    return editId ? handleUpdateIngredient(editId, payload) : handleCreateIngredient(payload);
  };

  const handleToggleFavoriteIngredient = async (
    id: number,
    isFavorite: boolean
  ): Promise<void> => {
    setIngredients((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isFavorite } : item))
    );
    const res = await authFetch(`/api/ingredients/${id}/favorite`, {
      method: 'PATCH',
      body: JSON.stringify({ isFavorite }),
    });
    if (!res.ok) {
      setIngredients((prev) =>
        prev.map((item) => (item.id === id ? { ...item, isFavorite: !isFavorite } : item))
      );
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || 'Could not update favorite status.');
    }
  };

  const handleToggleShareIngredient = async (
    id: number,
    isShared: boolean
  ): Promise<void> => {
    const previous = ingredients;
    setIngredients((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              isShared,
              isGlobal: item.isGlobal && !isShared ? false : item.isGlobal,
            }
          : item
      )
    );
    const res = await authFetch(`/api/ingredients/${id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ isShared }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setIngredients(previous);
      throw new Error(body.error || 'Could not update ingredient sharing.');
    }
    const ingRes = await authFetch('/api/ingredients');
    if (ingRes.ok) {
      setIngredients((await ingRes.json()).ingredients ?? []);
    }
  };

  const handleDeleteIngredient = async (id: number): Promise<void> => {
    const res = await authFetch(`/api/ingredients/${id}`, { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Unable to delete ingredient.');
    }
    setIngredients((prev) => prev.filter((item) => item.id !== id));
  };

  const handleLookupIngredient = async (
    query: string,
    signal?: AbortSignal
  ): Promise<IngredientLookupResult> => {
    const res = await authFetch('/api/ingredients/lookup', {
      method: 'POST',
      body: JSON.stringify({ query }),
      signal,
    });
    const body = await res.json();
    if (!res.ok) {
      throw new Error(body.error || 'Could not look up ingredient macros.');
    }
    return body.result as IngredientLookupResult;
  };

  const handleLookupBarcode = async (
    code: string,
    signal?: AbortSignal
  ): Promise<IngredientLookupResult> => {
    const res = await authFetch(`/api/ingredients/barcode/${encodeURIComponent(code)}`, {
      signal,
    });
    const body = await res.json();
    if (!res.ok) {
      throw new Error(body.error || 'Could not look up that barcode.');
    }
    return body.result as IngredientLookupResult;
  };

  const handleQuickLogIngredient = async (item: Ingredient) => {
    const unit =
      item.defaultUnit === 'serving' || item.defaultUnit === 'piece'
        ? item.defaultUnit
        : 'serving';
    await handleLogMeal({
      ingredientId: item.id,
      quantity: 1,
      unit,
      mealSlot: 'Snack',
      logDate: selectedDate,
    });
    setActiveTab('today');
  };

  const handleParseNutritionLabel = async (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ): Promise<NutritionLabelResult> => {
    const res = await authFetch('/api/ingredients/parse-label', {
      method: 'POST',
      body: JSON.stringify({ imageBase64, mimeType }),
      signal,
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not read nutrition facts label.');
    return body.result as NutritionLabelResult;
  };

  const handleAddWeightLog = async (payload: {
    logDate: string;
    weightKg: number;
    heightCm?: number;
    notes?: string;
  }) => {
    const res = await authFetch('/api/weight-logs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not save weight entry.');
    const weightRes = await authFetch('/api/weight-logs');
    if (weightRes.ok) {
      setWeightLogs((await weightRes.json()).weightLogs ?? []);
    }
  };

  const handleDeleteWeightLog = async (id: number) => {
    const res = await authFetch(`/api/weight-logs/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setWeightLogs((prev) => prev.filter((w) => w.id !== id));
    }
  };

  const handleCloneMeal = async (id: number) => {
    const res = await authFetch(`/api/meals/${id}/clone`, { method: 'POST' });
    if (res.ok) {
      const [mealsRes, sharedRes] = await Promise.all([
        authFetch('/api/meals'),
        authFetch('/api/meals/shared'),
      ]);
      if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
      if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
      setActiveTab('meals');
    }
  };

  const handleQuickLogMeal = async (meal: Meal) => {
    await handleLogMeal({
      mealId: meal.id,
      servings: 1,
      mealSlot: ['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(meal.category)
        ? meal.category
        : 'Lunch',
      logDate: selectedDate,
    });
    setActiveTab('today');
  };

  const handleSaveServingPreference = async (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity: number;
    unit: string;
  }) => {
    const res = await authFetch('/api/serving-preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Unable to save serving size.');
    const saved: UserServingPreference = body.preference;
    setServingPreferences((prev) => {
      const filtered = prev.filter((p) => {
        if (saved.mealId !== null) return p.mealId !== saved.mealId;
        return p.ingredientId !== saved.ingredientId;
      });
      return [...filtered, saved];
    });
  };

  const handleResetServingPreference = async (target: {
    mealId?: number;
    ingredientId?: number;
  }) => {
    const qs =
      target.mealId !== undefined
        ? `mealId=${encodeURIComponent(String(target.mealId))}`
        : `ingredientId=${encodeURIComponent(String(target.ingredientId ?? ''))}`;
    const res = await authFetch(`/api/serving-preferences?${qs}`, {
      method: 'DELETE',
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Unable to reset serving size.');
    setServingPreferences((prev) =>
      prev.filter((p) => {
        if (target.mealId !== undefined) return p.mealId !== target.mealId;
        return p.ingredientId !== target.ingredientId;
      })
    );
  };

  const handleLogCustomFood = async (payload: {
    mealId?: number;
    ingredientId?: number;
    quantity: number;
    unit: string;
    mealSlot: string;
    logDate: string;
    notes?: string;
  }) => {
    await handleLogMeal(payload);
    setSelectedDate(payload.logDate);
    setActiveTab('today');
  };

  const handleConvertFood = async (payload: {
    sourceType: 'meal' | 'ingredient';
    sourceId: number;
    targetType: ConvertTargetType;
    category: string;
    keepOriginal: boolean;
  }): Promise<ConvertFoodResult> => {
    const endpoint =
      payload.sourceType === 'meal'
        ? `/api/meals/${payload.sourceId}/convert`
        : `/api/ingredients/${payload.sourceId}/convert`;
    const res = await authFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        targetType: payload.targetType,
        category: payload.category,
        keepOriginal: payload.keepOriginal,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Unable to convert item.');
    }

    const [ingRes, mealsRes, sharedRes, prefsRes] = await Promise.all([
      authFetch('/api/ingredients'),
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
      authFetch('/api/serving-preferences'),
    ]);
    if (ingRes.ok) setIngredients((await ingRes.json()).ingredients ?? []);
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
    if (prefsRes.ok) setServingPreferences((await prefsRes.json()).preferences ?? []);

    return body as ConvertFoodResult;
  };

  const handleLookupShareCode = async (code: string): Promise<Meal | null> => {
    const res = await authFetch(`/api/meals/share-lookup/${encodeURIComponent(code)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.meal ?? null;
  };

  const handleSearchExternalRecipes = async (
    query: string,
    signal?: AbortSignal
  ): Promise<{ results: ExternalRecipeSearchResult[] }> => {
    const res = await authFetch('/api/recipes/external-search', {
      method: 'POST',
      body: JSON.stringify({ query }),
      signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Could not search external recipe sites.');
    }
    return { results: Array.isArray(body.results) ? body.results : [] };
  };

  const handleParseExternalRecipe = async (
    payload: { url?: string; rawText?: string },
    signal?: AbortSignal
  ): Promise<ImportedRecipeDraft> => {
    const res = await authFetch('/api/recipes/external-import', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Could not import recipe from that source.');
    }
    return body.draft as ImportedRecipeDraft;
  };

  const handleCommitImportedRecipe = async (payload: {
    saveAs: 'meal' | 'composite';
    name: string;
    description: string;
    category: string;
    servings: number;
    instructions: string;
    imageDataUrl: string | null;
    isShared: boolean;
    ingredients: ImportedRecipeIngredientDraft[];
  }): Promise<{
    saveAs: 'meal' | 'composite';
    meal?: Meal;
    ingredient?: Ingredient;
    createdIngredientCount: number;
  }> => {
    const res = await authFetch('/api/recipes/commit-import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || 'Could not save imported recipe.');
    }

    const [ingRes, mealsRes, sharedRes] = await Promise.all([
      authFetch('/api/ingredients'),
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
    ]);
    if (ingRes.ok) setIngredients((await ingRes.json()).ingredients ?? []);
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);

    return body;
  };

  const handleSaveGoals = async (nextGoals: MacroGoals) => {
    const res = await authFetch('/api/goals', {
      method: 'PUT',
      body: JSON.stringify(nextGoals),
    });
    if (res.ok) {
      const data = await res.json();
      setGoals(data.goals);
      await loadAnalytics(analyticsDays);
    }
  };

  const handleUpdateDisplayName = async (displayName: string) => {
    const res = await authFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Unable to update display name.');
    }
    setUserProfile(data.user);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6FAF7] flex items-center justify-center">
        <div className="text-sm font-medium text-[#527062]">Loading SnapCarb...</div>
      </div>
    );
  }

  // Dedicated /recipes showcase & maintenance studio (no tracking pages)
  if (onRecipesRoute && !networkBlockedMsg) {
    if (isSignedIn && !userProfile) {
      return (
        <div className="min-h-screen bg-[#F6FAF7] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-3xl border border-[#E2EBE4] p-8 text-center space-y-4">
            <p className="text-sm text-[#476355]">
              {authError || 'Preparing SnapCarb Recipes...'}
            </p>
            {authError && (
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[42px] px-4 rounded-xl bg-[#132A20] text-white text-xs font-semibold cursor-pointer"
              >
                Return to Sign In
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <RecipesStudioView
        isSignedIn={isSignedIn}
        userProfile={userProfile}
        meals={meals}
        sharedMeals={sharedMeals}
        ingredients={ingredients}
        allowCommunitySharing={allowCommunitySharing}
        onBackToTracker={() => navigateTo('/')}
        onSignOut={handleSignOut}
        onSaveMeal={handleSaveMeal}
        onDeleteMeal={handleDeleteMeal}
        onToggleShare={handleToggleShare}
        onToggleShareIngredient={handleToggleShareIngredient}
        onSaveIngredient={handleSaveIngredient}
        onDeleteIngredient={handleDeleteIngredient}
        onLookupIngredient={handleLookupIngredient}
        onLookupBarcode={handleLookupBarcode}
        onParseNutritionLabel={handleParseNutritionLabel}
        onConvertFood={handleConvertFood}
        onSearchExternalRecipes={handleSearchExternalRecipes}
        onParseExternalRecipe={handleParseExternalRecipe}
        onCommitImportedRecipe={handleCommitImportedRecipe}
      />
    );
  }

  if (!isSignedIn) {
    return (
      <LandingView
        authMode={authConfig.authMode}
        hasAdmin={authConfig.hasAdmin}
        allowRegistration={authConfig.allowRegistration}
        onLocalLogin={handleLocalLogin}
        onLocalRegister={handleLocalRegister}
        onGoogleSignIn={handleGoogleSignIn}
        onOpenRecipes={() => navigateTo('/recipes')}
        authError={authError}
        signingIn={signingIn}
      />
    );
  }

  if (networkBlockedMsg) {
    return (
      <div className="min-h-screen bg-[#F6FAF7] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#E2EBE4] p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#FFF7ED] text-[#EA580C] flex items-center justify-center mx-auto">
            <Shield className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#132A20]">
            Local Network or VPN Required
          </h1>
          <p className="text-sm text-[#476355]">{networkBlockedMsg}</p>
          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[44px] px-5 rounded-xl bg-[#132A20] text-white text-sm font-semibold cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (!userProfile) {
    return (
      <div className="min-h-screen bg-[#F6FAF7] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#E2EBE4] p-8 text-center space-y-4">
          <p className="text-sm text-[#476355]">
            {authError || 'Preparing your SnapCarb workspace...'}
          </p>
          {authError && (
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[42px] px-4 rounded-xl bg-[#132A20] text-white text-xs font-semibold cursor-pointer"
            >
              Return to Sign In
            </button>
          )}
        </div>
      </div>
    );
  }

  const isAdmin = userProfile.role === 'admin';

  // Dedicated standalone Admin Console at /admin (VPN/LAN-restricted on the server)
  if (onAdminRoute) {
    return (
      <div className="min-h-screen bg-[#F6FAF7] text-[#132A20]">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E2EBE4] px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/icon.svg"
              alt="SnapCarb"
              className="w-9 h-9 rounded-xl shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display text-base sm:text-lg font-bold text-[#132A20] leading-none truncate">
                SnapCarb Admin
              </div>
              <div className="text-[11px] font-mono text-[#527062] mt-0.5 truncate">
                /admin · VPN &amp; LAN Protected · v{__APP_VERSION__}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="/"
              className="min-h-[38px] px-3 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-xs font-semibold text-[#132A20] inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to App</span>
            </a>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[38px] px-3 rounded-xl border border-[#E2EBE4] hover:bg-[#F6FAF7] text-xs font-semibold text-[#476355] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="max-w-6xl w-full mx-auto px-4 sm:px-8 py-6">
          {!adminAccessPermitted ? (
            <div className="max-w-md mx-auto mt-12 bg-white rounded-3xl border border-[#E2EBE4] p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#FFF7ED] text-[#EA580C] flex items-center justify-center mx-auto">
                <Shield className="w-6 h-6" />
              </div>
              <h1 className="font-display text-2xl font-bold text-[#132A20]">
                VPN or Local Network Required
              </h1>
              <p className="text-sm text-[#476355]">
                The Administration Console at <span className="font-mono">/admin</span> is restricted to authorized LAN and VPN IP ranges. The rest of SnapCarb remains available to all users.
              </p>
              <a
                href="/"
                className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-[#132A20] text-white text-sm font-semibold"
              >
                Return to SnapCarb
              </a>
            </div>
          ) : !isAdmin ? (
            <div className="max-w-md mx-auto mt-12 bg-white rounded-3xl border border-[#E2EBE4] p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
                <Shield className="w-6 h-6" />
              </div>
              <h1 className="font-display text-2xl font-bold text-[#132A20]">
                Administrator Access Required
              </h1>
              <p className="text-sm text-[#476355]">
                Signed in as <span className="font-semibold">{userProfile.email}</span>, which does not have administrator privileges.
              </p>
              <a
                href="/"
                className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-[#132A20] text-white text-sm font-semibold"
              >
                Return to SnapCarb
              </a>
            </div>
          ) : (
            <AdminView
              currentUserId={userProfile.id}
              onRefreshGlobalData={loadWorkspace}
              onSaveIngredient={handleSaveIngredient}
              onLookupIngredient={handleLookupIngredient}
              onLookupBarcode={handleLookupBarcode}
              onParseNutritionLabel={handleParseNutritionLabel}
            />
          )}
        </main>
        <OfflineIndicator />
      </div>
    );
  }

  const navItems: { id: ActiveTab; label: string; icon: typeof CalendarCheck }[] = [
    { id: 'today', label: 'Today', icon: CalendarCheck },
    { id: 'meals', label: 'My Meals', icon: ChefHat },
    { id: 'foods', label: 'Meals & Ingredients', icon: UtensilsCrossed },
    { id: 'community', label: 'Community', icon: Globe },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'goals', label: 'Goals', icon: Target },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <div className="min-h-screen bg-[#F6FAF7] text-[#132A20] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#E2EBE4] p-5 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2">
            <img
              src="/icon.svg"
              alt="SnapCarb"
              className="w-10 h-10 rounded-xl shrink-0"
            />
            <div>
              <div className="font-display text-lg font-bold text-[#132A20] leading-none">
                SnapCarb
              </div>
              <div className="text-xs text-[#527062] mt-1">
                Low-Carb Studio · <span className="font-mono">v{__APP_VERSION__}</span>
              </div>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#132A20] text-white'
                      : 'text-[#476355] hover:bg-[#F6FAF7] hover:text-[#132A20]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
            <a
              href="/recipes"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/recipes');
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold text-[#476355] hover:bg-[#F6FAF7] hover:text-[#132A20] transition-colors"
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap">Recipes Studio</span>
            </a>
            {isAdmin && (
              <a
                href="/admin"
                className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold text-[#476355] hover:bg-[#F6FAF7] hover:text-[#132A20] transition-colors"
              >
                <Shield className="w-4 h-4 shrink-0" />
                <span className="whitespace-nowrap">Admin Console</span>
              </a>
            )}
          </nav>
        </div>

        <div className="pt-4 border-t border-[#EDF5EF] space-y-2.5">
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className="w-full text-left px-2 py-1.5 rounded-xl hover:bg-[#F6FAF7] transition-colors cursor-pointer"
          >
            <div className="text-sm font-semibold text-[#132A20] truncate">
              {userProfile.displayName}
            </div>
            <div className="text-xs text-[#527062] truncate">
              {userProfile.email} · {userProfile.role === 'admin' ? 'Admin' : userProfile.role === 'creator' ? 'Creator' : 'Member'}
            </div>
          </button>
          <PWAInstallButton className="w-full" />
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#E2EBE4] hover:bg-[#F6FAF7] text-xs font-semibold text-[#476355] flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Mobile Top Bar (compact <=52px) with SnapCarb icon and hamburger menu */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#E2EBE4] px-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setActiveTab('today');
            }}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
          >
            <img
              src="/icon.svg"
              alt="SnapCarb"
              className="w-7 h-7 rounded-lg shrink-0"
            />
            <span className="font-display text-lg font-bold text-[#132A20] whitespace-nowrap">
              SnapCarb
            </span>
            <span className="font-mono text-[11px] font-medium text-[#527062] whitespace-nowrap">
              v{__APP_VERSION__}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            className="min-h-[38px] min-w-[38px] rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] hover:bg-[#EDF5EF] flex items-center justify-center text-[#132A20] cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </header>

        {mobileMenuOpen && (
          <>
            <div
              className="lg:hidden fixed inset-0 top-[52px] z-40 bg-black/25 backdrop-blur-[1px]"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div
              role="menu"
              aria-label="Top menu"
              className="lg:hidden fixed top-[52px] right-0 left-0 z-50 bg-white border-b border-[#E2EBE4] shadow-lg p-3 space-y-1.5"
            >
              <div className="px-3 py-2 border-b border-[#EDF5EF]">
                <div className="text-sm font-semibold text-[#132A20] truncate">
                  {userProfile.displayName}
                </div>
                <div className="text-xs text-[#527062] truncate">
                  {userProfile.email} · {userProfile.role === 'admin' ? 'Admin' : userProfile.role === 'creator' ? 'Creator' : 'Member'}
                </div>
              </div>
              <a
                href="/recipes"
                role="menuitem"
                onClick={(e) => {
                  e.preventDefault();
                  setMobileMenuOpen(false);
                  navigateTo('/recipes');
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold text-[#15803D] bg-[#EDF5EF] hover:bg-[#DCFCE7]"
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Recipes Studio</span>
              </a>
              {isAdmin && (
                <a
                  href="/admin"
                  role="menuitem"
                  onClick={() => setMobileMenuOpen(false)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold text-[#132A20] hover:bg-[#F6FAF7]"
                >
                  <Shield className="w-4 h-4 shrink-0 text-[#527062]" />
                  <span>Admin Console</span>
                </a>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setActiveTab('profile');
                }}
                className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold cursor-pointer ${
                  activeTab === 'profile'
                    ? 'bg-[#132A20] text-white'
                    : 'text-[#132A20] hover:bg-[#F6FAF7]'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                <span>Profile &amp; Account</span>
              </button>
              <div className="pt-1">
                <PWAInstallButton className="w-full" />
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleSignOut();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E2EBE4] hover:bg-[#F6FAF7] flex items-center gap-3 text-sm font-semibold text-[#476355] cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out</span>
              </button>
            </div>
          </>
        )}

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 pb-24 lg:pb-10 space-y-6">
          {announcement && (
            <div className="rounded-2xl bg-[#EDF5EF] border border-[#A7D7B8] px-4 py-3 text-sm font-medium text-[#166534]">
              {announcement}
            </div>
          )}

          {activeTab === 'today' && (
            <DailyTrackerView
              selectedDate={selectedDate}
              onSelectDate={handleDateChange}
              entries={dailyEntries}
              totals={dailyTotals}
              goals={goals}
              meals={meals}
              sharedMeals={sharedMeals}
              ingredients={ingredients}
              loading={logsLoading}
              onLogMeal={handleLogMeal}
              onUpdateLog={handleUpdateLog}
              onMoveLog={handleMoveLog}
              onDeleteLog={handleDeleteLog}
              onSaveIngredient={handleSaveIngredient}
              onDeleteIngredient={handleDeleteIngredient}
              onToggleFavoriteIngredient={handleToggleFavoriteIngredient}
              onLookupIngredient={handleLookupIngredient}
              onParseNutritionLabel={handleParseNutritionLabel}
              onLookupBarcode={handleLookupBarcode}
              userRole={userProfile.role}
            />
          )}

          {activeTab === 'meals' && (
            <MealsView
              meals={meals}
              ingredients={ingredients}
              allowCommunitySharing={allowCommunitySharing}
              onSaveMeal={handleSaveMeal}
              onDeleteMeal={handleDeleteMeal}
              onToggleShare={handleToggleShare}
              onToggleShareIngredient={handleToggleShareIngredient}
              onLogMealToday={handleQuickLogMeal}
              onLogIngredient={handleQuickLogIngredient}
              onLogCustom={handleLogCustomFood}
              onSaveServingPreference={handleSaveServingPreference}
              onResetServingPreference={handleResetServingPreference}
              onConvertFood={handleConvertFood}
              servingPreferences={servingPreferences}
              selectedDate={selectedDate}
              currentUserId={userProfile.id}
              onSaveIngredient={handleSaveIngredient}
              onDeleteIngredient={handleDeleteIngredient}
              onToggleFavoriteIngredient={handleToggleFavoriteIngredient}
              onLookupIngredient={handleLookupIngredient}
              onLookupBarcode={handleLookupBarcode}
              onParseNutritionLabel={handleParseNutritionLabel}
              userRole={userProfile.role}
              initialOpenNewMeal={pendingOpenNewMeal}
              initialEditMeal={pendingEditMeal}
              onConsumeInitialMeal={() => {
                setPendingOpenNewMeal(false);
                setPendingEditMeal(null);
              }}
            />
          )}

          {activeTab === 'foods' && (
            <FoodsCatalogView
              meals={meals}
              sharedMeals={sharedMeals}
              ingredients={ingredients}
              servingPreferences={servingPreferences}
              selectedDate={selectedDate}
              currentUserId={userProfile.id}
              userRole={userProfile.role}
              allowCommunitySharing={allowCommunitySharing}
              onAddMeal={() => {
                setPendingEditMeal(null);
                setPendingOpenNewMeal(true);
                setActiveTab('meals');
              }}
              onEditMeal={(meal) => {
                setPendingOpenNewMeal(false);
                setPendingEditMeal(meal);
                setActiveTab('meals');
              }}
              onLogMeal={handleQuickLogMeal}
              onLogIngredient={handleQuickLogIngredient}
              onLogCustom={handleLogCustomFood}
              onSaveServingPreference={handleSaveServingPreference}
              onResetServingPreference={handleResetServingPreference}
              onConvertFood={handleConvertFood}
              onSaveIngredient={handleSaveIngredient}
              onToggleFavoriteIngredient={handleToggleFavoriteIngredient}
              onToggleShareMeal={handleToggleShare}
              onToggleShareIngredient={handleToggleShareIngredient}
              onLookupIngredient={handleLookupIngredient}
              onLookupBarcode={handleLookupBarcode}
              onParseNutritionLabel={handleParseNutritionLabel}
            />
          )}

          {activeTab === 'community' && (
            <CommunityView
              sharedMeals={sharedMeals}
              sharedIngredients={ingredients}
              onCloneMeal={handleCloneMeal}
              onLogSharedMeal={handleQuickLogMeal}
              onLookupCode={handleLookupShareCode}
              onToggleFavoriteIngredient={handleToggleFavoriteIngredient}
              onLogSharedIngredient={handleQuickLogIngredient}
              onSaveIngredient={handleSaveIngredient}
              onDeleteIngredient={handleDeleteIngredient}
              onLookupIngredient={handleLookupIngredient}
              onLookupBarcode={handleLookupBarcode}
              onParseNutritionLabel={handleParseNutritionLabel}
              userRole={userProfile.role}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              analytics={analytics}
              days={analyticsDays}
              loading={analyticsLoading}
              weightLogs={weightLogs}
              weightUnit={goals.weightUnit === 'kg' ? 'kg' : 'lbs'}
              targetWeightKg={goals.targetWeightKg ?? null}
              heightCm={goals.heightCm ?? null}
              onChangeDays={async (d) => {
                setAnalyticsDays(d);
                await loadAnalytics(d);
              }}
            />
          )}

          {activeTab === 'goals' && (
            <GoalsView
              user={userProfile}
              goals={goals}
              weightLogs={weightLogs}
              onSaveGoals={handleSaveGoals}
              onUpdateDisplayName={handleUpdateDisplayName}
              onAddWeightLog={handleAddWeightLog}
              onDeleteWeightLog={handleDeleteWeightLog}
              onOpenProfile={() => setActiveTab('profile')}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              user={userProfile}
              accountStats={accountStats}
              onUpdateDisplayName={handleUpdateDisplayName}
              onPasswordChanged={() =>
                setUserProfile((prev) =>
                  prev ? { ...prev, hasPassword: true } : prev
                )
              }
              onSignOut={handleSignOut}
            />
          )}

        </main>

        {/* Mobile Fixed Bottom Thumb Bar */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-[#E2EBE4] grid grid-cols-6 items-center"
        >
          {[
            { id: 'today' as const, label: 'Today', icon: CalendarCheck },
            { id: 'meals' as const, label: 'Meals', icon: ChefHat },
            { id: 'foods' as const, label: 'Foods', icon: UtensilsCrossed },
            { id: 'community' as const, label: 'Share', icon: Globe },
            { id: 'analytics' as const, label: 'Stats', icon: BarChart3 },
            { id: 'goals' as const, label: 'Goals', icon: Target },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 cursor-pointer px-0.5 ${
                  active ? 'text-[#15803D]' : 'text-[#527062]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-semibold tracking-tight leading-none">
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
        <OfflineIndicator />
      </div>
    </div>
  );
}
