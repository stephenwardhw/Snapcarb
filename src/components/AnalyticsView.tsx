import React, { useMemo, useState } from 'react';
import { Award, Flame, Scale, Target, TrendingDown } from 'lucide-react';
import type { AnalyticsResponse, WeightLogEntry } from '../types.ts';
import { WeightTrendChart } from './WeightTrendChart.tsx';
import {
  PaginationControls,
  SearchInput,
  SortSelect,
  paginateList,
  type PageSizeOption,
  type SortOption,
} from './ListControls.tsx';

const TOP_FOOD_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'count_desc', label: 'Most Logged' },
  { value: 'count_asc', label: 'Least Logged' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'net_asc', label: 'Net Carbs (Low–High)' },
  { value: 'net_desc', label: 'Net Carbs (High–Low)' },
];

interface AnalyticsViewProps {
  analytics: AnalyticsResponse | null;
  days: number;
  loading: boolean;
  weightLogs: WeightLogEntry[];
  weightUnit: 'lbs' | 'kg';
  targetWeightKg: number | null;
  heightCm: number | null;
  onChangeDays: (days: number) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  analytics,
  days,
  loading,
  weightLogs,
  weightUnit,
  targetWeightKg,
  heightCm,
  onChangeDays,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [metricOverride, setMetricOverride] = useState<'auto' | 'carbs' | 'calories'>('auto');
  const [foodSearch, setFoodSearch] = useState('');
  const [foodSort, setFoodSort] = useState('count_desc');
  const [foodPageSize, setFoodPageSize] = useState<PageSizeOption>('25');
  const [foodPage, setFoodPage] = useState(1);

  const filteredTopFoods = useMemo(() => {
    const list = analytics?.topFoods ?? [];
    const q = foodSearch.trim().toLowerCase();
    const matched = q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list;
    const sorted = [...matched];
    sorted.sort((a, b) => {
      switch (foodSort) {
        case 'count_asc':
          return a.count - b.count || a.name.localeCompare(b.name);
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'net_asc':
          return a.avgNetCarbs - b.avgNetCarbs || a.name.localeCompare(b.name);
        case 'net_desc':
          return b.avgNetCarbs - a.avgNetCarbs || a.name.localeCompare(b.name);
        default:
          return b.count - a.count || a.name.localeCompare(b.name);
      }
    });
    return sorted;
  }, [analytics?.topFoods, foodSearch, foodSort]);

  const paginatedTopFoods = useMemo(
    () => paginateList(filteredTopFoods, foodPage, foodPageSize),
    [filteredTopFoods, foodPage, foodPageSize]
  );

  if (loading || !analytics) {
    return (
      <div className="space-y-5">
        <div className="h-10 w-64 bg-white rounded-xl border border-[#E2EBE4] animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white rounded-2xl border border-[#E2EBE4] animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white rounded-2xl border border-[#E2EBE4] animate-pulse" />
      </div>
    );
  }

  const {
    summary,
    dailySeries,
    netCarbsGoal,
    caloriesGoal = 1750,
    goalStrategy = 'carb_control',
    topFoods,
  } = analytics;

  const isCalorieFocus =
    metricOverride === 'calories' ||
    (metricOverride === 'auto' && goalStrategy === 'calorie_control');

  const activeGoal = isCalorieFocus ? caloriesGoal : netCarbsGoal;
  const maxVal = Math.max(
    activeGoal * 1.35,
    ...dailySeries.map((d) => (isCalorieFocus ? d.calories : d.netCarbs)),
    isCalorieFocus ? 1200 : 30
  );
  const activeDay = hoveredIdx !== null ? dailySeries[hoveredIdx] : null;

  let insightMessage =
    'Log meals for a few days to unlock personalized trend coaching.';
  if (summary.loggedDaysCount > 0) {
    if (isCalorieFocus) {
      if (summary.adherenceRate >= 80) {
        insightMessage = `Strong consistency: you stayed within your ${caloriesGoal} kcal calorie budget on ${summary.daysOnTarget} of ${summary.loggedDaysCount} logged days (${summary.adherenceRate}%).`;
      } else {
        insightMessage = `Your average intake is ${summary.avgCalories} kcal/day against a ${caloriesGoal} kcal target (${summary.avgProtein}g protein avg).`;
      }
    } else if (summary.adherenceRate >= 80) {
      insightMessage = `Strong consistency: you stayed under your ${netCarbsGoal}g net carb limit on ${summary.daysOnTarget} of ${summary.loggedDaysCount} logged days (${summary.adherenceRate}%).`;
    } else if (summary.adherenceRate >= 50) {
      insightMessage = `Steady progress: ${summary.daysOnTarget} of ${summary.loggedDaysCount} logged days hit your ${netCarbsGoal}g net carb goal. Your average is ${summary.avgNetCarbs}g/day.`;
    } else {
      insightMessage = `Your average intake is ${summary.avgNetCarbs}g net carbs against a ${netCarbsGoal}g goal. Swapping one high-carb item for greens or healthy fats can bring you back into range.`;
    }
  }

