import React from 'react';
import { LogOut, Menu } from 'lucide-react';
import type { AuthUser, DatasetOrigin, NavTab } from '../types';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  activeTab: NavTab;
  targetDate: string;
  mealSlot: string;
  onChangeTargetDate: (date: string) => void;
  onChangeMealSlot: (slot: string) => void;
  onOpenMobileMenu: () => void;
  origin?: DatasetOrigin;
  user: AuthUser;
  onLogout: () => void;
  loggingOut?: boolean;
}

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Operations Dashboard',
  menu: 'Menu Management',
  datasets: 'Data Overview',
  analytics: 'Data Analytics',
  forecasting: 'Demand Forecasting',
  planner: 'Preparation Planner & Overrides',
  simulation: 'Cost Simulation',
  events: 'Event Management',
  reports: 'Reports & Export',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  targetDate,
  mealSlot,
  onChangeTargetDate,
  onChangeMealSlot,
  onOpenMobileMenu,
  origin,
  user,
  onLogout,
  loggingOut = false,
}) => {
  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E0D5] bg-white/95 px-6 py-3.5 backdrop-blur-sm">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="rounded-lg border border-[#E5E0D5] p-2 text-[#133A27] hover:bg-[#FAF8F3] lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <BrandLogo size={28} className="shrink-0 lg:hidden" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-[#0F766E] lg:hidden">
              MealMetrics
            </span>
            <h1 className="truncate text-lg font-semibold tracking-tight text-[#1C2A22]">
              {TAB_TITLES[activeTab]}
            </h1>
          </div>
          {origin && (
            <p className="truncate text-xs text-[#5A6B61]">
              <span>Dataset: {origin.synthetic_rows} synthetic baseline</span>
              <span aria-hidden="true"> · </span>
              <span>{origin.uploaded_rows} imported records</span>
              <span aria-hidden="true"> · </span>
              <span className="font-medium text-[#0F766E]">INR (₹)</span>
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs font-medium text-[#4B5E53] whitespace-nowrap">
          <span>Plan Date</span>
          <input
            type="date"
            value={targetDate}
            onChange={(e) => onChangeTargetDate(e.target.value)}
            className="rounded-lg border border-[#DDD6C8] bg-white px-2.5 py-1.5 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
        </label>

        <div className="flex items-center gap-1 rounded-lg bg-[#F4F0E6] p-1" role="group" aria-label="Meal slot filter">
          {['All', 'Breakfast', 'Lunch', 'Dinner'].map((slot) => (
            <button
              key={slot}
              type="button"
              onClick={() => onChangeMealSlot(slot)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mealSlot === slot
                  ? 'bg-white text-[#133A27] shadow-sm'
                  : 'text-[#5A6B61] hover:text-[#1C2A22]'
              }`}
            >
              {slot}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onLogout}
          disabled={loggingOut}
          title={`Signed in as ${user.full_name} (${user.email})`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD6C8] bg-white px-3 py-1.5 text-xs font-medium text-[#133A27] transition-colors hover:bg-[#FAF8F3] disabled:opacity-60 whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5 text-[#C2410C]" />
          <span>{loggingOut ? 'Signing Out...' : 'Sign Out'}</span>
        </button>
      </div>
    </header>
  );
};
