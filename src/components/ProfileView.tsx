import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
} from 'lucide-react';
import { authFetch, setLocalSessionToken } from '../lib/firebase.ts';
import type { AccountStats, ActiveSessionInfo, UserProfile } from '../types.ts';

interface ProfileViewProps {
  user: UserProfile;
  accountStats: AccountStats;
  onUpdateDisplayName: (displayName: string) => Promise<void>;
  onPasswordChanged?: () => void;
  onSignOut: () => Promise<void>;
}

function getInitials(name: string, email: string): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatRoleLabel(role: string): string {
  if (role === 'admin') return 'Admin';
  if (role === 'creator') return 'Creator';
  return 'Member';
}

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function describeUserAgent(userAgent: string): { label: string; isMobile: boolean } {
  const ua = userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

  let os = 'Unknown OS';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (!ua.trim()) browser = 'Web session';

  return {
    label: ua.trim() ? `${browser} on ${os}` : 'Web session',
    isMobile,
  };
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  accountStats,
  onUpdateDisplayName,
  onPasswordChanged,
  onSignOut,
}) => {
  // Profile details state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwStatus, setPwStatus] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  // Active sessions state
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [sessionsStatus, setSessionsStatus] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const hasPassword = user.hasPassword !== false;

  useEffect(() => {
    setDisplayName(user.displayName);
  }, [user.displayName]);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const res = await authFetch('/api/auth/sessions');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSessionsError(data.error || 'Unable to load active sessions.');
        return;
      }
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } catch {
      setSessionsError('Unable to load active sessions.');
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const otherSessionCount = useMemo(
    () => sessions.filter((s) => !s.isCurrent).length,
    [sessions]
  );

  const passwordsMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileStatus(null);
    setProfileError(null);
    const trimmed = displayName.trim();
    if (!trimmed) {
      setProfileError('Display name is required.');
      return;
    }
    if (trimmed.length > 60) {
      setProfileError('Display name must be 60 characters or fewer.');
      return;
    }
    if (trimmed === user.displayName) {
      setProfileStatus('No changes to save.');
      setTimeout(() => setProfileStatus(null), 2500);
      return;
    }

    setProfileSaving(true);
    try {
      await onUpdateDisplayName(trimmed);
      setProfileStatus('Profile updated.');
      setTimeout(() => setProfileStatus(null), 3000);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwStatus(null);
    setPwError(null);

    if (hasPassword && !currentPassword) {
      setPwError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setPwSaving(true);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: hasPassword ? currentPassword : '',
          newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwError(data.error || 'Could not update password.');
        return;
      }
      if (data.token) {
        setLocalSessionToken(data.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwStatus('Password updated. Other devices have been signed out.');
      onPasswordChanged?.();
      await loadSessions();
    } catch {
      setPwError('Unable to update password right now.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleRevokeSession = async (session: ActiveSessionInfo) => {
    setSessionsError(null);
    setSessionsStatus(null);
    setRevokingId(session.id);
    try {
      const res = await authFetch(`/api/auth/sessions/${session.id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSessionsError(data.error || 'Unable to revoke session.');
        return;
      }
      if (data.isCurrent || session.isCurrent) {
        await onSignOut();
        return;
      }
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      setSessionsStatus('Session revoked.');
      setTimeout(() => setSessionsStatus(null), 3000);
    } catch {
      setSessionsError('Unable to revoke session.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOtherSessions = async () => {
    setSessionsError(null);
    setSessionsStatus(null);
    setRevokingOthers(true);
    try {
      const res = await authFetch('/api/auth/sessions/revoke-others', {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSessionsError(data.error || 'Unable to sign out other devices.');
        return;
      }
      const count = Number(data.revokedCount ?? 0);
      setSessions((prev) => prev.filter((s) => s.isCurrent));
      setSessionsStatus(
        count === 1
          ? 'Signed out 1 other device.'
          : `Signed out ${count} other devices.`
      );
      setTimeout(() => setSessionsStatus(null), 3000);
    } catch {
      setSessionsError('Unable to sign out other devices.');
    } finally {
      setRevokingOthers(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="font-display text-2xl font-bold text-[#132A20]">
          Account &amp; Profile
        </h2>
        <p className="text-sm text-[#527062]">
          Manage your display name, password, and active signed-in devices.
        </p>
      </div>

      {/* Account Summary Header */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-[#132A20] text-white font-display font-bold text-lg flex items-center justify-center shrink-0">
              {getInitials(user.displayName, user.email)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-xl font-bold text-[#132A20] truncate">
                  {user.displayName}
                </h3>
                <span className="px-2.5 py-0.5 rounded-md text-xs font-semibold bg-[#EDF5EF] text-[#166534] border border-[#CBE4D3]">
                  {formatRoleLabel(user.role)}
                </span>
              </div>
              <p className="text-sm text-[#527062] truncate mt-0.5">{user.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:text-right gap-x-6 gap-y-1 text-xs text-[#527062] shrink-0">
            <div>
              <span className="text-[#6B8578]">Member since </span>
              <span className="font-semibold text-[#132A20]">
                {formatDate(user.createdAt)}
              </span>
            </div>
            <div>
              <span className="text-[#6B8578]">Last active </span>
              <span className="font-semibold text-[#132A20]">
                {formatDate(user.lastActiveAt)}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#EDF5EF]">
          <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-4 py-3">
            <div className="text-xs font-medium text-[#527062]">Saved Meals</div>
            <div className="font-display text-2xl font-bold text-[#132A20] mt-0.5">
              {accountStats.mealCount}
            </div>
          </div>
          <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-4 py-3">
            <div className="text-xs font-medium text-[#527062]">Logged Entries</div>
            <div className="font-display text-2xl font-bold text-[#132A20] mt-0.5">
              {accountStats.logCount}
            </div>
          </div>
          <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-4 py-3">
            <div className="text-xs font-medium text-[#527062]">Ingredients Created</div>
            <div className="font-display text-2xl font-bold text-[#132A20] mt-0.5">
              {accountStats.createdIngredientCount}
            </div>
          </div>
          <div className="rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] px-4 py-3">
            <div className="text-xs font-medium text-[#527062]">Favorite Items</div>
            <div className="font-display text-2xl font-bold text-[#132A20] mt-0.5">
              {accountStats.favoriteCount}
            </div>
          </div>
        </div>
      </div>

      {/* Profile Details Form */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <User className="w-4 h-4 text-[#15803D]" />
          <h3 className="font-display text-lg font-bold text-[#132A20]">
            Profile Details
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label
              htmlFor="profile-display-name"
              className="block text-xs font-semibold text-[#476355] mb-1"
            >
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D]/25 focus:border-[#15803D]"
            />
            <p className="text-[11px] text-[#6B8578] mt-1">
              Shown on meals and ingredients you share with the community.
            </p>
          </div>

          <div>
            <label
              htmlFor="profile-email"
              className="block text-xs font-semibold text-[#476355] mb-1"
            >
              Email Address
            </label>
            <input
              id="profile-email"
              type="email"
              readOnly
              value={user.email}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] text-sm text-[#527062] cursor-default"
            />
          </div>

          <div>
            <label
              htmlFor="profile-role"
              className="block text-xs font-semibold text-[#476355] mb-1"
            >
              Account Role
            </label>
            <input
              id="profile-role"
              type="text"
              readOnly
              value={formatRoleLabel(user.role)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] text-sm text-[#527062] cursor-default"
            />
            <p className="text-[11px] text-[#6B8578] mt-1">
              Role permissions are managed by an administrator.
            </p>
          </div>
        </div>

        {profileError && (
          <p className="text-xs font-medium text-[#DC2626]">{profileError}</p>
        )}
        {profileStatus && (
          <p className="text-xs font-medium text-[#15803D] flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            <span>{profileStatus}</span>
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={profileSaving}
            className="min-h-[42px] px-5 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {profileSaving ? 'Saving…' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Password & Security Form */}
      <form
        onSubmit={handlePasswordChange}
        className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-[#15803D]" />
              <h3 className="font-display text-lg font-bold text-[#132A20]">
                Password &amp; Security
              </h3>
            </div>
            <p className="text-xs text-[#527062] mt-1">
              {hasPassword
                ? 'Changing your password will keep this device signed in and sign out all other devices.'
                : 'Your account does not have a local password yet. Set one below to sign in with email and password.'}
            </p>
          </div>
          <span className="shrink-0 text-xs font-medium text-[#166534] bg-[#EDF5EF] border border-[#CBE4D3] px-2.5 py-1 rounded-md">
            {hasPassword ? 'Password set' : 'No password set'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {hasPassword && (
            <div className="sm:col-span-2">
              <label
                htmlFor="current-password"
                className="block text-xs font-semibold text-[#476355] mb-1"
              >
                Current Password
              </label>
              <div className="relative">
                <input
                  id="current-password"
                  type={showCurrentPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border border-[#D4E2D7] text-sm text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D]/25 focus:border-[#15803D]"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword((v) => !v)}
                  aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-[#527062] hover:text-[#132A20] cursor-pointer"
                >
                  {showCurrentPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="new-password"
              className="block text-xs font-semibold text-[#476355] mb-1"
            >
              New Password (min 8 characters)
            </label>
            <div className="relative">
              <input
                id="new-password"
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={8}
                maxLength={200}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border border-[#D4E2D7] text-sm text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D]/25 focus:border-[#15803D]"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((v) => !v)}
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-[#527062] hover:text-[#132A20] cursor-pointer"
              >
                {showNewPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="confirm-password"
              className="block text-xs font-semibold text-[#476355] mb-1"
            >
              Confirm New Password
            </label>
            <div className="relative">
              <input
                id="confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                required
                minLength={8}
                maxLength={200}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={`w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border text-sm text-[#132A20] focus:outline-none focus:ring-2 ${
                  passwordsMismatch
                    ? 'border-[#DC2626] focus:ring-[#DC2626]/20 focus:border-[#DC2626]'
                    : 'border-[#D4E2D7] focus:ring-[#15803D]/25 focus:border-[#15803D]'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((v) => !v)}
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-[#527062] hover:text-[#132A20] cursor-pointer"
              >
                {showConfirmPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
            {passwordsMismatch && (
              <p className="text-[11px] font-medium text-[#DC2626] mt-1">
                Passwords do not match.
              </p>
            )}
          </div>
        </div>

        {pwError && <p className="text-xs font-medium text-[#DC2626]">{pwError}</p>}
        {pwStatus && (
          <p className="text-xs font-medium text-[#15803D] flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            <span>{pwStatus}</span>
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={pwSaving || passwordsMismatch}
            className="min-h-[42px] px-5 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {pwSaving ? 'Updating…' : hasPassword ? 'Update Password' : 'Set Password'}
          </button>
        </div>
      </form>

      {/* Active Sessions */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#15803D]" />
              <h3 className="font-display text-lg font-bold text-[#132A20]">
                Active Sessions
              </h3>
            </div>
            <p className="text-xs text-[#527062] mt-1">
              Review devices signed in to your account and revoke any session you don&apos;t recognize.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadSessions}
              disabled={sessionsLoading}
              aria-label="Refresh sessions"
              className="min-h-[38px] px-3 rounded-xl border border-[#D4E2D7] hover:bg-[#F6FAF7] text-xs font-semibold text-[#476355] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            {otherSessionCount > 0 && (
              <button
                type="button"
                onClick={handleRevokeOtherSessions}
                disabled={revokingOthers}
                className="min-h-[38px] px-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-semibold text-[#B91C1C] cursor-pointer disabled:opacity-60"
              >
                {revokingOthers ? 'Signing out…' : 'Sign Out Other Devices'}
              </button>
            )}
          </div>
        </div>

        {sessionsError && (
          <p className="text-xs font-medium text-[#DC2626]">{sessionsError}</p>
        )}
        {sessionsStatus && (
          <p className="text-xs font-medium text-[#15803D] flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            <span>{sessionsStatus}</span>
          </p>
        )}

        {sessionsLoading ? (
          <div className="py-6 text-center text-xs text-[#527062]">
            Loading active sessions…
          </div>
        ) : sessions.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#527062]">
            No active local sessions found.
          </div>
        ) : (
          <div className="divide-y divide-[#EDF5EF] border border-[#E2EBE4] rounded-xl overflow-hidden">
            {sessions.map((session) => {
              const info = describeUserAgent(session.userAgent);
              const Icon = info.isMobile ? Smartphone : Monitor;
              return (
                <div
                  key={session.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 ${
                    session.isCurrent ? 'bg-[#F6FAF7]' : 'bg-white'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        session.isCurrent
                          ? 'bg-[#EDF5EF] text-[#15803D]'
                          : 'bg-[#F6FAF7] text-[#527062]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#132A20]">
                          {info.label}
                        </span>
                        {session.isCurrent && (
                          <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-[#15803D] text-white">
                            This device
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#527062] mt-0.5 space-x-2">
                        <span className="font-mono">
                          {session.ipAddress || 'Unknown IP'}
                        </span>
                        <span>·</span>
                        <span>Started {formatDateTime(session.createdAt)}</span>
                        <span>·</span>
                        <span>Expires {formatDate(session.expiresAt)}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={revokingId === session.id}
                    onClick={() => handleRevokeSession(session)}
                    className="self-end sm:self-center shrink-0 min-h-[36px] px-3 rounded-lg border border-[#E2EBE4] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] text-xs font-semibold text-[#476355] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{session.isCurrent ? 'Sign Out' : 'Revoke'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sign Out Card */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#132A20]">
            Sign out of SnapCarb
          </h3>
          <p className="text-xs text-[#527062] mt-0.5">
            Ends your current session on this browser.
          </p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="min-h-[42px] px-5 rounded-xl border border-[#E2EBE4] hover:bg-[#F6FAF7] text-xs font-semibold text-[#132A20] inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
};
