import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Check, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  icon?: React.ReactNode;
  variant?: 'default' | 'header';
  className?: string;
  searchable?: boolean;
  title?: string;
  required?: boolean;
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  disabled = false,
  icon,
  variant = 'default',
  className = '',
  searchable,
  title,
  required,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value]
  );

  const isSearchable = searchable ?? options.length > 8;

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.group && o.group.toLowerCase().includes(q))
    );
  }, [options, query]);

  const groupedEntries = useMemo(() => {
    const groups = new Map<string, SelectOption[]>();
    for (const opt of filteredOptions) {
      const key = opt.group || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(opt);
    }
    return Array.from(groups.entries());
  }, [filteredOptions]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const triggerCls =
    variant === 'header'
      ? 'bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-xl px-3 py-2 text-xs font-bold min-h-[38px]'
      : 'bg-zinc-50 hover:bg-white text-zinc-900 border border-zinc-200 focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 rounded-xl px-3.5 py-2.5 text-sm font-medium min-h-[42px]';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {required && (
        <input
          tabIndex={-1}
          required
          value={value}
          onChange={() => {}}
          className="sr-only"
          aria-hidden="true"
        />
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`w-full flex items-center justify-between gap-2 transition-all outline-none text-left ${triggerCls} ${
          disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
        } ${open && variant === 'default' ? 'border-[#EC691F] bg-white ring-2 ring-[#EC691F]/15' : ''}`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          {icon && <span className="flex-shrink-0 flex items-center">{icon}</span>}
          <span
            className={`truncate ${
              !selectedOption && variant === 'default' ? 'text-zinc-400 font-normal' : ''
            }`}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          size={16}
          className={`flex-shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          } ${variant === 'header' ? 'text-white' : 'text-zinc-500'}`}
        />
      </button>

      {open && (
        <>
          {/* Mobile backdrop + Bottom Sheet; Desktop floating popover */}
          <div
            className="fixed inset-0 bg-black/40 z-[80] sm:hidden"
            onClick={() => setOpen(false)}
          />
          <div
            role="listbox"
            className="fixed inset-x-0 bottom-0 z-[90] rounded-t-3xl sm:rounded-2xl bg-white border border-zinc-200 shadow-2xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:top-full sm:mt-1.5 sm:min-w-[240px] sm:max-w-[320px] sm:w-full dropdown-sheet-max sm:max-h-72 flex flex-col overflow-hidden animate-in fade-in duration-150 pb-[var(--sab)] sm:pb-0"
          >
            {/* Mobile Sheet Handle & Header */}
            <div className="sm:hidden flex items-center justify-between px-5 py-3.5 bg-[#EC691F] text-white flex-shrink-0">
              <span className="font-bold text-sm truncate">
                {title || placeholder || 'Select Option'}
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-full hover:bg-white/15"
              >
                <X size={18} />
              </button>
            </div>

            {isSearchable && (
              <div className="p-2.5 border-b border-zinc-100 bg-zinc-50 flex-shrink-0">
                <div className="relative">
                  <Search
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search options..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg bg-white border border-zinc-200 text-xs sm:text-sm text-zinc-900 outline-none focus:border-[#EC691F]"
                  />
                </div>
              </div>
            )}

            <div className="overflow-y-auto flex-1 p-1.5 space-y-0.5">
              {filteredOptions.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-400">
                  No matching options
                </div>
              ) : (
                groupedEntries.map(([groupName, groupOpts]) => (
                  <div key={groupName || '__root'}>
                    {groupName && (
                      <div className="px-3 pt-2.5 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-[#EC691F]">
                        {groupName}
                      </div>
                    )}
                    {groupOpts.map((opt) => {
                      const isSelected = opt.value === value;
                      return (
                        <button
                          key={`${groupName || '__root'}::${opt.value}`}
                          type="button"
                          disabled={opt.disabled}
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            if (opt.disabled) return;
                            onChange(opt.value);
                            setOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left text-xs sm:text-sm transition-colors ${
                            opt.disabled
                              ? 'text-zinc-400 cursor-not-allowed'
                              : isSelected
                                ? 'bg-[#FFF4EC] text-[#B8490D] font-bold'
                                : 'text-zinc-800 hover:bg-zinc-100 font-medium'
                          }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          {isSelected && (
                            <Check size={15} className="text-[#EC691F] flex-shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
