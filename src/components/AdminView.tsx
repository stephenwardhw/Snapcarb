import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Globe,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ScanBarcode,
  Search,
  Shield,
  Sparkles,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { IngredientFormModal } from './IngredientFormModal.tsx';
import type {
  AppPolicy,
  AuditLogRow,
  Ingredient,
  IngredientLookupResult,
  IngredientPayload,
  NetworkPolicy,
  NutritionLabelResult,
} from '../types.ts';

interface AdminUserRow {
  id: number;
  email: string;
  displayName: string;
  role: string;
  isActive: boolean;
  mealCount: number;
  logCount: number;
  lastActiveAt: string;
}

interface AdminMealRow {
  id: number;
  name: string;
  category: string;
  isShared: boolean;
  isFeatured: boolean;
  totalNetCarbs: number;
  totalCalories: number;
  cloneCount: number;
  shareCode: string;
  authorName: string;
  authorEmail: string;
}

interface AdminViewProps {
  currentUserId: number;
  onRefreshGlobalData: () => Promise<void>;
  onSaveIngredient: (payload: IngredientPayload, editId?: number) => Promise<Ingredient>;
  onLookupIngredient: (query: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onLookupBarcode: (code: string, signal?: AbortSignal) => Promise<IngredientLookupResult>;
  onParseNutritionLabel: (
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ) => Promise<NutritionLabelResult>;
}

const PAGE_SIZE_OPTIONS = [
  { value: '25', label: '25' },
  { value: '50', label: '50' },
  { value: '100', label: '100' },
  { value: '250', label: '250' },
  { value: '1000', label: '1000' },
  { value: 'all', label: 'All' },
] as const;

type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number]['value'];

