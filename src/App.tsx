import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  BarChart3,
  CalendarCheck,
  ChefHat,
  Globe,
  LogOut,
  Shield,
  Target,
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
import { CommunityView } from './components/CommunityView.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { GoalsView } from './components/GoalsView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import type {
  AnalyticsResponse,
  DailyLogEntry,
  Ingredient,
  IngredientLookupResult,
  MacroGoals,
  MacroTotals,
  Meal,
  NutritionLabelResult,
  QuickItem,
  UserProfile,
  WeightLogEntry,
} from './types.ts';

type ActiveTab = 'today' | 'meals' | 'community' | 'analytics' | 'goals' | 'admin';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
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

  const [activeTab, setActiveTab] = useState<ActiveTab>('today');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso());

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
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
  const [quickItems, setQuickItems] = useState<QuickItem[]>([]);
  const [sharedQuickItems, setSharedQuickItems] = useState<QuickItem[]>([]);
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

  const [avatarFailed, setAvatarFailed] = useState(false);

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
    if (meData.goals) setGoals(meData.goals);
    setAllowCommunitySharing(meData.appPolicy?.allowCommunitySharing !== false);
    setAnnouncement(meData.appPolicy?.announcement || '');

    const [ingRes, mealsRes, sharedRes, quickRes, sharedQuickRes, weightRes] = await Promise.all([
      authFetch('/api/ingredients'),
      authFetch('/api/meals'),
      authFetch('/api/meals/shared'),
      authFetch('/api/quick-items'),
      authFetch('/api/quick-items/shared'),
      authFetch('/api/weight-logs'),
    ]);

    if (ingRes.ok) setIngredients((await ingRes.json()).ingredients ?? []);
    if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
    if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
    if (quickRes.ok) setQuickItems((await quickRes.json()).quickItems ?? []);
    if (sharedQuickRes.ok) setSharedQuickItems((await sharedQuickRes.json()).quickItems ?? []);
    if (weightRes.ok) setWeightLogs((await weightRes.json()).weightLogs ?? []);

    await Promise.all([
      loadLogsForDate(selectedDate),
      loadAnalytics(analyticsDays),
    ]);
  }, [analyticsDays, loadAnalytics, loadLogsForDate, selectedDate]);

  const loadWorkspaceRef = useRef(loadWorkspace);
  loadWorkspaceRef.current = loadWorkspace;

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
    if (res.ok) {
      const [mealsRes, sharedRes] = await Promise.all([
        authFetch('/api/meals'),
        authFetch('/api/meals/shared'),
      ]);
      if (mealsRes.ok) setMeals((await mealsRes.json()).meals ?? []);
      if (sharedRes.ok) setSharedMeals((await sharedRes.json()).meals ?? []);
    }
  };

  const handleCreateIngredient = async (payload: {
    name: string;
    category: string;
    defaultUnit: string;
    gramsPerUnit: number;
    caloriesPer100g: number;
    proteinPer100g: number;
    fatPer100g: number;
    totalCarbsPer100g: number;
    fiberPer100g: number;
  }): Promise<Ingredient> => {
    const res = await authFetch('/api/ingredients', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Failed to add ingredient.');
    const created: Ingredient = body.ingredient;
    setIngredients((prev) => [...prev, created]);
    return created;
  };

  const handleLookupIngredient = async (
    query: string
  ): Promise<IngredientLookupResult> => {
    const res = await authFetch('/api/ingredients/lookup', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    const body = await res.json();
    if (!res.ok) {
      throw new Error(body.error || 'Could not look up ingredient macros.');
    }
    return body.result as IngredientLookupResult;
  };

  const handleLookupBarcode = async (
    code: string
  ): Promise<IngredientLookupResult> => {
    const res = await authFetch(`/api/ingredients/barcode/${encodeURIComponent(code)}`);
    const body = await res.json();
    if (!res.ok) {
      throw new Error(body.error || 'Could not look up that barcode.');
    }
    return body.result as IngredientLookupResult;
  };

  const refreshQuickItems = async () => {
    const [quickRes, sharedQuickRes] = await Promise.all([
      authFetch('/api/quick-items'),
      authFetch('/api/quick-items/shared'),
    ]);
    if (quickRes.ok) setQuickItems((await quickRes.json()).quickItems ?? []);
    if (sharedQuickRes.ok) setSharedQuickItems((await sharedQuickRes.json()).quickItems ?? []);
  };

  const handleSaveQuickItem = async (payload: {
    name: string;
    servingNote: string;
    calories: number;
    protein: number;
    fat: number;
    totalCarbs: number;
    fiber: number;
    isShared?: boolean;
  }): Promise<QuickItem> => {
    const res = await authFetch('/api/quick-items', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not save quick item.');
    const created: QuickItem = body.quickItem;
    await refreshQuickItems();
    return created;
  };

  const handleUpdateQuickItem = async (
    id: number,
    payload: {
      name: string;
      servingNote: string;
      calories: number;
      protein: number;
      fat: number;
      totalCarbs: number;
      fiber: number;
      isShared?: boolean;
    }
  ): Promise<QuickItem> => {
    const res = await authFetch(`/api/quick-items/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not update quick item.');
    const updated: QuickItem = body.quickItem;
    await refreshQuickItems();
    return updated;
  };

  const handleToggleShareQuickItem = async (id: number, isShared: boolean) => {
    const res = await authFetch(`/api/quick-items/${id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ isShared }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Could not update quick item sharing.');
    await refreshQuickItems();
  };

  const handleCloneQuickItem = async (id: number) => {
    const res = await authFetch(`/api/quick-items/${id}/clone`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Could not clone quick item.');
    await refreshQuickItems();
  };

  const handleQuickLogQuickItem = async (item: QuickItem) => {
    await handleLogMeal({
      entryName: item.name,
      calories: item.calories,
      protein: item.protein,
      fat: item.fat,
      totalCarbs: item.totalCarbs,
      fiber: item.fiber,
      mealSlot: 'Snack',
      logDate: selectedDate,
      notes: item.servingNote,
    });
    setActiveTab('today');
  };

  const handleLookupQuickShareCode = async (code: string): Promise<QuickItem | null> => {
    const res = await authFetch(`/api/quick-items/share-lookup/${encodeURIComponent(code)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.quickItem ?? null;
  };

  const handleDeleteQuickItem = async (id: number) => {
    const res = await authFetch(`/api/quick-items/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await refreshQuickItems();
    }
  };

  const handleParseNutritionLabel = async (
    imageBase64: string,
    mimeType: string
  ): Promise<NutritionLabelResult> => {
    const res = await authFetch('/api/quick-items/parse-label', {
      method: 'POST',
      body: JSON.stringify({ imageBase64, mimeType }),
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

  const handleLookupShareCode = async (code: string): Promise<Meal | null> => {
    const res = await authFetch(`/api/meals/share-lookup/${encodeURIComponent(code)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.meal ?? null;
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
    if (res.ok) {
      const data = await res.json();
      setUserProfile(data.user);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6FAF7] flex items-center justify-center">
        <div className="text-sm font-medium text-[#527062]">Loading SnapCarb...</div>
      </div>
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
  const navItems: { id: ActiveTab; label: string; icon: typeof CalendarCheck }[] = [
    { id: 'today', label: 'Today', icon: CalendarCheck },
    { id: 'meals', label: 'My Meals', icon: ChefHat },
    { id: 'community', label: 'Community', icon: Globe },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'goals', label: 'Goals', icon: Target },
    ...(isAdmin ? [{ id: 'admin' as const, label: 'Admin', icon: Shield }] : []),
  ];

  return (
    <div className="min-h-screen bg-[#F6FAF7] text-[#132A20] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#E2EBE4] p-5 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2">
            {!avatarFailed ? (
              <img
                src="/src/assets/images/avatar_chef_badge_1797274290023.jpg"
                alt="SnapCarb mascot"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-10 h-10 rounded-xl object-cover border border-[#E2EBE4]"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center">
                <ChefHat className="w-5 h-5" />
              </div>
            )}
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
          </nav>
        </div>

        <div className="pt-4 border-t border-[#EDF5EF] space-y-2.5">
          <div className="px-2">
            <div className="text-sm font-semibold text-[#132A20] truncate">
              {userProfile.displayName}
            </div>
            <div className="text-xs text-[#527062] truncate">
              {userProfile.email} · {isAdmin ? 'Admin' : 'Member'}
            </div>
          </div>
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
        {/* Mobile Top Bar (compact <=52px) */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#E2EBE4] px-4 flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="font-display text-lg font-bold text-[#132A20] whitespace-nowrap">
              SnapCarb
            </span>
            <span className="font-mono text-[11px] font-medium text-[#527062] whitespace-nowrap">
              v{__APP_VERSION__}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <PWAInstallButton compact />
            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  activeTab === 'admin'
                    ? 'bg-[#132A20] text-white'
                    : 'bg-[#F6FAF7] text-[#476355]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="min-h-[38px] min-w-[38px] rounded-lg border border-[#E2EBE4] flex items-center justify-center text-[#476355] cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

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
              quickItems={quickItems}
              sharedQuickItems={sharedQuickItems}
              allowCommunitySharing={allowCommunitySharing}
              loading={logsLoading}
              onLogMeal={handleLogMeal}
              onUpdateLog={handleUpdateLog}
              onMoveLog={handleMoveLog}
              onDeleteLog={handleDeleteLog}
              onSaveQuickItem={handleSaveQuickItem}
              onUpdateQuickItem={handleUpdateQuickItem}
              onDeleteQuickItem={handleDeleteQuickItem}
              onToggleShareQuickItem={handleToggleShareQuickItem}
              onCloneQuickItem={handleCloneQuickItem}
              onParseNutritionLabel={handleParseNutritionLabel}
              onLookupBarcode={handleLookupBarcode}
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
              onLogMealToday={handleQuickLogMeal}
              onCreateIngredient={handleCreateIngredient}
              onLookupIngredient={handleLookupIngredient}
              onLookupBarcode={handleLookupBarcode}
            />
          )}

          {activeTab === 'community' && (
            <CommunityView
              sharedMeals={sharedMeals}
              sharedQuickItems={sharedQuickItems}
              onCloneMeal={handleCloneMeal}
              onLogSharedMeal={handleQuickLogMeal}
              onLookupCode={handleLookupShareCode}
              onCloneQuickItem={handleCloneQuickItem}
              onLogSharedQuickItem={handleQuickLogQuickItem}
              onLookupQuickCode={handleLookupQuickShareCode}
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
            />
          )}

          {activeTab === 'admin' && isAdmin && (
            <AdminView
              currentUserId={userProfile.id}
              onRefreshGlobalData={loadWorkspace}
            />
          )}
        </main>

        {/* Mobile Fixed Bottom Thumb Bar (5 destinations max) */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-[#E2EBE4] grid grid-cols-5 items-center"
        >
          {[
            { id: 'today' as const, label: 'Today', icon: CalendarCheck },
            { id: 'meals' as const, label: 'Meals', icon: ChefHat },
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
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  active ? 'text-[#15803D]' : 'text-[#527062]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-semibold tracking-tight">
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
