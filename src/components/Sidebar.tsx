import React from 'react';
import {
  BarChart3,
  CalendarClock,
  ChefHat,
  ClipboardCheck,
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Scale,
  TrendingUp,
  X,
} from 'lucide-react';
import type { AuthUser, NavTab } from '../types';
import { BrandLogo } from './BrandLogo';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: AuthUser;
  onLogout: () => void;
  loggingOut?: boolean;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'menu', label: 'Menu Management', icon: ChefHat },
  { id: 'datasets', label: 'Data Overview', icon: Database },
  { id: 'analytics', label: 'Data Analytics', icon: BarChart3 },
  { id: 'forecasting', label: 'Demand Forecasting', icon: TrendingUp },
  { id: 'planner', label: 'Preparation Planner', icon: ClipboardCheck },
  { id: 'simulation', label: 'Cost Simulation', icon: Scale },
  { id: 'events', label: 'Event Management', icon: CalendarClock },
  { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  mobileOpen,
  onCloseMobile,
  user,
  onLogout,
  loggingOut = false,
}) => {
  const handleSelect = (id: NavTab) => {
    onSelectTab(id);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#0D261A]/55 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-[#133A27] text-emerald-50 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-[#22543B] px-4">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo size={36} className="shrink-0" />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight text-white">
                MealMetrics
              </div>
              <div className="truncate text-[11px] font-medium text-teal-300">
                Smart Canteen Intelligence
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-md p-1.5 text-emerald-200 hover:bg-[#1B4D34] hover:text-white lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-teal-500/20 text-teal-100 ring-1 ring-inset ring-teal-400/35'
                    : 'text-emerald-100/80 hover:bg-[#1B4D34] hover:text-white'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-teal-300' : 'text-emerald-300/75'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#22543B] px-4 py-3.5 text-xs space-y-3">
          <div className="rounded-lg bg-[#0F2E1E] px-3 py-2.5">
            <div className="truncate font-semibold text-white">{user.full_name}</div>
            <div className="truncate text-[11px] text-emerald-200/75">{user.email}</div>
            <button
              type="button"
              onClick={onLogout}
              disabled={loggingOut}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-[#2B6649] bg-[#16422C] px-2.5 py-1.5 text-[11px] font-semibold text-emerald-50 transition-colors hover:bg-[#1E583B] disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5 text-orange-300" />
              <span>{loggingOut ? 'Signing Out...' : 'Sign Out'}</span>
            </button>
          </div>

          <div className="px-1">
            <div className="font-semibold text-white">MealMetrics</div>
            <div className="mt-0.5 text-[11px] font-medium text-orange-300">
              Predict Smarter. Prepare Better. Waste Less.
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};