function PaginationControls({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  label,
}: {
  totalItems: number;
  page: number;
  pageSize: PageSizeOption;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: PageSizeOption) => void;
  label: string;
}) {
  const numericSize = pageSize === 'all' ? Math.max(1, totalItems) : Number(pageSize);
  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(totalItems / numericSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * numericSize + 1;
  const end =
    totalItems === 0
      ? 0
      : pageSize === 'all'
        ? totalItems
        : Math.min(totalItems, safePage * numericSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#EDF5EF] text-xs text-[#527062]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono tabular-nums">
          {totalItems === 0 ? '0 results' : `Showing ${start}–${end} of ${totalItems}`}
        </span>
        <label className="inline-flex items-center gap-1.5">
          <span>Show</span>
          <select
            aria-label={`${label} per page`}
            value={pageSize}
            onChange={(e) => onPageSizeChange(e.target.value as PageSizeOption)}
            className="min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs font-semibold text-[#132A20] cursor-pointer"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label={`Previous ${label} page`}
            className="min-h-[34px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>
          <span className="font-mono tabular-nums font-semibold text-[#132A20]">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label={`Next ${label} page`}
            className="min-h-[34px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-[#132A20] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export const AdminView: React.FC<AdminViewProps> = ({
  currentUserId,
  onRefreshGlobalData,
  onSaveIngredient,
  onLookupIngredient,
  onLookupBarcode,
  onParseNutritionLabel,
}) => {
  const [tab, setTab] = useState<'users' | 'content' | 'settings' | 'logs'>('users');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [stats, setStats] = useState({
    totalUsers: 0,
    activeUsers: 0,
    totalMeals: 0,
    sharedMeals: 0,
    logsToday: 0,
  });
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [mealsList, setMealsList] = useState<AdminMealRow[]>([]);
  const [ingredientsList, setIngredientsList] = useState<Ingredient[]>([]);
  const [auditRows, setAuditRows] = useState<AuditLogRow[]>([]);

  const [networkPolicy, setNetworkPolicy] = useState<NetworkPolicy>({
    mode: 'off',
    allowedCidrs: [],
  });
  const [cidrText, setCidrText] = useState('');
  const [detectedIp, setDetectedIp] = useState('');
  const [appPolicy, setAppPolicy] = useState<AppPolicy>({
    allowCommunitySharing: true,
    defaultNetCarbsGoal: 25,
    defaultProteinGoal: 110,
    defaultFatGoal: 130,
    defaultCaloriesGoal: 1750,
    announcement: '',
  });

  const [runtimeConfig, setRuntimeConfig] = useState<{
    authMode: string;
    connectionType: string;
    sqlHostLabel: string;
    databaseName: string;
    activeSessions: number;
  } | null>(null);

  // Create local user form
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'user' | 'creator' | 'admin'>('user');
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [generatingCodeForId, setGeneratingCodeForId] = useState<number | null>(null);
  const [generatedResetCode, setGeneratedResetCode] = useState<{
    userId: number;
    email: string;
    code: string;
    expiresAt: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Unified Ingredient modal (barcode scan, nutrition label scan, add/edit any ingredient)
  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [ingModalMode, setIngModalMode] = useState<'barcode' | 'label' | null>(null);
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);

  // Search & pagination for Content tab (meals and ingredients)
  const [mealSearch, setMealSearch] = useState('');
  const [mealPageSize, setMealPageSize] = useState<PageSizeOption>('25');
  const [mealPage, setMealPage] = useState(1);

  const [ingSearch, setIngSearch] = useState('');
  const [ingPageSize, setIngPageSize] = useState<PageSizeOption>('25');
  const [ingPage, setIngPage] = useState(1);

  const filteredMeals = useMemo(() => {
    const q = mealSearch.trim().toLowerCase();
    if (!q) return mealsList;
    return mealsList.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        m.authorEmail.toLowerCase().includes(q) ||
        m.shareCode.toLowerCase().includes(q)
    );
  }, [mealsList, mealSearch]);

  const mealTotalPages =
    mealPageSize === 'all'
      ? 1
      : Math.max(1, Math.ceil(filteredMeals.length / Number(mealPageSize)));
  const safeMealPage = Math.min(mealPage, mealTotalPages);

  const paginatedMeals = useMemo(() => {
    if (mealPageSize === 'all') return filteredMeals;
    const size = Number(mealPageSize);
    const start = (safeMealPage - 1) * size;
    return filteredMeals.slice(start, start + size);
  }, [filteredMeals, mealPageSize, safeMealPage]);

  const filteredIngredients = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    if (!q) return ingredientsList;
    return ingredientsList.filter((ing) => {
      const scope = ing.isGlobal ? 'global' : 'shared';
      return (
        ing.name.toLowerCase().includes(q) ||
        ing.category.toLowerCase().includes(q) ||
        (ing.authorName ?? '').toLowerCase().includes(q) ||
        (ing.barcode ?? '').includes(q) ||
        scope.includes(q)
      );
    });
  }, [ingredientsList, ingSearch]);

  const ingTotalPages =
    ingPageSize === 'all'
      ? 1
      : Math.max(1, Math.ceil(filteredIngredients.length / Number(ingPageSize)));
  const safeIngPage = Math.min(ingPage, ingTotalPages);

  const paginatedIngredients = useMemo(() => {
    if (ingPageSize === 'all') return filteredIngredients;
    const size = Number(ingPageSize);
    const start = (safeIngPage - 1) * size;
    return filteredIngredients.slice(start, start + size);
  }, [filteredIngredients, ingPageSize, safeIngPage]);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, usrRes, cntRes, setRes, logRes] = await Promise.all([
        authFetch('/api/admin/overview'),
        authFetch('/api/admin/users'),
        authFetch('/api/admin/content'),
        authFetch('/api/admin/settings'),
        authFetch('/api/admin/logs'),
      ]);

      if (!ovRes.ok) {
        const body = await ovRes.json().catch(() => ({}));
        throw new Error(body.error || 'Admin access unavailable.');
      }

      const ov = await ovRes.json();
      const usr = await usrRes.json();
      const cnt = await cntRes.json();
      const st = await setRes.json();
      const lg = await logRes.json();

      setStats(ov.stats);
      setUsersList(usr.users ?? []);
      setMealsList(cnt.meals ?? []);
      setIngredientsList(cnt.ingredients ?? []);
      setNetworkPolicy(st.networkPolicy);
      setCidrText((st.networkPolicy?.allowedCidrs ?? []).join('\n'));
      setAppPolicy(st.appPolicy);
      setDetectedIp(st.detectedClientIp || '');
      setRuntimeConfig(st.runtimeConfig ?? null);
      setAuditRows(lg.logs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  };

  const updateUser = async (
    id: number,
    patch: { role?: 'user' | 'creator' | 'admin'; isActive?: boolean }
  ) => {
    setError(null);
    const res = await authFetch(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    const body = await res.json();
    if (!res.ok) {
      setError(body.error || 'Failed to update user.');
      return;
    }
    showNotice('User account updated.');
    await loadAdminData();
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await authFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: newUserEmail,
        displayName: newUserName,
        password: newUserPassword,
        role: newUserRole,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      setError(body.error || 'Unable to create user.');
      return;
    }
    setNewUserEmail('');
    setNewUserName('');
    setNewUserPassword('');
    setNewUserRole('user');
    showNotice('Local PostgreSQL user created.');
    await loadAdminData();
  };

  const handleResetUserPassword = async (id: number) => {
    setError(null);
    const res = await authFetch(`/api/admin/users/${id}/password`, {
      method: 'PATCH',
      body: JSON.stringify({ password: resetPasswordVal }),
    });
    const body = await res.json();
    if (!res.ok) {
      setError(body.error || 'Unable to reset password.');
      return;
    }
    setResetUserId(null);
    setResetPasswordVal('');
    showNotice('Password reset and existing user sessions revoked.');
  };

  const handleGenerateResetCode = async (id: number) => {
    setError(null);
    setGeneratingCodeForId(id);
    setCopiedCode(false);
    try {
      const res = await authFetch(`/api/admin/users/${id}/reset-code`, {
        method: 'POST',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || 'Unable to generate reset code.');
        return;
      }
      setGeneratedResetCode({
        userId: id,
        email: body.email,
        code: body.code,
        expiresAt: body.expiresAt,
      });
    } finally {
      setGeneratingCodeForId(null);
    }
  };

  const moderateMeal = async (
    id: number,
    patch: { isShared?: boolean; isFeatured?: boolean }
  ) => {
    const res = await authFetch(`/api/admin/meals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      showNotice('Meal moderation saved.');
      await Promise.all([loadAdminData(), onRefreshGlobalData()]);
    }
  };

  const deleteMeal = async (id: number) => {
    const res = await authFetch(`/api/admin/meals/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showNotice('Meal removed.');
      await Promise.all([loadAdminData(), onRefreshGlobalData()]);
    }
  };

  const handleSaveIngredientFromAdmin = async (
    payload: IngredientPayload,
    editId?: number
  ): Promise<Ingredient> => {
    const saved = await onSaveIngredient(payload, editId);
    showNotice(editId ? 'Ingredient updated.' : 'Ingredient added to catalog.');
    await Promise.all([loadAdminData(), onRefreshGlobalData()]);
    return saved;
  };

  const deleteIngredient = async (id: number) => {
    setError(null);
    const res = await authFetch(`/api/admin/ingredients/${id}`, { method: 'DELETE' });
    const body = await res.json();
    if (!res.ok) {
      setError(body.error || 'Cannot delete ingredient.');
      return;
    }
    showNotice('Ingredient deleted.');
    await Promise.all([loadAdminData(), onRefreshGlobalData()]);
  };

  const appendCidrs = (entries: string[]) => {
    const existing = cidrText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const merged = [...new Set([...existing, ...entries])];
    setCidrText(merged.join('\n'));
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cidrs = cidrText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const res = await authFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        networkPolicy: {
          mode: networkPolicy.mode,
          allowedCidrs: cidrs,
        },
        appPolicy,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      setError(body.error || 'Could not save system settings.');
      return;
    }
    showNotice('System and network security settings saved.');
    await Promise.all([loadAdminData(), onRefreshGlobalData()]);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">
            Administration Console
          </h2>
          <p className="text-sm text-[#527062]">
            Manage users, moderate shared recipes, maintain ingredients, and enforce LAN/VPN rules.
          </p>
        </div>

        <button
          type="button"
          onClick={loadAdminData}
          className="min-h-[42px] px-4 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#F6FAF7] text-xs font-semibold text-[#132A20] inline-flex items-center gap-2 self-start cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#991B1B] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl bg-[#EDF5EF] border border-[#86EFAC] text-sm font-medium text-[#166534]">
          {notice}
        </div>
      )}

      {/* Overview Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Users', val: stats.totalUsers },
          { label: 'Active Accounts', val: stats.activeUsers },
          { label: 'Total Meals', val: stats.totalMeals },
          { label: 'Shared Recipes', val: stats.sharedMeals },
          { label: 'Logs Today', val: stats.logsToday },
        ].map((s) => (
          <div key={s.label} className="bg-white rounded-2xl border border-[#E2EBE4] p-4">
            <span className="text-xs text-[#527062]">{s.label}</span>
            <p className="mt-1 font-mono text-2xl font-bold text-[#132A20] tabular-nums">
              {s.val}
            </p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-white border border-[#E2EBE4] rounded-xl overflow-x-auto">
        {[
          { id: 'users', label: 'Users' },
          { id: 'content', label: 'Content & Foods' },
          { id: 'settings', label: 'System & LAN/VPN' },
          { id: 'logs', label: 'PM2 Audit Logs' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-[#132A20] text-white'
                : 'text-[#527062] hover:text-[#132A20]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-8 space-y-3">
          <div className="h-6 w-48 bg-[#EDF5EF] rounded animate-pulse" />
          <div className="h-12 w-full bg-[#F6FAF7] rounded-xl animate-pulse" />
          <div className="h-12 w-full bg-[#F6FAF7] rounded-xl animate-pulse" />
        </div>
      ) : null}

      {!loading && tab === 'users' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateUser}
            className="bg-white rounded-2xl border border-[#E2EBE4] p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                Display Name
              </label>
              <input
                type="text"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Sam Taylor"
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                Email
              </label>
              <input
                type="email"
                required
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="sam@local.lan"
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                Initial Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="Min 8 chars"
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#476355] mb-1">
                Role
              </label>
              <select
                value={newUserRole}
                onChange={(e) =>
                  setNewUserRole(e.target.value as 'user' | 'creator' | 'admin')
                }
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] bg-white text-xs"
              >
                <option value="user">Regular User</option>
                <option value="creator">Creator (all ingredients)</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add User</span>
            </button>
          </form>

          {generatedResetCode && (
            <div className="bg-[#EDF5EF] border border-[#86EFAC] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#166534]">
                  <KeyRound className="w-4 h-4" />
                  <span>Single-Use Password Reset Code for {generatedResetCode.email}</span>
                </div>
                <p className="text-xs text-[#476355]">
                  Share this code with the user to enter under &ldquo;Forgot password?&rdquo; on the sign-in screen. Expires{' '}
                  {new Date(generatedResetCode.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <code className="px-3 py-2 rounded-xl bg-white border border-[#86EFAC] font-mono text-base font-bold tracking-widest text-[#132A20]">
                  {generatedResetCode.code}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(generatedResetCode.code);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 2000);
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGeneratedResetCode(null)}
                  className="min-h-[38px] px-2.5 rounded-xl border border-[#A7D7B8] text-xs font-semibold text-[#476355] hover:bg-white cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-[#E2EBE4] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E2EBE4] bg-[#F6FAF7] text-xs text-[#527062]">
                    <th className="py-3 px-4 font-semibold">User</th>
                    <th className="py-3 px-4 font-semibold">Role</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Meals</th>
                    <th className="py-3 px-4 font-semibold text-right">Logs</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF5EF]">
                  {usersList.map((u) => {
                    const isSelf = u.id === currentUserId;
                    return (
                      <tr key={u.id} className="hover:bg-[#F6FAF7]/60">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#132A20]">{u.displayName}</div>
                          <div className="text-xs text-[#527062]">{u.email}</div>
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold">
                          {u.role === 'admin'
                            ? 'Admin'
                            : u.role === 'creator'
                              ? 'Creator'
                              : 'Regular User'}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <span className={u.isActive ? 'text-[#15803D] font-semibold' : 'text-[#DC2626] font-semibold'}>
                            {u.isActive ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">{u.mealCount}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">{u.logCount}</td>
                        <td className="py-3 px-4 text-right">
                          {isSelf ? (
                            <span className="text-xs text-[#6B8779]">Current session</span>
                          ) : resetUserId === u.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="password"
                                minLength={8}
                                placeholder="New password"
                                value={resetPasswordVal}
                                onChange={(e) => setResetPasswordVal(e.target.value)}
                                className="w-28 min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => handleResetUserPassword(u.id)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetUserId(null);
                                  setResetPasswordVal('');
                                }}
                                className="min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] text-xs cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={generatingCodeForId === u.id}
                                onClick={() => handleGenerateResetCode(u.id)}
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#D4E2D7] text-xs font-semibold text-[#15803D] hover:bg-[#EDF5EF] cursor-pointer disabled:opacity-60"
                              >
                                {generatingCodeForId === u.id ? 'Issuing...' : 'Reset Code'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetUserId(u.id);
                                  setResetPasswordVal('');
                                }}
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#D4E2D7] text-xs font-semibold text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                              >
                                Reset PW
                              </button>
                              <select
                                aria-label={`Role for ${u.displayName}`}
                                value={
                                  u.role === 'admin' || u.role === 'creator'
                                    ? u.role
                                    : 'user'
                                }
                                onChange={(e) =>
                                  updateUser(u.id, {
                                    role: e.target.value as 'user' | 'creator' | 'admin',
                                  })
                                }
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#D4E2D7] bg-white text-xs font-semibold text-[#132A20] cursor-pointer"
                              >
                                <option value="user">User</option>
                                <option value="creator">Creator</option>
                                <option value="admin">Admin</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => updateUser(u.id, { isActive: !u.isActive })}
                                className="min-h-[36px] px-3 rounded-lg border border-[#D4E2D7] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-[#F6FAF7]"
                              >
                                {u.isActive ? (
                                  <>
                                    <UserX className="w-3.5 h-3.5 text-[#DC2626]" />
                                    <span>Suspend</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3.5 h-3.5 text-[#15803D]" />
                                    <span>Activate</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {!loading && tab === 'content' && (
        <div className="space-y-6">
          {/* Meal Moderation */}
          <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="font-display text-lg font-bold text-[#132A20]">
                User &amp; Community Meals (
                {mealSearch.trim()
                  ? `${filteredMeals.length} of ${mealsList.length}`
                  : mealsList.length}
                )
              </h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={mealSearch}
                  onChange={(e) => {
                    setMealSearch(e.target.value);
                    setMealPage(1);
                  }}
                  placeholder="Search name, author, code..."
                  aria-label="Search meals"
                  className="w-full min-h-[38px] pl-9 pr-8 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-xs text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                />
                {mealSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setMealSearch('');
                      setMealPage(1);
                    }}
                    aria-label="Clear meal search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#6B8779] hover:text-[#132A20] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {paginatedMeals.length === 0 ? (
              <p className="py-6 text-center text-sm text-[#527062]">
                {mealSearch.trim()
                  ? `No meals match "${mealSearch.trim()}".`
                  : 'No meals found.'}
              </p>
            ) : (
              <div className="divide-y divide-[#EDF5EF]">
                {paginatedMeals.map((m) => (
                  <div key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#132A20]">{m.name}</p>
                      <p className="text-xs text-[#527062] font-mono tabular-nums">
                        {m.category} · by {m.authorName} ({m.authorEmail}) · {m.totalNetCarbs}g net · Code {m.shareCode}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => moderateMeal(m.id, { isFeatured: !m.isFeatured })}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                          m.isFeatured
                            ? 'bg-[#EDF5EF] border-[#15803D] text-[#15803D]'
                            : 'border-[#D4E2D7] text-[#476355]'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{m.isFeatured ? 'Featured' : 'Feature'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => moderateMeal(m.id, { isShared: !m.isShared })}
                        className="min-h-[36px] px-3 rounded-lg border border-[#D4E2D7] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {m.isShared ? (
                          <>
                            <Globe className="w-3.5 h-3.5 text-[#15803D]" />
                            <span>Unshare</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5 text-[#527062]" />
                            <span>Private</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMeal(m.id)}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-[#D4E2D7] flex items-center justify-center text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                        aria-label={`Delete ${m.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <PaginationControls
              totalItems={filteredMeals.length}
              page={safeMealPage}
              pageSize={mealPageSize}
              onPageChange={setMealPage}
              onPageSizeChange={(size) => {
                setMealPageSize(size);
                setMealPage(1);
              }}
              label="meals"
            />
          </div>

          {/* Global & Shared Ingredients Catalog */}
          <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#132A20]">
                  Ingredient Catalog (
                  {ingSearch.trim()
                    ? `${filteredIngredients.length} of ${ingredientsList.length}`
                    : ingredientsList.length}
                  )
                </h3>
                <p className="text-xs text-[#527062]">
                  Creators and Admins can add, edit, or scan barcodes and nutrition labels for any catalog item.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode('barcode');
                    setIngModalOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  <span>Scan Barcode</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode('label');
                    setIngModalOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-[#A7D7B8] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-[#15803D] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Read Label</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIng(null);
                    setIngModalMode(null);
                    setIngModalOpen(true);
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Ingredient</span>
                </button>
              </div>
            </div>

            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={ingSearch}
                onChange={(e) => {
                  setIngSearch(e.target.value);
                  setIngPage(1);
                }}
                placeholder="Search name, category, barcode, author..."
                aria-label="Search ingredients"
                className="w-full min-h-[38px] pl-9 pr-8 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-xs text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D]"
              />
              {ingSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setIngSearch('');
                    setIngPage(1);
                  }}
                  aria-label="Clear ingredient search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#6B8779] hover:text-[#132A20] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {paginatedIngredients.length === 0 ? (
              <p className="py-6 text-center text-sm text-[#527062]">
                {ingSearch.trim()
                  ? `No ingredients match "${ingSearch.trim()}".`
                  : 'No ingredients found.'}
              </p>
            ) : (
              <div className="divide-y divide-[#EDF5EF]">
                {paginatedIngredients.map((ing) => (
                  <div key={ing.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#132A20]">{ing.name}</span>
                      <span className="text-[#527062] ml-2 font-mono tabular-nums">
                        {ing.category} · {ing.isGlobal ? 'Global' : `Shared (${ing.authorName || 'Member'})`} · {ing.caloriesPer100g} kcal/100g
                        {ing.barcode ? ` · UPC ${ing.barcode}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingIng(ing);
                          setIngModalMode(null);
                          setIngModalOpen(true);
                        }}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E2EBE4] flex items-center justify-center text-[#476355] hover:bg-[#F6FAF7] cursor-pointer"
                        aria-label={`Edit ${ing.name}`}
                        title="Edit ingredient"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteIngredient(ing.id)}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E2EBE4] flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                        aria-label={`Delete ${ing.name}`}
                        title="Delete ingredient"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <PaginationControls
              totalItems={filteredIngredients.length}
              page={safeIngPage}
              pageSize={ingPageSize}
              onPageChange={setIngPage}
              onPageSizeChange={(size) => {
                setIngPageSize(size);
                setIngPage(1);
              }}
              label="ingredients"
            />
          </div>
        </div>
      )}

      {!loading && tab === 'settings' && (
        <form onSubmit={saveSettings} className="space-y-6">
          {runtimeConfig && (
            <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <span className="text-xs text-[#527062]">Auth Provider</span>
                <p className="font-mono text-sm font-semibold text-[#132A20] mt-0.5">
                  {runtimeConfig.authMode === 'local' ? 'Local PostgreSQL' : 'Hybrid (PG + OAuth)'}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#527062]">DB Connection</span>
                <p className="font-mono text-sm font-semibold text-[#132A20] mt-0.5">
                  {runtimeConfig.connectionType} · {runtimeConfig.sqlHostLabel}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#527062]">Database</span>
                <p className="font-mono text-sm font-semibold text-[#132A20] mt-0.5">
                  {runtimeConfig.databaseName}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#527062]">Active PG Sessions</span>
                <p className="font-mono text-sm font-semibold text-[#15803D] tabular-nums mt-0.5">
                  {runtimeConfig.activeSessions}
                </p>
              </div>
            </div>
          )}

          {/* Local Network / VPN Restriction */}
          <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FEF3C7] text-[#D97706] flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#132A20]">
                  Local Network &amp; VPN Access Restriction
                </h3>
                <p className="text-xs text-[#527062] mt-0.5">
                  Restrict API routes or the Admin Console to private LAN subnets and VPN CIDR ranges. Your current detected IP is{' '}
                  <span className="font-mono font-semibold text-[#132A20]">{detectedIp || 'unknown'}</span>.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { id: 'off', label: 'Off (Allow Any Network)', desc: 'Standard authenticated access' },
                { id: 'admin_only', label: 'Admin Console Only (/admin)', desc: 'Restrict /admin & /api/admin/* to LAN & VPN; app open to all' },
                { id: 'all_routes', label: 'Entire App (Strict LAN/VPN)', desc: 'Block all non-allowlisted IPs' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setNetworkPolicy((prev) => ({
                      ...prev,
                      mode: opt.id as NetworkPolicy['mode'],
                    }))
                  }
                  className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                    networkPolicy.mode === opt.id
                      ? 'bg-[#EDF5EF] border-[#15803D]'
                      : 'bg-white border-[#E2EBE4]'
                  }`}
                >
                  <div className="text-sm font-semibold text-[#132A20]">{opt.label}</div>
                  <div className="text-xs text-[#527062] mt-1">{opt.desc}</div>
                </button>
              ))}
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label className="text-xs font-semibold text-[#476355]">
                  Allowed IPv4 / CIDR Ranges (one per line)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => appendCidrs(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'])}
                    className="px-2.5 py-1 rounded-lg bg-[#F6FAF7] border border-[#D4E2D7] text-[11px] font-semibold text-[#132A20] cursor-pointer"
                  >
                    + Private LAN (RFC1918)
                  </button>
                  <button
                    type="button"
                    onClick={() => appendCidrs(['100.64.0.0/10'])}
                    className="px-2.5 py-1 rounded-lg bg-[#F6FAF7] border border-[#D4E2D7] text-[11px] font-semibold text-[#132A20] cursor-pointer"
                  >
                    + Tailscale / WireGuard VPN
                  </button>
                  {detectedIp && (
                    <button
                      type="button"
                      onClick={() => appendCidrs([`${detectedIp}/32`])}
                      className="px-2.5 py-1 rounded-lg bg-[#EDF5EF] border border-[#86EFAC] text-[11px] font-semibold text-[#15803D] cursor-pointer"
                    >
                      + My IP ({detectedIp})
                    </button>
                  )}
                </div>
              </div>
              <textarea
                rows={4}
                value={cidrText}
                onChange={(e) => setCidrText(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#D4E2D7] font-mono text-xs"
                placeholder="127.0.0.1/32&#10;192.168.0.0/16&#10;100.64.0.0/10"
              />
            </div>
          </div>

          {/* System Defaults & Sharing Policy */}
          <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              Application Defaults &amp; Community Policy
            </h3>

            <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] cursor-pointer">
              <div>
                <span className="text-sm font-semibold text-[#132A20] block">
                  Allow Users to Share Defined Meals
                </span>
                <span className="text-xs text-[#527062]">
                  When disabled, users can still build private meals without publishing to Community.
                </span>
              </div>
              <input
                type="checkbox"
                checked={appPolicy.allowCommunitySharing}
                onChange={(e) =>
                  setAppPolicy((prev) => ({
                    ...prev,
                    allowCommunitySharing: e.target.checked,
                  }))
                }
                className="w-5 h-5 accent-[#15803D]"
              />
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">Default Net Carbs (g)</label>
                <input type="number" value={appPolicy.defaultNetCarbsGoal} onChange={(e) => setAppPolicy((p) => ({ ...p, defaultNetCarbsGoal: Number(e.target.value) || 25 }))} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">Default Protein (g)</label>
                <input type="number" value={appPolicy.defaultProteinGoal} onChange={(e) => setAppPolicy((p) => ({ ...p, defaultProteinGoal: Number(e.target.value) || 110 }))} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">Default Fat (g)</label>
                <input type="number" value={appPolicy.defaultFatGoal} onChange={(e) => setAppPolicy((p) => ({ ...p, defaultFatGoal: Number(e.target.value) || 130 }))} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">Default Calories</label>
                <input type="number" value={appPolicy.defaultCaloriesGoal} onChange={(e) => setAppPolicy((p) => ({ ...p, defaultCaloriesGoal: Number(e.target.value) || 1750 }))} className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#476355] mb-1">
                Community Banner Announcement (optional)
              </label>
              <input
                type="text"
                value={appPolicy.announcement}
                onChange={(e) => setAppPolicy((p) => ({ ...p, announcement: e.target.value }))}
                placeholder="e.g. Weekly low-carb recipe challenge starts Monday!"
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] text-sm"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[44px] px-6 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer"
              >
                Save All Settings
              </button>
            </div>
          </div>
        </form>
      )}

      {!loading && tab === 'logs' && (
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              Recent Security &amp; PM2 Audit Events
            </h3>
            <span className="text-xs text-[#527062]">
              Mirrored to PM2 stdout/stderr logs
            </span>
          </div>
          {auditRows.length === 0 ? (
            <p className="text-sm text-[#6B8779] py-4">No audit events recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#EDF5EF] max-h-[460px] overflow-y-auto">
              {auditRows.map((row) => (
                <div key={row.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className={`font-mono font-semibold mr-2 ${row.level === 'SECURITY' ? 'text-[#EA580C]' : row.level === 'WARN' ? 'text-[#D97706]' : 'text-[#15803D]'}`}>
                      [{row.level}/{row.category}]
                    </span>
                    <span className="text-[#132A20]">{row.message}</span>
                  </div>
                  <div className="font-mono text-[#6B8779] tabular-nums shrink-0">
                    {row.actorEmail} · {row.ipAddress || 'local'} · {new Date(row.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <IngredientFormModal
        open={ingModalOpen}
        onClose={() => {
          setIngModalOpen(false);
          setEditingIng(null);
          setIngModalMode(null);
        }}
        editingIngredient={editingIng}
        canMarkGlobal={true}
        defaultGlobal={!editingIng}
        showFavoriteToggle={false}
        initialMode={ingModalMode}
        onSave={handleSaveIngredientFromAdmin}
        onLookupIngredient={onLookupIngredient}
        onLookupBarcode={onLookupBarcode}
        onParseNutritionLabel={onParseNutritionLabel}
      />
    </div>
  );
};
