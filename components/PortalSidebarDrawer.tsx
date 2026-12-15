import React, { useRef } from 'react';
import { User } from '../types';
import {
  X,
  RefreshCw,
  Settings,
  Info,
  LogOut,
  WifiOff,
  Trophy,
  Award,
  CheckCircle2,
  Star,
} from 'lucide-react';

export interface SidebarStatItem {
  label: string;
  value: number | string;
  tone?: 'orange' | 'green' | 'neutral';
}

export interface SidebarTopActivity {
  type: string;
  count: number;
}

interface PortalSidebarDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  roleLabel: string;
  stats: SidebarStatItem[];
  topActivities?: SidebarTopActivity[];
  overviewTitle?: string;
  isOnline?: boolean;
  isSyncing?: boolean;
  onSync?: () => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onLogout: () => void;
}

export const PortalSidebarDrawer: React.FC<PortalSidebarDrawerProps> = ({
  isOpen,
  onClose,
  user,
  roleLabel,
  stats,
  topActivities = [],
  overviewTitle = 'My Bio & Overview',
  isOnline = true,
  isSyncing = false,
  onSync,
  onOpenSettings,
  onOpenAbout,
  onLogout,
}) => {
  const touchStartX = useRef<number | null>(null);

  if (!isOpen) return null;

  const subMeta = [
    user.facultyId || user.rollNumber,
    user.designation || user.branch || user.department,
    user.year && user.year !== 'N/A' ? `${user.year} Year` : '',
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/50 transition-opacity"
        onClick={onClose}
      />

      {/* Left Sidebar Panel */}
      <aside
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchStartX.current === null) return;
          const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
          const diff = endX - touchStartX.current;
          touchStartX.current = null;
          if (diff < -55) onClose();
        }}
        className="relative z-10 w-[85vw] max-w-xs h-full bg-white shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Orange Profile Header */}
        <div className="bg-[#EC691F] text-white px-5 pt-[calc(var(--sat)+1rem)] pb-5 flex-shrink-0">
          <div className="flex items-center justify-between mb-4">
            <span className="text-[11px] font-extrabold uppercase tracking-widest bg-white/20 px-2.5 py-1 rounded-full">
              {roleLabel}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Menu"
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/15 text-white"
            >
              <X size={20} />
            </button>
          </div>

          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-white text-[#EC691F] flex items-center justify-center font-black text-xl flex-shrink-0 shadow-sm">
              {(user.name || 'U').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-base leading-tight truncate text-white">
                {user.name}
              </h2>
              <p className="text-xs text-white/85 mt-0.5 truncate">{subMeta}</p>
            </div>
          </div>

          {!isOnline && (
            <div className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/20 text-[11px] font-bold">
              <WifiOff size={12} /> Offline Mode
            </div>
          )}
        </div>

        {/* Scrollable Bio + Stats + Menu Actions */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Single Bio & Stats Block */}
          <div className="rounded-2xl bg-[#FFF9F5] border border-[#FAD4BD] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#B8490D] flex items-center gap-1.5">
                <Award size={13} className="text-[#EC691F]" /> {overviewTitle}
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="text-[11px] font-bold text-[#EC691F] hover:underline"
              >
                Edit Bio
              </button>
            </div>

            {user.bio ? (
              <p className="text-xs text-zinc-700 leading-relaxed whitespace-pre-wrap">
                {user.bio}
              </p>
            ) : (
              <p className="text-xs text-zinc-400 italic">
                Add a short bio from Profile &amp; Settings.
              </p>
            )}

            {stats.length > 0 && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                {stats.map((st) => {
                  const boxCls =
                    st.tone === 'green'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : st.tone === 'orange'
                        ? 'bg-white border-[#FAD4BD] text-[#EC691F]'
                        : 'bg-white border-zinc-200 text-zinc-800';
                  return (
                    <div
                      key={st.label}
                      className={`rounded-xl border p-2 text-center ${boxCls}`}
                    >
                      <p className="text-base font-black leading-tight">{st.value}</p>
                      <p className="text-[10px] font-bold uppercase tracking-wide opacity-80 mt-0.5 truncate">
                        {st.label}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {topActivities.length > 0 && (
              <div className="pt-2 border-t border-[#FAD4BD]/70 space-y-1.5">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  <Trophy size={11} className="text-[#EC691F]" /> Top Activities
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {topActivities.map((act) => (
                    <span
                      key={act.type}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-[10px] font-bold text-zinc-700"
                    >
                      <Star size={10} className="text-[#EC691F]" />
                      <span className="truncate max-w-[140px]">{act.type}</span>
                      <span className="text-zinc-400">({act.count})</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Menu Actions */}
          <nav className="space-y-1.5">
            {onSync && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => {
                  onSync();
                }}
                className="w-full min-h-[46px] flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-50 hover:bg-[#FFF4EC] text-zinc-800 hover:text-[#B8490D] font-bold text-sm transition-colors border border-zinc-200/70"
              >
                <span className="flex items-center gap-3">
                  <RefreshCw
                    size={17}
                    className={`text-[#EC691F] ${isSyncing ? 'animate-spin' : ''}`}
                  />
                  {isSyncing ? 'Syncing...' : 'Sync Data'}
                </span>
                <CheckCircle2 size={14} className="text-zinc-400" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="w-full min-h-[46px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-50 hover:bg-[#FFF4EC] text-zinc-800 hover:text-[#B8490D] font-bold text-sm transition-colors border border-zinc-200/70"
            >
              <Settings size={17} className="text-[#EC691F]" />
              Profile &amp; Settings
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAbout();
              }}
              className="w-full min-h-[46px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-50 hover:bg-[#FFF4EC] text-zinc-800 hover:text-[#B8490D] font-bold text-sm transition-colors border border-zinc-200/70"
            >
              <Info size={17} className="text-[#EC691F]" />
              About
            </button>
          </nav>
        </div>

        {/* Bottom Logout */}
        <div className="p-4 pb-[calc(1rem+var(--sab))] border-t border-zinc-100 bg-white flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full min-h-[46px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 font-extrabold text-sm border border-red-200 transition-colors"
          >
            <LogOut size={17} /> Logout
          </button>
        </div>
      </aside>
    </div>
  );
};
