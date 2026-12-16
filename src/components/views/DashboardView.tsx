import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Info,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardData, NavTab } from '../../types';
import { formatINR } from '../../utils/currency';
import { BrandLogo } from '../BrandLogo';
import { MetricCard } from '../MetricCard';

interface DashboardViewProps {
  data: DashboardData | null;
  loading: boolean;
  error: string | null;
  onNavigate: (tab: NavTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  loading,
  error,
  onNavigate,
}) => {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3 rounded-xl border border-[#E5E0D5] bg-white px-5 py-4">
          <BrandLogo size={36} className="shrink-0" />
          <div>
            <div className="text-sm font-semibold text-[#133A27]">
              Loading MealMetrics · Smart Canteen Intelligence
            </div>
            <div className="text-xs text-[#5A6B61]">
              Predict Smarter. Prepare Better. Waste Less.
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-28 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        Failed to load dashboard summary: {error}
      </div>
    );
  }

  if (!data) return null;

  const { summary, stockout_alerts, recent_daily_trend, active_events, dataset_origin } = data;

  return (
    <div className="space-y-6">
      {/* MealMetrics Dashboard Brand Header */}
      <section
        aria-label="MealMetrics Brand Overview"
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E0D5] bg-white px-5 py-4"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <BrandLogo size={42} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h2 className="text-lg font-bold tracking-tight text-[#133A27]">
                MealMetrics
              </h2>
              <span aria-hidden="true" className="text-[#C6BEB0]">·</span>
              <span className="text-sm font-semibold text-[#0F766E]">
                Smart Canteen Intelligence
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#4B5E53]">
              An intelligent food demand forecasting, preparation planning and waste optimization platform.
            </p>
          </div>
        </div>
        <div className="text-xs font-semibold tracking-wide text-[#C2410C]">
          "Predict Smarter. Prepare Better. Waste Less."
        </div>
      </section>

      {dataset_origin.synthetic_rows > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]/85 px-4 py-3 text-xs text-[#33463B]">
          <div className="flex items-center gap-2.5">
            <Info className="h-4 w-4 shrink-0 text-[#0F766E]" />
            <span>
              Active dataset includes <strong>{dataset_origin.synthetic_rows} synthetic baseline records</strong>
              {dataset_origin.uploaded_rows > 0
                ? ` and ${dataset_origin.uploaded_rows} uploaded records`
                : ' (seeded deterministically for operational demonstration)'}
              . All metrics and forecasts are computed directly from SQLite records.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('datasets')}
            className="font-semibold text-[#0F766E] hover:text-[#115E59] whitespace-nowrap"
          >
            View Data Overview
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <section aria-label="Operational Metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Total Menu Items"
            value={data.total_menu_items}
            detail="Active catalog items with shelf-life rules"
          />
          <MetricCard
            label={`Predicted Demand (${data.target_date})`}
            value={`${summary.predicted_demand.toFixed(1)}`}
            detail={`Recommended prep: ${summary.recommended_prep} portions`}
            tone="teal"
          />
          <MetricCard
            label={`Prepared Qty (${data.latest_service_date || '—'})`}
            value={summary.prepared_qty}
            detail={`7-day total: ${summary.window_7d_prepared ?? 0} portions`}
          />
          <MetricCard
            label={`Sold Qty (${data.latest_service_date || '—'})`}
            value={summary.sold_qty}
            detail={`7-day total: ${summary.window_7d_sold ?? 0} portions`}
            tone="forest"
          />
          <MetricCard
            label={`Leftovers (${data.latest_service_date || '—'})`}
            value={summary.leftover_qty}
            detail={`7-day total: ${summary.window_7d_leftover ?? 0} portions`}
            tone={summary.leftover_qty > 40 ? 'orange' : 'default'}
          />
          <MetricCard
            label="Waste Cost (Latest Service)"
            value={formatINR(summary.waste_cost)}
            detail={`7-day waste cost: ${formatINR(summary.window_7d_waste_cost ?? 0)}`}
            tone={summary.waste_cost > 0 ? 'orange' : 'default'}
          />
          <MetricCard
            label="Lost-Sales Cost (Censoring Est.)"
            value={formatINR(summary.lost_sales_cost)}
            detail={`7-day est.: ${formatINR(summary.window_7d_lost_sales_cost ?? 0)} at ${formatINR(data.shortage_penalty)} penalty`}
            tone={summary.lost_sales_cost > 0 ? 'crimson' : 'default'}
          />
          <MetricCard
            label="Stock-Out Alerts (7 Days)"
            value={stockout_alerts.length}
            detail={`${summary.censored_stockout_events} early sell-out service events`}
            tone={stockout_alerts.length > 0 ? 'crimson' : 'forest'}
          />
        </div>
      </section>

      {/* Main Chart + Active Events Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1C2A22]">
                14-Day Service Demand vs. Preparation
              </h2>
              <p className="text-xs text-[#5A6B61]">
                Observed sales alongside censoring-adjusted latent demand and leftover portions
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:text-[#115E59] whitespace-nowrap"
            >
              <span>Full Analytics</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={recent_daily_trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#5A6B61' }}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E5E0D5',
                    backgroundColor: '#FFFFFF',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="sold" name="Sold" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Bar dataKey="leftover" name="Leftovers" fill="#F97316" radius={[3, 3, 0, 0]} />
                <Line
                  type="monotone"
                  dataKey="prepared"
                  name="Prepared"
                  stroke="#133A27"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="latent_demand"
                  name="Est. Latent Demand"
                  stroke="#15803D"
                  strokeWidth={2}
                  strokeDasharray="5 3"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Planned Events & Quick Actions */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E5E0D5] bg-white p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#1C2A22]">
                Planned Events ({data.target_date})
              </h2>
              <CalendarClock className="h-4 w-4 text-[#0F766E]" />
            </div>
            <p className="mt-1 text-xs text-[#5A6B61]">
              Active planned events adjust ML demand forecasts and preparation quantities automatically.
            </p>

            <div className="mt-4 space-y-3">
              {active_events.length === 0 ? (
                <div className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-4 text-xs text-[#4B5E53]">
                  No active planned events scheduled for {data.target_date}. Baseline demand models apply.
                </div>
              ) : (
                active_events.map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-3.5">
                    <div className="text-sm font-semibold text-[#1C2A22]">{ev.title}</div>
                    <div className="mt-1 text-xs text-[#4B5E53]">
                      <span>{ev.meal_slot}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{ev.event_type}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono font-semibold text-[#0F766E]">
                        {ev.demand_multiplier.toFixed(2)}x demand
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-[#5A6B61]">
                      Expected attendance: {ev.expected_attendance}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-2 border-t border-[#E5E0D5] pt-4">
            <button
              type="button"
              onClick={() => onNavigate('planner')}
              className="w-full rounded-lg bg-[#166534] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#14532D]"
            >
              Open Preparation Planner
            </button>
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="w-full rounded-lg border border-[#DDD6C8] bg-white px-4 py-2 text-xs font-medium text-[#1C2A22] transition-colors hover:bg-[#FAF8F3]"
            >
              Manage Scheduled Events
            </button>
          </div>
        </div>
      </div>

      {/* Stock-out Alerts Table */}
      <section className="rounded-xl border border-[#E5E0D5] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E0D5] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-[#EA580C]" />
            <div>
              <h2 className="text-base font-semibold text-[#1C2A22]">
                Stock-Out Censoring Alerts (Last 7 Days)
              </h2>
              <p className="text-xs text-[#5A6B61]">
                Items that reached 0 leftovers before service close; latent demand is estimated above observed sales
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('forecasting')}
            className="rounded-lg border border-[#DDD6C8] px-3 py-1.5 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3] whitespace-nowrap"
          >
            Inspect Forecast Models
          </button>
        </div>

        {stockout_alerts.length === 0 ? (
          <div className="p-6 text-sm text-[#4B5E53]">
            No stock-out censoring events recorded in the past 7 service days.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                  <th className="px-5 py-3">Item</th>
                  <th className="px-4 py-3">Meal Slot</th>
                  <th className="px-4 py-3">Last Sell-Out</th>
                  <th className="px-4 py-3 text-right">Sell-Out Days (7d)</th>
                  <th className="px-4 py-3 text-right">Observed Sold</th>
                  <th className="px-4 py-3 text-right">Est. Latent Demand</th>
                  <th className="px-4 py-3 text-right">Unmet Demand</th>
                  <th className="px-5 py-3 text-right">Est. Lost-Sales Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE5DA]">
                {stockout_alerts.map((alert) => (
                  <tr key={alert.item_id} className="hover:bg-[#FAF8F3]">
                    <td className="px-5 py-3 font-medium text-[#1C2A22]">
                      <span>{alert.item_name}</span>
                      <span className="ml-2 font-mono text-xs text-[#6B7B72]">{alert.item_id}</span>
                    </td>
                    <td className="px-4 py-3 text-[#4B5E53]">{alert.meal_slot}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#4B5E53] tabular-nums">
                      {alert.last_stockout_date}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#C2410C] font-medium">
                      {alert.stockout_days_7d}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                      {alert.observed_sold}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F766E]">
                      {alert.estimated_latent_demand.toFixed(1)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                      +{alert.unmet_demand_est.toFixed(1)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums font-medium text-[#DC2626]">
                      {formatINR(alert.est_lost_sales_cost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
