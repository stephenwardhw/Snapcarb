import React from 'react';
import { ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';

export const PAGE_SIZE_OPTIONS = [
  { value: '25', label: '25' },
  { value: '50', label: '50' },
  { value: '100', label: '100' },
  { value: '500', label: '500' },
  { value: 'all', label: 'All' },
] as const;

export type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number]['value'];

export interface SortOption {
  value: string;
  label: string;
}

export function paginateList<T>(
  items: T[],
  page: number,
  pageSize: PageSizeOption
): {
  items: T[];
  safePage: number;
  totalPages: number;
} {
  if (pageSize === 'all') {
    return { items, safePage: 1, totalPages: 1 };
  }
  const size = Math.max(1, Number(pageSize) || 25);
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * size;
  return {
    items: items.slice(start, start + size),
    safePage,
    totalPages,
  };
}

interface PaginationControlsProps {
  totalItems: number;
  page: number;
  pageSize: PageSizeOption;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: PageSizeOption) => void;
  label: string;
}

export const PaginationControls: React.FC<PaginationControlsProps> = ({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  label,
}) => {
  const numericSize = pageSize === 'all' ? Math.max(1, totalItems) : Number(pageSize);
  const totalPages =
    pageSize === 'all' ? 1 : Math.max(1, Math.ceil(totalItems / numericSize));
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
          {totalItems === 0
            ? '0 results'
            : `Showing ${start}–${end} of ${totalItems}`}
        </span>
        <label className="inline-flex items-center gap-1.5">
          <span>Show</span>
          <select
            aria-label={`${label} per page`}
            value={pageSize}
            onChange={(e) => onPageSizeChange(e.target.value as PageSizeOption)}
            className="min-h-[34px] px-2 rounded-lg border border-[#D4E2D7] bg-white font-mono text-xs font-semibold text-[#132A20] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#15803D]"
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
};

interface SortSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly SortOption[];
  label: string;
  compact?: boolean;
}

export const SortSelect: React.FC<SortSelectProps> = ({
  value,
  onChange,
  options,
  label,
  compact = false,
}) => (
  <label
    className={`inline-flex items-center gap-1.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] px-2.5 text-xs text-[#527062] shrink-0 ${
      compact ? 'min-h-[36px]' : 'min-h-[40px]'
    }`}
  >
    <ArrowUpDown className="w-3.5 h-3.5 text-[#6B8779] shrink-0" />
    <span className="sr-only">Sort {label}</span>
    <select
      aria-label={`Sort ${label}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-transparent text-xs font-semibold text-[#132A20] focus:outline-none cursor-pointer pr-1"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  </label>
);

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
  compact?: boolean;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = '',
  compact = false,
}) => (
  <div className={`relative ${className}`}>
    <Search className="w-4 h-4 text-[#6B8779] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={`w-full pl-9 pr-8 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] focus:bg-white text-[#132A20] focus:outline-none focus:ring-2 focus:ring-[#15803D] ${
        compact ? 'min-h-[36px] text-xs' : 'min-h-[40px] text-sm'
      }`}
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label={`Clear ${ariaLabel}`}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#6B8779] hover:text-[#132A20] cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
);