  const goalLineBottomPct = Math.min(96, (activeGoal / maxVal) * 100);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#132A20]">
            Progress &amp; Analytics
          </h2>
          <p className="text-sm text-[#527062]">{insightMessage}</p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#E2EBE4] rounded-xl self-start">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onChangeDays(d)}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                days === d
                  ? 'bg-[#132A20] text-white'
                  : 'text-[#527062] hover:text-[#132A20]'
              }`}
            >
              {d} Days
            </button>
          ))}
        </div>
      </div>

      {/* 4-Card Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#527062]">
            <span>{isCalorieFocus ? 'Calorie Streak' : 'Low-Carb Streak'}</span>
            <Award className="w-4 h-4 text-[#15803D]" />
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-3xl font-bold text-[#132A20] tabular-nums">
            {summary.streakDays}d
          </p>
          <p className="mt-1 text-xs text-[#6B8779]">
            Consecutive days ≤ {isCalorieFocus ? `${caloriesGoal} kcal` : `${netCarbsGoal}g`}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#527062]">
            <span>Goal Adherence</span>
            <Target className="w-4 h-4 text-[#7C3AED]" />
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-3xl font-bold text-[#132A20] tabular-nums">
            {summary.adherenceRate}%
          </p>
          <p className="mt-1 text-xs text-[#6B8779] tabular-nums">
            {summary.daysOnTarget} / {summary.loggedDaysCount} logged days
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#527062]">
            <span>Avg Net Carbs</span>
            <TrendingDown className="w-4 h-4 text-[#15803D]" />
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-3xl font-bold text-[#132A20] tabular-nums">
            {summary.avgNetCarbs}g
          </p>
          <p className="mt-1 text-xs text-[#6B8779] tabular-nums">
            Target {netCarbsGoal}g / day
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#527062]">
            <span>Avg Daily Energy</span>
            <Flame className="w-4 h-4 text-[#EA580C]" />
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-3xl font-bold text-[#132A20] tabular-nums">
            {summary.avgCalories}
          </p>
          <p className="mt-1 text-xs text-[#6B8779] tabular-nums">
            Target {caloriesGoal} kcal · {summary.avgProtein}g P avg
          </p>
        </div>
      </div>

      {/* Net Carbs / Calories Trend Chart */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              {isCalorieFocus
                ? `Daily Calories vs. ${caloriesGoal} kcal Budget`
                : `Daily Net Carbs vs. ${netCarbsGoal}g Limit`}
            </h3>
            <p className="text-xs text-[#527062]">
              Green bars are within your daily goal · Orange bars exceed your target
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-[#F6FAF7] border border-[#E2EBE4] rounded-lg">
              <button
                type="button"
                onClick={() => setMetricOverride('carbs')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  !isCalorieFocus ? 'bg-white text-[#132A20] shadow-xs' : 'text-[#527062]'
                }`}
              >
                Net Carbs
              </button>
              <button
                type="button"
                onClick={() => setMetricOverride('calories')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  isCalorieFocus ? 'bg-white text-[#132A20] shadow-xs' : 'text-[#527062]'
                }`}
              >
                Calories
              </button>
            </div>

            {activeDay ? (
              <div className="font-mono text-xs bg-[#F6FAF7] border border-[#E2EBE4] px-3 py-1.5 rounded-lg tabular-nums">
                {activeDay.date}: <strong>{activeDay.netCarbs}g net</strong> · {activeDay.protein}g P · {activeDay.fat}g F · {activeDay.calories} kcal
              </div>
            ) : (
              <div className="text-xs text-[#6B8779]">
                Tap or hover a bar for daily totals
              </div>
            )}
          </div>
        </div>

        <div className="relative h-56 flex items-end gap-1.5 sm:gap-2 pt-4 pb-6 border-b border-[#E2EBE4]">
          <div
            className="absolute left-0 right-0 border-t-2 border-dashed border-[#132A20]/35 pointer-events-none z-10 flex justify-end"
            style={{ bottom: `calc(${goalLineBottomPct}% + 24px)` }}
          >
            <span className="text-[10px] font-mono font-semibold text-[#132A20] bg-white/90 px-1.5 -mt-2.5 rounded">
              Goal {isCalorieFocus ? `${caloriesGoal} kcal` : `${netCarbsGoal}g`}
            </span>
          </div>

          {dailySeries.map((day, idx) => {
            const metricVal = isCalorieFocus ? day.calories : day.netCarbs;
            const withinTarget = isCalorieFocus
              ? (day.withinCalorieGoal ?? (day.hasLogs && day.calories <= caloriesGoal))
              : day.withinCarbGoal;
            const heightPct = day.hasLogs
              ? Math.max(4, Math.min(100, (metricVal / maxVal) * 100))
              : 3;
            const barColor = !day.hasLogs
              ? 'bg-[#EDF5EF]'
              : withinTarget
                ? 'bg-[#15803D] hover:bg-[#166534]'
                : 'bg-[#EA580C] hover:bg-[#C2410C]';

            return (
              <button
                key={day.date}
                type="button"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => setHoveredIdx(idx)}
                aria-label={`${day.date}: ${day.netCarbs}g net carbs, ${day.calories} kcal`}
                className="flex-1 h-full flex flex-col justify-end items-center group cursor-pointer focus:outline-none"
              >
                <div
                  className={`w-full max-w-[28px] rounded-t-lg transition-all duration-150 ${barColor}`}
                  style={{ height: `${heightPct}%` }}
                />
                <span className="mt-2 font-mono text-[10px] text-[#6B8779] tabular-nums">
                  {days <= 14 || idx % 3 === 0 ? day.date.slice(8) : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Weight & BMI Progress Section */}
      <div className="bg-white rounded-2xl border border-[#E2EBE4] p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Scale className="w-5 h-5 text-[#15803D]" />
          <div>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              Weight &amp; BMI Progress
            </h3>
            <p className="text-xs text-[#527062]">
              Track weigh-ins and body composition progress in the Goals tab.
            </p>
          </div>
        </div>
        <WeightTrendChart
          entries={weightLogs}
          unit={weightUnit}
          targetWeightKg={targetWeightKg}
          heightCm={heightCm}
        />
      </div>

      {/* Bottom Split: Macro Energy Ratio + Top Foods */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white rounded-2xl border border-[#E2EBE4] p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              Calorie Energy Split
            </h3>
            <p className="text-xs text-[#527062] mt-0.5">
              Share of calories from fats, protein, and net carbs over the last {days} days
            </p>

            {summary.loggedDaysCount === 0 ? (
              <p className="mt-6 text-sm text-[#6B8779]">
                Log meals to see your macro energy distribution.
              </p>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="h-5 rounded-full overflow-hidden flex bg-[#EDF5EF]">
                  <div
                    style={{ width: `${summary.macroEnergySplit.fatPct}%` }}
                    className="bg-[#D97706] transition-all"
                    title={`Fat ${summary.macroEnergySplit.fatPct}%`}
                  />
                  <div
                    style={{ width: `${summary.macroEnergySplit.proteinPct}%` }}
                    className="bg-[#7C3AED] transition-all"
                    title={`Protein ${summary.macroEnergySplit.proteinPct}%`}
                  />
                  <div
                    style={{ width: `${summary.macroEnergySplit.carbPct}%` }}
                    className="bg-[#15803D] transition-all"
                    title={`Net Carbs ${summary.macroEnergySplit.carbPct}%`}
                  />
                </div>

                <div className="grid grid-cols-3 gap-3 text-center pt-2">
                  <div className="p-3 rounded-xl bg-[#FEF3C7]/60">
                    <span className="text-xs font-medium text-[#92400E]">Healthy Fats</span>
                    <p className="font-mono text-lg font-bold text-[#92400E] tabular-nums">
                      {summary.macroEnergySplit.fatPct}%
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-[#F3E8FF]/70">
                    <span className="text-xs font-medium text-[#5B21B6]">Protein</span>
                    <p className="font-mono text-lg font-bold text-[#5B21B6] tabular-nums">
                      {summary.macroEnergySplit.proteinPct}%
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-[#DCFCE7]/70">
                    <span className="text-xs font-medium text-[#166534]">Net Carbs</span>
                    <p className="font-mono text-lg font-bold text-[#166534] tabular-nums">
                      {summary.macroEnergySplit.carbPct}%
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white rounded-2xl border border-[#E2EBE4] p-5 sm:p-6">
          <h3 className="font-display text-lg font-bold text-[#132A20]">
            Most Logged Foods ({days}d)
          </h3>
          <p className="text-xs text-[#527062] mt-0.5">
            Your go-to meals and ingredients ranked by log frequency
          </p>

          {topFoods.length === 0 ? (
            <p className="mt-6 text-sm text-[#6B8779]">
              No logged foods in this period yet.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                  value={foodSearch}
                  onChange={(v) => {
                    setFoodSearch(v);
                    setFoodPage(1);
                  }}
                  placeholder="Search logged foods..."
                  ariaLabel="Search most logged foods"
                  className="flex-1 min-w-[160px]"
                  compact
                />
                <SortSelect
                  value={foodSort}
                  onChange={(v) => {
                    setFoodSort(v);
                    setFoodPage(1);
                  }}
                  options={TOP_FOOD_SORT_OPTIONS}
                  label="most logged foods"
                  compact
                />
              </div>

              {paginatedTopFoods.items.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#6B8779]">
                  No foods match &ldquo;{foodSearch}&rdquo;.
                </p>
              ) : (
                <div className="divide-y divide-[#EDF5EF]">
                  {paginatedTopFoods.items.map((food) => (
                    <div key={food.name} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-[#132A20] truncate">
                        {food.name}
                      </span>
                      <span className="font-mono text-xs text-[#527062] tabular-nums shrink-0">
                        {food.count}× · {food.avgNetCarbs}g net avg
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <PaginationControls
                totalItems={filteredTopFoods.length}
                page={paginatedTopFoods.safePage}
                pageSize={foodPageSize}
                onPageChange={setFoodPage}
                onPageSizeChange={(size) => {
                  setFoodPageSize(size);
                  setFoodPage(1);
                }}
                label="logged foods"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
