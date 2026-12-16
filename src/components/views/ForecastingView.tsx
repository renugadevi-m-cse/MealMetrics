import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../api/client';
import type { ForecastingResponse } from '../../types';

interface ForecastingViewProps {
  targetDate: string;
  mealSlot: string;
  refreshKey: number;
}

export const ForecastingView: React.FC<ForecastingViewProps> = ({
  targetDate,
  mealSlot,
  refreshKey,
}) => {
  const [data, setData] = useState<ForecastingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .getForecasting(targetDate, mealSlot)
      .then((res) => setData(res))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [targetDate, mealSlot, refreshKey]);

  if (loading && !data) {
    return <div className="h-80 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />;
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        Failed to run forecasting models: {error}
      </div>
    );
  }

  if (!data || !data.ready) {
    return (
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-6 text-sm text-[#4B5E53]">
        No historical sales records available to train forecasting models. Upload a dataset first.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Model Accuracy Evaluation */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1C2A22]">
                Out-of-Sample Model Evaluation (MAE & RMSE)
              </h2>
              <p className="text-xs text-[#5A6B61]">
                Chronological split from {data.split_date} · Train: {data.train_rows} rows · Test:{' '}
                {data.test_rows} rows (evaluated on censoring-adjusted demand)
              </p>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                  <th className="px-4 py-2.5">Forecasting Model</th>
                  <th className="px-4 py-2.5 text-right">MAE (Portions)</th>
                  <th className="px-4 py-2.5 text-right">RMSE (Portions)</th>
                  <th className="px-4 py-2.5 text-right">Test Samples</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE5DA]">
                {data.metrics.map((m) => (
                  <tr key={m.key} className={m.key === 'random_forest' ? 'bg-teal-50/55' : ''}>
                    <td className="px-4 py-3 font-medium text-[#1C2A22]">{m.model}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                      {m.mae.toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                      {m.rmse.toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#5A6B61]">
                      {m.test_samples}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 lg:col-span-2">
          <h2 className="text-base font-semibold text-[#1C2A22]">Model Error Comparison</h2>
          <p className="mb-3 text-xs text-[#5A6B61]">Lower MAE and RMSE indicate higher holdout precision</p>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.metrics}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
                <XAxis
                  dataKey="key"
                  tick={{ fontSize: 11, fill: '#5A6B61' }}
                  tickFormatter={(v: string) =>
                    v === 'rolling_avg' ? 'Rolling' : v === 'seasonal_baseline' ? 'Seasonal' : 'Random Forest'
                  }
                />
                <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} />
                <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #E5E0D5', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="mae" name="MAE" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Bar dataKey="rmse" name="RMSE" fill="#133A27" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Item Forecasts Comparison Chart */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#1C2A22]">
              Item Demand Forecasts for {data.target_date}
            </h2>
            <p className="text-xs text-[#5A6B61]">
              Comparing Rolling Average, Seasonal Baseline, and Random Forest Regression with stock-out censoring correction
            </p>
          </div>
          {data.active_events.length > 0 && (
            <span className="text-xs font-semibold text-[#0F766E]">
              Active event uplift applied: {data.active_events.map((e) => e.title).join(', ')}
            </span>
          )}
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.forecasts}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
              <XAxis dataKey="item_id" tick={{ fontSize: 11, fill: '#5A6B61' }} />
              <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} />
              <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #E5E0D5', fontSize: '12px' }} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="rolling_avg_pred" name="Rolling Avg" fill="#A8A29E" radius={[3, 3, 0, 0]} />
              <Bar dataKey="seasonal_pred" name="Seasonal Baseline" fill="#0F766E" radius={[3, 3, 0, 0]} />
              <Bar dataKey="rf_pred" name="Random Forest" fill="#166534" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Forecast & Uncertainty Table */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
        <div className="border-b border-[#E5E0D5] px-5 py-4">
          <h2 className="text-base font-semibold text-[#1C2A22]">
            Predicted Demand & Uncertainty Intervals
          </h2>
          <p className="text-xs text-[#5A6B61]">
            Uncertainty combines Random Forest tree dispersion, holdout residual RMSE, and historical variance
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                <th className="px-5 py-3">Item</th>
                <th className="px-4 py-3">Slot</th>
                <th className="px-4 py-3 text-right">Hist. Sold Avg</th>
                <th className="px-4 py-3 text-right">Hist. Latent Avg</th>
                <th className="px-4 py-3 text-right">Rolling Avg</th>
                <th className="px-4 py-3 text-right">Seasonal</th>
                <th className="px-4 py-3 text-right">RF Forecast</th>
                <th className="px-4 py-3 text-right">Uncertainty (± SD)</th>
                <th className="px-5 py-3 text-right">90% Interval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAE5DA]">
              {data.forecasts.map((fc) => (
                <tr key={fc.item_id} className="hover:bg-[#FAF8F3]">
                  <td className="px-5 py-3">
                    <div className="font-medium text-[#1C2A22]">{fc.item_name}</div>
                    <div className="text-xs text-[#5A6B61]">
                      <span className="font-mono">{fc.item_id}</span>
                      {fc.censored_days > 0 && (
                        <span> · {fc.censored_days} sell-out days adjusted</span>
                      )}
                      {fc.event_flag === 1 && (
                        <span className="font-medium text-[#C2410C]"> · Event {fc.event_multiplier}x</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#4B5E53]">{fc.meal_slot}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#5A6B61]">
                    {fc.historical_avg_sold.toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                    {fc.historical_avg_latent.toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#5A6B61]">
                    {fc.rolling_avg_pred.toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                    {fc.seasonal_pred.toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F766E]">
                    {fc.predicted_demand.toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                    ±{fc.uncertainty_std.toFixed(1)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-[#5A6B61]">
                    [{fc.ci_lower.toFixed(0)}, {fc.ci_upper.toFixed(0)}]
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
