import React, { useEffect, useState } from 'react';
import { Activity, CheckCircle2, Clock, Database, TrendingUp, Utensils } from 'lucide-react';
import { api } from '../../api/client';
import type { DatasetSummaryResponse } from '../../types';
import { MetricCard } from '../MetricCard';

interface DatasetManagementViewProps {
  onDataChanged?: () => void;
}

function formatUpdateTimestamp(raw: string | null): string {
  if (!raw) return 'Not available';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const DatasetManagementView: React.FC<DatasetManagementViewProps> = () => {
  const [summary, setSummary] = useState<DatasetSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getDatasetSummary()
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-28 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />
          ))}
        </div>
        <div className="h-56 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        Failed to load Data Overview: {error}
      </div>
    );
  }

  if (!summary) return null;

  const { stats, origin, historical_demand, total_menu_items, last_updated_at, data_status } = summary;
  const isOperational = data_status === 'Operational' && stats.total_rows > 0;
  const reconciledPct =
    stats.total_rows > 0 ? ((stats.reconciled_rows / stats.total_rows) * 100).toFixed(1) : '0.0';

  return (
    <div className="space-y-6">
      {/* Primary Data Overview Metrics */}
      <section aria-label="Data Overview Summary">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Total Available Records"
            value={stats.total_rows.toLocaleString('en-IN')}
            detail={`${stats.min_date || '—'} to ${stats.max_date || '—'}`}
            tone="forest"
          />
          <MetricCard
            label="Total Menu Items"
            value={total_menu_items}
            detail="Active items in MealMetrics catalog"
            tone="teal"
          />
          <MetricCard
            label="Last Data Update"
            value={formatUpdateTimestamp(last_updated_at)}
            detail={
              stats.max_date
                ? `Latest service date: ${stats.max_date}`
                : 'Awaiting service records'
            }
          />
          <MetricCard
            label="Data Availability Status"
            value={isOperational ? 'Operational' : 'No Records'}
            detail={
              isOperational
                ? `${reconciledPct}% inventory reconciled · ML ready`
                : 'Historical baseline required'
            }
            tone={isOperational ? 'forest' : 'orange'}
          />
        </div>
      </section>

      {/* Historical Demand Information & Availability Diagnostics */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="rounded-xl border border-[#E5E0D5] bg-white p-5 lg:col-span-3">
          <div className="flex items-center justify-between gap-2 border-b border-[#EAE5DA] pb-3.5">
            <div className="flex items-center gap-2.5">
              <TrendingUp className="h-4 w-4 text-[#0F766E]" />
              <div>
                <h2 className="text-base font-semibold text-[#1C2A22]">
                  Historical Demand Information
                </h2>
                <p className="text-xs text-[#5A6B61]">
                  Aggregated service volume and censoring-adjusted demand coverage across {historical_demand.active_days} service days
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] p-3.5">
              <div className="text-xs text-[#5A6B61]">Avg. Daily Sold</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#133A27] tabular-nums">
                {historical_demand.avg_daily_sold.toFixed(1)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7B72]">portions / day</div>
            </div>

            <div className="rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] p-3.5">
              <div className="text-xs text-[#5A6B61]">Avg. Latent Demand</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#0F766E] tabular-nums">
                {historical_demand.avg_daily_latent.toFixed(1)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7B72]">censoring-adjusted / day</div>
            </div>

            <div className="rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] p-3.5">
              <div className="text-xs text-[#5A6B61]">Stock-Out Censored Rows</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#C2410C] tabular-nums">
                {stats.censored_rows.toLocaleString('en-IN')}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7B72]">early sell-out events</div>
            </div>

            <div className="rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] p-3.5">
              <div className="text-xs text-[#5A6B61]">Cumulative Prepared</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#1C2A22] tabular-nums">
                {historical_demand.total_prepared.toLocaleString('en-IN')}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7B72]">total portions</div>
            </div>

            <div className="rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] p-3.5">
              <div className="text-xs text-[#5A6B61]">Cumulative Sold</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#15803D] tabular-nums">
                {historical_demand.total_sold.toLocaleString('en-IN')}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7B72]">total portions</div>
            </div>

            <div className="rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] p-3.5">
              <div className="text-xs text-[#5A6B61]">Cumulative Leftovers</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#EA580C] tabular-nums">
                {historical_demand.total_leftover.toLocaleString('en-IN')}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7B72]">reconciled leftovers</div>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#E5E0D5] bg-white p-5 lg:col-span-2">
          <div className="flex items-center gap-2.5 border-b border-[#EAE5DA] pb-3.5">
            <Database className="h-4 w-4 text-[#133A27]" />
            <div>
              <h2 className="text-base font-semibold text-[#1C2A22]">
                SQLite Store & Provenance
              </h2>
              <p className="text-xs text-[#5A6B61]">
                Active data integrity and forecasting readiness
              </p>
            </div>
          </div>

          <dl className="mt-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[#F1EDE4] pb-2.5">
              <dt className="flex items-center gap-2 text-[#5A6B61]">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D]" />
                <span>Availability Status</span>
              </dt>
              <dd className="font-semibold text-[#15803D]">
                {isOperational ? 'Active · Ready for Forecasting' : 'Inactive'}
              </dd>
            </div>

            <div className="flex items-center justify-between border-b border-[#F1EDE4] pb-2.5">
              <dt className="flex items-center gap-2 text-[#5A6B61]">
                <Activity className="h-3.5 w-3.5 text-[#0F766E]" />
                <span>Reconciled Records</span>
              </dt>
              <dd className="font-mono font-semibold text-[#1C2A22] tabular-nums">
                {stats.reconciled_rows} / {stats.total_rows} ({reconciledPct}%)
              </dd>
            </div>

            <div className="flex items-center justify-between border-b border-[#F1EDE4] pb-2.5">
              <dt className="flex items-center gap-2 text-[#5A6B61]">
                <Utensils className="h-3.5 w-3.5 text-[#0F766E]" />
                <span>Active Menu Catalog</span>
              </dt>
              <dd className="font-mono font-semibold text-[#1C2A22] tabular-nums">
                {total_menu_items} items
              </dd>
            </div>

            <div className="flex items-center justify-between border-b border-[#F1EDE4] pb-2.5">
              <dt className="flex items-center gap-2 text-[#5A6B61]">
                <Clock className="h-3.5 w-3.5 text-[#5A6B61]" />
                <span>Historical Window</span>
              </dt>
              <dd className="font-mono text-[#1C2A22] tabular-nums">
                {stats.min_date || '—'} → {stats.max_date || '—'}
              </dd>
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <dt className="text-[#5A6B61]">Origin Split (Synthetic / Imported)</dt>
              <dd className="font-mono font-semibold text-[#133A27] tabular-nums">
                {origin.synthetic_rows} / {origin.uploaded_rows}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Recent Reconciled Service Records Table */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
        <div className="border-b border-[#E5E0D5] px-5 py-4">
          <h2 className="text-base font-semibold text-[#1C2A22]">Recent Reconciled Service Records</h2>
          <p className="text-xs text-[#5A6B61]">
            Showing latest {summary.recent_records.length} historical service rows stored in SQLite with censoring flags
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] font-medium text-[#4B5E53]">
                <th className="px-5 py-3">Date</th>
                <th className="px-4 py-3">Slot</th>
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3 text-right">Prepared</th>
                <th className="px-4 py-3 text-right">Sold</th>
                <th className="px-4 py-3 text-right">Leftover</th>
                <th className="px-4 py-3">Event / Day</th>
                <th className="px-4 py-3">Censoring</th>
                <th className="px-5 py-3">Origin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAE5DA]">
              {summary.recent_records.map((rec) => (
                <tr key={rec.id} className="hover:bg-[#FAF8F3]">
                  <td className="px-5 py-2.5 font-mono tabular-nums text-[#1C2A22]">
                    {rec.service_date}
                  </td>
                  <td className="px-4 py-2.5 text-[#4B5E53]">{rec.meal_slot}</td>
                  <td className="px-4 py-2.5 text-[#1C2A22] font-medium">
                    {rec.item_name}{' '}
                    <span className="font-mono text-[#6B7B72]">{rec.item_id}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#33463B]">
                    {rec.units_prepared}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#33463B]">
                    {rec.units_sold}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#33463B]">
                    {rec.leftover_units}
                  </td>
                  <td className="px-4 py-2.5 text-[#4B5E53]">
                    {rec.day_type}
                    {rec.event_flag ? ' · Event' : ''}
                  </td>
                  <td className="px-4 py-2.5">
                    {rec.stockout_censored ? (
                      <span className="font-medium text-[#C2410C]">Censored (Sold Out)</span>
                    ) : (
                      <span className="text-[#6B7B72]">Uncensored</span>
                    )}
                  </td>
                  <td className="px-5 py-2.5 text-[#4B5E53]">
                    {rec.data_origin === 'synthetic' ? 'Synthetic' : 'Uploaded'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
