import React, { useEffect, useState } from 'react';
import { Check, KeyRound, Sparkles } from 'lucide-react';
import { authFetch, setLocalSessionToken } from '../lib/firebase.ts';
import type { MacroGoals, UserProfile } from '../types.ts';

interface GoalsViewProps {
  user: UserProfile;
  goals: MacroGoals;
  onSaveGoals: (goals: MacroGoals) => Promise<void>;
  onUpdateDisplayName: (displayName: string) => Promise<void>;
}

const PRESETS = [
  {
    id: 'keto',
    title: 'Strict Keto',
    summary: '20g net carbs · High fat ketogenic balance',
    netCarbsGoal: 20,
    proteinGoal: 105,
    fatGoal: 140,
    caloriesGoal: 1760,
    fiberGoal: 25,
  },
  {
    id: 'moderate',
    title: 'Moderate Low-Carb',
    summary: '50g net carbs · Everyday sustainable low-carb',
    netCarbsGoal: 50,
    proteinGoal: 120,
    fatGoal: 110,
    caloriesGoal: 1750,
    fiberGoal: 28,
  },
  {
    id: 'liberal',
    title: 'Liberal Low-Carb',
    summary: '75g net carbs · Active lifestyle & maintenance',
    netCarbsGoal: 75,
    proteinGoal: 135,
    fatGoal: 95,
    caloriesGoal: 1800,
    fiberGoal: 30,
  },
] as const;

export const GoalsView: React.FC<GoalsViewProps> = ({
  user,
  goals,
  onSaveGoals,
  onUpdateDisplayName,
}) => {
  const [dietMode, setDietMode] = useState(goals.dietMode || 'keto');
  const [netCarbsGoal, setNetCarbsGoal] = useState(String(goals.netCarbsGoal));
  const [proteinGoal, setProteinGoal] = useState(String(goals.proteinGoal));
  const [fatGoal, setFatGoal] = useState(String(goals.fatGoal));
  const [caloriesGoal, setCaloriesGoal] = useState(String(goals.caloriesGoal));
  const [fiberGoal, setFiberGoal] = useState(String(goals.fiberGoal));
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwStatus, setPwStatus] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  useEffect(() => {
    setDietMode(goals.dietMode);
    setNetCarbsGoal(String(goals.netCarbsGoal));
    setProteinGoal(String(goals.proteinGoal));
    setFatGoal(String(goals.fatGoal));
    setCaloriesGoal(String(goals.caloriesGoal));
    setFiberGoal(String(goals.fiberGoal));
  }, [goals]);

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setDietMode(p.id);
    setNetCarbsGoal(String(p.netCarbsGoal));
    setProteinGoal(String(p.proteinGoal));
    setFatGoal(String(p.fatGoal));
    setCaloriesGoal(String(p.caloriesGoal));
    setFiberGoal(String(p.fiberGoal));
  };

  const estimatedCalories = Math.round(
    (Number(proteinGoal) || 0) * 4 +
      (Number(fatGoal) || 0) * 9 +
      (Number(netCarbsGoal) || 0) * 4
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      if (displayName.trim() && displayName.trim() !== user.displayName) {
        await onUpdateDisplayName(displayName.trim());
      }
      await onSaveGoals({
        dietMode,
        netCarbsGoal: Number(netCarbsGoal) || 25,
        proteinGoal: Number(proteinGoal) || 110,
        fatGoal: Number(fatGoal) || 130,
        caloriesGoal: Number(caloriesGoal) || 1750,
        fiberGoal: Number(fiberGoal) || 25,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwStatus(null);
    setPwError(null);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPwError(data.error || 'Could not update password.');
        return;
      }
      if (data.token) {
        setLocalSessionToken(data.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setPwStatus('Password updated in PostgreSQL.');
    } catch {
      setPwError('Unable to update password.');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="font-display text-2xl font-bold text-[#132A20]">
          Personal Macro Goals
        </h2>
        <p className="text-sm text-[#527062]">
          Pick a low-carb preset or dial in your own daily net carb, protein, fat, and calorie goals.
        </p>
      </div>

      {/* Presets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PRESETS.map((p) => {
          const active = dietMode === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              className={`text-left p-5 rounded-2xl border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#EDF5EF] border-[#15803D]'
                  : 'bg-white border-[#E2EBE4] hover:border-[#A7D7B8]'
              }`}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-[#132A20]">
                  {p.title}
                </h3>
                {active && <Check className="w-4 h-4 text-[#15803D]" />}
              </div>
              <p className="mt-1 text-xs text-[#527062]">{p.summary}</p>
              <p className="mt-3 font-mono text-xs font-semibold text-[#15803D] tabular-nums">
                {p.netCarbsGoal}g net · {p.proteinGoal}g P · {p.fatGoal}g F
              </p>
            </button>
          );
        })}
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Your Display Name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Account Email
            </label>
            <input
              type="text"
              value={user.email}
              disabled
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] text-sm text-[#527062]"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-[#EDF5EF] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Daily Net Carbs Limit (g)
            </label>
            <input
              type="number"
              min="5"
              max="300"
              value={netCarbsGoal}
              onChange={(e) => {
                setDietMode('custom');
                setNetCarbsGoal(e.target.value);
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Protein Target (g)
            </label>
            <input
              type="number"
              min="20"
              max="400"
              value={proteinGoal}
              onChange={(e) => {
                setDietMode('custom');
                setProteinGoal(e.target.value);
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Fat Target (g)
            </label>
            <input
              type="number"
              min="20"
              max="400"
              value={fatGoal}
              onChange={(e) => {
                setDietMode('custom');
                setFatGoal(e.target.value);
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Fiber Goal (g)
            </label>
            <input
              type="number"
              min="5"
              max="100"
              value={fiberGoal}
              onChange={(e) => {
                setDietMode('custom');
                setFiberGoal(e.target.value);
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Daily Calorie Target (kcal)
            </label>
            <input
              type="number"
              min="800"
              max="6000"
              value={caloriesGoal}
              onChange={(e) => {
                setDietMode('custom');
                setCaloriesGoal(e.target.value);
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tabular-nums"
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => setCaloriesGoal(String(estimatedCalories))}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#F6FAF7] hover:bg-[#EDF5EF] border border-[#D4E2D7] text-xs font-semibold text-[#15803D] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Match Macros ({estimatedCalories} kcal)</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-xs text-[#527062]">
            {savedNotice && (
              <span className="font-semibold text-[#15803D]">
                Goals saved! Your daily ring and analytics now reflect these targets.
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Macro Goals'}
          </button>
        </div>
      </form>

      <form
        onSubmit={handlePasswordChange}
        className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <KeyRound className="w-4 h-4 text-[#15803D]" />
          <h3 className="font-display text-lg font-bold text-[#132A20]">
            Account Password (PostgreSQL)
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Current Password (leave blank if setting first password)
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              New Password (min 8 characters)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
            />
          </div>
        </div>
        {pwError && <p className="text-xs font-medium text-[#DC2626]">{pwError}</p>}
        {pwStatus && <p className="text-xs font-medium text-[#15803D]">{pwStatus}</p>}
        <div className="flex justify-end">
          <button
            type="submit"
            className="min-h-[42px] px-5 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] text-white text-xs font-semibold cursor-pointer"
          >
            Update Password
          </button>
        </div>
      </form>
    </div>
  );
};
