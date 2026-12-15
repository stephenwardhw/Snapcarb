import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Check,
  KeyRound,
  Plus,
  Scale,
  Sparkles,
} from 'lucide-react';
import { authFetch, setLocalSessionToken } from '../lib/firebase.ts';
import {
  calculateBmi,
  cmToFtIn,
  ftInToCm,
  GOAL_STRATEGIES,
  kgToLbs,
  lbsToKg,
  suggestDailyIntake,
  type ActivityLevelId,
  type GoalStrategyId,
  type SexOption,
  type WeightGoalPaceId,
  type WeightUnit,
} from '../lib/bodyMetrics.ts';
import { WeightTrendChart } from './WeightTrendChart.tsx';
import type { MacroGoals, UserProfile, WeightLogEntry } from '../types.ts';

interface GoalsViewProps {
  user: UserProfile;
  goals: MacroGoals;
  weightLogs: WeightLogEntry[];
  onSaveGoals: (goals: MacroGoals) => Promise<void>;
  onUpdateDisplayName: (displayName: string) => Promise<void>;
  onAddWeightLog: (payload: {
    logDate: string;
    weightKg: number;
    heightCm?: number;
    notes?: string;
  }) => Promise<void>;
  onDeleteWeightLog: (id: number) => Promise<void>;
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
  weightLogs,
  onSaveGoals,
  onUpdateDisplayName,
  onAddWeightLog,
  onDeleteWeightLog,
}) => {
  const [goalStrategy, setGoalStrategy] = useState<GoalStrategyId>(
    (goals.goalStrategy as GoalStrategyId) || 'carb_control'
  );
  const [dietMode, setDietMode] = useState(goals.dietMode || 'keto');
  const [netCarbsGoal, setNetCarbsGoal] = useState(String(goals.netCarbsGoal));
  const [proteinGoal, setProteinGoal] = useState(String(goals.proteinGoal));
  const [fatGoal, setFatGoal] = useState(String(goals.fatGoal));
  const [caloriesGoal, setCaloriesGoal] = useState(String(goals.caloriesGoal));
  const [fiberGoal, setFiberGoal] = useState(String(goals.fiberGoal));
  const [displayName, setDisplayName] = useState(user.displayName);

  // Body composition & BMI state
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(
    goals.weightUnit === 'kg' ? 'kg' : 'lbs'
  );
  const [sex, setSex] = useState<SexOption>(
    (goals.sex as SexOption) || 'female'
  );
  const [age, setAge] = useState(String(goals.age || 34));
  const initialHeightCm = goals.heightCm || 170;
  const initialFtIn = cmToFtIn(initialHeightCm);
  const [heightFt, setHeightFt] = useState(String(initialFtIn.feet));
  const [heightIn, setHeightIn] = useState(String(initialFtIn.inches));
  const [heightCmInput, setHeightCmInput] = useState(String(initialHeightCm));

  const latestWeightKg =
    weightLogs.length > 0 ? weightLogs[weightLogs.length - 1].weightKg : 78;
  const [currentWeightInput, setCurrentWeightInput] = useState(
    weightUnit === 'lbs'
      ? String(kgToLbs(latestWeightKg))
      : String(latestWeightKg)
  );
  const [targetWeightInput, setTargetWeightInput] = useState(
    goals.targetWeightKg
      ? String(
          weightUnit === 'lbs'
            ? kgToLbs(goals.targetWeightKg)
            : goals.targetWeightKg
        )
      : ''
  );
  const [activityLevel, setActivityLevel] = useState<ActivityLevelId>(
    (goals.activityLevel as ActivityLevelId) || 'moderate'
  );
  const [weightGoalPace, setWeightGoalPace] = useState<WeightGoalPaceId>(
    (goals.weightGoalPace as WeightGoalPaceId) || 'lose'
  );

  // Weight log entry form
  const [logWeightDate, setLogWeightDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [logWeightValue, setLogWeightValue] = useState(
    weightUnit === 'lbs'
      ? String(kgToLbs(latestWeightKg))
      : String(latestWeightKg)
  );
  const [logWeightNotes, setLogWeightNotes] = useState('');
  const [weightSaving, setWeightSaving] = useState(false);
  const [weightError, setWeightError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwStatus, setPwStatus] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  useEffect(() => {
    const nextUnit: WeightUnit = goals.weightUnit === 'kg' ? 'kg' : 'lbs';
    setGoalStrategy((goals.goalStrategy as GoalStrategyId) || 'carb_control');
    setDietMode(goals.dietMode);
    setNetCarbsGoal(String(goals.netCarbsGoal));
    setProteinGoal(String(goals.proteinGoal));
    setFatGoal(String(goals.fatGoal));
    setCaloriesGoal(String(goals.caloriesGoal));
    setFiberGoal(String(goals.fiberGoal));
    if (goals.sex) setSex(goals.sex as SexOption);
    if (goals.age) setAge(String(goals.age));
    if (goals.heightCm) {
      setHeightCmInput(String(goals.heightCm));
      const ftIn = cmToFtIn(goals.heightCm);
      setHeightFt(String(ftIn.feet));
      setHeightIn(String(ftIn.inches));
    }
    setWeightUnit(nextUnit);
    if (goals.targetWeightKg) {
      setTargetWeightInput(
        nextUnit === 'lbs'
          ? String(kgToLbs(goals.targetWeightKg))
          : String(goals.targetWeightKg)
      );
    }
    if (goals.activityLevel) setActivityLevel(goals.activityLevel as ActivityLevelId);
    if (goals.weightGoalPace) setWeightGoalPace(goals.weightGoalPace as WeightGoalPaceId);
  }, [goals]);

  const resolvedHeightCm = useMemo(() => {
    if (weightUnit === 'kg') {
      return Number(heightCmInput) || 0;
    }
    return ftInToCm(Number(heightFt) || 0, Number(heightIn) || 0);
  }, [weightUnit, heightCmInput, heightFt, heightIn]);

  const resolvedWeightKg = useMemo(() => {
    const num = Number(currentWeightInput) || 0;
    return weightUnit === 'lbs' ? lbsToKg(num) : num;
  }, [currentWeightInput, weightUnit]);

  const resolvedTargetWeightKg = useMemo(() => {
    const num = Number(targetWeightInput);
    if (!Number.isFinite(num) || num <= 0) return null;
    return weightUnit === 'lbs' ? lbsToKg(num) : num;
  }, [targetWeightInput, weightUnit]);

  const bmiPreview = useMemo(
    () => calculateBmi(resolvedWeightKg, resolvedHeightCm),
    [resolvedWeightKg, resolvedHeightCm]
  );

  const intakeSuggestion = useMemo(
    () =>
      suggestDailyIntake({
        sex,
        age: Number(age) || 34,
        weightKg: resolvedWeightKg,
        heightCm: resolvedHeightCm,
        activityLevel,
        weightGoalPace,
        goalStrategy,
      }),
    [sex, age, resolvedWeightKg, resolvedHeightCm, activityLevel, weightGoalPace, goalStrategy]
  );

  const handleUnitToggle = (nextUnit: WeightUnit) => {
    if (nextUnit === weightUnit) return;
    if (nextUnit === 'kg') {
      setHeightCmInput(String(ftInToCm(Number(heightFt) || 0, Number(heightIn) || 0)));
      setCurrentWeightInput(String(lbsToKg(Number(currentWeightInput) || 0)));
      setLogWeightValue(String(lbsToKg(Number(logWeightValue) || 0)));
      if (targetWeightInput) {
        setTargetWeightInput(String(lbsToKg(Number(targetWeightInput) || 0)));
      }
    } else {
      const ftIn = cmToFtIn(Number(heightCmInput) || 170);
      setHeightFt(String(ftIn.feet));
      setHeightIn(String(ftIn.inches));
      setCurrentWeightInput(String(kgToLbs(Number(currentWeightInput) || 0)));
      setLogWeightValue(String(kgToLbs(Number(logWeightValue) || 0)));
      if (targetWeightInput) {
        setTargetWeightInput(String(kgToLbs(Number(targetWeightInput) || 0)));
      }
    }
    setWeightUnit(nextUnit);
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setDietMode(p.id);
    setNetCarbsGoal(String(p.netCarbsGoal));
    setProteinGoal(String(p.proteinGoal));
    setFatGoal(String(p.fatGoal));
    setCaloriesGoal(String(p.caloriesGoal));
    setFiberGoal(String(p.fiberGoal));
  };

  const applySuggestion = async () => {
    if (!intakeSuggestion) return;
    setDietMode(intakeSuggestion.dietMode);
    setNetCarbsGoal(String(intakeSuggestion.netCarbsGoal));
    setProteinGoal(String(intakeSuggestion.proteinGoal));
    setFatGoal(String(intakeSuggestion.fatGoal));
    setCaloriesGoal(String(intakeSuggestion.caloriesGoal));
    setFiberGoal(String(intakeSuggestion.fiberGoal));

    setSaving(true);
    try {
      await onSaveGoals({
        dietMode: intakeSuggestion.dietMode,
        goalStrategy,
        netCarbsGoal: intakeSuggestion.netCarbsGoal,
        proteinGoal: intakeSuggestion.proteinGoal,
        fatGoal: intakeSuggestion.fatGoal,
        caloriesGoal: intakeSuggestion.caloriesGoal,
        fiberGoal: intakeSuggestion.fiberGoal,
        sex,
        age: Number(age) || null,
        heightCm: resolvedHeightCm || null,
        weightUnit,
        targetWeightKg: resolvedTargetWeightKg,
        activityLevel,
        weightGoalPace,
      });
      setSavedNotice('Applied suggested intake & saved your body composition profile!');
      setTimeout(() => setSavedNotice(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const estimatedCalories = Math.round(
    (Number(proteinGoal) || 0) * 4 +
      (Number(fatGoal) || 0) * 9 +
      (Number(netCarbsGoal) || 0) * 4
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(null);
    try {
      if (displayName.trim() && displayName.trim() !== user.displayName) {
        await onUpdateDisplayName(displayName.trim());
      }
      await onSaveGoals({
        dietMode,
        goalStrategy,
        netCarbsGoal: Number(netCarbsGoal) || 25,
        proteinGoal: Number(proteinGoal) || 110,
        fatGoal: Number(fatGoal) || 130,
        caloriesGoal: Number(caloriesGoal) || 1750,
        fiberGoal: Number(fiberGoal) || 25,
        sex,
        age: Number(age) || null,
        heightCm: resolvedHeightCm || null,
        weightUnit,
        targetWeightKg: resolvedTargetWeightKg,
        activityLevel,
        weightGoalPace,
      });
      setSavedNotice('Goals and body profile saved! Your tracker and analytics now reflect these targets.');
      setTimeout(() => setSavedNotice(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleAddWeightSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWeightError(null);
    const val = Number(logWeightValue);
    if (!Number.isFinite(val) || val <= 0) {
      setWeightError('Enter a valid weight.');
      return;
    }
    const kg = weightUnit === 'lbs' ? lbsToKg(val) : val;
    setWeightSaving(true);
    try {
      await onAddWeightLog({
        logDate: logWeightDate,
        weightKg: kg,
        heightCm: resolvedHeightCm || undefined,
        notes: logWeightNotes,
      });
      setCurrentWeightInput(String(val));
      setLogWeightNotes('');
    } catch (err) {
      setWeightError(err instanceof Error ? err.message : 'Unable to save weigh-in.');
    } finally {
      setWeightSaving(false);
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
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="font-display text-2xl font-bold text-[#132A20]">
          Goals, Body Metrics &amp; Weight Progress
        </h2>
        <p className="text-sm text-[#527062]">
          Choose your tracking strategy, compute BMI &amp; recommended intake from your body composition, and log weight over time.
        </p>
      </div>

      {/* Goal Strategies */}
      <div className="space-y-2.5">
        <h3 className="font-display text-base font-bold text-[#132A20]">
          1. Tracking Strategy
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {GOAL_STRATEGIES.map((s) => {
            const active = goalStrategy === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setGoalStrategy(s.id)}
                className={`text-left p-4 rounded-2xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#EDF5EF] border-[#15803D]'
                    : 'bg-white border-[#E2EBE4] hover:border-[#A7D7B8]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-[#132A20]">
                    {s.title}
                  </span>
                  {active && <Check className="w-4 h-4 text-[#15803D] shrink-0" />}
                </div>
                <p className="mt-1.5 text-xs text-[#527062] leading-relaxed">
                  {s.subtitle}
                </p>
                <p className="mt-2.5 text-[11px] font-semibold text-[#15803D]">
                  {s.badge}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Body Composition, BMI & Intake Suggestion */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Calculator className="w-5 h-5 text-[#15803D]" />
            <div>
              <h3 className="font-display text-lg font-bold text-[#132A20]">
                Body Composition, BMI &amp; Daily Intake Advisor
              </h3>
              <p className="text-xs text-[#527062]">
                Enter weight, height, sex, and activity to compute BMI and personalized carb &amp; calorie recommendations.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
            {(['lbs', 'kg'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => handleUnitToggle(u)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                  weightUnit === u
                    ? 'bg-[#132A20] text-white'
                    : 'text-[#527062] hover:text-[#132A20]'
                }`}
              >
                {u === 'lbs' ? 'lbs / ft-in' : 'kg / cm'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">Sex</label>
            <select
              value={sex}
              onChange={(e) => setSex(e.target.value as SexOption)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
            >
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">Age</label>
            <input
              type="number"
              min="13"
              max="110"
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm"
            />
          </div>

          {weightUnit === 'lbs' ? (
            <div>
              <label className="block text-xs font-semibold text-[#476355] mb-1">
                Height (ft / in)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min="3"
                  max="8"
                  value={heightFt}
                  onChange={(e) => setHeightFt(e.target.value)}
                  className="w-1/2 min-h-[42px] px-2 rounded-xl border border-[#D4E2D7] font-mono text-sm"
                  aria-label="Height feet"
                />
                <input
                  type="number"
                  min="0"
                  max="11"
                  value={heightIn}
                  onChange={(e) => setHeightIn(e.target.value)}
                  className="w-1/2 min-h-[42px] px-2 rounded-xl border border-[#D4E2D7] font-mono text-sm"
                  aria-label="Height inches"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-[#476355] mb-1">
                Height (cm)
              </label>
              <input
                type="number"
                step="0.5"
                min="90"
                max="250"
                value={heightCmInput}
                onChange={(e) => setHeightCmInput(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Weight ({weightUnit})
            </label>
            <input
              type="number"
              step="0.1"
              min="30"
              max="900"
              value={currentWeightInput}
              onChange={(e) => setCurrentWeightInput(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Target ({weightUnit})
            </label>
            <input
              type="number"
              step="0.1"
              min="30"
              max="900"
              placeholder="Optional"
              value={targetWeightInput}
              onChange={(e) => setTargetWeightInput(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Pace
            </label>
            <select
              value={weightGoalPace}
              onChange={(e) => setWeightGoalPace(e.target.value as WeightGoalPaceId)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
            >
              <option value="lose">Fat Loss</option>
              <option value="maintain">Maintain</option>
              <option value="gain">Lean Gain</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
          <div className="p-4 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4] flex flex-col justify-between">
            <label className="block text-xs font-semibold text-[#476355] mb-1.5">
              Activity Level
            </label>
            <select
              value={activityLevel}
              onChange={(e) => setActivityLevel(e.target.value as ActivityLevelId)}
              className="w-full min-h-[40px] px-3 rounded-lg border border-[#D4E2D7] bg-white text-xs font-medium"
            >
              <option value="sedentary">Sedentary (desk job, little exercise)</option>
              <option value="light">Light (1–3 days/wk)</option>
              <option value="moderate">Moderate (3–5 days/wk)</option>
              <option value="active">Active (6–7 days/wk)</option>
              <option value="very_active">Very Active (athlete / physical job)</option>
            </select>
            {bmiPreview && (
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-xs text-[#527062]">Calculated BMI</span>
                <span
                  className="font-mono text-lg font-bold tabular-nums"
                  style={{ color: bmiPreview.accentColor }}
                >
                  {bmiPreview.bmi} · {bmiPreview.category}
                </span>
              </div>
            )}
          </div>

          {intakeSuggestion && (
            <div className="sm:col-span-2 p-4 rounded-xl bg-[#EDF5EF] border border-[#A7D7B8] flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-[#15803D] uppercase tracking-wide">
                    Suggested Daily Targets ({GOAL_STRATEGIES.find((g) => g.id === goalStrategy)?.title})
                  </span>
                  <p className="mt-1 font-mono text-sm font-bold text-[#132A20] tabular-nums">
                    {intakeSuggestion.caloriesGoal} kcal · {intakeSuggestion.netCarbsGoal}g net carbs · {intakeSuggestion.proteinGoal}g protein · {intakeSuggestion.fatGoal}g fat
                  </p>
                  <p className="mt-1 text-xs text-[#476355]">
                    {intakeSuggestion.rationale}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={applySuggestion}
                  disabled={saving}
                  className="min-h-[40px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Apply Suggested Intake</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Macro Presets & Fine-Tuning Form */}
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
              max="400"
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
              <span className="font-semibold text-[#15803D]">{savedNotice}</span>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Goals & Body Profile'}
          </button>
        </div>
      </form>

      {/* Weight Tracking & Progress Chart */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <Scale className="w-5 h-5 text-[#15803D]" />
          <div>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              Weight Tracker &amp; Progress
            </h3>
            <p className="text-xs text-[#527062]">
              Record weigh-ins to track progress toward your target weight and BMI.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleAddWeightSubmit}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end p-4 rounded-2xl bg-[#F6FAF7] border border-[#E2EBE4]"
        >
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Date
            </label>
            <input
              type="date"
              required
              value={logWeightDate}
              onChange={(e) => setLogWeightDate(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white font-mono text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Weight ({weightUnit})
            </label>
            <input
              type="number"
              step="0.1"
              min="30"
              max="900"
              required
              value={logWeightValue}
              onChange={(e) => setLogWeightValue(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white font-mono text-sm"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-xs font-semibold text-[#476355] mb-1">
              Notes (optional)
            </label>
            <input
              type="text"
              placeholder="Morning weigh-in"
              value={logWeightNotes}
              onChange={(e) => setLogWeightNotes(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] bg-white text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={weightSaving}
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{weightSaving ? 'Saving...' : 'Log Weight'}</span>
            </button>
          </div>
        </form>

        {weightError && (
          <p role="alert" className="text-xs font-medium text-[#DC2626]">{weightError}</p>
        )}

        <WeightTrendChart
          entries={weightLogs}
          unit={weightUnit}
          targetWeightKg={resolvedTargetWeightKg}
          heightCm={resolvedHeightCm || null}
          onDelete={onDeleteWeightLog}
          showHistoryList
        />
      </div>

      {/* Password Update */}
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
