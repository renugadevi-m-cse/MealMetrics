import React, { useCallback, useEffect, useState } from 'react';
import { api, setAuthToken, setUnauthorizedHandler } from './api/client';
import { BrandLogo } from './components/BrandLogo';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AuthView } from './components/auth/AuthView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { CostSimulationView } from './components/views/CostSimulationView';
import { DashboardView } from './components/views/DashboardView';
import { DatasetManagementView } from './components/views/DatasetManagementView';
import { EventsView } from './components/views/EventsView';
import { ForecastingView } from './components/views/ForecastingView';
import { MenuManagementView } from './components/views/MenuManagementView';
import { PlannerOverridesView } from './components/views/PlannerOverridesView';
import { ReportsView } from './components/views/ReportsView';
import type { AuthUser, DashboardData, NavTab } from './types';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [loggingOut, setLoggingOut] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [targetDate, setTargetDate] = useState<string>('2026-12-15');
  const [mealSlot, setMealSlot] = useState<string>('All');
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const [refreshKey, setRefreshKey] = useState<number>(0);

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState<boolean>(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setDashboardData(null);
      setActiveTab('dashboard');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getMe()
      .then((res) => {
        if (active && res.authenticated && res.user) {
          setUser(res.user);
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      const res = await api.getDashboard(targetDate, mealSlot);
      setDashboardData(res);
    } catch (e) {
      setDashboardError((e as Error).message);
    } finally {
      setDashboardLoading(false);
    }
  }, [user, targetDate, mealSlot]);

  useEffect(() => {
    if (user) {
      loadDashboard();
    }
  }, [user, loadDashboard, refreshKey]);

  const handleDataChanged = () => {
    setRefreshKey((k) => k + 1);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      // Clear local session state even if network fails
    } finally {
      setAuthToken(null);
      setUser(null);
      setDashboardData(null);
      setActiveTab('dashboard');
      setMobileOpen(false);
      setLoggingOut(false);
    }
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F3] px-6 text-[#1C2A22]">
        <div className="flex items-center gap-3.5 rounded-2xl border border-[#E5E0D5] bg-white px-6 py-5 shadow-sm">
          <BrandLogo size={40} className="shrink-0" />
          <div>
            <div className="text-sm font-bold text-[#133A27]">MealMetrics</div>
            <div className="text-xs text-[#5A6B61]">
              Verifying canteen session...
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
          setActiveTab('dashboard');
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-[#FAF8F3] text-[#1C2A22]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        user={user}
        onLogout={handleLogout}
        loggingOut={loggingOut}
      />

      <div className="flex min-w-0 flex-1 flex-col bg-[#FAF8F3]">
        <TopBar
          activeTab={activeTab}
          targetDate={targetDate}
          mealSlot={mealSlot}
          onChangeTargetDate={setTargetDate}
          onChangeMealSlot={setMealSlot}
          onOpenMobileMenu={() => setMobileOpen(true)}
          origin={dashboardData?.dataset_origin}
          user={user}
          onLogout={handleLogout}
          loggingOut={loggingOut}
        />

        <main className="mx-auto w-full max-w-[1380px] flex-1 p-6">
          {activeTab === 'dashboard' && (
            <DashboardView
              data={dashboardData}
              loading={dashboardLoading}
              error={dashboardError}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'menu' && (
            <MenuManagementView onDataChanged={handleDataChanged} />
          )}
          {activeTab === 'datasets' && (
            <DatasetManagementView onDataChanged={handleDataChanged} />
          )}
          {activeTab === 'analytics' && (
            <AnalyticsView mealSlot={mealSlot} />
          )}
          {activeTab === 'forecasting' && (
            <ForecastingView
              targetDate={targetDate}
              mealSlot={mealSlot}
              refreshKey={refreshKey}
            />
          )}
          {activeTab === 'planner' && (
            <PlannerOverridesView
              targetDate={targetDate}
              mealSlot={mealSlot}
              refreshKey={refreshKey}
              onDataChanged={handleDataChanged}
            />
          )}
          {activeTab === 'simulation' && (
            <CostSimulationView
              targetDate={targetDate}
              mealSlot={mealSlot}
              refreshKey={refreshKey}
            />
          )}
          {activeTab === 'events' && (
            <EventsView
              targetDate={targetDate}
              onDataChanged={handleDataChanged}
            />
          )}
          {activeTab === 'reports' && (
            <ReportsView
              targetDate={targetDate}
              mealSlot={mealSlot}
              refreshKey={refreshKey}
            />
          )}
        </main>

        <footer className="border-t border-[#E5E0D5] bg-white/75 px-6 py-4">
          <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-3 text-xs text-[#5A6B61]">
            <div className="flex items-center gap-2.5">
              <BrandLogo size={22} className="shrink-0" />
              <span className="font-semibold text-[#133A27]">MealMetrics</span>
              <span aria-hidden="true">·</span>
              <span>Smart Canteen Food Waste Planner</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-[#C2410C]">
                Predict Smarter. Prepare Better. Waste Less.
              </span>
            </div>
            <div className="text-[#6B7B72]">
              An intelligent food demand forecasting, preparation planning and waste optimization platform.
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
