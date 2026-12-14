import React from 'react';

interface MacroRingProps {
  value: number;
  goal: number;
  label: string;
  unit?: string;
  size?: number;
  strokeWidth?: number;
  accentColor?: string;
}

export const MacroRing: React.FC<MacroRingProps> = ({
  value,
  goal,
  label,
  unit = 'g',
  size = 148,
  strokeWidth = 12,
  accentColor,
}) => {
  const safeGoal = Math.max(1, goal);
  const ratio = Math.min(1, Math.max(0, value / safeGoal));
  const isOver = value > safeGoal;
  const isNear = !isOver && ratio >= 0.85;

  const resolvedStroke =
    accentColor ??
    (isOver ? '#EA580C' : isNear ? '#D97706' : '#15803D');

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);

  return (
    <div className="relative inline-flex flex-col items-center justify-center">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-label={`${label}: ${value}${unit} of ${goal}${unit}`}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E5EFE8"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={resolvedStroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 200ms cubic-bezier(0.16, 1, 0.3, 1), stroke 200ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <span className="font-mono text-2xl font-semibold tracking-tight text-[#132A20] tabular-nums">
          {value}
          <span className="text-sm font-medium text-[#527062]">{unit}</span>
        </span>
        <span className="text-xs font-medium text-[#527062] mt-0.5">
          of {goal}{unit} {label}
        </span>
      </div>
    </div>
  );
};
