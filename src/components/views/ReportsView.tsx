import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { api } from '../../api/client';
import type { PlannerResponse } from '../../types';
import { formatINR } from '../../utils/currency';

interface ReportsViewProps {
  targetDate: string;
  mealSlot: string;
  refreshKey: number;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  targetDate,
  mealSlot,
  refreshKey,
}) => {
  const [plan, setPlan] = useState<PlannerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .getPlanner(targetDate, mealSlot)
      .then((res) => setPlan(res))
      .finally(() => setLoading(false));
  }, [targetDate, mealSlot, refreshKey]);

  const buildUrl = (format: 'csv' | 'pdf', type: string) => {
    const q = new URLSearchParams({
      format,
      type,
      target_date: targetDate,
      meal_slot: mealSlot,
    });
    return `/api/reports/export?${q}`;
  };

  const handleDownload = async (
    key: string,
    format: 'csv' | 'pdf',
    type: string,
    fallbackFilename: string
  ) => {
    setDownloadingKey(key);
    setDownloadError(null);
    try {
      await api.downloadReport(buildUrl(format, type), fallbackFilename);
    } catch (err) {
      setDownloadError((err as Error).message);
    } finally {
      setDownloadingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {downloadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {downloadError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          disabled={downloadingKey !== null}
          onClick={() =>
            handleDownload(
              'forecast',
              'csv',
              'forecast',
              `mealmetrics_forecast_${targetDate}.csv`
            )
          }
          className="flex flex-col justify-between rounded-xl border border-[#E5E0D5] bg-white p-5 text-left transition-colors hover:border-[#0F766E] disabled:opacity-60"
        >
          <div>
            <div className="text-sm font-semibold text-[#1C2A22]">Forecast & Prep Plan</div>
            <p className="mt-1 text-xs text-[#5A6B61]">
              Item-level demand predictions, uncertainty intervals, safety caps, and manager overrides.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
            {downloadingKey === 'forecast' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{downloadingKey === 'forecast' ? 'Preparing CSV...' : 'Download CSV'}</span>
          </div>
        </button>

        <button
          type="button"
          disabled={downloadingKey !== null}
          onClick={() =>
            handleDownload(
              'cost_simulation',
              'csv',
              'cost_simulation',
              `mealmetrics_cost_simulation_${targetDate}.csv`
            )
          }
          className="flex flex-col justify-between rounded-xl border border-[#E5E0D5] bg-white p-5 text-left transition-colors hover:border-[#0F766E] disabled:opacity-60"
        >
          <div>
            <div className="text-sm font-semibold text-[#1C2A22]">Cost Simulation Matrix</div>
            <p className="mt-1 text-xs text-[#5A6B61]">
              Historical baseline, ML forecast, and safety-adjusted expected waste & shortage costs.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
            {downloadingKey === 'cost_simulation' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>
              {downloadingKey === 'cost_simulation' ? 'Preparing CSV...' : 'Download CSV'}
            </span>
          </div>
        </button>

        <button
          type="button"
          disabled={downloadingKey !== null}
          onClick={() =>
            handleDownload(
              'analytics',
              'csv',
              'analytics',
              `mealmetrics_reconciled_history_${targetDate}.csv`
            )
          }
          className="flex flex-col justify-between rounded-xl border border-[#E5E0D5] bg-white p-5 text-left transition-colors hover:border-[#0F766E] disabled:opacity-60"
        >
          <div>
            <div className="text-sm font-semibold text-[#1C2A22]">Reconciled History</div>
            <p className="mt-1 text-xs text-[#5A6B61]">
              Full SQLite service records with stock-out censoring and data-origin provenance columns.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
            {downloadingKey === 'analytics' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{downloadingKey === 'analytics' ? 'Preparing CSV...' : 'Download CSV'}</span>
          </div>
        </button>

        <button
          type="button"
          disabled={downloadingKey !== null}
          onClick={() =>
            handleDownload(
              'pdf',
              'pdf',
              'summary',
              `mealmetrics_executive_report_${targetDate}.pdf`
            )
          }
          className="flex flex-col justify-between rounded-xl border border-[#133A27] bg-[#133A27] p-5 text-left text-white transition-colors hover:bg-[#1B4D34] disabled:opacity-60"
        >
          <div>
            <div className="text-sm font-semibold">MealMetrics Executive PDF</div>
            <p className="mt-1 text-xs text-emerald-100/80">
              Formatted multi-table PDF report covering MAE/RMSE, 3-policy INR cost comparison, and daily prep plan.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-orange-300">
            {downloadingKey === 'pdf' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            <span>{downloadingKey === 'pdf' ? 'Generating PDF...' : 'Export PDF Report'}</span>
          </div>
        </button>
      </div>

      {/* Report Preview */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E0D5] pb-4">
          <div>
            <h2 className="text-base font-semibold text-[#1C2A22]">
              MealMetrics Report Preview — {targetDate} ({mealSlot})
            </h2>
            {plan && (
              <p className="text-xs text-[#5A6B61]">
                Data Provenance: {plan.origin.synthetic_rows} synthetic baseline rows ·{' '}
                {plan.origin.uploaded_rows} uploaded rows · Shortage penalty: {formatINR(plan.shortage_penalty)}/unit
              </p>
            )}
          </div>
        </div>

        {loading || !plan ? (
          <div className="py-8 text-center text-sm text-[#5A6B61]">Preparing MealMetrics report preview...</div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] font-medium text-[#4B5E53]">
                  <th className="px-4 py-2.5">Item</th>
                  <th className="px-3 py-2.5 text-right">Predicted</th>
                  <th className="px-3 py-2.5 text-right">Rec. Qty</th>
                  <th className="px-3 py-2.5 text-right">Final Qty</th>
                  <th className="px-3 py-2.5 text-right">Safety Cap</th>
                  <th className="px-3 py-2.5 text-right">Exp. Waste</th>
                  <th className="px-3 py-2.5 text-right">Exp. Lost Sales</th>
                  <th className="px-4 py-2.5">Override Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE5DA]">
                {plan.items.map((it) => (
                  <tr key={it.item_id} className="hover:bg-[#FAF8F3]">
                    <td className="px-4 py-2.5 font-medium text-[#1C2A22]">
                      {it.item_name} <span className="font-mono text-[#6B7B72]">{it.item_id}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#33463B]">
                      {it.predicted_demand.toFixed(1)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#33463B]">
                      {it.recommended_qty}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#0F766E]">
                      {it.final_qty}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#33463B]">{it.max_safe_prep}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#C2410C]">
                      {formatINR(it.expected_waste_cost)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#DC2626]">
                      {formatINR(it.expected_lost_sales_cost)}
                    </td>
                    <td className="px-4 py-2.5 text-[#4B5E53]">
                      {it.override_reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
