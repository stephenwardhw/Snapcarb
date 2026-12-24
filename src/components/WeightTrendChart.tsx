import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { WeightLogEntry } from '../types.ts';
import { calculateBmi, kgToLbs, roundMetric } from '../lib/bodyMetrics.ts';
import {
  PaginationControls,
  SearchInput,
  SortSelect,
  paginateList,
  type PageSizeOption,
  type SortOption,
} from './ListControls.tsx';

const WEIGHT_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'date_desc', label: 'Newest First' },
  { value: 'date_asc', label: 'Oldest First' },
  { value: 'weight_asc', label: 'Weight (Low–High)' },
  { value: 'weight_desc', label: 'Weight (High–Low)' },
];

interface WeightTrendChartProps {
  entries: WeightLogEntry[];
  unit: 'lbs' | 'kg';
  targetWeightKg: number | null;
  heightCm: number | null;
  onDelete?: (id: number) => Promise<void>;
  showHistoryList?: boolean;
}

export const WeightTrendChart: React.FC<WeightTrendChartProps> = ({
  entries,
  unit,
  targetWeightKg,
  heightCm,
  onDelete,
  showHistoryList = false,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historySort, setHistorySort] = useState('date_desc');
  const [historyPageSize, setHistoryPageSize] = useState<PageSizeOption>('25');
  const [historyPage, setHistoryPage] = useState(1);

  const sorted = useMemo(
    () => [...entries].sort((a, b) => a.logDate.localeCompare(b.logDate)),
    [entries]
  );

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const list = sorted.filter((entry) => {
      if (!q) return true;
      const valStr = String(unit === 'lbs' ? kgToLbs(entry.weightKg) : roundMetric(entry.weightKg, 1));
      return (
        entry.logDate.toLowerCase().includes(q) ||
        valStr.includes(q) ||
        (entry.notes ?? '').toLowerCase().includes(q)
      );
    });
    const ordered = [...list];
    ordered.sort((a, b) => {
      switch (historySort) {
        case 'date_asc':
          return a.logDate.localeCompare(b.logDate);
        case 'weight_asc':
          return a.weightKg - b.weightKg;
        case 'weight_desc':
          return b.weightKg - a.weightKg;
        default:
          return b.logDate.localeCompare(a.logDate);
      }
    });
    return ordered;
  }, [sorted, historySearch, historySort, unit]);

  const paginatedHistory = useMemo(
    () => paginateList(filteredHistory, historyPage, historyPageSize),
    [filteredHistory, historyPage, historyPageSize]
  );

  const displayVal = (kg: number) =>
    unit === 'lbs' ? kgToLbs(kg) : roundMetric(kg, 1);

  const pointsData = useMemo(() => {
    if (sorted.length === 0) return null;

    const weights = sorted.map((e) => displayVal(e.weightKg));
    const targetDisplay = targetWeightKg ? displayVal(targetWeightKg) : null;
    const allVals = targetDisplay ? [...weights, targetDisplay] : weights;

    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const pad = Math.max(2, (rawMax - rawMin) * 0.2);
    const minY = Math.floor(rawMin - pad);
    const maxY = Math.ceil(rawMax + pad);
    const spanY = Math.max(1, maxY - minY);

    const width = 640;
    const height = 190;
    const padX = 28;
    const padY = 18;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const pts = sorted.map((entry, idx) => {
      const x =
        sorted.length === 1
          ? width / 2
          : padX + (idx / (sorted.length - 1)) * innerW;
      const val = displayVal(entry.weightKg);
      const y = padY + innerH - ((val - minY) / spanY) * innerH;
      const computedBmi =
        entry.bmi ??
        (heightCm ? calculateBmi(entry.weightKg, heightCm)?.bmi ?? null : null);
      return { entry, x, y, val, bmi: computedBmi };
    });

    const targetY =
      targetDisplay !== null
        ? padY + innerH - ((targetDisplay - minY) / spanY) * innerH
        : null;

    const linePath = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');

    const areaPath =
      pts.length > 1
        ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
        : '';

    return { width, height, padX, padY, pts, targetY, targetDisplay, linePath, areaPath };
  }, [sorted, unit, targetWeightKg, heightCm]);

  if (sorted.length === 0 || !pointsData) {
    return (
      <div className="p-6 rounded-2xl bg-[#F6FAF7] border border-dashed border-[#D4E2D7] text-center text-sm text-[#527062]">
        Log your first weigh-in to start charting weight and BMI progress over time.
      </div>
    );
  }

  const latest = sorted[sorted.length - 1];
  const first = sorted[0];
  const changeDisplay = roundMetric(displayVal(latest.weightKg) - displayVal(first.weightKg), 1);
  const latestBmi =
    latest.bmi ??
    (heightCm ? calculateBmi(latest.weightKg, heightCm)?.bmi ?? null : null);
  const activePoint =
    hoveredIdx !== null && pointsData.pts[hoveredIdx]
      ? pointsData.pts[hoveredIdx]
      : pointsData.pts[pointsData.pts.length - 1];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
          <span className="text-[11px] font-semibold text-[#527062]">Latest Weight</span>
          <p className="font-mono text-lg font-bold text-[#132A20] tabular-nums mt-0.5">
            {displayVal(latest.weightKg)} {unit}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
          <span className="text-[11px] font-semibold text-[#527062]">Total Change</span>
          <p
            className={`font-mono text-lg font-bold tabular-nums mt-0.5 ${
              changeDisplay <= 0 ? 'text-[#15803D]' : 'text-[#EA580C]'
            }`}
          >
            {changeDisplay > 0 ? `+${changeDisplay}` : changeDisplay} {unit}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
          <span className="text-[11px] font-semibold text-[#527062]">Latest BMI</span>
          <p className="font-mono text-lg font-bold text-[#132A20] tabular-nums mt-0.5">
            {latestBmi !== null ? latestBmi : '—'}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
          <span className="text-[11px] font-semibold text-[#527062]">Target Weight</span>
          <p className="font-mono text-lg font-bold text-[#15803D] tabular-nums mt-0.5">
            {targetWeightKg ? `${displayVal(targetWeightKg)} ${unit}` : 'Not set'}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-[#E2EBE4] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="text-xs font-semibold text-[#476355]">
            Weight Trajectory ({sorted.length} weigh-in{sorted.length === 1 ? '' : 's'})
          </span>
          <span className="font-mono text-xs bg-[#F6FAF7] border border-[#E2EBE4] px-2.5 py-1 rounded-lg tabular-nums">
            {activePoint.entry.logDate}: <strong>{activePoint.val} {unit}</strong>
            {activePoint.bmi !== null ? ` · BMI ${activePoint.bmi}` : ''}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${pointsData.width} ${pointsData.height}`}
          className="w-full h-44 overflow-visible"
          role="img"
          aria-label="Weight progress chart"
        >
          {pointsData.targetY !== null && (
            <>
              <line
                x1={pointsData.padX}
                x2={pointsData.width - pointsData.padX}
                y1={pointsData.targetY}
                y2={pointsData.targetY}
                stroke="#15803D"
                strokeWidth="1.5"
                strokeDasharray="5 4"
                opacity="0.65"
              />
              <text
                x={pointsData.width - pointsData.padX}
                y={pointsData.targetY - 5}
                textAnchor="end"
                fontSize="10"
                fill="#15803D"
                fontWeight="600"
              >
                Goal {pointsData.targetDisplay} {unit}
              </text>
            </>
          )}

          {pointsData.areaPath && (
            <path d={pointsData.areaPath} fill="#15803D" opacity="0.1" />
          )}

          {pointsData.pts.length > 1 && (
            <path
              d={pointsData.linePath}
              fill="none"
              stroke="#15803D"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {pointsData.pts.map((p, idx) => {
            const isHovered = hoveredIdx === idx;
            return (
              <g key={p.entry.id}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isHovered ? 6 : 4.2}
                  fill={isHovered ? '#132A20' : '#15803D'}
                  stroke="#FFFFFF"
                  strokeWidth="2"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onClick={() => setHoveredIdx(idx)}
                />
                {(pointsData.pts.length <= 8 ||
                  idx === 0 ||
                  idx === pointsData.pts.length - 1 ||
                  idx % Math.ceil(pointsData.pts.length / 6) === 0) && (
                  <text
                    x={p.x}
                    y={pointsData.height - 2}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#6B8779"
                  >
                    {p.entry.logDate.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {showHistoryList && (
        <div className="space-y-3 border border-[#E2EBE4] rounded-xl p-4">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={historySearch}
              onChange={(v) => {
                setHistorySearch(v);
                setHistoryPage(1);
              }}
              placeholder="Search date, weight, or notes..."
              ariaLabel="Search weigh-in history"
              className="flex-1 min-w-[180px]"
              compact
            />
            <SortSelect
              value={historySort}
              onChange={(v) => {
                setHistorySort(v);
                setHistoryPage(1);
              }}
              options={WEIGHT_SORT_OPTIONS}
              label="weigh-in history"
              compact
            />
          </div>

          {paginatedHistory.items.length === 0 ? (
            <p className="py-4 text-center text-xs text-[#6B8779]">
              No weigh-ins match &ldquo;{historySearch}&rdquo;.
            </p>
          ) : (
            <div className="divide-y divide-[#EDF5EF] max-h-72 overflow-y-auto pr-1">
              {paginatedHistory.items.map((entry) => {
                const entryBmi =
                  entry.bmi ??
                  (heightCm ? calculateBmi(entry.weightKg, heightCm)?.bmi ?? null : null);
                return (
                  <div
                    key={entry.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#132A20] tabular-nums">
                        {entry.logDate}
                      </span>
                      <span className="mx-2 font-mono font-bold text-[#15803D] tabular-nums">
                        {displayVal(entry.weightKg)} {unit}
                      </span>
                      {entryBmi !== null && (
                        <span className="text-[#527062] font-mono tabular-nums">
                          BMI {entryBmi}
                        </span>
                      )}
                      {entry.notes && (
                        <span className="ml-2 text-[#6B8779]">· {entry.notes}</span>
                      )}
                    </div>
                    {onDelete && (
                      <button
                        type="button"
                        onClick={() => onDelete(entry.id)}
                        aria-label={`Delete weigh-in ${entry.logDate}`}
                        className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#6B8779] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <PaginationControls
            totalItems={filteredHistory.length}
            page={paginatedHistory.safePage}
            pageSize={historyPageSize}
            onPageChange={setHistoryPage}
            onPageSizeChange={(size) => {
              setHistoryPageSize(size);
              setHistoryPage(1);
            }}
            label="weigh-ins"
          />
        </div>
      )}
    </div>
  );
};
